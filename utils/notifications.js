const Notification = require('../models/Notification');
const Activity = require('../models/Activity');

async function createAndEmitNotification(io, payload) {
  const { userId, actorId, type, message, relatedProject = null, relatedTask = null } = payload;
  if (!userId) return null;
  if (actorId && userId.toString() === actorId.toString()) {
    return null;
  }

  const notification = await Notification.create({
    userId,
    actorId,
    type,
    message,
    relatedProject,
    relatedTask,
  });

  const populated = await Notification.findById(notification._id)
    .populate('actorId', 'name email avatar avatarColor')
    .populate('relatedProject', 'name color')
    .populate('relatedTask', 'title status');

  if (io) {
    io.to(`user:${userId.toString()}`).emit('notification:new', populated);
  }
  return populated;
}

async function logActivity(io, { projectId, userId, action, targetTitle = '', details = '' }) {
  const activity = await Activity.create({
    projectId,
    userId,
    action,
    targetTitle,
    details,
  });
  const populated = await Activity.findById(activity._id)
    .populate('userId', 'name avatar avatarColor')
    .populate('projectId', 'name color');

  if (io) {
    io.to(`project:${projectId.toString()}`).emit('activity:new', populated);
  }
  return populated;
}

module.exports = {
  createAndEmitNotification,
  logActivity,
};
