import { apiRequest, getToken, setAuthSession } from './api.js';
import { enhanceDialog, initFormValidation, setButtonLoading, closeDialogSmoothly } from './motion.js';

document.addEventListener('DOMContentLoaded', () => {
  if (window.lucide) {
    window.lucide.createIcons();
  }

  // Redirect already authenticated users to workspace
  if (getToken()) {
    apiRequest('/api/auth/me')
      .then(() => {
        window.location.replace('/app');
      })
      .catch(() => {});
  }

  initFormValidation(document);

  // Show/Hide Password toggles
  document.querySelectorAll('[data-toggle-password]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.togglePassword;
      const input = document.getElementById(targetId);
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.setAttribute('aria-pressed', String(show));
      btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      btn.innerHTML = `<i data-lucide="${show ? 'eye-off' : 'eye'}" style="width:18px;height:18px;"></i>`;
      if (window.lucide) window.lucide.createIcons({ nodes: [btn] });
    });
  });

  const alertBox = document.getElementById('auth-alert');
  function showAlert(msg, type = 'error') {
    if (!alertBox) return;
    alertBox.textContent = msg;
    alertBox.className = `form-alert is-visible is-${type}`;
  }

  // Login Form
  const loginForm = document.getElementById('login-form');
  if (loginForm) {
    const submitBtn = document.getElementById('login-submit');
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!loginForm.reportValidity()) return;

      const email = document.getElementById('email').value.trim();
      const password = document.getElementById('password').value;
      const rememberMe = document.getElementById('remember-me')?.checked ?? true;

      setButtonLoading(submitBtn, true, 'Signing in...');
      try {
        const res = await apiRequest('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password, rememberMe }),
        });
        setAuthSession(res.token, res.user, rememberMe);
        showAlert('Login successful! Redirecting to workspace...', 'success');
        window.location.href = '/app';
      } catch (err) {
        showAlert(err.message || 'Invalid email or password.', 'error');
        setButtonLoading(submitBtn, false);
      }
    });

    // Forgot password dialog
    const forgotBtn = document.getElementById('forgot-password-btn');
    const forgotDialog = document.getElementById('forgot-dialog');
    const forgotForm = document.getElementById('forgot-form');
    const forgotAlert = document.getElementById('forgot-alert');
    const forgotSubmit = document.getElementById('forgot-submit');

    if (forgotDialog) {
      enhanceDialog(forgotDialog);
      forgotBtn?.addEventListener('click', () => {
        if (forgotAlert) forgotAlert.className = 'form-alert';
        forgotForm?.reset();
        forgotDialog.showModal();
      });

      forgotForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!forgotForm.reportValidity()) return;
        const email = document.getElementById('forgot-email').value.trim();
        setButtonLoading(forgotSubmit, true, 'Sending...');
        try {
          const res = await apiRequest('/api/auth/forgot-password', {
            method: 'POST',
            body: JSON.stringify({ email }),
          });
          if (forgotAlert) {
            forgotAlert.textContent = res.message;
            forgotAlert.className = 'form-alert is-visible is-success';
          }
          setTimeout(() => closeDialogSmoothly(forgotDialog), 1800);
        } catch (err) {
          if (forgotAlert) {
            forgotAlert.textContent = err.message;
            forgotAlert.className = 'form-alert is-visible is-error';
          }
        } finally {
          setButtonLoading(forgotSubmit, false);
        }
      });
    }
  }

  // Signup Form
  const signupForm = document.getElementById('signup-form');
  if (signupForm) {
    const newPassword = document.getElementById('new-password');
    const confirmPassword = document.getElementById('confirm-password');
    const submitBtn = document.getElementById('signup-submit');
    const rulesList = document.getElementById('password-rules');

    function updatePasswordRules(val) {
      if (!rulesList) return;
      const checks = {
        length: val.length >= 8,
        upper: /[A-Z]/.test(val),
        lower: /[a-z]/.test(val),
        number: /\d/.test(val),
      };
      Object.entries(checks).forEach(([key, met]) => {
        const li = rulesList.querySelector(`[data-rule="${key}"]`);
        if (li) li.classList.toggle('is-met', met);
      });
    }

    function syncConfirmMatch() {
      if (!confirmPassword || !newPassword) return;
      if (confirmPassword.value && confirmPassword.value !== newPassword.value) {
        confirmPassword.setCustomValidity('Passwords do not match.');
      } else {
        confirmPassword.setCustomValidity('');
      }
    }

    newPassword?.addEventListener('input', () => {
      updatePasswordRules(newPassword.value);
      syncConfirmMatch();
    });

    confirmPassword?.addEventListener('input', syncConfirmMatch);

    signupForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      syncConfirmMatch();
      if (!signupForm.reportValidity()) return;

      const name = document.getElementById('full-name').value.trim();
      const email = document.getElementById('email').value.trim();
      const password = newPassword.value;
      const confirm = confirmPassword.value;

      setButtonLoading(submitBtn, true, 'Creating account...');
      try {
        const res = await apiRequest('/api/auth/signup', {
          method: 'POST',
          body: JSON.stringify({ name, email, password, confirmPassword: confirm }),
        });
        setAuthSession(res.token, res.user, true);
        showAlert('Account created! Entering your workspace...', 'success');
        window.location.href = '/app';
      } catch (err) {
        showAlert(err.message || 'Unable to create account.', 'error');
        setButtonLoading(submitBtn, false);
      }
    });
  }
});
