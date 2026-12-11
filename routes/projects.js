const express = require('express');
const Project = require('../models/Project');
const Task = require('../models/Task');
const Comment = require('../models/Comment');
const Activity = require('../models/Activity');
const User = require('../models/User');
const { requireAuth } = require('../middleware/auth');
const { requireProjectAccess, requireProjectAdmin } = require('../middleware/projectAuth');
const { sanitizeText, validateEmail, isValidObjectId } = require('../utils/sanitize');
const { createAndEmitNotification, logActivity } = require('../utils/notifications');
const { PROJECT_TEMPLATES } = require('../utils/templates');

const router = express.Router();

router.use(requireAuth);

// GET /api/projects/templates - List built-in project templates
router.get('/templates', (_req, res) => {
  res.json({ templates: Object.values(PROJECT_TEMPLATES) });
});

async function enrichProjects(projects) {
  if (!projects.length) return [];
  const projectIds = projects.map((p) => p._id);
  const taskStats = await Task.aggregate([
    { $match: { projectId: { $in: projectIds } } },
    {
      $group: {
        _id: '$projectId',
        totalTasks: { $sum: 1 },
        completedTasks: {
          $sum: { $cond: [{ $eq: ['$status', 'done'] }, 1, 0] },
        },
      },
    },
  ]);

  const statsMap = new Map(taskStats.map((s) => [s._id.toString(), s]));
  return projects.map((p) => {
    const stat = statsMap.get(p._id.toString()) || { totalTasks: 0, completedTasks: 0 };
    const completionRate =
      stat.totalTasks > 0 ? Math.round((stat.completedTasks / stat.totalTasks) * 100) : 0;
    const obj = p.toObject();
    return {
      ...obj,
      taskCount: stat.totalTasks,
      completedTaskCount: stat.completedTasks,
      completionRate,
    };
  });
}

// GET /api/projects - List all projects where user is owner or member
router.get('/', async (req, res, next) => {
  try {
    const search = sanitizeText(req.query.search || '', 100);
    const statusFilter = sanitizeText(req.query.status || '', 20);
    const workspaceId = req.query.workspaceId;

    const query = {
      $or: [{ owner: req.user._id }, { 'members.user': req.user._id }],
    };

    if (workspaceId && isValidObjectId(workspaceId)) {
      query.workspaceId = workspaceId;
    }

    if (search) {
      query.$and = [
        {
          $or: [
            { name: { $regex: search, $options: 'i' } },
            { description: { $regex: search, $options: 'i' } },
          ],
        },
      ];
    }

    if (statusFilter && ['active', 'completed', 'archived'].includes(statusFilter)) {
      query.status = statusFilter;
    }

    const projects = await Project.find(query)
      .populate('owner', 'name email avatar avatarColor jobTitle')
      .populate('members.user', 'name email avatar avatarColor jobTitle')
      .sort({ updatedAt: -1 });

    const enriched = await enrichProjects(projects);
    res.json({ projects: enriched });
  } catch (err) {
    next(err);
  }
});

// POST /api/projects - Create a new project
router.post('/', async (req, res, next) => {
  try {
    const name = sanitizeText(req.body.name, 100);
    const description = sanitizeText(req.body.description || '', 1000);
    const color = /^#[0-9A-Fa-f]{6}$/.test(req.body.color || '') ? req.body.color : '#8B7CF6';
    const deadline = req.body.deadline ? new Date(req.body.deadline) : null;
    const memberEmails = Array.isArray(req.body.memberEmails) ? req.body.memberEmails : [];
    const workspaceId = isValidObjectId(req.body.workspaceId) ? req.body.workspaceId : null;
    const templateKey = sanitizeText(req.body.templateKey || '', 50);
    const template = templateKey && PROJECT_TEMPLATES[templateKey] ? PROJECT_TEMPLATES[templateKey] : null;

    if (!name || name.length < 2) {
      return res.status(400).json({ error: 'Project name must be at least 2 characters.' });
    }
    if (deadline && Number.isNaN(deadline.getTime())) {
      return res.status(400).json({ error: 'Invalid deadline date.' });
    }

    const members = [{ user: req.user._id, role: 'owner' }];
    const pendingInvites = [];
    const addedUserIds = [];

    for (const rawEmail of memberEmails) {
      const email = sanitizeText(rawEmail, 160).toLowerCase();
      if (!validateEmail(email) || email === req.user.email) continue;
      const foundUser = await User.findOne({ email });
      if (foundUser) {
        if (!members.some((m) => m.user.toString() === foundUser._id.toString())) {
          members.push({ user: foundUser._id, role: 'member' });
          addedUserIds.push(foundUser._id);
        }
      } else if (!pendingInvites.includes(email)) {
        pendingInvites.push(email);
      }
    }

    const project = await Project.create({
      name,
      description: description || (template ? template.description : ''),
      color,
      workspaceId,
      templateKey: template ? template.key : '',
      owner: req.user._id,
      members,
      pendingInvites,
      deadline,
    });

    if (template && Array.isArray(template.tasks)) {
      const starterTasks = template.tasks.map((t, index) => ({
        title: t.title,
        description: t.description || '',
        projectId: project._id,
        createdBy: req.user._id,
        status: t.status || 'todo',
        priority: t.priority || 'medium',
        labels: t.labels || [],
        subtasks: t.subtasks || [],
        order: index,
      }));
      if (starterTasks.length) {
        await Task.insertMany(starterTasks);
      }
    }

    const io = req.app.get('io');
    await logActivity(io, {
      projectId: project._id,
      userId: req.user._id,
      action: 'created project',
      targetTitle: project.name,
    });

    for (const uid of addedUserIds) {
      await createAndEmitNotification(io, {
        userId: uid,
        actorId: req.user._id,
        type: 'project_invite',
        message: `${req.user.name} added you to project "${project.name}"`,
        relatedProject: project._id,
      });
    }

    const populated = await Project.findById(project._id)
      .populate('owner', 'name email avatar avatarColor jobTitle')
      .populate('members.user', 'name email avatar avatarColor jobTitle');

    const [enriched] = await enrichProjects([populated]);
    res.status(201).json({ project: enriched, message: 'Project created successfully.' });
  } catch (err) {
    next(err);
  }
});

