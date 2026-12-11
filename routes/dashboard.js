const express = require('express');
const Project = require('../models/Project');
const Task = require('../models/Task');
const Activity = require('../models/Activity');
const { requireAuth } = require('../middleware/auth');
const { sanitizeText, isValidObjectId } = require('../utils/sanitize');

const router = express.Router();

router.use(requireAuth);

// GET /api/dashboard/overview - Real calculated dashboard statistics & widgets
router.get('/overview', async (req, res, next) => {
  try {
    const projectQuery = {
      $or: [{ owner: req.user._id }, { 'members.user': req.user._id }],
    };
    if (req.query.workspaceId && isValidObjectId(req.query.workspaceId)) {
      projectQuery.workspaceId = req.query.workspaceId;
    }

    const projects = await Project.find(projectQuery)
      .populate('owner', 'name email avatar avatarColor')
      .populate('members.user', 'name email avatar avatarColor jobTitle')
      .sort({ updatedAt: -1 });

    const projectIds = projects.map((p) => p._id);

    const tasks = await Task.find({ projectId: { $in: projectIds } })
      .populate('projectId', 'name color')
      .populate('assignedTo', 'name email avatar avatarColor')
      .sort({ updatedAt: -1 });

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const totalProjects = projects.length;
    const activeProjects = projects.filter((p) => p.status === 'active').length;
    const completedTasks = tasks.filter((t) => t.status === 'done').length;
    const pendingTasks = tasks.filter((t) => t.status !== 'done').length;
    const overdueTasks = tasks.filter(
      (t) => t.dueDate && t.status !== 'done' && new Date(t.dueDate) < startOfToday
    ).length;

    // Task breakdown by status for chart
    const statusBreakdown = {
      backlog: tasks.filter((t) => t.status === 'backlog').length,
      todo: tasks.filter((t) => t.status === 'todo').length,
      in_progress: tasks.filter((t) => t.status === 'in_progress').length,
      done: completedTasks,
    };

    // Per-project completion chart data
    const taskMap = new Map();
    for (const t of tasks) {
      const pid = t.projectId?._id?.toString();
      if (!pid) continue;
      if (!taskMap.has(pid)) taskMap.set(pid, { total: 0, done: 0 });
      const entry = taskMap.get(pid);
      entry.total += 1;
      if (t.status === 'done') entry.done += 1;
    }

    const recentProjects = projects.slice(0, 6).map((p) => {
      const stat = taskMap.get(p._id.toString()) || { total: 0, done: 0 };
      const completionRate = stat.total > 0 ? Math.round((stat.done / stat.total) * 100) : 0;
      return {
        ...p.toObject(),
        taskCount: stat.total,
        completedTaskCount: stat.done,
        completionRate,
      };
    });

    const myAssignedTasks = tasks
      .filter((t) => t.assignedTo && t.assignedTo._id.toString() === req.user._id.toString() && t.status !== 'done')
      .slice(0, 8);

    const upcomingDeadlines = tasks
      .filter((t) => t.dueDate && t.status !== 'done')
      .sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate))
      .slice(0, 6);

    const recentActivity = await Activity.find({ projectId: { $in: projectIds } })
      .populate('userId', 'name avatar avatarColor')
      .populate('projectId', 'name color')
      .sort({ createdAt: -1 })
      .limit(12);

    const memberSet = new Map();
    for (const p of projects) {
      for (const m of p.members || []) {
        if (!m.user) continue;
        memberSet.set(m.user._id.toString(), {
          id: m.user._id.toString(),
          name: m.user.name,
          email: m.user.email,
          avatarColor: m.user.avatarColor,
          jobTitle: m.user.jobTitle,
          role: m.role,
        });
      }
    }

    res.json({
      stats: {
        totalProjects,
        activeProjects,
        pendingTasks,
        completedTasks,
        overdueTasks,
        totalTasks: tasks.length,
      },
      statusBreakdown,
      recentProjects,
      myAssignedTasks,
      upcomingDeadlines,
      recentActivity,
      teamMembers: Array.from(memberSet.values()).slice(0, 8),
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/dashboard/analytics - Real aggregated analytics metrics
router.get('/analytics', async (req, res, next) => {
  try {
    const projectQuery = {
      $or: [{ owner: req.user._id }, { 'members.user': req.user._id }],
    };
    if (req.query.workspaceId && isValidObjectId(req.query.workspaceId)) {
      projectQuery.workspaceId = req.query.workspaceId;
    }

    const projects = await Project.find(projectQuery)
      .populate('members.user', 'name email avatarColor jobTitle')
      .sort({ updatedAt: -1 });
    const projectIds = projects.map((p) => p._id);

    const tasks = await Task.find({ projectId: { $in: projectIds } })
      .populate('assignedTo', 'name avatarColor')
      .populate('projectId', 'name color');

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const statusBreakdown = {
      backlog: tasks.filter((t) => t.status === 'backlog').length,
      todo: tasks.filter((t) => t.status === 'todo').length,
      in_progress: tasks.filter((t) => t.status === 'in_progress').length,
      done: tasks.filter((t) => t.status === 'done').length,
    };

    const priorityBreakdown = {
      urgent: tasks.filter((t) => t.priority === 'urgent').length,
      high: tasks.filter((t) => t.priority === 'high').length,
      medium: tasks.filter((t) => t.priority === 'medium').length,
      low: tasks.filter((t) => t.priority === 'low').length,
    };

    const overdueCount = tasks.filter(
      (t) => t.dueDate && t.status !== 'done' && new Date(t.dueDate) < startOfToday
    ).length;

    const completionRate = tasks.length
      ? Math.round((statusBreakdown.done / tasks.length) * 100)
      : 0;

    const projectProgress = projects.map((p) => {
      const pTasks = tasks.filter((t) => t.projectId?._id?.toString() === p._id.toString());
      const done = pTasks.filter((t) => t.status === 'done').length;
      return {
        id: p._id.toString(),
        name: p.name,
        color: p.color,
        total: pTasks.length,
        done,
        rate: pTasks.length ? Math.round((done / pTasks.length) * 100) : 0,
      };
    });

    const workloadMap = new Map();
    for (const t of tasks) {
      const uid = t.assignedTo?._id?.toString() || 'unassigned';
      if (!workloadMap.has(uid)) {
        workloadMap.set(uid, {
          id: uid,
          name: t.assignedTo?.name || 'Unassigned',
          avatarColor: t.assignedTo?.avatarColor || '#94A3B8',
          total: 0,
          done: 0,
          pending: 0,
        });
      }
      const entry = workloadMap.get(uid);
      entry.total += 1;
      if (t.status === 'done') entry.done += 1;
      else entry.pending += 1;
    }

    res.json({
      summary: {
        totalProjects: projects.length,
        totalTasks: tasks.length,
        completedTasks: statusBreakdown.done,
        overdueCount,
        completionRate,
      },
      statusBreakdown,
      priorityBreakdown,
      projectProgress,
      teamWorkload: Array.from(workloadMap.values()).sort((a, b) => b.total - a.total),
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/dashboard/search?q=... - Global search across authorized projects, tasks, and teammates
router.get('/search', async (req, res, next) => {
  try {
    const q = sanitizeText(req.query.q || '', 120);
    if (!q) {
      return res.json({ projects: [], tasks: [], members: [] });
    }

    const authorizedProjects = await Project.find({
      $or: [{ owner: req.user._id }, { 'members.user': req.user._id }],
    }).populate('members.user', 'name email avatar avatarColor jobTitle');

    const authorizedIds = authorizedProjects.map((p) => p._id);
    const regex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

    const matchingProjects = authorizedProjects
      .filter((p) => regex.test(p.name) || regex.test(p.description || ''))
      .slice(0, 8)
      .map((p) => ({
        id: p._id.toString(),
        name: p.name,
        description: p.description,
        color: p.color,
        status: p.status,
      }));

    const matchingTasks = await Task.find({
      projectId: { $in: authorizedIds },
      $or: [{ title: regex }, { description: regex }, { labels: regex }],
    })
      .populate('projectId', 'name color')
      .populate('assignedTo', 'name avatarColor')
      .limit(12);

    const memberSet = new Map();
    for (const p of authorizedProjects) {
      for (const m of p.members) {
        if (!m.user) continue;
        if (regex.test(m.user.name) || regex.test(m.user.email) || regex.test(m.user.jobTitle || '')) {
          memberSet.set(m.user._id.toString(), {
            id: m.user._id.toString(),
            name: m.user.name,
            email: m.user.email,
            avatarColor: m.user.avatarColor,
            jobTitle: m.user.jobTitle,
          });
        }
      }
    }

    res.json({
      projects: matchingProjects,
      tasks: matchingTasks,
      members: Array.from(memberSet.values()).slice(0, 8),
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
