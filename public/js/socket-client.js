import { getToken } from './api.js';

let socket = null;

export function initSocket(handlers = {}) {
  if (typeof window.io !== 'function') return null;
  if (socket) {
    socket.disconnect();
  }

  socket = window.io({
    auth: { token: getToken() },
    withCredentials: true,
  });

  socket.on('notification:new', (notification) => {
    handlers.onNotification?.(notification);
  });

  socket.on('task:created', (task) => {
    handlers.onTaskCreated?.(task);
  });

  socket.on('task:updated', (task) => {
    handlers.onTaskUpdated?.(task);
  });

  socket.on('task:moved', (payload) => {
    handlers.onTaskMoved?.(payload);
  });

  socket.on('task:deleted', (payload) => {
    handlers.onTaskDeleted?.(payload);
  });

  socket.on('comment:created', (payload) => {
    handlers.onCommentCreated?.(payload);
  });

  socket.on('comment:deleted', (payload) => {
    handlers.onCommentDeleted?.(payload);
  });

  socket.on('project:updated', (project) => {
    handlers.onProjectUpdated?.(project);
  });

  socket.on('project:deleted', (payload) => {
    handlers.onProjectDeleted?.(payload);
  });

  socket.on('activity:new', (activity) => {
    handlers.onActivity?.(activity);
  });

  socket.on('message:new', (msg) => {
    handlers.onMessage?.(msg);
  });

  return socket;
}

export function joinProjectRoom(projectId) {
  if (socket && projectId) {
    socket.emit('project:join', projectId);
  }
}

export function joinWorkspaceRoom(workspaceId) {
  if (socket && workspaceId) {
    socket.emit('workspace:join', workspaceId);
  }
}

export function disconnectSocket() {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}
