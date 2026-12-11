const express = require('express');
const Comment = require('../models/Comment');
const Task = require('../models/Task');
const Project = require('../models/Project');
const { requireAuth } = require('../middleware/auth');
const { isUserInProject, getUserProjectRole } = require('../middleware/projectAuth');
const { sanitizeText, isValidObjectId } = require('../utils/sanitize');
const { createAndEmitNotification, logActivity } = require('../utils/notifications');

const router = express.Router();

router.use(requireAuth);

// GET /api/comments/task/:taskId - Get comments for a task
router.get('/task/:taskId', async (req, res, next) => {
  try {
    const { taskId } = req.params;
    if (!isValidObjectId(taskId)) {
      return res.status(400).json({ error: 'Invalid task ID.' });
    }
    const task = await Task.findById(taskId);
    if (!task) return res.status(404).json({ error: 'Task not found.' });

    const project = await Project.findById(task.projectId).populate('members.user', 'name email');
    const role = project ? getUserProjectRole(project, req.user._id) : null;
    if (!project || !role) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    if (role === 'viewer') {
      return res.status(403).json({ error: 'Viewers cannot post comments.' });
    }

    const comments = await Comment.find({ taskId })
      .populate('userId', 'name email avatar avatarColor jobTitle')
      .sort({ createdAt: 1 });

    res.json({ comments });
  } catch (err) {
    next(err);
  }
});

// POST /api/comments/task/:taskId - Add comment to a task
router.post('/task/:taskId', async (req, res, next) => {
  try {
    const { taskId } = req.params;
    if (!isValidObjectId(taskId)) {
      return res.status(400).json({ error: 'Invalid task ID.' });
    }
    const message = sanitizeText(req.body.message, 2000);
    if (!message) {
      return res.status(400).json({ error: 'Comment message cannot be empty.' });
    }

    const task = await Task.findById(taskId);
    if (!task) return res.status(404).json({ error: 'Task not found.' });

    const project = await Project.findById(task.projectId).populate('members.user', 'name email');
    const role = project ? getUserProjectRole(project, req.user._id) : null;
    if (!project || !role) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    if (role === 'viewer') {
      return res.status(403).json({ error: 'Viewers cannot post comments.' });
    }

    const comment = await Comment.create({
      taskId: task._id,
      projectId: project._id,
      userId: req.user._id,
      message,
    });

    const populated = await Comment.findById(comment._id).populate(
      'userId',
      'name email avatar avatarColor jobTitle'
    );

    const io = req.app.get('io');
    if (io) {
      io.to(`project:${project._id.toString()}`).emit('comment:created', {
        taskId: task._id.toString(),
        comment: populated,
      });
    }

    await logActivity(io, {
      projectId: project._id,
      userId: req.user._id,
      action: 'commented on',
      targetTitle: task.title,
    });

    // Detect @mentions of project members (by full name, first name, or email)
    const lowerMsg = message.toLowerCase();
    const mentionedUserIds = new Set();
    for (const m of project.members || []) {
      if (!m.user) continue;
      const uid = m.user._id.toString();
      if (uid === req.user._id.toString()) continue;
      const fullName = (m.user.name || '').toLowerCase();
      const firstName = fullName.split(/\s+/)[0];
      const email = (m.user.email || '').toLowerCase();
      if (
        (fullName && lowerMsg.includes(`@${fullName}`)) ||
        (firstName && new RegExp(`@${firstName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(message)) ||
        (email && lowerMsg.includes(`@${email}`))
      ) {
        mentionedUserIds.add(uid);
      }
    }

    for (const targetUid of mentionedUserIds) {
      await createAndEmitNotification(io, {
        userId: targetUid,
        actorId: req.user._id,
        type: 'mention',
        message: `${req.user.name} mentioned you in "${task.title}"`,
        relatedProject: project._id,
        relatedTask: task._id,
      });
    }

    // Notify task assignee and creator (avoiding duplicates and self)
    const notifyTargets = new Set();
    if (task.assignedTo) notifyTargets.add(task.assignedTo.toString());
    if (task.createdBy) notifyTargets.add(task.createdBy.toString());
    notifyTargets.delete(req.user._id.toString());
    for (const uid of mentionedUserIds) {
      notifyTargets.delete(uid);
    }

    for (const targetUid of notifyTargets) {
      await createAndEmitNotification(io, {
        userId: targetUid,
        actorId: req.user._id,
        type: 'task_comment',
        message: `${req.user.name} commented on "${task.title}"`,
        relatedProject: project._id,
        relatedTask: task._id,
      });
    }

    res.status(201).json({ comment: populated, message: 'Comment added.' });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/comments/:id - Delete own comment (or project owner)
router.delete('/:id', async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid comment ID.' });
    }
    const comment = await Comment.findById(req.params.id);
    if (!comment) return res.status(404).json({ error: 'Comment not found.' });

    const project = await Project.findById(comment.projectId);
    if (!project || !isUserInProject(project, req.user._id)) {
      return res.status(403).json({ error: 'Access denied.' });
    }

    const isAuthor = comment.userId.toString() === req.user._id.toString();
    const isOwner = project.owner.toString() === req.user._id.toString();
    if (!isAuthor && !isOwner) {
      return res.status(403).json({ error: 'You can only delete your own comments.' });
    }

    const taskId = comment.taskId.toString();
    const commentId = comment._id.toString();
    await Comment.deleteOne({ _id: comment._id });

    const io = req.app.get('io');
    if (io) {
      io.to(`project:${project._id.toString()}`).emit('comment:deleted', {
        taskId,
        commentId,
      });
    }

    res.json({ message: 'Comment deleted.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
