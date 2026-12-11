const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const Task = require('../models/Task');
const Project = require('../models/Project');
const Comment = require('../models/Comment');
const { requireAuth } = require('../middleware/auth');
const { isUserInProject, getUserProjectRole } = require('../middleware/projectAuth');
const { sanitizeText, isValidObjectId } = require('../utils/sanitize');
const { createAndEmitNotification, logActivity } = require('../utils/notifications');

const router = express.Router();

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').slice(0, 12).replace(/[^a-zA-Z0-9.]/g, '');
    cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
});

router.use(requireAuth);

const VALID_STATUSES = ['backlog', 'todo', 'in_progress', 'done'];
const VALID_PRIORITIES = ['low', 'medium', 'high', 'urgent'];

function buildDueDateFilter(dueFilter) {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const endOfToday = new Date(startOfToday);
  endOfToday.setDate(endOfToday.getDate() + 1);
  const endOfWeek = new Date(startOfToday);
  endOfWeek.setDate(endOfWeek.getDate() + 7);

  if (dueFilter === 'overdue') return { $lt: startOfToday, $ne: null };
  if (dueFilter === 'today') return { $gte: startOfToday, $lt: endOfToday };
  if (dueFilter === 'week') return { $gte: startOfToday, $lt: endOfWeek };
  if (dueFilter === 'none') return null;
  return undefined;
}

// GET /api/tasks/my - Tasks across all projects user belongs to (with filters & sort)
router.get('/my', async (req, res, next) => {
  try {
    const projQuery = {
      $or: [{ owner: req.user._id }, { 'members.user': req.user._id }],
    };
    if (req.query.workspaceId && isValidObjectId(req.query.workspaceId)) {
      projQuery.workspaceId = req.query.workspaceId;
    }
    const projects = await Project.find(projQuery).select('_id');
    const projectIds = projects.map((p) => p._id);

    const query = { projectId: { $in: projectIds } };
    if (req.query.scope === 'assigned') {
      query.assignedTo = req.user._id;
    } else if (req.query.assignedTo && isValidObjectId(req.query.assignedTo)) {
      query.assignedTo = req.query.assignedTo;
    }

    if (req.query.status && VALID_STATUSES.includes(req.query.status)) {
      query.status = req.query.status;
    }
    if (req.query.priority && VALID_PRIORITIES.includes(req.query.priority)) {
      query.priority = req.query.priority;
    }
    if (req.query.projectId && isValidObjectId(req.query.projectId)) {
      const allowed = projectIds.some((id) => id.toString() === req.query.projectId);
      if (!allowed) return res.status(403).json({ error: 'Access denied to that project.' });
      query.projectId = req.query.projectId;
    }
    const dueCond = buildDueDateFilter(req.query.due);
    if (dueCond !== undefined) {
      query.dueDate = dueCond;
    }

    const search = sanitizeText(req.query.search || '', 120);
    if (search) {
      query.$or = [
        { title: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } },
        { labels: { $regex: search, $options: 'i' } },
      ];
    }

    const sortDir = req.query.sort === 'due_desc' ? -1 : 1;
    const sortObj =
      req.query.sort === 'due_asc' || req.query.sort === 'due_desc'
        ? { dueDate: sortDir, updatedAt: -1 }
        : { updatedAt: -1 };

    const tasks = await Task.find(query)
      .populate('projectId', 'name color')
      .populate('assignedTo', 'name email avatar avatarColor jobTitle')
      .populate('createdBy', 'name email avatar avatarColor')
      .populate('dependencies', 'title status priority')
      .sort(sortObj);

    res.json({ tasks });
  } catch (err) {
    next(err);
  }
});

