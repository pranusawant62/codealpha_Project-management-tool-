import { apiRequest, getToken } from './api.js';
import {
  closeDialogSmoothly,
  enhanceDialog,
  escapeHtml,
  getInitials,
  setButtonLoading,
  showToast,
} from './motion.js';

const PROJECT_COLORS = [
  '#8B7CF6',
  '#6366F1',
  '#EC4899',
  '#14B8A6',
  '#F59E0B',
  '#3B82F6',
  '#10B981',
];

export function createModalsController({
  getState,
  onWorkspaceCreated,
  onProjectSaved,
  onTaskSaved,
  onTaskDeleted,
  onMembersUpdated,
}) {
  const workspaceDialog = document.getElementById('workspace-dialog');
  const projectDialog = document.getElementById('project-dialog');
  const taskDialog = document.getElementById('task-dialog');
  const detailDialog = document.getElementById('task-detail-dialog');
  const inviteDialog = document.getElementById('invite-dialog');
  const confirmDialog = document.getElementById('confirm-dialog');

  [workspaceDialog, projectDialog, taskDialog, detailDialog, inviteDialog, confirmDialog].forEach(
    enhanceDialog
  );

  let selectedProjectColor = PROJECT_COLORS[0];
  let selectedTemplateKey = '';
  let cachedTemplates = null;
  let activeDetailTask = null;
  let activeDetailTaskId = null;
  let confirmCallback = null;

  // --- 0. CREATE WORKSPACE MODAL ---
  function openWorkspaceModal() {
    const alertEl = document.getElementById('workspace-form-alert');
    if (alertEl) alertEl.className = 'form-alert';
    document.getElementById('workspace-form')?.reset();
    workspaceDialog?.showModal();
  }

  document.getElementById('workspace-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!e.currentTarget.reportValidity()) return;
    const btn = document.getElementById('workspace-submit-btn');
    const alertEl = document.getElementById('workspace-form-alert');

    setButtonLoading(btn, true, 'Creating...');
    try {
      const res = await apiRequest('/api/workspaces', {
        method: 'POST',
        body: JSON.stringify({
          name: document.getElementById('workspace-name-input').value.trim(),
          description: document.getElementById('workspace-desc-input').value.trim(),
        }),
      });
      await closeDialogSmoothly(workspaceDialog);
      showToast(res.message || 'Workspace created!', 'success');
      onWorkspaceCreated?.(res.workspace);
    } catch (err) {
      if (alertEl) {
        alertEl.textContent = err.message;
        alertEl.className = 'form-alert is-visible is-error';
      }
    } finally {
      setButtonLoading(btn, false);
    }
  });

  // --- 1. PROJECT CREATE / EDIT MODAL + TEMPLATES ---
  function renderProjectSwatches(activeColor) {
    selectedProjectColor = activeColor || PROJECT_COLORS[0];
    const container = document.getElementById('project-color-swatches');
    if (!container) return;
    container.innerHTML = '';
    PROJECT_COLORS.forEach((hex) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `color-swatch${
        hex.toLowerCase() === selectedProjectColor.toLowerCase() ? ' is-selected' : ''
      }`;
      btn.style.backgroundColor = hex;
      btn.setAttribute('aria-label', `Select color ${hex}`);
      btn.addEventListener('click', () => {
        selectedProjectColor = hex;
        container.querySelectorAll('.color-swatch').forEach((s) => s.classList.remove('is-selected'));
        btn.classList.add('is-selected');
      });
      container.appendChild(btn);
    });
  }

  async function renderTemplateCards(preselectFirst = false) {
    const container = document.getElementById('project-template-cards');
    if (!container) return;
    if (!cachedTemplates) {
      try {
        const res = await apiRequest('/api/projects/templates');
        cachedTemplates = res.templates || [];
      } catch {
        cachedTemplates = [];
      }
    }

    container.innerHTML = '';
    const blankBtn = document.createElement('button');
    blankBtn.type = 'button';
    blankBtn.className = `template-option${!selectedTemplateKey ? ' is-selected' : ''}`;
    blankBtn.innerHTML = `<strong style="font-size:13px;display:block;">Blank Project</strong><span style="font-size:11.5px;color:var(--tf-text-secondary);">Start with an empty board</span>`;
    blankBtn.addEventListener('click', () => {
      selectedTemplateKey = '';
      renderTemplateCards(false);
    });
    container.appendChild(blankBtn);

    if (preselectFirst && cachedTemplates.length && !selectedTemplateKey) {
      selectedTemplateKey = cachedTemplates[0].key;
      const firstTpl = cachedTemplates[0];
      document.getElementById('project-name-input').value = firstTpl.name;
      document.getElementById('project-desc-input').value = firstTpl.description;
      renderProjectSwatches(firstTpl.color);
    }

    cachedTemplates.forEach((tpl) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `template-option${selectedTemplateKey === tpl.key ? ' is-selected' : ''}`;
      btn.innerHTML = `
        <strong style="font-size:13px;display:block;">${escapeHtml(tpl.name)}</strong>
        <span style="font-size:11.5px;color:var(--tf-text-secondary);">${tpl.tasks?.length || 0} starter tasks</span>
      `;
      btn.addEventListener('click', () => {
        selectedTemplateKey = tpl.key;
        const nameInput = document.getElementById('project-name-input');
        const descInput = document.getElementById('project-desc-input');
        if (!nameInput.value.trim() || cachedTemplates.some((t) => t.name === nameInput.value.trim())) {
          nameInput.value = tpl.name;
        }
        descInput.value = tpl.description;
        renderProjectSwatches(tpl.color);
        renderTemplateCards(false);
      });
      container.appendChild(btn);
    });
  }

  async function openProjectModal(project = null, { useTemplate = false } = {}) {
    const titleEl = document.getElementById('project-dialog-title');
    const submitBtn = document.getElementById('project-submit-btn');
    const editIdEl = document.getElementById('project-edit-id');
    const nameEl = document.getElementById('project-name-input');
    const descEl = document.getElementById('project-desc-input');
    const deadlineEl = document.getElementById('project-deadline-input');
    const statusField = document.getElementById('project-status-field');
    const statusEl = document.getElementById('project-status-input');
    const invitesField = document.getElementById('project-invites-field');
    const invitesEl = document.getElementById('project-invites-input');
    const templateField = document.getElementById('project-template-field');
    const alertEl = document.getElementById('project-form-alert');

    if (alertEl) alertEl.className = 'form-alert';

    if (project) {
      titleEl.textContent = 'Edit Project';
      submitBtn.textContent = 'Save Changes';
      editIdEl.value = project._id;
      nameEl.value = project.name || '';
      descEl.value = project.description || '';
      deadlineEl.value = project.deadline ? new Date(project.deadline).toISOString().slice(0, 10) : '';
      statusField.style.display = 'flex';
      statusEl.value = project.status || 'active';
      invitesField.style.display = 'none';
      if (templateField) templateField.style.display = 'none';
      selectedTemplateKey = '';
      renderProjectSwatches(project.color || PROJECT_COLORS[0]);
    } else {
      titleEl.textContent = useTemplate ? 'Create Project From Template' : 'Create Project';
      submitBtn.textContent = 'Create Project';
      editIdEl.value = '';
      nameEl.value = '';
      descEl.value = '';
      deadlineEl.value = '';
      statusField.style.display = 'none';
      invitesField.style.display = 'flex';
      invitesEl.value = '';
      if (templateField) templateField.style.display = 'flex';
      selectedTemplateKey = '';
      renderProjectSwatches(PROJECT_COLORS[0]);
      await renderTemplateCards(useTemplate);
    }

    projectDialog.showModal();
  }

  document.getElementById('project-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!e.currentTarget.reportValidity()) return;

    const editId = document.getElementById('project-edit-id').value;
    const submitBtn = document.getElementById('project-submit-btn');
    const alertEl = document.getElementById('project-form-alert');
    const state = getState();

    const payload = {
      name: document.getElementById('project-name-input').value.trim(),
      description: document.getElementById('project-desc-input').value.trim(),
      color: selectedProjectColor,
      deadline: document.getElementById('project-deadline-input').value || null,
    };

    if (editId) {
      payload.status = document.getElementById('project-status-input').value;
    } else {
      if (state.activeWorkspace?._id) {
        payload.workspaceId = state.activeWorkspace._id;
      }
      if (selectedTemplateKey) {
        payload.templateKey = selectedTemplateKey;
      }
      const rawEmails = document.getElementById('project-invites-input').value;
      payload.memberEmails = rawEmails
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }

    setButtonLoading(submitBtn, true, editId ? 'Saving...' : 'Creating...');
    try {
      const res = editId
        ? await apiRequest(`/api/projects/${editId}`, { method: 'PUT', body: JSON.stringify(payload) })
        : await apiRequest('/api/projects', { method: 'POST', body: JSON.stringify(payload) });

      await closeDialogSmoothly(projectDialog);
      showToast(res.message || 'Project saved!', 'success');
      onProjectSaved?.(res.project, !editId);
    } catch (err) {
      if (alertEl) {
        alertEl.textContent = err.message;
        alertEl.className = 'form-alert is-visible is-error';
      }
    } finally {
      setButtonLoading(submitBtn, false);
    }
  });

  // --- 2. CREATE TASK MODAL ---
  function populateMemberOptions(selectEl, project, selectedId = '') {
    if (!selectEl) return;
    selectEl.innerHTML = '<option value="">Unassigned</option>';
    const members = project?.members || [];
    for (const m of members) {
      if (!m.user) continue;
      const opt = document.createElement('option');
      opt.value = m.user._id || m.user.id;
      opt.textContent = m.user.name;
      if (selectedId && opt.value === selectedId) opt.selected = true;
      selectEl.appendChild(opt);
    }
  }

  function openCreateTaskModal({ projectId = '', defaultStatus = 'todo', defaultDueDate = '' } = {}) {
    const state = getState();
    const projects = state.projects || [];
    if (!projects.length) {
      showToast('Create a project first before adding tasks.', 'info');
      openProjectModal();
      return;
    }

    const projectSelect = document.getElementById('task-project-select');
    const assigneeSelect = document.getElementById('task-assignee-input');
    const alertEl = document.getElementById('task-form-alert');
    if (alertEl) alertEl.className = 'form-alert';

    projectSelect.innerHTML = '';
    projects.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p._id;
      opt.textContent = p.name;
      projectSelect.appendChild(opt);
    });

    const chosenId = projectId || state.activeProject?._id || projects[0]._id;
    projectSelect.value = chosenId;

    const chosenProject = projects.find((p) => p._id === chosenId) || projects[0];
    populateMemberOptions(assigneeSelect, chosenProject);

    projectSelect.onchange = () => {
      const proj = getState().projects.find((p) => p._id === projectSelect.value);
      populateMemberOptions(assigneeSelect, proj);
    };

    document.getElementById('task-title-input').value = '';
    document.getElementById('task-desc-input').value = '';
    document.getElementById('task-status-input').value = defaultStatus;
    document.getElementById('task-priority-input').value = 'medium';
    document.getElementById('task-due-input').value = defaultDueDate || '';
    document.getElementById('task-labels-input').value = '';

    taskDialog.showModal();
  }

  document.getElementById('task-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!e.currentTarget.reportValidity()) return;

    const submitBtn = document.getElementById('task-submit-btn');
    const alertEl = document.getElementById('task-form-alert');

    const labels = document
      .getElementById('task-labels-input')
      .value.split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const payload = {
      projectId: document.getElementById('task-project-select').value,
      title: document.getElementById('task-title-input').value.trim(),
      description: document.getElementById('task-desc-input').value.trim(),
      status: document.getElementById('task-status-input').value,
      priority: document.getElementById('task-priority-input').value,
      assignedTo: document.getElementById('task-assignee-input').value || null,
      dueDate: document.getElementById('task-due-input').value || null,
      labels,
    };

    setButtonLoading(submitBtn, true, 'Creating...');
    try {
      const res = await apiRequest('/api/tasks', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      await closeDialogSmoothly(taskDialog);
      showToast('Task created!', 'success');
      onTaskSaved?.(res.task, true);
    } catch (err) {
      if (alertEl) {
        alertEl.textContent = err.message;
        alertEl.className = 'form-alert is-visible is-error';
      }
    } finally {
      setButtonLoading(submitBtn, false);
    }
  });

  // --- 3. TASK DETAIL MODAL: SUBTASKS, DEPENDENCIES, ATTACHMENTS, @MENTIONS ---
  function formatMentionText(text) {
    const escaped = escapeHtml(text);
    return escaped.replace(/(^|\s)(@[A-Za-z0-9._-]+)/g, '$1<span class="mention-highlight">$2</span>');
  }

  function renderSubtasks(task, isViewer) {
    const list = document.getElementById('detail-subtasks-list');
    const progressEl = document.getElementById('detail-subtask-progress');
    if (!list) return;
    const subtasks = task.subtasks || [];
    const done = subtasks.filter((s) => s.completed).length;
    if (progressEl) progressEl.textContent = `${done} / ${subtasks.length}`;

    list.innerHTML = '';
    if (!subtasks.length) {
      list.innerHTML =
        '<p style="font-size:12.5px;color:var(--tf-text-secondary);margin:0;">No checklist items yet.</p>';
      return;
    }

    subtasks.forEach((sub, idx) => {
      const row = document.createElement('div');
      row.className = `subtask-row${sub.completed ? ' is-done' : ''}`;
      row.innerHTML = `
        <label>
          <input type="checkbox" ${sub.completed ? 'checked' : ''} ${isViewer ? 'disabled' : ''}>
          <span>${escapeHtml(sub.title)}</span>
        </label>
        ${
          isViewer
            ? ''
            : `<button type="button" class="btn btn-ghost btn-icon btn-sm" aria-label="Remove subtask" style="width:26px;height:26px;color:var(--tf-text-muted);">
                 <i data-lucide="x" style="width:13px;height:13px;"></i>
               </button>`
        }
      `;

      row.querySelector('input[type="checkbox"]')?.addEventListener('change', async (e) => {
        sub.completed = e.target.checked;
        await persistSubtasks(task);
      });
      row.querySelector('button')?.addEventListener('click', async () => {
        task.subtasks.splice(idx, 1);
        await persistSubtasks(task);
      });
      list.appendChild(row);
    });
    if (window.lucide) window.lucide.createIcons({ nodes: Array.from(list.querySelectorAll('[data-lucide]')) });
  }

  async function persistSubtasks(task) {
    try {
      const res = await apiRequest(`/api/tasks/${task._id}`, {
        method: 'PUT',
        body: JSON.stringify({ subtasks: task.subtasks }),
      });
      activeDetailTask = res.task;
      renderSubtasks(res.task, false);
      onTaskSaved?.(res.task, false);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderDependencies(task, projectTasks, isViewer) {
    const list = document.getElementById('detail-dependencies-list');
    const select = document.getElementById('dependency-add-select');
    if (!list || !select) return;

    const deps = task.dependencies || [];
    const depIds = new Set(deps.map((d) => d._id || d));

    list.innerHTML = '';
    if (!deps.length) {
      list.innerHTML =
        '<p style="font-size:12.5px;color:var(--tf-text-secondary);margin:0;">No blocking dependencies.</p>';
    } else {
      deps.forEach((d) => {
        const depObj = typeof d === 'object' ? d : projectTasks.find((t) => t._id === d);
        if (!depObj) return;
        const isDone = depObj.status === 'done';
        const row = document.createElement('div');
        row.className = 'compact-row';
        row.style.padding = '7px 10px';
        row.innerHTML = `
          <div style="display:flex;align-items:center;gap:8px;min-width:0;">
            <span class="badge ${isDone ? 'badge-status-done' : 'badge-priority-urgent'}">${
          isDone ? 'Resolved' : 'Blocking'
        }</span>
            <span style="font-size:13px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(
              depObj.title
            )}</span>
          </div>
          ${
            isViewer
              ? ''
              : `<button type="button" class="btn btn-ghost btn-icon btn-sm" aria-label="Remove dependency" style="width:26px;height:26px;color:var(--tf-text-muted);">
                   <i data-lucide="x" style="width:13px;height:13px;"></i>
                 </button>`
          }
        `;
        row.querySelector('button')?.addEventListener('click', async () => {
          const nextDeps = Array.from(depIds).filter((id) => id !== depObj._id);
          try {
            const res = await apiRequest(`/api/tasks/${task._id}`, {
              method: 'PUT',
              body: JSON.stringify({ dependencies: nextDeps }),
            });
            activeDetailTask = res.task;
            renderDependencies(res.task, projectTasks, isViewer);
            onTaskSaved?.(res.task, false);
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
        list.appendChild(row);
      });
    }

    select.innerHTML = '<option value="">Link a blocking task...</option>';
    projectTasks
      .filter((t) => t._id !== task._id && !depIds.has(t._id))
      .forEach((t) => {
        const opt = document.createElement('option');
        opt.value = t._id;
        opt.textContent = `${t.title} (${t.status.replace('_', ' ')})`;
        select.appendChild(opt);
      });

    if (window.lucide) window.lucide.createIcons({ nodes: Array.from(list.querySelectorAll('[data-lucide]')) });
  }

  function renderAttachments(task, isViewer) {
    const list = document.getElementById('detail-attachments-list');
    if (!list) return;
    const files = task.attachments || [];
    list.innerHTML = '';

    if (!files.length) {
      list.innerHTML =
        '<p style="font-size:12.5px;color:var(--tf-text-secondary);margin:0;">No files attached.</p>';
      return;
    }

    files.forEach((f) => {
      const kb = Math.max(1, Math.round((f.size || 0) / 1024));
      const row = document.createElement('div');
      row.className = 'compact-row';
      row.style.padding = '7px 10px';
      row.innerHTML = `
        <div style="display:flex;align-items:center;gap:8px;min-width:0;">
          <i data-lucide="paperclip" style="width:14px;height:14px;color:var(--tf-primary);flex-shrink:0;"></i>
          <span style="font-size:13px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(
            f.originalName
          )}</span>
          <span style="font-size:11.5px;color:var(--tf-text-muted);">(${kb} KB)</span>
        </div>
        <div style="display:flex;align-items:center;gap:4px;">
          <button type="button" class="btn btn-ghost btn-sm" data-download-file="${escapeHtml(f._id)}">Download</button>
          ${
            isViewer
              ? ''
              : `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-delete-file="${escapeHtml(
                  f._id
                )}" aria-label="Remove attachment" style="color:var(--tf-danger);width:26px;height:26px;">
                   <i data-lucide="trash-2" style="width:13px;height:13px;"></i>
                 </button>`
          }
        </div>
      `;

      row.querySelector('[data-download-file]')?.addEventListener('click', async () => {
        try {
          const resp = await fetch(`/api/tasks/${task._id}/attachments/${f._id}`, {
            headers: { Authorization: `Bearer ${getToken()}` },
            credentials: 'same-origin',
          });
          if (!resp.ok) throw new Error('Download failed');
          const blob = await resp.blob();
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = f.originalName;
          a.click();
          URL.revokeObjectURL(url);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      row.querySelector('[data-delete-file]')?.addEventListener('click', async () => {
        try {
          const res = await apiRequest(`/api/tasks/${task._id}/attachments/${f._id}`, {
            method: 'DELETE',
          });
          activeDetailTask = res.task;
          renderAttachments(res.task, isViewer);
          onTaskSaved?.(res.task, false);
          showToast('Attachment removed.', 'info');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      list.appendChild(row);
    });

    if (window.lucide) window.lucide.createIcons({ nodes: Array.from(list.querySelectorAll('[data-lucide]')) });
  }

  function renderMentionChips(project) {
    const box = document.getElementById('mention-quick-chips');
    if (!box || !project) return;
    box.innerHTML = '';
    (project.members || []).slice(0, 5).forEach((m) => {
      if (!m.user) return;
      const firstName = (m.user.name || '').split(/\s+/)[0];
      if (!firstName) return;
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'btn btn-ghost btn-sm';
      chip.style.padding = '2px 7px';
      chip.style.fontSize = '11.5px';
      chip.textContent = `@${firstName}`;
      chip.addEventListener('click', () => {
        const input = document.getElementById('comment-message-input');
        input.value = `${input.value}${input.value && !input.value.endsWith(' ') ? ' ' : ''}@${firstName} `;
        input.focus();
      });
      box.appendChild(chip);
    });
  }

  function renderComments(comments, projectOwnerId) {
    const list = document.getElementById('detail-comments-list');
    if (!list) return;
    const currentUser = getState().user;
    if (!comments || !comments.length) {
      list.innerHTML =
        '<p style="font-size:13px;color:var(--tf-text-secondary);margin:6px 0;">No comments yet. Use @Name to mention a teammate.</p>';
      return;
    }

    list.innerHTML = '';
    comments.forEach((c) => {
      const author = c.userId || {};
      const canDelete =
        author._id === currentUser?.id ||
        author.id === currentUser?.id ||
        projectOwnerId === currentUser?.id;

      const item = document.createElement('div');
      item.className = 'comment-item';
      item.dataset.commentId = c._id;

      const timeStr = new Date(c.createdAt).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });

      item.innerHTML = `
        <span class="avatar avatar-sm" style="background:${escapeHtml(author.avatarColor || '#8B7CF6')};">${escapeHtml(
        getInitials(author.name || 'User')
      )}</span>
        <div class="comment-body">
          <div class="comment-head">
            <div>
              <span class="comment-author">${escapeHtml(author.name || 'Teammate')}</span>
              <span class="comment-time"> &middot; ${escapeHtml(timeStr)}</span>
            </div>
            ${
              canDelete
                ? `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-delete-comment="${escapeHtml(
                    c._id
                  )}" aria-label="Delete comment" style="width:26px;height:26px;color:var(--tf-text-muted);">
                     <i data-lucide="trash-2" style="width:13px;height:13px;"></i>
                   </button>`
                : ''
            }
          </div>
          <p class="comment-text">${formatMentionText(c.message)}</p>
        </div>
      `;

      item.querySelector('[data-delete-comment]')?.addEventListener('click', async () => {
        try {
          await apiRequest(`/api/comments/${c._id}`, { method: 'DELETE' });
          item.remove();
          if (!list.querySelector('.comment-item')) {
            renderComments([], projectOwnerId);
          }
          showToast('Comment deleted.', 'info');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      list.appendChild(item);
    });

    if (window.lucide) {
      window.lucide.createIcons({ nodes: Array.from(list.querySelectorAll('[data-lucide]')) });
    }
    list.scrollTop = list.scrollHeight;
  }

  function updateStatusPill(status) {
    const pill = document.getElementById('detail-status-pill');
    if (!pill) return;
    const labels = {
      backlog: 'BACKLOG',
      todo: 'TO DO',
      in_progress: 'IN PROGRESS',
      done: 'DONE',
    };
    pill.textContent = labels[status] || 'TO DO';
    pill.className = `badge badge-status-${status}`;
  }

  async function openTaskDetailModal(taskId) {
    activeDetailTaskId = taskId;
    try {
      const res = await apiRequest(`/api/tasks/${taskId}`);
      const { task, comments } = res;
      activeDetailTask = task;

      const projectRef = task.projectId;
      const projectId = projectRef._id || projectRef;
      const projRes = await apiRequest(`/api/projects/${projectId}`);
      const fullProject = projRes.project;
      const projectTasks = projRes.tasks || [];
      const isViewer = projRes.myRole === 'viewer';
      const projectOwnerId = fullProject?.owner?._id || fullProject?.owner;

      document.getElementById('detail-task-heading').textContent = task.title;
      document.getElementById('detail-title-input').value = task.title || '';
      document.getElementById('detail-desc-input').value = task.description || '';
      document.getElementById('detail-labels-input').value = (task.labels || []).join(', ');
      document.getElementById('detail-status-select').value = task.status;
      document.getElementById('detail-priority-select').value = task.priority;
      document.getElementById('detail-due-input').value = task.dueDate
        ? new Date(task.dueDate).toISOString().slice(0, 10)
        : '';

      updateStatusPill(task.status);
      populateMemberOptions(
        document.getElementById('detail-assignee-select'),
        fullProject,
        task.assignedTo?._id || task.assignedTo || ''
      );

      // RBAC read-only handling for Viewers
      [
        'detail-title-input',
        'detail-desc-input',
        'detail-labels-input',
        'detail-status-select',
        'detail-priority-select',
        'detail-assignee-select',
        'detail-due-input',
        'subtask-new-input',
        'dependency-add-select',
        'attachment-file-input',
        'comment-message-input',
      ].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.disabled = isViewer;
      });
      ['detail-save-btn', 'detail-delete-task-btn', 'dependency-add-btn', 'attachment-upload-btn', 'comment-submit-btn'].forEach(
        (id) => {
          const btn = document.getElementById(id);
          if (btn) btn.style.display = isViewer ? 'none' : '';
        }
      );

      document.getElementById('detail-created-at').textContent = new Date(task.createdAt).toLocaleDateString();
      document.getElementById('detail-created-by').textContent = task.createdBy?.name || 'Member';
      document.getElementById('comment-message-input').value = '';

      renderSubtasks(task, isViewer);
      renderDependencies(task, projectTasks, isViewer);
      renderAttachments(task, isViewer);
      renderMentionChips(fullProject);
      renderComments(comments, projectOwnerId);

      // Store projectTasks for dependency add handler
      detailDialog.dataset.projectId = projectId;
      detailDialog._projectTasks = projectTasks;

      if (!detailDialog.open) detailDialog.showModal();
    } catch (err) {
      showToast(err.message || 'Unable to load task details.', 'error');
    }
  }

  async function saveTaskDetailChanges(showSuccessToast = true) {
    if (!activeDetailTaskId) return;
    const saveBtn = document.getElementById('detail-save-btn');
    const payload = {
      title: document.getElementById('detail-title-input').value.trim(),
      description: document.getElementById('detail-desc-input').value.trim(),
      labels: document
        .getElementById('detail-labels-input')
        .value.split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      status: document.getElementById('detail-status-select').value,
      priority: document.getElementById('detail-priority-select').value,
      assignedTo: document.getElementById('detail-assignee-select').value || null,
      dueDate: document.getElementById('detail-due-input').value || null,
    };

    if (!payload.title) {
      showToast('Task title cannot be empty.', 'error');
      return;
    }

    if (showSuccessToast) setButtonLoading(saveBtn, true, 'Saving...');
    try {
      const res = await apiRequest(`/api/tasks/${activeDetailTaskId}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      activeDetailTask = res.task;
      document.getElementById('detail-task-heading').textContent = res.task.title;
      updateStatusPill(res.task.status);
      if (showSuccessToast) showToast('Task updated.', 'success');
      onTaskSaved?.(res.task, false);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (showSuccessToast) setButtonLoading(saveBtn, false);
    }
  }

  document.getElementById('detail-edit-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    saveTaskDetailChanges(true);
  });

  ['detail-status-select', 'detail-priority-select', 'detail-assignee-select', 'detail-due-input'].forEach(
    (id) => {
      document.getElementById(id)?.addEventListener('change', () => saveTaskDetailChanges(true));
    }
  );

  // Add subtask
  document.getElementById('subtask-add-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!activeDetailTask) return;
    const input = document.getElementById('subtask-new-input');
    const title = input.value.trim();
    if (!title) return;
    input.value = '';
    const nextSubtasks = [...(activeDetailTask.subtasks || []), { title, completed: false }];
    activeDetailTask.subtasks = nextSubtasks;
    await persistSubtasks(activeDetailTask);
  });

  // Add dependency
  document.getElementById('dependency-add-btn')?.addEventListener('click', async () => {
    if (!activeDetailTask) return;
    const select = document.getElementById('dependency-add-select');
    const depId = select.value;
    if (!depId) return;
    const existingIds = (activeDetailTask.dependencies || []).map((d) => d._id || d);
    if (existingIds.includes(depId)) return;
    try {
      const res = await apiRequest(`/api/tasks/${activeDetailTask._id}`, {
        method: 'PUT',
        body: JSON.stringify({ dependencies: [...existingIds, depId] }),
      });
      activeDetailTask = res.task;
      renderDependencies(res.task, detailDialog._projectTasks || [], false);
      onTaskSaved?.(res.task, false);
      showToast('Dependency linked.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Upload attachment
  document.getElementById('attachment-upload-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!activeDetailTask) return;
    const fileInput = document.getElementById('attachment-file-input');
    const file = fileInput.files?.[0];
    if (!file) {
      showToast('Select a file first.', 'info');
      return;
    }
    const btn = document.getElementById('attachment-upload-btn');
    const formData = new FormData();
    formData.append('file', file);
    setButtonLoading(btn, true, 'Uploading...');
    try {
      const res = await apiRequest(`/api/tasks/${activeDetailTask._id}/attachments`, {
        method: 'POST',
        body: formData,
      });
      fileInput.value = '';
      activeDetailTask = res.task;
      renderAttachments(res.task, false);
      onTaskSaved?.(res.task, false);
      showToast('File attached!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  });

  // Add comment
  document.getElementById('comment-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!activeDetailTaskId) return;
    const input = document.getElementById('comment-message-input');
    const message = input.value.trim();
    if (!message) return;

    const btn = document.getElementById('comment-submit-btn');
    setButtonLoading(btn, true, '...');
    try {
      await apiRequest(`/api/comments/task/${activeDetailTaskId}`, {
        method: 'POST',
        body: JSON.stringify({ message }),
      });
      input.value = '';
      const res = await apiRequest(`/api/tasks/${activeDetailTaskId}`);
      const ownerId = res.task.projectId?.owner?._id || res.task.projectId?.owner;
      renderComments(res.comments, ownerId);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  });

  // Delete task from detail modal
  document.getElementById('detail-delete-task-btn')?.addEventListener('click', () => {
    if (!activeDetailTaskId) return;
    const taskIdToDelete = activeDetailTaskId;
    openConfirmModal({
      title: 'Delete Task',
      message: 'Are you sure you want to permanently delete this task and its comments?',
      onConfirm: async () => {
        await apiRequest(`/api/tasks/${taskIdToDelete}`, { method: 'DELETE' });
        await closeDialogSmoothly(detailDialog);
        showToast('Task deleted.', 'info');
        onTaskDeleted?.(taskIdToDelete);
      },
    });
  });

  // --- 4. INVITE / MANAGE MEMBERS & RBAC MODAL ---
  function renderInviteMembersList(project) {
    const list = document.getElementById('invite-members-list');
    if (!list || !project) return;
    const currentUserId = getState().user?.id;
    const ownerId = project.owner?._id || project.owner;
    const myEntry = (project.members || []).find((m) => (m.user?._id || m.user) === currentUserId);
    const canManage = ownerId === currentUserId || myEntry?.role === 'admin';

    list.innerHTML = '';
    (project.members || []).forEach((m) => {
      if (!m.user) return;
      const uid = m.user._id || m.user.id;
      const isRowOwner = uid === ownerId;
      const row = document.createElement('div');
      row.className = 'compact-row';
      row.innerHTML = `
        <div style="display:flex;align-items:center;gap:10px;min-width:0;">
          <span class="avatar avatar-sm" style="background:${escapeHtml(m.user.avatarColor || '#8B7CF6')};">${escapeHtml(
        getInitials(m.user.name)
      )}</span>
          <div style="min-width:0;">
            <div style="font-size:13.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(
              m.user.name
            )}</div>
            <div style="font-size:12px;color:var(--tf-text-secondary);">${escapeHtml(m.user.email)}</div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          ${
            isRowOwner
              ? '<span class="badge badge-status-todo">Owner</span>'
              : canManage
              ? `<select class="select" data-role-select="${escapeHtml(uid)}" style="padding:4px 8px;font-size:12px;width:auto;">
                   <option value="admin" ${m.role === 'admin' ? 'selected' : ''}>Admin</option>
                   <option value="member" ${m.role === 'member' ? 'selected' : ''}>Member</option>
                   <option value="viewer" ${m.role === 'viewer' ? 'selected' : ''}>Viewer</option>
                 </select>`
              : `<span class="badge badge-status-backlog">${escapeHtml(m.role || 'member')}</span>`
          }
          ${
            canManage && !isRowOwner
              ? `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-remove-member="${escapeHtml(
                  uid
                )}" aria-label="Remove member" style="color:var(--tf-danger);">
                   <i data-lucide="user-minus" style="width:15px;height:15px;"></i>
                 </button>`
              : ''
          }
        </div>
      `;

      row.querySelector('[data-role-select]')?.addEventListener('change', async (e) => {
        try {
          const res = await apiRequest(`/api/projects/${project._id}/members/${uid}`, {
            method: 'PATCH',
            body: JSON.stringify({ role: e.target.value }),
          });
          showToast(res.message, 'success');
          renderInviteMembersList(res.project);
          onMembersUpdated?.(res.project);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      row.querySelector('[data-remove-member]')?.addEventListener('click', async () => {
        try {
          const res = await apiRequest(`/api/projects/${project._id}/members/${uid}`, {
            method: 'DELETE',
          });
          showToast(res.message, 'info');
          renderInviteMembersList(res.project);
          onMembersUpdated?.(res.project);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      list.appendChild(row);
    });

    if (project.pendingInvites?.length) {
      project.pendingInvites.forEach((email) => {
        const row = document.createElement('div');
        row.className = 'compact-row';
        row.innerHTML = `
          <div style="font-size:13px;color:var(--tf-text-secondary);">${escapeHtml(email)}</div>
          <span class="badge badge-priority-medium">Pending Signup</span>
        `;
        list.appendChild(row);
      });
    }

    if (window.lucide) {
      window.lucide.createIcons({ nodes: Array.from(list.querySelectorAll('[data-lucide]')) });
    }
  }

  function openInviteModal(projectId = '') {
    const projects = getState().projects || [];
    if (!projects.length) {
      showToast('Create a project first before inviting teammates.', 'info');
      openProjectModal();
      return;
    }

    const select = document.getElementById('invite-project-select');
    const alertEl = document.getElementById('invite-alert');
    if (alertEl) alertEl.className = 'form-alert';
    document.getElementById('invite-email-input').value = '';
    document.getElementById('invite-lookup-results').innerHTML = '';

    select.innerHTML = '';
    projects.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p._id;
      opt.textContent = p.name;
      select.appendChild(opt);
    });

    const targetId = projectId || getState().activeProject?._id || projects[0]._id;
    select.value = targetId;
    const currentProj = projects.find((p) => p._id === targetId) || projects[0];
    renderInviteMembersList(currentProj);

    select.onchange = () => {
      const proj = getState().projects.find((p) => p._id === select.value);
      renderInviteMembersList(proj);
    };

    inviteDialog.showModal();
  }

  let lookupTimer;
  document.getElementById('invite-email-input')?.addEventListener('input', (e) => {
    const q = e.target.value.trim();
    const box = document.getElementById('invite-lookup-results');
    clearTimeout(lookupTimer);
    if (q.length < 2) {
      box.innerHTML = '';
      return;
    }
    lookupTimer = setTimeout(async () => {
      try {
        const res = await apiRequest(`/api/users/lookup?q=${encodeURIComponent(q)}`);
        box.innerHTML = '';
        res.users.forEach((u) => {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'btn btn-secondary btn-sm';
          chip.textContent = `${u.name} (${u.email})`;
          chip.addEventListener('click', () => {
            document.getElementById('invite-email-input').value = u.email;
            box.innerHTML = '';
          });
          box.appendChild(chip);
        });
      } catch {
        box.innerHTML = '';
      }
    }, 220);
  });

  document.getElementById('invite-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const projectId = document.getElementById('invite-project-select').value;
    const email = document.getElementById('invite-email-input').value.trim();
    const role = document.getElementById('invite-role-select').value || 'member';
    const alertEl = document.getElementById('invite-alert');
    const btn = document.getElementById('invite-submit-btn');

    if (!email) return;
    setButtonLoading(btn, true, 'Inviting...');
    try {
      const res = await apiRequest(`/api/projects/${projectId}/members`, {
        method: 'POST',
        body: JSON.stringify({ email, role }),
      });
      document.getElementById('invite-email-input').value = '';
      document.getElementById('invite-lookup-results').innerHTML = '';
      if (alertEl) {
        alertEl.textContent = res.message;
        alertEl.className = 'form-alert is-visible is-success';
      }
      renderInviteMembersList(res.project);
      onMembersUpdated?.(res.project);
    } catch (err) {
      if (alertEl) {
        alertEl.textContent = err.message;
        alertEl.className = 'form-alert is-visible is-error';
      }
    } finally {
      setButtonLoading(btn, false);
    }
  });

  // --- 5. DELETE CONFIRMATION MODAL ---
  function openConfirmModal({ title, message, onConfirm }) {
    document.getElementById('confirm-title').textContent = title || 'Confirm Action';
    document.getElementById('confirm-message').textContent =
      message || 'Are you sure you want to proceed?';
    confirmCallback = onConfirm;
    confirmDialog.showModal();
  }

  document.getElementById('confirm-action-btn')?.addEventListener('click', async () => {
    if (!confirmCallback) return;
    const btn = document.getElementById('confirm-action-btn');
    setButtonLoading(btn, true, 'Deleting...');
    try {
      await confirmCallback();
      await closeDialogSmoothly(confirmDialog);
    } catch (err) {
      showToast(err.message || 'Action failed.', 'error');
    } finally {
      setButtonLoading(btn, false);
      confirmCallback = null;
    }
  });

  function handleRealTimeComment(taskId) {
    if (detailDialog.open && activeDetailTaskId === taskId) {
      openTaskDetailModal(taskId);
    }
  }

  return {
    openWorkspaceModal,
    openProjectModal,
    openCreateTaskModal,
    openTaskDetailModal,
    openInviteModal,
    openConfirmModal,
    handleRealTimeComment,
    getActiveDetailTaskId: () => (detailDialog.open ? activeDetailTaskId : null),
    closeDetailIfMatching: (taskId) => {
      if (detailDialog.open && activeDetailTaskId === taskId) {
        closeDialogSmoothly(detailDialog);
      }
    },
  };
}