// GET /api/projects/:id - Get single project details + tasks + recent activity
router.get('/:id', requireProjectAccess, async (req, res, next) => {
  try {
    const project = await Project.findById(req.project._id)
      .populate('owner', 'name email avatar avatarColor jobTitle')
      .populate('members.user', 'name email avatar avatarColor jobTitle');

    const tasks = await Task.find({ projectId: project._id })
      .populate('assignedTo', 'name email avatar avatarColor jobTitle')
      .populate('createdBy', 'name email avatar avatarColor')
      .populate('dependencies', 'title status priority')
      .sort({ order: 1, createdAt: 1 });

    const activities = await Activity.find({ projectId: project._id })
      .populate('userId', 'name avatar avatarColor')
      .sort({ createdAt: -1 })
      .limit(25);

    const [enriched] = await enrichProjects([project]);
    res.json({ project: enriched, tasks, activities, myRole: req.projectRole });
  } catch (err) {
    next(err);
  }
});

// PUT /api/projects/:id - Update project
router.put('/:id', requireProjectAccess, requireProjectAdmin, async (req, res, next) => {
  try {

    const name = sanitizeText(req.body.name, 100);
    const description = typeof req.body.description === 'string' ? sanitizeText(req.body.description, 1000) : req.project.description;
    const color = /^#[0-9A-Fa-f]{6}$/.test(req.body.color || '') ? req.body.color : req.project.color;
    const status = ['active', 'completed', 'archived'].includes(req.body.status) ? req.body.status : req.project.status;

    if (name) {
      if (name.length < 2) {
        return res.status(400).json({ error: 'Project name must be at least 2 characters.' });
      }
      req.project.name = name;
    }
    req.project.description = description;
    req.project.color = color;
    req.project.status = status;

    if (req.body.deadline !== undefined) {
      if (!req.body.deadline) {
        req.project.deadline = null;
      } else {
        const d = new Date(req.body.deadline);
        if (Number.isNaN(d.getTime())) {
          return res.status(400).json({ error: 'Invalid deadline date.' });
        }
        req.project.deadline = d;
      }
    }

    await req.project.save();

    const io = req.app.get('io');
    await logActivity(io, {
      projectId: req.project._id,
      userId: req.user._id,
      action: 'updated project',
      targetTitle: req.project.name,
    });

    const populated = await Project.findById(req.project._id)
      .populate('owner', 'name email avatar avatarColor jobTitle')
      .populate('members.user', 'name email avatar avatarColor jobTitle');

    const [enriched] = await enrichProjects([populated]);
    if (io) {
      io.to(`project:${req.project._id.toString()}`).emit('project:updated', enriched);
    }

    res.json({ project: enriched, message: 'Project updated successfully.' });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/projects/:id - Delete project and its tasks/comments
router.delete('/:id', requireProjectAccess, async (req, res, next) => {
  try {
    if (!req.isProjectOwner) {
      return res.status(403).json({ error: 'Only the project owner can delete this project.' });
    }

    const projectId = req.project._id;
    await Task.deleteMany({ projectId });
    await Comment.deleteMany({ projectId });
    await Activity.deleteMany({ projectId });
    await Project.deleteOne({ _id: projectId });

    const io = req.app.get('io');
    if (io) {
      io.to(`project:${projectId.toString()}`).emit('project:deleted', { projectId: projectId.toString() });
    }

    res.json({ message: 'Project deleted successfully.' });
  } catch (err) {
    next(err);
  }
});

// POST /api/projects/:id/members - Invite or add member by email or userId
router.post('/:id/members', requireProjectAccess, requireProjectAdmin, async (req, res, next) => {
  try {
    const email = sanitizeText(req.body.email || '', 160).toLowerCase();
    const userId = req.body.userId;
    const role = ['admin', 'member', 'viewer'].includes(req.body.role) ? req.body.role : 'member';

    let targetUser = null;
    if (userId && isValidObjectId(userId)) {
      targetUser = await User.findById(userId);
    } else if (email) {
      if (!validateEmail(email)) {
        return res.status(400).json({ error: 'Please enter a valid email address.' });
      }
      targetUser = await User.findOne({ email });
    } else {
      return res.status(400).json({ error: 'Provide an email address to invite a member.' });
    }

    const io = req.app.get('io');

    if (!targetUser) {
      // Save pending invite for when this email registers
      if (!req.project.pendingInvites.includes(email)) {
        req.project.pendingInvites.push(email);
        await req.project.save();
        await logActivity(io, {
          projectId: req.project._id,
          userId: req.user._id,
          action: 'sent invite to',
          targetTitle: email,
        });
      }
      const populated = await Project.findById(req.project._id)
        .populate('owner', 'name email avatar avatarColor jobTitle')
        .populate('members.user', 'name email avatar avatarColor jobTitle');
      const [enriched] = await enrichProjects([populated]);
      return res.status(200).json({
        project: enriched,
        pending: true,
        message: `${email} is not registered yet. An invitation has been queued — they will join automatically when they sign up.`,
      });
    }

    const alreadyInProject = req.project.members.some(
      (m) => m.user.toString() === targetUser._id.toString()
    );
    if (alreadyInProject) {
      return res.status(409).json({ error: `${targetUser.name} is already a member of this project.` });
    }

    req.project.members.push({ user: targetUser._id, role });
    req.project.pendingInvites = req.project.pendingInvites.filter((e) => e !== targetUser.email);
    await req.project.save();

    await createAndEmitNotification(io, {
      userId: targetUser._id,
      actorId: req.user._id,
      type: 'project_invite',
      message: `${req.user.name} invited you to project "${req.project.name}"`,
      relatedProject: req.project._id,
    });

    await logActivity(io, {
      projectId: req.project._id,
      userId: req.user._id,
      action: 'added member',
      targetTitle: targetUser.name,
    });

    const populated = await Project.findById(req.project._id)
      .populate('owner', 'name email avatar avatarColor jobTitle')
      .populate('members.user', 'name email avatar avatarColor jobTitle');
    const [enriched] = await enrichProjects([populated]);

    if (io) {
      io.to(`project:${req.project._id.toString()}`).emit('project:updated', enriched);
    }

    res.status(201).json({
      project: enriched,
      pending: false,
      message: `${targetUser.name} added to the project.`,
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/projects/:id/members/:memberId - Update member RBAC role (owner/admin only)
router.patch('/:id/members/:memberId', requireProjectAccess, requireProjectAdmin, async (req, res, next) => {
  try {
    const { memberId } = req.params;
    const role = ['admin', 'member', 'viewer'].includes(req.body.role) ? req.body.role : null;
    if (!isValidObjectId(memberId) || !role) {
      return res.status(400).json({ error: 'Valid member ID and role (admin, member, viewer) are required.' });
    }
    if (memberId === req.project.owner.toString()) {
      return res.status(400).json({ error: 'Project owner role cannot be changed.' });
    }
    const member = req.project.members.find((m) => m.user.toString() === memberId);
    if (!member) {
      return res.status(404).json({ error: 'Member not found in this project.' });
    }
    member.role = role;
    await req.project.save();

    const populated = await Project.findById(req.project._id)
      .populate('owner', 'name email avatar avatarColor jobTitle')
      .populate('members.user', 'name email avatar avatarColor jobTitle');
    const [enriched] = await enrichProjects([populated]);
    res.json({ project: enriched, message: `Member role updated to ${role}.` });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/projects/:id/members/:memberId - Remove member (owner/admin)
router.delete('/:id/members/:memberId', requireProjectAccess, requireProjectAdmin, async (req, res, next) => {
  try {
    const { memberId } = req.params;
    if (!isValidObjectId(memberId)) {
      return res.status(400).json({ error: 'Invalid member ID.' });
    }
    if (memberId === req.project.owner.toString()) {
      return res.status(400).json({ error: 'The project owner cannot be removed.' });
    }

    req.project.members = req.project.members.filter((m) => m.user.toString() !== memberId);
    await req.project.save();

    // Unassign tasks owned by removed member in this project
    await Task.updateMany(
      { projectId: req.project._id, assignedTo: memberId },
      { $set: { assignedTo: null } }
    );

    const populated = await Project.findById(req.project._id)
      .populate('owner', 'name email avatar avatarColor jobTitle')
      .populate('members.user', 'name email avatar avatarColor jobTitle');
    const [enriched] = await enrichProjects([populated]);

    const io = req.app.get('io');
    if (io) {
      io.to(`project:${req.project._id.toString()}`).emit('project:updated', enriched);
    }

    res.json({ project: enriched, message: 'Member removed from project.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