// GET /api/tasks/project/:projectId - Tasks for a specific project with filters/sort
router.get('/project/:projectId', async (req, res, next) => {
  try {
    const { projectId } = req.params;
    if (!isValidObjectId(projectId)) {
      return res.status(400).json({ error: 'Invalid project ID.' });
    }
    const project = await Project.findById(projectId);
    if (!project) return res.status(404).json({ error: 'Project not found.' });
    const role = getUserProjectRole(project, req.user._id);
    if (!role) {
      return res.status(403).json({ error: 'You do not have access to this project.' });
    }
    if (role === 'viewer') {
      return res.status(403).json({ error: 'Viewers have read-only access to this project.' });
    }

    const query = { projectId: project._id };
    if (req.query.status && VALID_STATUSES.includes(req.query.status)) {
      query.status = req.query.status;
    }
    if (req.query.priority && VALID_PRIORITIES.includes(req.query.priority)) {
      query.priority = req.query.priority;
    }
    if (req.query.assignedTo === 'unassigned') {
      query.assignedTo = null;
    } else if (req.query.assignedTo && isValidObjectId(req.query.assignedTo)) {
      query.assignedTo = req.query.assignedTo;
    }
    const dueCond = buildDueDateFilter(req.query.due);
    if (dueCond !== undefined) {
      query.dueDate = dueCond;
    }

    const search = sanitizeText(req.query.search || '', 120);
    if (search) {
      query.$or = [
        { title: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } },
        { labels: { $regex: search, $options: 'i' } },
      ];
    }

    let sortObj = { order: 1, createdAt: 1 };
    if (req.query.sort === 'due_asc') sortObj = { dueDate: 1, order: 1 };
    if (req.query.sort === 'due_desc') sortObj = { dueDate: -1, order: 1 };

    const tasks = await Task.find(query)
      .populate('assignedTo', 'name email avatar avatarColor jobTitle')
      .populate('createdBy', 'name email avatar avatarColor')
      .populate('dependencies', 'title status priority')
      .sort(sortObj);

    res.json({ tasks });
  } catch (err) {
    next(err);
  }
});

// POST /api/tasks - Create task
router.post('/', async (req, res, next) => {
  try {
    const projectId = req.body.projectId;
    if (!isValidObjectId(projectId)) {
      return res.status(400).json({ error: 'Valid projectId is required.' });
    }
    const project = await Project.findById(projectId);
    if (!project) return res.status(404).json({ error: 'Project not found.' });
    const role = getUserProjectRole(project, req.user._id);
    if (!role) {
      return res.status(403).json({ error: 'You do not have access to this project.' });
    }
    if (role === 'viewer') {
      return res.status(403).json({ error: 'Viewers have read-only access to this project.' });
    }

    const title = sanitizeText(req.body.title, 160);
    if (!title) {
      return res.status(400).json({ error: 'Task title is required.' });
    }

    const description = sanitizeText(req.body.description || '', 3000);
    const status = VALID_STATUSES.includes(req.body.status) ? req.body.status : 'todo';
    const priority = VALID_PRIORITIES.includes(req.body.priority) ? req.body.priority : 'medium';

    let assignedTo = null;
    if (req.body.assignedTo && isValidObjectId(req.body.assignedTo)) {
      if (!isUserInProject(project, req.body.assignedTo)) {
        return res.status(400).json({ error: 'Assigned user must be a member of this project.' });
      }
      assignedTo = req.body.assignedTo;
    }

    let dueDate = null;
    if (req.body.dueDate) {
      const parsed = new Date(req.body.dueDate);
      if (Number.isNaN(parsed.getTime())) {
        return res.status(400).json({ error: 'Invalid due date.' });
      }
      dueDate = parsed;
    }

    const labels = Array.isArray(req.body.labels)
      ? req.body.labels.map((l) => sanitizeText(String(l), 28)).filter(Boolean).slice(0, 6)
      : [];

    const subtasks = Array.isArray(req.body.subtasks)
      ? req.body.subtasks
          .map((s) => ({
            title: sanitizeText(s?.title || String(s || ''), 200),
            completed: Boolean(s?.completed),
          }))
          .filter((s) => s.title)
          .slice(0, 20)
      : [];

    const dependencies = Array.isArray(req.body.dependencies)
      ? req.body.dependencies.filter((id) => isValidObjectId(id)).slice(0, 10)
      : [];

    const maxOrderTask = await Task.findOne({ projectId: project._id, status }).sort({ order: -1 });
    const order = maxOrderTask ? maxOrderTask.order + 1 : 0;

    const task = await Task.create({
      title,
      description,
      projectId: project._id,
      assignedTo,
      createdBy: req.user._id,
      status,
      priority,
      dueDate,
      labels,
      subtasks,
      dependencies,
      order,
    });

    project.updatedAt = new Date();
    await project.save();

    const populated = await Task.findById(task._id)
      .populate('assignedTo', 'name email avatar avatarColor jobTitle')
      .populate('createdBy', 'name email avatar avatarColor')
      .populate('dependencies', 'title status priority');

    const io = req.app.get('io');
    if (io) {
      io.to(`project:${project._id.toString()}`).emit('task:created', populated);
    }

    await logActivity(io, {
      projectId: project._id,
      userId: req.user._id,
      action: 'created task',
      targetTitle: task.title,
    });

    if (assignedTo) {
      await createAndEmitNotification(io, {
        userId: assignedTo,
        actorId: req.user._id,
        type: 'task_assigned',
        message: `${req.user.name} assigned you to "${task.title}" in ${project.name}`,
        relatedProject: project._id,
        relatedTask: task._id,
      });
    }

    res.status(201).json({ task: populated, message: 'Task created successfully.' });
  } catch (err) {
    next(err);
  }
});

