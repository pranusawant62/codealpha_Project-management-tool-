const express = require('express');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Project = require('../models/Project');
const { requireAuth } = require('../middleware/auth');
const { sanitizeText, validateEmail, validatePasswordStrength } = require('../utils/sanitize');
const { createAndEmitNotification, logActivity } = require('../utils/notifications');

const router = express.Router();

function signToken(userId, rememberMe = false) {
  return jwt.sign({ userId: userId.toString() }, process.env.JWT_SECRET, {
    expiresIn: rememberMe ? '30d' : '7d',
  });
}

function setAuthCookie(res, token, rememberMe = false) {
  res.cookie('teamflow_token', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: (rememberMe ? 30 : 7) * 24 * 60 * 60 * 1000,
  });
}

router.post('/signup', async (req, res, next) => {
  try {
    const name = sanitizeText(req.body.name, 80);
    const email = sanitizeText(req.body.email, 160).toLowerCase();
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const confirmPassword = typeof req.body.confirmPassword === 'string' ? req.body.confirmPassword : '';

    if (!name || name.length < 2) {
      return res.status(400).json({ error: 'Please enter your full name (at least 2 characters).' });
    }
    if (!validateEmail(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    const pwdError = validatePasswordStrength(password);
    if (pwdError) {
      return res.status(400).json({ error: pwdError });
    }
    if (confirmPassword && password !== confirmPassword) {
      return res.status(400).json({ error: 'Passwords do not match.' });
    }

    const existing = await User.findOne({ email });
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const user = await User.create({ name, email, password });

    // Auto-join any projects that had a pending invite for this email
    const invitedProjects = await Project.find({ pendingInvites: email });
    const io = req.app.get('io');
    for (const proj of invitedProjects) {
      const alreadyMember = proj.members.some((m) => m.user.toString() === user._id.toString());
      if (!alreadyMember) {
        proj.members.push({ user: user._id, role: 'member' });
      }
      proj.pendingInvites = proj.pendingInvites.filter((e) => e !== email);
      await proj.save();

      await createAndEmitNotification(io, {
        userId: user._id,
        actorId: proj.owner,
        type: 'project_invite',
        message: `You were added to project "${proj.name}"`,
        relatedProject: proj._id,
      });
      await logActivity(io, {
        projectId: proj._id,
        userId: user._id,
        action: 'joined the project',
        targetTitle: proj.name,
      });
    }

    const token = signToken(user._id, true);
    setAuthCookie(res, token, true);

    res.status(201).json({
      message: 'Account created successfully.',
      token,
      user: user.toPublicJSON(),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const email = sanitizeText(req.body.email, 160).toLowerCase();
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const rememberMe = Boolean(req.body.rememberMe);

    if (!validateEmail(email) || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const user = await User.findOne({ email }).select('+password');
    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const token = signToken(user._id, rememberMe);
    setAuthCookie(res, token, rememberMe);

    res.json({
      message: 'Logged in successfully.',
      token,
      user: user.toPublicJSON(),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', (req, res) => {
  res.clearCookie('teamflow_token', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
  });
  res.json({ message: 'Logged out successfully.' });
});

router.post('/forgot-password', async (req, res, next) => {
  try {
    const email = sanitizeText(req.body.email, 160).toLowerCase();
    if (!validateEmail(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    // Always return non-enumerating success message in production-grade auth UX
    res.json({
      message: 'If an account matches that email, password reset instructions have been prepared.',
    });
  } catch (err) {
    next(err);
  }
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user.toPublicJSON() });
});

router.put('/profile', requireAuth, async (req, res, next) => {
  try {
    const name = sanitizeText(req.body.name, 80);
    const jobTitle = sanitizeText(req.body.jobTitle, 60);
    const avatarColor = sanitizeText(req.body.avatarColor, 16);
    const themePreference = req.body.themePreference;

    if (name) {
      if (name.length < 2) {
        return res.status(400).json({ error: 'Name must be at least 2 characters.' });
      }
      req.user.name = name;
    }
    if (typeof req.body.jobTitle === 'string') {
      req.user.jobTitle = jobTitle || 'Team Member';
    }
    if (avatarColor && /^#[0-9A-Fa-f]{6}$/.test(avatarColor)) {
      req.user.avatarColor = avatarColor;
    }
    if (themePreference === 'light' || themePreference === 'dark') {
      req.user.themePreference = themePreference;
    }

    await req.user.save();
    res.json({
      message: 'Profile updated successfully.',
      user: req.user.toPublicJSON(),
    });
  } catch (err) {
    next(err);
  }
});

router.put('/password', requireAuth, async (req, res, next) => {
  try {
    const currentPassword = typeof req.body.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body.newPassword === 'string' ? req.body.newPassword : '';

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Current password and new password are required.' });
    }

    const pwdError = validatePasswordStrength(newPassword);
    if (pwdError) {
      return res.status(400).json({ error: pwdError });
    }

    const userWithPass = await User.findById(req.user._id).select('+password');
    const matches = await userWithPass.comparePassword(currentPassword);
    if (!matches) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }

    userWithPass.password = newPassword;
    await userWithPass.save();

    res.json({ message: 'Password updated successfully.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
