const express = require('express');
const Message = require('../models/Message');
const Workspace = require('../models/Workspace');
const Project = require('../models/Project');
const { requireAuth } = require('../middleware/auth');
const { isUserInProject } = require('../middleware/projectAuth');
const { sanitizeText, isValidObjectId } = require('../utils/sanitize');

const router = express.Router();

router.use(requireAuth);

async function canAccessChannel(userId, workspaceId, projectId) {
  if (projectId) {
    if (!isValidObjectId(projectId)) return { ok: false, error: 'Invalid project ID.' };
    const project = await Project.findById(projectId);
    if (!project || !isUserInProject(project, userId)) {
      return { ok: false, error: 'Access denied to this project channel.' };
    }
    return { ok: true, project, workspaceId: project.workspaceId || workspaceId || null };
  }
  if (workspaceId) {
    if (!isValidObjectId(workspaceId)) return { ok: false, error: 'Invalid workspace ID.' };
    const ws = await Workspace.findById(workspaceId);
    if (!ws) return { ok: false, error: 'Workspace not found.' };
    const inWs =
      ws.owner.toString() === userId.toString() ||
      ws.members.some((m) => m.user.toString() === userId.toString());
    if (!inWs) return { ok: false, error: 'Access denied to this workspace channel.' };
    return { ok: true, workspace: ws, workspaceId: ws._id };
  }
  return { ok: false, error: 'Specify workspaceId or projectId.' };
}

// GET /api/messages?workspaceId=...&projectId=...
router.get('/', async (req, res, next) => {
  try {
    const workspaceId = req.query.workspaceId || null;
    const projectId = req.query.projectId || null;

    const access = await canAccessChannel(req.user._id, workspaceId, projectId);
    if (!access.ok) {
      return res.status(403).json({ error: access.error });
    }

    const query = projectId
      ? { projectId }
      : { workspaceId: access.workspaceId, projectId: null };

    const messages = await Message.find(query)
      .populate('sender', 'name email avatarColor jobTitle')
      .sort({ createdAt: 1 })
      .limit(100);

    res.json({ messages });
  } catch (err) {
    next(err);
  }
});

// POST /api/messages
router.post('/', async (req, res, next) => {
  try {
    const workspaceId = req.body.workspaceId || null;
    const projectId = req.body.projectId || null;
    const text = sanitizeText(req.body.text, 2000);

    if (!text) {
      return res.status(400).json({ error: 'Message text cannot be empty.' });
    }

    const access = await canAccessChannel(req.user._id, workspaceId, projectId);
    if (!access.ok) {
      return res.status(403).json({ error: access.error });
    }

    const message = await Message.create({
      workspaceId: access.workspaceId || null,
      projectId: projectId || null,
      sender: req.user._id,
      text,
    });

    const populated = await Message.findById(message._id).populate(
      'sender',
      'name email avatarColor jobTitle'
    );

    const io = req.app.get('io');
    if (io) {
      const room = projectId
        ? `project:${projectId.toString()}`
        : `workspace:${access.workspaceId.toString()}`;
      io.to(room).emit('message:new', populated);
    }

    res.status(201).json({ message: populated });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