// GET /api/tasks/:id - Get task details + comments
router.get('/:id', async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid task ID.' });
    }
    const task = await Task.findById(req.params.id)
      .populate('projectId', 'name color owner members')
      .populate('assignedTo', 'name email avatar avatarColor jobTitle')
      .populate('createdBy', 'name email avatar avatarColor')
      .populate('dependencies', 'title status priority')
      .populate('attachments.uploadedBy', 'name');

    if (!task || !task.projectId) {
      return res.status(404).json({ error: 'Task not found.' });
    }
    if (!isUserInProject(task.projectId, req.user._id)) {
      return res.status(403).json({ error: 'You do not have permission to view this task.' });
    }

    const comments = await Comment.find({ taskId: task._id })
      .populate('userId', 'name email avatar avatarColor jobTitle')
      .sort({ createdAt: 1 });

    res.json({ task, comments });
  } catch (err) {
    next(err);
  }
});

// PUT /api/tasks/:id - Edit task fields
router.put('/:id', async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid task ID.' });
    }
    const task = await Task.findById(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found.' });

    const project = await Project.findById(task.projectId);
    const role = project ? getUserProjectRole(project, req.user._id) : null;
    if (!project || !role) {
      return res.status(403).json({ error: 'You do not have permission to modify this task.' });
    }
    if (role === 'viewer') {
      return res.status(403).json({ error: 'Viewers have read-only access to tasks.' });
    }

    const prevAssignee = task.assignedTo ? task.assignedTo.toString() : null;
    const prevStatus = task.status;

    if (req.body.title !== undefined) {
      const title = sanitizeText(req.body.title, 160);
      if (!title) return res.status(400).json({ error: 'Task title cannot be empty.' });
      task.title = title;
    }
    if (req.body.description !== undefined) {
      task.description = sanitizeText(req.body.description, 3000);
    }
    if (req.body.status !== undefined && VALID_STATUSES.includes(req.body.status)) {
      task.status = req.body.status;
    }
    if (req.body.priority !== undefined && VALID_PRIORITIES.includes(req.body.priority)) {
      task.priority = req.body.priority;
    }
    if (req.body.assignedTo !== undefined) {
      if (!req.body.assignedTo) {
        task.assignedTo = null;
      } else if (isValidObjectId(req.body.assignedTo)) {
        if (!isUserInProject(project, req.body.assignedTo)) {
          return res.status(400).json({ error: 'Assignee must be a project member.' });
        }
        task.assignedTo = req.body.assignedTo;
      } else {
        return res.status(400).json({ error: 'Invalid assignee ID.' });
      }
    }
    if (req.body.dueDate !== undefined) {
      if (!req.body.dueDate) {
        task.dueDate = null;
      } else {
        const d = new Date(req.body.dueDate);
        if (Number.isNaN(d.getTime())) {
          return res.status(400).json({ error: 'Invalid due date.' });
        }
        task.dueDate = d;
      }
    }
    if (Array.isArray(req.body.labels)) {
      task.labels = req.body.labels.map((l) => sanitizeText(String(l), 28)).filter(Boolean).slice(0, 6);
    }
    if (Array.isArray(req.body.subtasks)) {
      task.subtasks = req.body.subtasks
        .map((s) => ({
          ...(s._id && isValidObjectId(String(s._id)) ? { _id: s._id } : {}),
          title: sanitizeText(s?.title || '', 200),
          completed: Boolean(s?.completed),
        }))
        .filter((s) => s.title)
        .slice(0, 25);
    }
    if (Array.isArray(req.body.dependencies)) {
      const validDeps = [];
      for (const depId of req.body.dependencies) {
        if (isValidObjectId(depId) && depId !== task._id.toString()) {
          validDeps.push(depId);
        }
      }
      task.dependencies = validDeps.slice(0, 10);
    }

    await task.save();
    project.updatedAt = new Date();
    await project.save();

    const populated = await Task.findById(task._id)
      .populate('assignedTo', 'name email avatar avatarColor jobTitle')
      .populate('createdBy', 'name email avatar avatarColor')
      .populate('dependencies', 'title status priority');

    const io = req.app.get('io');
    if (io) {
      io.to(`project:${project._id.toString()}`).emit('task:updated', populated);
    }

    await logActivity(io, {
      projectId: project._id,
      userId: req.user._id,
      action: prevStatus !== task.status ? `moved task to ${task.status.replace('_', ' ')}` : 'updated task',
      targetTitle: task.title,
    });

    const newAssignee = task.assignedTo ? task.assignedTo._id.toString() : null;
    if (newAssignee && newAssignee !== prevAssignee) {
      await createAndEmitNotification(io, {
        userId: newAssignee,
        actorId: req.user._id,
        type: 'task_assigned',
        message: `${req.user.name} assigned you to "${task.title}" in ${project.name}`,
        relatedProject: project._id,
        relatedTask: task._id,
      });
    } else if (task.assignedTo) {
      await createAndEmitNotification(io, {
        userId: task.assignedTo._id,
        actorId: req.user._id,
        type: 'task_updated',
        message: `${req.user.name} updated "${task.title}"`,
        relatedProject: project._id,
        relatedTask: task._id,
      });
    }

    res.json({ task: populated, message: 'Task updated successfully.' });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/tasks/:id/move - Drag-and-drop column move & reorder persistence
router.patch('/:id/move', async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid task ID.' });
    }
    const task = await Task.findById(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found.' });

    const project = await Project.findById(task.projectId);
    const role = project ? getUserProjectRole(project, req.user._id) : null;
    if (!project || !role) {
      return res.status(403).json({ error: 'You do not have permission to move this task.' });
    }
    if (role === 'viewer') {
      return res.status(403).json({ error: 'Viewers cannot move tasks.' });
    }

    const newStatus = req.body.status;
    const newOrder = typeof req.body.order === 'number' ? req.body.order : 0;
    const orderedIds = Array.isArray(req.body.orderedIds) ? req.body.orderedIds : null;

    if (!VALID_STATUSES.includes(newStatus)) {
      return res.status(400).json({ error: 'Invalid target column status.' });
    }

    const prevStatus = task.status;
    task.status = newStatus;
    task.order = newOrder;
    await task.save();

    // Update ordering of sibling cards in target column if provided
    if (orderedIds && orderedIds.length) {
      const bulkOps = orderedIds
        .filter((id) => isValidObjectId(id))
        .map((id, idx) => ({
          updateOne: {
            filter: { _id: id, projectId: project._id },
            update: { $set: { order: idx, ...(id === task._id.toString() ? { status: newStatus } : {}) } },
          },
        }));
      if (bulkOps.length) {
        await Task.bulkWrite(bulkOps);
      }
    }

    project.updatedAt = new Date();
    await project.save();

    const populated = await Task.findById(task._id)
      .populate('assignedTo', 'name email avatar avatarColor jobTitle')
      .populate('createdBy', 'name email avatar avatarColor');

    const io = req.app.get('io');
    if (io) {
      io.to(`project:${project._id.toString()}`).emit('task:moved', {
        task: populated,
        fromStatus: prevStatus,
        toStatus: newStatus,
        orderedIds,
      });
    }

    if (prevStatus !== newStatus) {
      await logActivity(io, {
        projectId: project._id,
        userId: req.user._id,
        action: `moved task to ${newStatus.replace('_', ' ')}`,
        targetTitle: task.title,
      });

      if (task.assignedTo) {
        await createAndEmitNotification(io, {
          userId: task.assignedTo._id,
          actorId: req.user._id,
          type: 'task_updated',
          message: `${req.user.name} moved "${task.title}" to ${newStatus.replace('_', ' ').toUpperCase()}`,
          relatedProject: project._id,
          relatedTask: task._id,
        });
      }
    }

    res.json({ task: populated });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/tasks/:id - Delete task
router.delete('/:id', async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid task ID.' });
    }
    const task = await Task.findById(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found.' });

    const project = await Project.findById(task.projectId);
    const role = project ? getUserProjectRole(project, req.user._id) : null;
    if (!project || !role) {
      return res.status(403).json({ error: 'You do not have permission to delete this task.' });
    }
    if (role === 'viewer') {
      return res.status(403).json({ error: 'Viewers cannot delete tasks.' });
    }

    const taskId = task._id.toString();
    const projectId = project._id.toString();
    const taskTitle = task.title;

    await Comment.deleteMany({ taskId: task._id });
    await Task.deleteOne({ _id: task._id });

    project.updatedAt = new Date();
    await project.save();

    const io = req.app.get('io');
    if (io) {
      io.to(`project:${projectId}`).emit('task:deleted', { taskId, projectId });
    }
    await logActivity(io, {
      projectId: project._id,
      userId: req.user._id,
      action: 'deleted task',
      targetTitle: taskTitle,
    });

    res.json({ message: 'Task deleted successfully.' });
  } catch (err) {
    next(err);
  }
});

