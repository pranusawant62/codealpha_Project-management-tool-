const express = require('express');
const Workspace = require('../models/Workspace');
const Project = require('../models/Project');
const User = require('../models/User');
const { requireAuth } = require('../middleware/auth');
const { sanitizeText, validateEmail, isValidObjectId } = require('../utils/sanitize');
const { createAndEmitNotification } = require('../utils/notifications');

const router = express.Router();

router.use(requireAuth);

function getWorkspaceRole(workspace, userId) {
  const uid = userId.toString();
  if (workspace.owner.toString() === uid) return 'owner';
  const m = workspace.members.find((entry) => entry.user && entry.user.toString() === uid);
  return m ? m.role || 'member' : null;
}

// GET /api/workspaces - List user's workspaces (creates default workspace if user has none)
router.get('/', async (req, res, next) => {
  try {
    let workspaces = await Workspace.find({
      $or: [{ owner: req.user._id }, { 'members.user': req.user._id }],
    })
      .populate('owner', 'name email avatarColor jobTitle')
      .populate('members.user', 'name email avatarColor jobTitle')
      .sort({ createdAt: 1 });

    if (!workspaces.length) {
      const firstName = (req.user.name || 'My').split(/\s+/)[0];
      const defaultWs = await Workspace.create({
        name: `${firstName}'s Workspace`,
        description: 'Default collaborative workspace',
        color: '#8B7CF6',
        owner: req.user._id,
        members: [{ user: req.user._id, role: 'owner' }],
      });

      // Attach any existing projects without a workspaceId to this default workspace
      await Project.updateMany(
        { owner: req.user._id, workspaceId: null },
        { $set: { workspaceId: defaultWs._id } }
      );

      workspaces = await Workspace.find({ _id: defaultWs._id })
        .populate('owner', 'name email avatarColor jobTitle')
        .populate('members.user', 'name email avatarColor jobTitle');
    }

    res.json({ workspaces });
  } catch (err) {
    next(err);
  }
});

// POST /api/workspaces - Create a new workspace
router.post('/', async (req, res, next) => {
  try {
    const name = sanitizeText(req.body.name, 80);
    const description = sanitizeText(req.body.description || '', 400);
    const color = /^#[0-9A-Fa-f]{6}$/.test(req.body.color || '') ? req.body.color : '#8B7CF6';

    if (!name || name.length < 2) {
      return res.status(400).json({ error: 'Workspace name must be at least 2 characters.' });
    }

    const ws = await Workspace.create({
      name,
      description,
      color,
      owner: req.user._id,
      members: [{ user: req.user._id, role: 'owner' }],
    });

    const populated = await Workspace.findById(ws._id)
      .populate('owner', 'name email avatarColor jobTitle')
      .populate('members.user', 'name email avatarColor jobTitle');

    res.status(201).json({ workspace: populated, message: 'Workspace created successfully.' });
  } catch (err) {
    next(err);
  }
});

// PUT /api/workspaces/:id - Update workspace
router.put('/:id', async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid workspace ID.' });
    }
    const ws = await Workspace.findById(req.params.id);
    if (!ws) return res.status(404).json({ error: 'Workspace not found.' });

    const role = getWorkspaceRole(ws, req.user._id);
    if (role !== 'owner' && role !== 'admin') {
      return res.status(403).json({ error: 'Only workspace owners or admins can update settings.' });
    }

    const name = sanitizeText(req.body.name || '', 80);
    if (name) ws.name = name;
    if (typeof req.body.description === 'string') {
      ws.description = sanitizeText(req.body.description, 400);
    }
    if (/^#[0-9A-Fa-f]{6}$/.test(req.body.color || '')) {
      ws.color = req.body.color;
    }

    await ws.save();
    const populated = await Workspace.findById(ws._id)
      .populate('owner', 'name email avatarColor jobTitle')
      .populate('members.user', 'name email avatarColor jobTitle');

    res.json({ workspace: populated, message: 'Workspace updated.' });
  } catch (err) {
    next(err);
  }
});

// POST /api/workspaces/:id/members - Invite member to workspace
router.post('/:id/members', async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid workspace ID.' });
    }
    const ws = await Workspace.findById(req.params.id);
    if (!ws) return res.status(404).json({ error: 'Workspace not found.' });

    const myRole = getWorkspaceRole(ws, req.user._id);
    if (myRole !== 'owner' && myRole !== 'admin') {
      return res.status(403).json({ error: 'Only workspace owners or admins can invite members.' });
    }

    const email = sanitizeText(req.body.email || '', 160).toLowerCase();
    const role = ['admin', 'member', 'viewer'].includes(req.body.role) ? req.body.role : 'member';
    if (!validateEmail(email)) {
      return res.status(400).json({ error: 'Please provide a valid email address.' });
    }

    const target = await User.findOne({ email });
    if (!target) {
      return res.status(404).json({ error: 'No registered user found with that email address.' });
    }

    if (ws.members.some((m) => m.user.toString() === target._id.toString())) {
      return res.status(409).json({ error: `${target.name} is already a member of this workspace.` });
    }

    ws.members.push({ user: target._id, role });
    await ws.save();

    const io = req.app.get('io');
    await createAndEmitNotification(io, {
      userId: target._id,
      actorId: req.user._id,
      type: 'workspace_invite',
      message: `${req.user.name} added you to workspace "${ws.name}"`,
    });

    const populated = await Workspace.findById(ws._id)
      .populate('owner', 'name email avatarColor jobTitle')
      .populate('members.user', 'name email avatarColor jobTitle');

    res.status(201).json({ workspace: populated, message: `${target.name} added to workspace.` });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
