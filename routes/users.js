const express = require('express');
const Project = require('../models/Project');
const Task = require('../models/Task');
const User = require('../models/User');
const { requireAuth } = require('../middleware/auth');
const { sanitizeText, isValidObjectId } = require('../utils/sanitize');

const router = express.Router();

router.use(requireAuth);

// GET /api/users/team - Get all teammates across projects the current user belongs to, with task counts
router.get('/team', async (req, res, next) => {
  try {
    const projQuery = {
      $or: [{ owner: req.user._id }, { 'members.user': req.user._id }],
    };
    if (req.query.workspaceId && isValidObjectId(req.query.workspaceId)) {
      projQuery.workspaceId = req.query.workspaceId;
    }
    const projects = await Project.find(projQuery).populate(
      'members.user',
      'name email avatar avatarColor jobTitle createdAt'
    );

    const projectIds = projects.map((p) => p._id);
    const tasks = await Task.find({ projectId: { $in: projectIds } })
      .populate('projectId', 'name color')
      .select('title status priority dueDate assignedTo projectId');

    const memberMap = new Map();

    for (const proj of projects) {
      for (const m of proj.members) {
        if (!m.user) continue;
        const uid = m.user._id.toString();
        if (!memberMap.has(uid)) {
          memberMap.set(uid, {
            id: uid,
            name: m.user.name,
            email: m.user.email,
            avatar: m.user.avatar,
            avatarColor: m.user.avatarColor,
            jobTitle: m.user.jobTitle,
            projects: [],
            assignedTasks: [],
          });
        }
        memberMap.get(uid).projects.push({
          id: proj._id.toString(),
          name: proj.name,
          color: proj.color,
          role: m.role,
        });
      }
    }

    for (const task of tasks) {
      if (!task.assignedTo) continue;
      const uid = task.assignedTo.toString();
      if (memberMap.has(uid)) {
        memberMap.get(uid).assignedTasks.push({
          id: task._id.toString(),
          title: task.title,
          status: task.status,
          priority: task.priority,
          dueDate: task.dueDate,
          project: task.projectId
            ? { id: task.projectId._id.toString(), name: task.projectId.name, color: task.projectId.color }
            : null,
        });
      }
    }

    res.json({ members: Array.from(memberMap.values()) });
  } catch (err) {
    next(err);
  }
});

// GET /api/users/lookup?q=... - Search registered users by name or exact email prefix for inviting (returns minimal safe info)
router.get('/lookup', async (req, res, next) => {
  try {
    const q = sanitizeText(req.query.q || '', 80);
    if (q.length < 2) {
      return res.json({ users: [] });
    }
    const users = await User.find({
      $or: [
        { name: { $regex: q, $options: 'i' } },
        { email: { $regex: q, $options: 'i' } },
      ],
    })
      .select('name email avatar avatarColor jobTitle')
      .limit(8);

    res.json({
      users: users.map((u) => ({
        id: u._id.toString(),
        name: u.name,
        email: u.email,
        avatarColor: u.avatarColor,
        jobTitle: u.jobTitle,
      })),
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