// POST /api/tasks/:id/attachments - Upload file attachment to task
router.post('/:id/attachments', upload.single('file'), async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: 'Invalid task ID.' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'Please select a file to upload (max 5 MB).' });
    }
    const task = await Task.findById(req.params.id);
    if (!task) {
      fs.unlink(req.file.path, () => {});
      return res.status(404).json({ error: 'Task not found.' });
    }
    const project = await Project.findById(task.projectId);
    const role = project ? getUserProjectRole(project, req.user._id) : null;
    if (!project || !role || role === 'viewer') {
      fs.unlink(req.file.path, () => {});
      return res.status(403).json({ error: 'You do not have permission to attach files here.' });
    }

    task.attachments.push({
      filename: req.file.filename,
      originalName: sanitizeText(req.file.originalname || 'file', 255),
      mimeType: req.file.mimetype || 'application/octet-stream',
      size: req.file.size,
      uploadedBy: req.user._id,
    });
    await task.save();

    const io = req.app.get('io');
    await logActivity(io, {
      projectId: project._id,
      userId: req.user._id,
      action: 'attached file to',
      targetTitle: task.title,
    });

    const populated = await Task.findById(task._id)
      .populate('assignedTo', 'name email avatar avatarColor jobTitle')
      .populate('createdBy', 'name email avatar avatarColor')
      .populate('dependencies', 'title status priority')
      .populate('attachments.uploadedBy', 'name');

    if (io) {
      io.to(`project:${project._id.toString()}`).emit('task:updated', populated);
    }

    res.status(201).json({ task: populated, message: 'File attached.' });
  } catch (err) {
    next(err);
  }
});

