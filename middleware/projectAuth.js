const Project = require('../models/Project');
const { isValidObjectId } = require('../utils/sanitize');

function getUserProjectRole(project, userId) {
  const uid = userId.toString();
  if (project.owner.toString() === uid) return 'owner';
  const entry = project.members.find((m) => m.user && m.user.toString() === uid);
  return entry ? entry.role || 'member' : null;
}

function isUserInProject(project, userId) {
  return Boolean(getUserProjectRole(project, userId));
}

async function requireProjectAccess(req, res, next) {
  try {
    const projectId = req.params.projectId || req.params.id || req.body.projectId;
    if (!isValidObjectId(projectId)) {
      return res.status(400).json({ error: 'Invalid project identifier.' });
    }
    const project = await Project.findById(projectId);
    if (!project) {
      return res.status(404).json({ error: 'Project not found.' });
    }
    const role = getUserProjectRole(project, req.user._id);
    if (!role) {
      return res.status(403).json({ error: 'You do not have permission to access this project.' });
    }
    req.project = project;
    req.projectRole = role;
    req.isProjectOwner = role === 'owner';
    req.isProjectAdmin = role === 'owner' || role === 'admin';
    req.canWriteProject = role !== 'viewer';
    next();
  } catch (err) {
    next(err);
  }
}

function requireProjectWrite(req, res, next) {
  if (!req.canWriteProject) {
    return res.status(403).json({ error: 'Viewers have read-only access to this project.' });
  }
  next();
}

function requireProjectAdmin(req, res, next) {
  if (!req.isProjectAdmin) {
    return res.status(403).json({ error: 'Only project owners or admins can perform this action.' });
  }
  next();
}

module.exports = {
  getUserProjectRole,
  isUserInProject,
  requireProjectAccess,
  requireProjectWrite,
  requireProjectAdmin,
};
