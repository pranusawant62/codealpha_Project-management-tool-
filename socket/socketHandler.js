const jwt = require('jsonwebtoken');
const Project = require('../models/Project');
const Workspace = require('../models/Workspace');
const { isUserInProject } = require('../middleware/projectAuth');
const { isValidObjectId } = require('../utils/sanitize');

function parseCookies(cookieHeader = '') {
  const cookies = {};
  cookieHeader.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx > -1) {
      const k = part.slice(0, idx).trim();
      const v = decodeURIComponent(part.slice(idx + 1).trim());
      cookies[k] = v;
    }
  });
  return cookies;
}

function setupSocket(io) {
  io.use((socket, next) => {
    try {
      const authToken = socket.handshake.auth?.token;
      const cookies = parseCookies(socket.handshake.headers?.cookie || '');
      const token = authToken || cookies.teamflow_token;
      if (!token) {
        return next(new Error('Authentication required'));
      }
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      socket.userId = decoded.userId;
      next();
    } catch (_err) {
      next(new Error('Invalid authentication token'));
    }
  });

  io.on('connection', async (socket) => {
    const userRoom = `user:${socket.userId}`;
    socket.join(userRoom);

    // Join all authorized project & workspace rooms automatically
    try {
      const [projects, workspaces] = await Promise.all([
        Project.find({
          $or: [{ owner: socket.userId }, { 'members.user': socket.userId }],
        }).select('_id'),
        Workspace.find({
          $or: [{ owner: socket.userId }, { 'members.user': socket.userId }],
        }).select('_id'),
      ]);
      for (const proj of projects) {
        socket.join(`project:${proj._id.toString()}`);
      }
      for (const ws of workspaces) {
        socket.join(`workspace:${ws._id.toString()}`);
      }
    } catch (err) {
      console.error('Socket room join error:', err.message);
    }

    socket.on('workspace:join', async (workspaceId) => {
      if (!isValidObjectId(workspaceId)) return;
      try {
        const ws = await Workspace.findById(workspaceId);
        const ok =
          ws &&
          (ws.owner.toString() === socket.userId ||
            ws.members.some((m) => m.user.toString() === socket.userId));
        if (ok) {
          socket.join(`workspace:${workspaceId}`);
        }
      } catch (err) {
        console.error('Socket workspace:join error:', err.message);
      }
    });

    socket.on('project:join', async (projectId) => {
      if (!isValidObjectId(projectId)) return;
      try {
        const project = await Project.findById(projectId);
        if (project && isUserInProject(project, socket.userId)) {
          socket.join(`project:${projectId}`);
        }
      } catch (err) {
        console.error('Socket project:join error:', err.message);
      }
    });

    socket.on('project:leave', (projectId) => {
      if (isValidObjectId(projectId)) {
        socket.leave(`project:${projectId}`);
      }
    });
  });
}

module.exports = setupSocket;