// GET /api/tasks/:id/attachments/:attachmentId - Download attachment (auth protected)
router.get('/:id/attachments/:attachmentId', async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id) || !isValidObjectId(req.params.attachmentId)) {
      return res.status(400).json({ error: 'Invalid identifier.' });
    }
    const task = await Task.findById(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found.' });

    const project = await Project.findById(task.projectId);
    if (!project || !isUserInProject(project, req.user._id)) {
      return res.status(403).json({ error: 'Access denied.' });
    }

    const attachment = task.attachments.id(req.params.attachmentId);
    if (!attachment) return res.status(404).json({ error: 'Attachment not found.' });

    const filePath = path.join(UPLOAD_DIR, path.basename(attachment.filename));
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'File no longer exists on server.' });
    }

    res.download(filePath, attachment.originalName);
  } catch (err) {
    next(err);
  }
});

// DELETE /api/tasks/:id/attachments/:attachmentId - Remove attachment
router.delete('/:id/attachments/:attachmentId', async (req, res, next) => {
  try {
    if (!isValidObjectId(req.params.id) || !isValidObjectId(req.params.attachmentId)) {
      return res.status(400).json({ error: 'Invalid identifier.' });
    }
    const task = await Task.findById(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found.' });

    const project = await Project.findById(task.projectId);
    const role = project ? getUserProjectRole(project, req.user._id) : null;
    if (!project || !role || role === 'viewer') {
      return res.status(403).json({ error: 'You do not have permission to delete attachments.' });
    }

    const attachment = task.attachments.id(req.params.attachmentId);
    if (!attachment) return res.status(404).json({ error: 'Attachment not found.' });

    const filePath = path.join(UPLOAD_DIR, path.basename(attachment.filename));
    fs.unlink(filePath, () => {});
    attachment.deleteOne();
    await task.save();

    const populated = await Task.findById(task._id)
      .populate('assignedTo', 'name email avatar avatarColor jobTitle')
      .populate('createdBy', 'name email avatar avatarColor')
      .populate('dependencies', 'title status priority')
      .populate('attachments.uploadedBy', 'name');

    const io = req.app.get('io');
    if (io) {
      io.to(`project:${project._id.toString()}`).emit('task:updated', populated);
    }

    res.json({ task: populated, message: 'Attachment removed.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
