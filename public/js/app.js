import { apiRequest, clearAuthSession, updateCachedUser } from './api.js';
import {
  animateCounter,
  escapeHtml,
  getInitials,
  setButtonLoading,
  showToast,
} from './motion.js';
import { createKanbanController } from './kanban.js';
import { createModalsController } from './modals.js';
import { disconnectSocket, initSocket, joinProjectRoom, joinWorkspaceRoom } from './socket-client.js';

const AVATAR_COLORS = [
  '#8B7CF6',
  '#6366F1',
  '#EC4899',
  '#14B8A6',
  '#F59E0B',
  '#3B82F6',
  '#10B981',
];

const WORKSPACE_STORAGE_KEY = 'teamflow_active_workspace';

const state = {
  user: null,
  workspaces: [],
  activeWorkspace: null,
  projects: [],
  activeProject: null,
  activeProjectRole: 'member',
  boardTasks: [],
  notifications: [],
  unreadCount: 0,
  currentView: 'overview',
  selectedAvatarColor: '#8B7CF6',
  calendarDate: new Date(),
  activeChannel: { type: 'workspace', id: null, label: '# general' },
  channelMessages: [],
};

let kanban;
let modals;

function applyTheme(theme) {
  const mode = theme === 'dark' ? 'dark' : 'light';
  if (mode === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
  const label = document.getElementById('theme-toggle-label');
  if (label) {
    label.textContent = mode === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode';
  }
  const select = document.getElementById('settings-theme');
  if (select) select.value = mode;
}

function renderUserChrome() {
  if (!state.user) return;
  const initials = getInitials(state.user.name);
  const color = state.user.avatarColor || '#8B7CF6';

  const topAvatar = document.getElementById('topbar-user-avatar');
  if (topAvatar) {
    topAvatar.textContent = initials;
    topAvatar.style.backgroundColor = color;
  }
  const topName = document.getElementById('topbar-user-name');
  if (topName) topName.textContent = state.user.name;

  const ddName = document.getElementById('dropdown-user-name');
  if (ddName) ddName.textContent = state.user.name;

  const ddEmail = document.getElementById('dropdown-user-email');
  if (ddEmail) ddEmail.textContent = state.user.email;

  const welcome = document.getElementById('welcome-heading');
  if (welcome) welcome.textContent = `Welcome back, ${state.user.name}!`;

  applyTheme(state.user.themePreference);
}

// --- WORKSPACE SWITCHER ---
function renderWorkspaceSwitcher() {
  const nameEl = document.getElementById('workspace-current-name');
  const dotEl = document.getElementById('workspace-dot');
  const listEl = document.getElementById('workspace-dropdown-list');

  if (state.activeWorkspace) {
    if (nameEl) nameEl.textContent = state.activeWorkspace.name;
    if (dotEl) dotEl.style.backgroundColor = state.activeWorkspace.color || '#8B7CF6';
  }

  if (!listEl) return;
  listEl.innerHTML = '';
  state.workspaces.forEach((ws) => {
    const isActive = state.activeWorkspace?._id === ws._id;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dropdown-item';
    btn.innerHTML = `
      <span style="width:9px;height:9px;border-radius:3px;background:${escapeHtml(
        ws.color || '#8B7CF6'
      )};flex-shrink:0;"></span>
      <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(
        ws.name
      )}</span>
      ${isActive ? '<i data-lucide="check" style="width:14px;height:14px;color:var(--tf-primary);"></i>' : ''}
    `;
    btn.addEventListener('click', async () => {
      state.activeWorkspace = ws;
      localStorage.setItem(WORKSPACE_STORAGE_KEY, ws._id);
      document.getElementById('workspace-dropdown')?.classList.remove('is-open');
      renderWorkspaceSwitcher();
      await refreshProjectsCache();
      switchView(state.currentView === 'board' ? 'overview' : state.currentView);
      showToast(`Switched to ${ws.name}`, 'info');
    });
    listEl.appendChild(btn);
  });

  if (window.lucide) {
    window.lucide.createIcons({ nodes: Array.from(listEl.querySelectorAll('[data-lucide]')) });
  }
}

async function loadWorkspaces() {
  const res = await apiRequest('/api/workspaces');
  state.workspaces = res.workspaces || [];
  state.workspaces.forEach((ws) => joinWorkspaceRoom(ws._id));

  const savedId = localStorage.getItem(WORKSPACE_STORAGE_KEY);
  state.activeWorkspace =
    state.workspaces.find((w) => w._id === savedId) || state.workspaces[0] || null;
  if (state.activeWorkspace) {
    localStorage.setItem(WORKSPACE_STORAGE_KEY, state.activeWorkspace._id);
  }
  renderWorkspaceSwitcher();
}

function renderSidebarProjects() {
  const container = document.getElementById('sidebar-projects-list');
  if (!container) return;
  container.innerHTML = '';
  state.projects.slice(0, 8).forEach((p) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `sidebar-item${
      state.currentView === 'board' && state.activeProject?._id === p._id ? ' is-active' : ''
    }`;
    btn.innerHTML = `
      <span class="sidebar-item-left">
        <span style="width:9px;height:9px;border-radius:3px;background:${escapeHtml(
          p.color || '#8B7CF6'
        )};flex-shrink:0;"></span>
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(p.name)}</span>
      </span>
    `;
    btn.addEventListener('click', () => openProjectBoard(p._id));
    container.appendChild(btn);
  });
}

function switchView(viewName) {
  state.currentView = viewName;
  document.querySelectorAll('.view-panel').forEach((panel) => {
    panel.classList.toggle('is-active', panel.id === `view-${viewName}`);
  });
  document.querySelectorAll('.sidebar-item[data-view]').forEach((item) => {
    item.classList.toggle('is-active', item.dataset.view === viewName);
  });
  renderSidebarProjects();
  closeMobileSidebar();

  if (viewName === 'overview') loadOverview();
  if (viewName === 'projects') loadProjectsView();
  if (viewName === 'tasks') loadMyTasks();
  if (viewName === 'calendar') loadCalendarView();
  if (viewName === 'team') loadTeamView();
  if (viewName === 'messages') loadMessagesView();
  if (viewName === 'analytics') loadAnalyticsView();
  if (viewName === 'notifications') loadNotifications();
  if (viewName === 'settings') loadSettingsView();
}

// --- OVERVIEW DASHBOARD + SKELETON STATES ---
function setOverviewSkeleton(isLoading) {
  const statsGrid = document.getElementById('overview-stats-grid');
  const statusEl = document.getElementById('overview-loading-status');
  if (!statsGrid) return;
  if (isLoading) {
    statsGrid.classList.add('skeleton');
    statsGrid.setAttribute('aria-busy', 'true');
    statsGrid.setAttribute('inert', '');
    statsGrid.setAttribute('aria-hidden', 'true');
    if (statusEl) statusEl.textContent = 'Loading workspace overview...';
  } else {
    statsGrid.classList.remove('skeleton');
    statsGrid.removeAttribute('aria-busy');
    statsGrid.removeAttribute('inert');
    statsGrid.removeAttribute('aria-hidden');
    if (statusEl) statusEl.textContent = '';
  }
}

function renderCompletionChart(container, labelEl, statusBreakdown, projectList) {
  if (!container) return;

  const total =
    (statusBreakdown.backlog || 0) +
    (statusBreakdown.todo || 0) +
    (statusBreakdown.in_progress || 0) +
    (statusBreakdown.done || 0);

  if (labelEl) labelEl.textContent = `${total} total tasks`;

  if (total === 0 && (!projectList || !projectList.length)) {
    container.innerHTML = `
      <div class="empty-state" style="padding:24px;">
        <p style="margin:0;">Create a project and add tasks to see your completion analytics.</p>
      </div>
    `;
    return;
  }

  const r = 44;
  const c = 2 * Math.PI * r;
  const segments = [
    { key: 'done', label: 'Done', count: statusBreakdown.done || 0, color: '#16A34A' },
    { key: 'in_progress', label: 'In Progress', count: statusBreakdown.in_progress || 0, color: '#F59E0B' },
    { key: 'todo', label: 'To Do', count: statusBreakdown.todo || 0, color: '#8B7CF6' },
    { key: 'backlog', label: 'Backlog', count: statusBreakdown.backlog || 0, color: '#94A3B8' },
  ];

  let offset = 0;
  const circlesHtml = total
    ? segments
        .map((seg) => {
          const len = (seg.count / total) * c;
          const dash = `${len} ${c - len}`;
          const html = `<circle cx="59" cy="59" r="${r}" fill="none" stroke="${seg.color}" stroke-width="12" stroke-dasharray="${dash}" stroke-dashoffset="${-offset}" transform="rotate(-90 59 59)" />`;
          offset += len;
          return html;
        })
        .join('')
    : `<circle cx="59" cy="59" r="${r}" fill="none" stroke="var(--tf-border)" stroke-width="12" />`;

  const donePct = total ? Math.round(((statusBreakdown.done || 0) / total) * 100) : 0;

  const legendHtml = segments
    .map(
      (s) => `
      <div class="legend-item">
        <span><span class="legend-dot" style="background:${s.color};"></span>${s.label}</span>
        <strong>${s.count}</strong>
      </div>
    `
    )
    .join('');

  const barsHtml = (projectList || [])
    .slice(0, 4)
    .map(
      (p) => `
      <div>
        <div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:5px;">
          <span style="font-weight:500;">${escapeHtml(p.name)}</span>
          <span style="color:var(--tf-text-secondary);">${p.completionRate ?? p.rate}% (${
        p.completedTaskCount ?? p.done
      }/${p.taskCount ?? p.total})</span>
        </div>
        <progress class="tf-progress" value="${p.completionRate ?? p.rate}" max="100" style="--progress-bar-fill:${escapeHtml(
        p.color || '#8B7CF6'
      )};"></progress>
      </div>
    `
    )
    .join('');

  container.innerHTML = `
    <div class="chart-summary-row">
      <svg class="donut-svg" viewBox="0 0 118 118" aria-label="Task completion chart">
        <circle cx="59" cy="59" r="${r}" fill="none" stroke="var(--tf-surface-subtle)" stroke-width="12" />
        ${circlesHtml}
        <text x="59" y="56" text-anchor="middle" font-size="18" font-weight="700" fill="var(--tf-text)">${donePct}%</text>
        <text x="59" y="72" text-anchor="middle" font-size="10.5" fill="var(--tf-text-secondary)">Done</text>
      </svg>
      <div class="chart-legend">${legendHtml}</div>
    </div>
    <div style="display:flex;flex-direction:column;gap:10px;margin-top:4px;">
      ${barsHtml}
    </div>
  `;
}

async function loadOverview() {
  setOverviewSkeleton(true);
  try {
    const wsParam = state.activeWorkspace?._id
      ? `?workspaceId=${encodeURIComponent(state.activeWorkspace._id)}`
      : '';
    const data = await apiRequest(`/api/dashboard/overview${wsParam}`);
    setOverviewSkeleton(false);

    animateCounter(document.getElementById('stat-active-projects'), data.stats.activeProjects);
    animateCounter(document.getElementById('stat-completed-tasks'), data.stats.completedTasks);
    animateCounter(document.getElementById('stat-pending-tasks'), data.stats.pendingTasks);
    animateCounter(document.getElementById('stat-overdue-tasks'), data.stats.overdueTasks);
    animateCounter(document.getElementById('stat-total-projects'), data.stats.totalProjects);

    renderCompletionChart(
      document.getElementById('completion-chart-container'),
      document.getElementById('chart-total-label'),
      data.statusBreakdown,
      data.recentProjects
    );

    // Recent Projects
    const recentProjectsEl = document.getElementById('recent-projects-list');
    recentProjectsEl.innerHTML = '';
    if (!data.recentProjects.length) {
      recentProjectsEl.innerHTML =
        '<div class="empty-state"><p style="margin:0;">No projects in this workspace yet. Create one or pick a template.</p></div>';
    } else {
      data.recentProjects.slice(0, 4).forEach((p) => {
        const row = document.createElement('div');
        row.className = 'compact-row is-clickable';
        row.innerHTML = `
          <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1;">
            <span style="width:10px;height:10px;border-radius:3px;background:${escapeHtml(
              p.color || '#8B7CF6'
            )};flex-shrink:0;"></span>
            <div style="min-width:0;flex:1;">
              <div style="font-weight:600;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(
                p.name
              )}</div>
              <div style="font-size:12px;color:var(--tf-text-secondary);">${p.taskCount} tasks &middot; ${
          p.members?.length || 1
        } members</div>
            </div>
          </div>
          <div style="width:92px;text-align:right;">
            <div style="font-size:12px;font-weight:600;margin-bottom:4px;">${p.completionRate}%</div>
            <progress class="tf-progress" value="${p.completionRate}" max="100"></progress>
          </div>
        `;
        row.addEventListener('click', () => openProjectBoard(p._id));
        recentProjectsEl.appendChild(row);
      });
    }

    // Upcoming Deadlines
    const deadlinesEl = document.getElementById('upcoming-deadlines-list');
    deadlinesEl.innerHTML = '';
    if (!data.upcomingDeadlines.length) {
      deadlinesEl.innerHTML =
        '<div class="empty-state"><p style="margin:0;">No upcoming task deadlines scheduled.</p></div>';
    } else {
      data.upcomingDeadlines.forEach((t) => {
        const row = document.createElement('div');
        row.className = 'compact-row is-clickable';
        const d = new Date(t.dueDate);
        const overdue = d < new Date(new Date().setHours(0, 0, 0, 0));
        row.innerHTML = `
          <div style="min-width:0;">
            <div style="font-size:13.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(
              t.title
            )}</div>
            <div style="font-size:12px;color:var(--tf-text-secondary);">${escapeHtml(
              t.projectId?.name || 'Project'
            )}</div>
          </div>
          <span class="badge ${overdue ? 'badge-priority-urgent' : 'badge-priority-medium'}">${d.toLocaleDateString(
          undefined,
          { month: 'short', day: 'numeric' }
        )}</span>
        `;
        row.addEventListener('click', () => modals.openTaskDetailModal(t._id));
        deadlinesEl.appendChild(row);
      });
    }

    // My Assigned Tasks
    const assignedEl = document.getElementById('my-assigned-list');
    assignedEl.innerHTML = '';
    if (!data.myAssignedTasks.length) {
      assignedEl.innerHTML =
        '<div class="empty-state"><p style="margin:0;">You have no pending assigned tasks.</p></div>';
    } else {
      data.myAssignedTasks.forEach((t) => {
        const row = document.createElement('div');
        row.className = 'compact-row is-clickable';
        row.innerHTML = `
          <div style="min-width:0;">
            <div style="font-size:13.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(
              t.title
            )}</div>
            <div style="font-size:12px;color:var(--tf-text-secondary);">${escapeHtml(
              t.projectId?.name || ''
            )}</div>
          </div>
          <span class="badge badge-priority-${escapeHtml(t.priority)}">${escapeHtml(t.priority)}</span>
        `;
        row.addEventListener('click', () => modals.openTaskDetailModal(t._id));
        assignedEl.appendChild(row);
      });
    }

    // Recent Activity
    renderActivityList(document.getElementById('recent-activity-list'), data.recentActivity);

    // Team Members Snapshot
    const teamList = document.getElementById('overview-team-list');
    if (teamList) {
      teamList.innerHTML = '';
      if (!data.teamMembers?.length) {
        teamList.innerHTML =
          '<div class="empty-state"><p style="margin:0;">Invite teammates to collaborate in this workspace.</p></div>';
      } else {
        data.teamMembers.forEach((m) => {
          const row = document.createElement('div');
          row.className = 'compact-row';
          row.innerHTML = `
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              <span class="avatar avatar-sm" style="background:${escapeHtml(m.avatarColor || '#8B7CF6')};">${escapeHtml(
            getInitials(m.name)
          )}</span>
              <div style="min-width:0;">
                <div style="font-size:13.5px;font-weight:600;">${escapeHtml(m.name)}</div>
                <div style="font-size:12px;color:var(--tf-text-secondary);">${escapeHtml(
                  m.jobTitle || 'Team Member'
                )}</div>
              </div>
            </div>
            <span class="badge badge-status-backlog">${escapeHtml(m.role || 'member')}</span>
          `;
          teamList.appendChild(row);
        });
      }
    }
  } catch (err) {
    setOverviewSkeleton(false);
    showToast(err.message || 'Failed to load dashboard overview.', 'error');
  }
}

function renderActivityList(container, activities) {
  if (!container) return;
  container.innerHTML = '';
  if (!activities || !activities.length) {
    container.innerHTML =
      '<div class="empty-state"><p style="margin:0;">No recent activity yet.</p></div>';
    return;
  }
  activities.forEach((a) => {
    const row = document.createElement('div');
    row.className = 'compact-row';
    const user = a.userId || {};
    const timeStr = new Date(a.createdAt).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
    row.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;min-width:0;">
        <span class="avatar avatar-sm" style="background:${escapeHtml(user.avatarColor || '#8B7CF6')};">${escapeHtml(
      getInitials(user.name || 'U')
    )}</span>
        <div style="font-size:13.5px;">
          <strong>${escapeHtml(user.name || 'Teammate')}</strong>
          <span> ${escapeHtml(a.action)} </span>
          <strong>${escapeHtml(a.targetTitle || '')}</strong>
          ${
            a.projectId
              ? `<span style="color:var(--tf-text-secondary);"> in ${escapeHtml(a.projectId.name)}</span>`
              : ''
          }
        </div>
      </div>
      <span style="font-size:12px;color:var(--tf-text-muted);white-space:nowrap;">${escapeHtml(timeStr)}</span>
    `;
    container.appendChild(row);
  });
}

// --- PROJECTS VIEW ---
async function refreshProjectsCache() {
  const wsParam = state.activeWorkspace?._id
    ? `?workspaceId=${encodeURIComponent(state.activeWorkspace._id)}`
    : '';
  const res = await apiRequest(`/api/projects${wsParam}`);
  state.projects = res.projects || [];
  state.projects.forEach((p) => joinProjectRoom(p._id));
  renderSidebarProjects();
}

async function loadProjectsView() {
  const search = document.getElementById('projects-search-input')?.value.trim() || '';
  const status = document.getElementById('projects-status-filter')?.value || '';
  const params = new URLSearchParams();
  if (state.activeWorkspace?._id) params.set('workspaceId', state.activeWorkspace._id);
  if (search) params.set('search', search);
  if (status) params.set('status', status);

  try {
    const res = await apiRequest(`/api/projects?${params.toString()}`);
    if (!search && !status) {
      state.projects = res.projects || [];
      renderSidebarProjects();
    }
    const grid = document.getElementById('projects-grid');
    grid.innerHTML = '';

    if (!res.projects.length) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column:1/-1;">
          <i data-lucide="folder-kanban" style="width:32px;height:32px;color:var(--tf-primary);"></i>
          <h3>No projects found</h3>
          <p>Create a collaborative project or start from a curated workflow template.</p>
          <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
            <button type="button" class="btn btn-secondary" id="empty-tpl-proj">Use Template</button>
            <button type="button" class="btn btn-primary" id="empty-create-proj">Create Project</button>
          </div>
        </div>
      `;
      if (window.lucide) window.lucide.createIcons({ nodes: Array.from(grid.querySelectorAll('[data-lucide]')) });
      document.getElementById('empty-create-proj')?.addEventListener('click', () => modals.openProjectModal());
      document.getElementById('empty-tpl-proj')?.addEventListener('click', () =>
        modals.openProjectModal(null, { useTemplate: true })
      );
      return;
    }

    res.projects.forEach((p) => {
      const card = document.createElement('article');
      card.className = 'project-card';
      const ownerId = p.owner?._id || p.owner;
      const myEntry = (p.members || []).find((m) => (m.user?._id || m.user) === state.user?.id);
      const canAdmin = ownerId === state.user?.id || myEntry?.role === 'admin';
      const isOwner = ownerId === state.user?.id;
      const updatedStr = new Date(p.updatedAt).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
      });
      const avatarsHtml = (p.members || [])
        .slice(0, 4)
        .map((m) =>
          m.user
            ? `<span class="avatar avatar-sm" title="${escapeHtml(m.user.name)}" style="background:${escapeHtml(
                m.user.avatarColor || '#8B7CF6'
              )};">${escapeHtml(getInitials(m.user.name))}</span>`
            : ''
        )
        .join('');

      card.innerHTML = `
        <div class="project-card-top">
          <div style="display:flex;align-items:flex-start;gap:10px;min-width:0;">
            <span class="project-color-dot" style="background:${escapeHtml(p.color || '#8B7CF6')};"></span>
            <div style="min-width:0;">
              <h3 class="project-card-title">${escapeHtml(p.name)}</h3>
              <span style="font-size:12px;color:var(--tf-text-secondary);">Owner: ${escapeHtml(
                p.owner?.name || 'You'
              )}</span>
            </div>
          </div>
          <div style="display:flex;gap:4px;" data-card-actions>
            ${
              canAdmin
                ? `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-invite-proj="${escapeHtml(
                    p._id
                  )}" title="Invite & manage roles" aria-label="Invite members">
                     <i data-lucide="user-plus" style="width:15px;height:15px;"></i>
                   </button>
                   <button type="button" class="btn btn-ghost btn-icon btn-sm" data-edit-proj="${escapeHtml(
                     p._id
                   )}" title="Edit project" aria-label="Edit project">
                     <i data-lucide="pencil" style="width:15px;height:15px;"></i>
                   </button>`
                : ''
            }
            ${
              isOwner
                ? `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-delete-proj="${escapeHtml(
                    p._id
                  )}" title="Delete project" aria-label="Delete project" style="color:var(--tf-danger);">
                     <i data-lucide="trash-2" style="width:15px;height:15px;"></i>
                   </button>`
                : ''
            }
          </div>
        </div>
        <p class="project-card-desc">${escapeHtml(p.description || 'No description added yet.')}</p>
        <div>
          <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:5px;">
            <span style="color:var(--tf-text-secondary);">${p.taskCount} tasks</span>
            <strong>${p.completionRate}%</strong>
          </div>
          <progress class="tf-progress" value="${p.completionRate}" max="100" style="--progress-bar-fill:${escapeHtml(
        p.color || '#8B7CF6'
      )};"></progress>
        </div>
        <div class="project-card-meta">
          <div class="avatar-stack">${avatarsHtml}</div>
          <span>Updated ${escapeHtml(updatedStr)}</span>
        </div>
      `;

      card.addEventListener('click', (e) => {
        if (e.target.closest('[data-card-actions]')) return;
        openProjectBoard(p._id);
      });

      card.querySelector(`[data-invite-proj="${p._id}"]`)?.addEventListener('click', () => {
        modals.openInviteModal(p._id);
      });
      card.querySelector(`[data-edit-proj="${p._id}"]`)?.addEventListener('click', () => {
        modals.openProjectModal(p);
      });
      card.querySelector(`[data-delete-proj="${p._id}"]`)?.addEventListener('click', () => {
        modals.openConfirmModal({
          title: 'Delete Project',
          message: `Delete "${p.name}" and all of its tasks and comments? This cannot be undone.`,
          onConfirm: async () => {
            await apiRequest(`/api/projects/${p._id}`, { method: 'DELETE' });
            showToast('Project deleted.', 'info');
            await refreshProjectsCache();
            loadProjectsView();
          },
        });
      });

      grid.appendChild(card);
    });

    if (window.lucide) {
      window.lucide.createIcons({ nodes: Array.from(grid.querySelectorAll('[data-lucide]')) });
    }
  } catch (err) {
    showToast(err.message || 'Could not load projects.', 'error');
  }
}

// --- PROJECT KANBAN BOARD ---
async function openProjectBoard(projectId) {
  try {
    const res = await apiRequest(`/api/projects/${projectId}`);
    state.activeProject = res.project;
    state.activeProjectRole = res.myRole || 'member';
    state.boardTasks = res.tasks || [];
    joinProjectRoom(projectId);

    state.currentView = 'board';
    document.querySelectorAll('.view-panel').forEach((panel) => {
      panel.classList.toggle('is-active', panel.id === 'view-board');
    });
    document.querySelectorAll('.sidebar-item[data-view]').forEach((item) => {
      item.classList.remove('is-active');
    });
    renderSidebarProjects();
    closeMobileSidebar();

    renderBoardHeader(res.project);
    resetBoardFilters(res.project);
    kanban.renderBoard(state.boardTasks);
  } catch (err) {
    showToast(err.message || 'Unable to open project board.', 'error');
  }
}

function renderBoardHeader(project) {
  if (!project) return;
  document.getElementById('board-project-color').style.backgroundColor = project.color || '#8B7CF6';
  document.getElementById('board-project-title').textContent = project.name;
  document.getElementById('board-project-desc').textContent =
    project.description || 'Drag tasks across columns to update status in real time.';

  const roleBadge = document.getElementById('board-role-badge');
  if (roleBadge) {
    roleBadge.textContent = (state.activeProjectRole || 'member').toUpperCase();
  }

  const avatars = document.getElementById('board-members-avatars');
  avatars.innerHTML = (project.members || [])
    .slice(0, 6)
    .map((m) =>
      m.user
        ? `<span class="avatar avatar-sm" title="${escapeHtml(m.user.name)} (${escapeHtml(
            m.role || 'member'
          )})" style="background:${escapeHtml(m.user.avatarColor || '#8B7CF6')};">${escapeHtml(
            getInitials(m.user.name)
          )}</span>`
        : ''
    )
    .join('');

  const canAdmin = state.activeProjectRole === 'owner' || state.activeProjectRole === 'admin';
  const isViewer = state.activeProjectRole === 'viewer';

  const editBtn = document.getElementById('board-edit-project-btn');
  if (editBtn) editBtn.style.display = canAdmin ? 'inline-flex' : 'none';

  const inviteBtn = document.getElementById('board-invite-btn');
  if (inviteBtn) inviteBtn.style.display = canAdmin ? 'inline-flex' : 'none';

  const addBtn = document.getElementById('board-add-task-btn');
  if (addBtn) addBtn.style.display = isViewer ? 'none' : 'inline-flex';
  document.querySelectorAll('[data-quick-col]').forEach((b) => {
    b.style.display = isViewer ? 'none' : 'inline-flex';
  });
}

function resetBoardFilters(project) {
  document.getElementById('board-search-input').value = '';
  document.getElementById('board-filter-priority').value = '';
  document.getElementById('board-filter-status').value = '';
  document.getElementById('board-filter-due').value = '';
  document.getElementById('board-sort-select').value = 'order';

  const assigneeSelect = document.getElementById('board-filter-assignee');
  assigneeSelect.innerHTML =
    '<option value="">All Assignees</option><option value="unassigned">Unassigned</option>';
  (project.members || []).forEach((m) => {
    if (!m.user) return;
    const opt = document.createElement('option');
    opt.value = m.user._id || m.user.id;
    opt.textContent = m.user.name;
    assigneeSelect.appendChild(opt);
  });
}

async function applyBoardFilters() {
  if (!state.activeProject) return;
  const params = new URLSearchParams();
  const search = document.getElementById('board-search-input').value.trim();
  const priority = document.getElementById('board-filter-priority').value;
  const status = document.getElementById('board-filter-status').value;
  const assignedTo = document.getElementById('board-filter-assignee').value;
  const due = document.getElementById('board-filter-due').value;
  const sort = document.getElementById('board-sort-select').value;

  if (search) params.set('search', search);
  if (priority) params.set('priority', priority);
  if (status) params.set('status', status);
  if (assignedTo) params.set('assignedTo', assignedTo);
  if (due) params.set('due', due);
  if (sort && sort !== 'order') params.set('sort', sort);

  try {
    const res = await apiRequest(`/api/tasks/project/${state.activeProject._id}?${params.toString()}`);
    state.boardTasks = res.tasks || [];
    kanban.renderBoard(state.boardTasks);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// --- MY WORK VIEW ---
async function loadMyTasks() {
  const params = new URLSearchParams();
  if (state.activeWorkspace?._id) params.set('workspaceId', state.activeWorkspace._id);
  const search = document.getElementById('mytasks-search')?.value.trim() || '';
  const scope = document.getElementById('mytasks-scope')?.value || 'assigned';
  const status = document.getElementById('mytasks-status')?.value || '';
  const priority = document.getElementById('mytasks-priority')?.value || '';
  const due = document.getElementById('mytasks-due')?.value || '';
  const sort = document.getElementById('mytasks-sort')?.value || 'updated';

  params.set('scope', scope);
  if (search) params.set('search', search);
  if (status) params.set('status', status);
  if (priority) params.set('priority', priority);
  if (due) params.set('due', due);
  if (sort !== 'updated') params.set('sort', sort);

  try {
    const res = await apiRequest(`/api/tasks/my?${params.toString()}`);
    const list = document.getElementById('mytasks-list');
    list.innerHTML = '';

    if (!res.tasks.length) {
      list.innerHTML =
        '<div class="empty-state"><h3>No matching tasks</h3><p>Adjust your filters or create a new task.</p></div>';
      return;
    }

    res.tasks.forEach((t) => {
      const row = document.createElement('div');
      row.className = 'compact-row is-clickable';
      const dueStr = t.dueDate
        ? new Date(t.dueDate).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
        : 'No due date';

      row.innerHTML = `
        <div style="display:flex;align-items:center;gap:12px;min-width:0;flex:1;">
          <span style="width:9px;height:9px;border-radius:3px;background:${escapeHtml(
            t.projectId?.color || '#8B7CF6'
          )};flex-shrink:0;"></span>
          <div style="min-width:0;">
            <div style="font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(
              t.title
            )}</div>
            <div style="font-size:12px;color:var(--tf-text-secondary);">${escapeHtml(
              t.projectId?.name || 'Project'
            )} &middot; ${escapeHtml(dueStr)}</div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="badge badge-status-${escapeHtml(t.status)}">${escapeHtml(
        t.status.replace('_', ' ').toUpperCase()
      )}</span>
          <span class="badge badge-priority-${escapeHtml(t.priority)}">${escapeHtml(t.priority)}</span>
          ${
            t.assignedTo
              ? `<span class="avatar avatar-sm" title="${escapeHtml(t.assignedTo.name)}" style="background:${escapeHtml(
                  t.assignedTo.avatarColor || '#8B7CF6'
                )};">${escapeHtml(getInitials(t.assignedTo.name))}</span>`
              : ''
          }
        </div>
      `;
      row.addEventListener('click', () => modals.openTaskDetailModal(t._id));
      list.appendChild(row);
    });
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// --- CALENDAR VIEW ---
async function loadCalendarView() {
  const grid = document.getElementById('calendar-grid');
  const titleEl = document.getElementById('calendar-month-title');
  if (!grid || !titleEl) return;

  const year = state.calendarDate.getFullYear();
  const month = state.calendarDate.getMonth();
  titleEl.textContent = state.calendarDate.toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  });

  const params = new URLSearchParams({ scope: 'all' });
  if (state.activeWorkspace?._id) params.set('workspaceId', state.activeWorkspace._id);

  let tasks = [];
  try {
    const res = await apiRequest(`/api/tasks/my?${params.toString()}`);
    tasks = res.tasks || [];
  } catch (err) {
    showToast(err.message, 'error');
  }

  const eventsByDate = new Map();
  const addEvent = (dateVal, item) => {
    if (!dateVal) return;
    const d = new Date(dateVal);
    if (Number.isNaN(d.getTime())) return;
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
    if (!eventsByDate.has(key)) eventsByDate.set(key, []);
    eventsByDate.get(key).push(item);
  };

  tasks.forEach((t) => {
    addEvent(t.dueDate, {
      kind: 'task',
      id: t._id,
      title: t.title,
      color: t.projectId?.color || '#8B7CF6',
    });
  });

  state.projects.forEach((p) => {
    addEvent(p.deadline, {
      kind: 'project',
      id: p._id,
      title: `Deadline: ${p.name}`,
      color: p.color || '#20233A',
    });
  });

  grid.innerHTML = '';
  ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].forEach((dayName) => {
    const header = document.createElement('div');
    header.className = 'calendar-weekday';
    header.textContent = dayName;
    grid.appendChild(header);
  });

  const firstDay = new Date(year, month, 1);
  const startWeekday = firstDay.getDay();
  const startDate = new Date(year, month, 1 - startWeekday);
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(
    today.getDate()
  ).padStart(2, '0')}`;

  for (let i = 0; i < 42; i++) {
    const cellDate = new Date(startDate);
    cellDate.setDate(startDate.getDate() + i);
    const key = `${cellDate.getFullYear()}-${String(cellDate.getMonth() + 1).padStart(
      2,
      '0'
    )}-${String(cellDate.getDate()).padStart(2, '0')}`;
    const isOutside = cellDate.getMonth() !== month;
    const isToday = key === todayKey;

    const cell = document.createElement('div');
    cell.className = `calendar-day${isOutside ? ' is-outside' : ''}${isToday ? ' is-today' : ''}`;

    const dayHeader = document.createElement('div');
    dayHeader.className = 'calendar-day-num';
    dayHeader.innerHTML = `<span>${cellDate.getDate()}</span>`;

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-ghost btn-icon btn-sm';
    addBtn.style.width = '22px';
    addBtn.style.height = '22px';
    addBtn.setAttribute('aria-label', `Add task on ${key}`);
    addBtn.innerHTML = '<i data-lucide="plus" style="width:12px;height:12px;"></i>';
    addBtn.addEventListener('click', () => modals.openCreateTaskModal({ defaultDueDate: key }));
    dayHeader.appendChild(addBtn);
    cell.appendChild(dayHeader);

    const dayEvents = eventsByDate.get(key) || [];
    dayEvents.slice(0, 3).forEach((ev) => {
      const evBtn = document.createElement('button');
      evBtn.type = 'button';
      evBtn.className = 'calendar-event';
      evBtn.style.borderLeftColor = ev.color;
      evBtn.textContent = ev.title;
      evBtn.addEventListener('click', () => {
        if (ev.kind === 'task') modals.openTaskDetailModal(ev.id);
        else openProjectBoard(ev.id);
      });
      cell.appendChild(evBtn);
    });

    if (dayEvents.length > 3) {
      const more = document.createElement('div');
      more.style.fontSize = '11px';
      more.style.color = 'var(--tf-text-secondary)';
      more.textContent = `+${dayEvents.length - 3} more`;
      cell.appendChild(more);
    }

    grid.appendChild(cell);
  }

  if (window.lucide) {
    window.lucide.createIcons({ nodes: Array.from(grid.querySelectorAll('[data-lucide]')) });
  }
}

// --- TEAM MESSAGING VIEW ---
function renderMessageBubble(m) {
  const isOwn = (m.sender?._id || m.sender?.id) === state.user?.id;
  const el = document.createElement('div');
  el.className = `chat-msg${isOwn ? ' is-own' : ''}`;
  const timeStr = new Date(m.createdAt).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
  el.innerHTML = `
    <span class="avatar avatar-sm" style="background:${escapeHtml(m.sender?.avatarColor || '#8B7CF6')};">${escapeHtml(
    getInitials(m.sender?.name || 'U')
  )}</span>
    <div class="chat-msg-bubble">
      <div style="font-size:11.5px;font-weight:600;margin-bottom:3px;color:var(--tf-text-secondary);">
        ${escapeHtml(m.sender?.name || 'Teammate')} &middot; ${escapeHtml(timeStr)}
      </div>
      <div style="font-size:13.5px;white-space:pre-wrap;word-break:break-word;">${escapeHtml(m.text)}</div>
    </div>
  `;
  return el;
}

async function selectMessageChannel(channel) {
  state.activeChannel = channel;
  document.getElementById('messages-channel-title').textContent = channel.label;
  document.querySelectorAll('.channel-btn').forEach((b) => {
    b.classList.toggle(
      'is-active',
      b.dataset.channelType === channel.type && b.dataset.channelId === String(channel.id || '')
    );
  });

  const params = new URLSearchParams();
  if (channel.type === 'project') params.set('projectId', channel.id);
  else if (state.activeWorkspace?._id) params.set('workspaceId', state.activeWorkspace._id);

  const feed = document.getElementById('messages-feed');
  feed.innerHTML = '';
  try {
    const res = await apiRequest(`/api/messages?${params.toString()}`);
    state.channelMessages = res.messages || [];
    if (!state.channelMessages.length) {
      feed.innerHTML =
        '<div class="empty-state" style="margin:auto;"><p style="margin:0;">No messages in this channel yet. Say hello!</p></div>';
    } else {
      state.channelMessages.forEach((m) => feed.appendChild(renderMessageBubble(m)));
      feed.scrollTop = feed.scrollHeight;
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function loadMessagesView() {
  const channelList = document.getElementById('messages-channel-list');
  if (!channelList) return;
  channelList.innerHTML = '';

  const wsId = state.activeWorkspace?._id;
  if (!wsId) {
    channelList.innerHTML = '<p style="font-size:12.5px;color:var(--tf-text-secondary);padding:8px;">No workspace active.</p>';
    return;
  }

  const channels = [
    { type: 'workspace', id: wsId, label: '# general', icon: 'hash' },
    ...state.projects.map((p) => ({
      type: 'project',
      id: p._id,
      label: `# ${p.name}`,
      icon: 'folder',
      color: p.color,
    })),
  ];

  channels.forEach((ch) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'channel-btn';
    btn.dataset.channelType = ch.type;
    btn.dataset.channelId = String(ch.id);
    btn.innerHTML = `
      <i data-lucide="${ch.icon}" style="width:15px;height:15px;color:${escapeHtml(ch.color || 'var(--tf-primary)')};flex-shrink:0;"></i>
      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(ch.label)}</span>
    `;
    btn.addEventListener('click', () => selectMessageChannel(ch));
    channelList.appendChild(btn);
  });

  if (window.lucide) {
    window.lucide.createIcons({ nodes: Array.from(channelList.querySelectorAll('[data-lucide]')) });
  }

  const target =
    channels.find(
      (c) => c.type === state.activeChannel.type && String(c.id) === String(state.activeChannel.id)
    ) || channels[0];
  await selectMessageChannel(target);
}

// --- ANALYTICS VIEW ---
async function loadAnalyticsView() {
  const kpiGrid = document.getElementById('analytics-kpi-grid');
  const statusEl = document.getElementById('analytics-status-chart');
  const priorityEl = document.getElementById('analytics-priority-chart');
  const projEl = document.getElementById('analytics-projects-chart');
  const workloadEl = document.getElementById('analytics-workload-chart');

  try {
    const wsParam = state.activeWorkspace?._id
      ? `?workspaceId=${encodeURIComponent(state.activeWorkspace._id)}`
      : '';
    const data = await apiRequest(`/api/dashboard/analytics${wsParam}`);

    kpiGrid.innerHTML = `
      <div class="stat-card"><div><div class="stat-label">Completion Rate</div><div class="stat-value">${data.summary.completionRate}%</div></div></div>
      <div class="stat-card"><div><div class="stat-label">Total Tasks</div><div class="stat-value">${data.summary.totalTasks}</div></div></div>
      <div class="stat-card"><div><div class="stat-label">Completed</div><div class="stat-value">${data.summary.completedTasks}</div></div></div>
      <div class="stat-card"><div><div class="stat-label">Overdue</div><div class="stat-value" style="color:var(--tf-danger);">${data.summary.overdueCount}</div></div></div>
    `;

    renderCompletionChart(statusEl, null, data.statusBreakdown, []);

    const pTotal = Math.max(1, data.summary.totalTasks);
    const priorities = [
      { label: 'Urgent', count: data.priorityBreakdown.urgent, color: '#DC2626' },
      { label: 'High', count: data.priorityBreakdown.high, color: '#D97706' },
      { label: 'Medium', count: data.priorityBreakdown.medium, color: '#4F46E5' },
      { label: 'Low', count: data.priorityBreakdown.low, color: '#94A3B8' },
    ];
    priorityEl.innerHTML = priorities
      .map(
        (pr) => `
      <div style="margin-bottom:12px;">
        <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:5px;">
          <span>${pr.label}</span>
          <strong>${pr.count} (${Math.round((pr.count / pTotal) * 100)}%)</strong>
        </div>
        <progress class="tf-progress" value="${pr.count}" max="${pTotal}" style="--progress-bar-fill:${pr.color};"></progress>
      </div>
    `
      )
      .join('');

    projEl.innerHTML = data.projectProgress.length
      ? data.projectProgress
          .map(
            (p) => `
          <div class="compact-row" style="flex-direction:column;align-items:stretch;gap:8px;">
            <div style="display:flex;justify-content:space-between;font-size:13.5px;">
              <strong>${escapeHtml(p.name)}</strong>
              <span>${p.done}/${p.total} (${p.rate}%)</span>
            </div>
            <progress class="tf-progress" value="${p.rate}" max="100" style="--progress-bar-fill:${escapeHtml(
              p.color || '#8B7CF6'
            )};"></progress>
          </div>
        `
          )
          .join('')
      : '<div class="empty-state"><p style="margin:0;">No projects in this workspace yet.</p></div>';

    workloadEl.innerHTML = data.teamWorkload.length
      ? data.teamWorkload
          .map(
            (w) => `
          <div class="compact-row">
            <div style="display:flex;align-items:center;gap:10px;">
              <span class="avatar avatar-sm" style="background:${escapeHtml(w.avatarColor)};">${escapeHtml(
              getInitials(w.name)
            )}</span>
              <div>
                <div style="font-size:13.5px;font-weight:600;">${escapeHtml(w.name)}</div>
                <div style="font-size:12px;color:var(--tf-text-secondary);">${w.done} done &middot; ${w.pending} pending</div>
              </div>
            </div>
            <span class="badge badge-status-todo">${w.total} tasks</span>
          </div>
        `
          )
          .join('')
      : '<div class="empty-state"><p style="margin:0;">Assign tasks to teammates to track workload.</p></div>';
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// --- NOTIFICATIONS ---
function updateNotificationBadges() {
  const count = state.unreadCount || 0;
  const topBadge = document.getElementById('topbar-notif-badge');
  const sideBadge = document.getElementById('sidebar-notif-badge');
  [topBadge, sideBadge].forEach((b) => {
    if (!b) return;
    b.textContent = count > 99 ? '99+' : String(count);
    b.classList.toggle('is-hidden', count === 0);
  });
}

function renderNotificationList(container, notifications, emptyMsg = 'You are all caught up!') {
  if (!container) return;
  container.innerHTML = '';
  if (!notifications.length) {
    container.innerHTML = `<div class="empty-state" style="margin:16px;"><p style="margin:0;">${escapeHtml(
      emptyMsg
    )}</p></div>`;
    return;
  }

  notifications.forEach((n) => {
    const item = document.createElement('div');
    item.className = `notif-item${n.isRead ? '' : ' is-unread'}`;
    const actor = n.actorId || {};
    const timeStr = new Date(n.createdAt).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    item.innerHTML = `
      <span class="avatar avatar-sm" style="background:${escapeHtml(actor.avatarColor || '#8B7CF6')};">${escapeHtml(
      getInitials(actor.name || 'TF')
    )}</span>
      <div style="flex:1;min-width:0;">
        <div style="font-size:13.5px;line-height:1.4;">${escapeHtml(n.message)}</div>
        <div style="font-size:11.5px;color:var(--tf-text-secondary);margin-top:4px;">${escapeHtml(timeStr)}</div>
      </div>
      ${
        !n.isRead
          ? '<span style="width:8px;height:8px;border-radius:50%;background:var(--tf-primary);flex-shrink:0;margin-top:6px;"></span>'
          : ''
      }
    `;

    item.addEventListener('click', async () => {
      if (!n.isRead) {
        try {
          const res = await apiRequest(`/api/notifications/${n._id}/read`, { method: 'PATCH' });
          n.isRead = true;
          state.unreadCount = res.unreadCount;
          updateNotificationBadges();
          renderNotificationList(document.getElementById('notif-drawer-list'), state.notifications);
          renderNotificationList(document.getElementById('notifications-page-list'), state.notifications);
        } catch {}
      }
      closeNotifDrawer();
      if (n.relatedTask?._id || n.relatedTask) {
        modals.openTaskDetailModal(n.relatedTask._id || n.relatedTask);
      } else if (n.relatedProject?._id || n.relatedProject) {
        openProjectBoard(n.relatedProject._id || n.relatedProject);
      }
    });

    container.appendChild(item);
  });
}

async function loadNotifications() {
  try {
    const res = await apiRequest('/api/notifications');
    state.notifications = res.notifications || [];
    state.unreadCount = res.unreadCount || 0;
    updateNotificationBadges();
    renderNotificationList(document.getElementById('notif-drawer-list'), state.notifications);
    renderNotificationList(document.getElementById('notifications-page-list'), state.notifications);
  } catch (err) {
    console.error('Notifications load error:', err);
  }
}

async function markAllNotificationsRead() {
  try {
    await apiRequest('/api/notifications/read-all', { method: 'PATCH' });
    state.notifications.forEach((n) => {
      n.isRead = true;
    });
    state.unreadCount = 0;
    updateNotificationBadges();
    renderNotificationList(document.getElementById('notif-drawer-list'), state.notifications);
    renderNotificationList(document.getElementById('notifications-page-list'), state.notifications);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// --- TEAM MEMBERS VIEW ---
async function loadTeamView() {
  try {
    const wsParam = state.activeWorkspace?._id
      ? `?workspaceId=${encodeURIComponent(state.activeWorkspace._id)}`
      : '';
    const res = await apiRequest(`/api/users/team${wsParam}`);
    const grid = document.getElementById('team-members-grid');
    grid.innerHTML = '';

    if (!res.members.length) {
      grid.innerHTML =
        '<div class="empty-state" style="grid-column:1/-1;"><h3>No team members yet</h3><p>Create a project and invite teammates by email.</p></div>';
      return;
    }

    res.members.forEach((m) => {
      const card = document.createElement('article');
      card.className = 'team-card';
      const projectsHtml = m.projects
        .map(
          (p) =>
            `<span class="badge badge-status-backlog" style="border-left:3px solid ${escapeHtml(
              p.color || '#8B7CF6'
            )};">${escapeHtml(p.name)} &middot; ${escapeHtml(p.role || 'member')}</span>`
        )
        .join('');

      const tasksHtml = m.assignedTasks.length
        ? m.assignedTasks
            .slice(0, 4)
            .map(
              (t) => `
              <div class="compact-row is-clickable" data-team-task="${escapeHtml(t.id)}" style="padding:8px 10px;">
                <span style="font-size:13px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(
                  t.title
                )}</span>
                <span class="badge badge-status-${escapeHtml(t.status)}">${escapeHtml(
                t.status.replace('_', ' ')
              )}</span>
              </div>
            `
            )
            .join('')
        : '<p style="font-size:12.5px;color:var(--tf-text-secondary);margin:0;">No tasks assigned yet.</p>';

      card.innerHTML = `
        <div style="display:flex;align-items:center;gap:12px;">
          <span class="avatar avatar-md" style="background:${escapeHtml(m.avatarColor || '#8B7CF6')};">${escapeHtml(
        getInitials(m.name)
      )}</span>
          <div style="min-width:0;">
            <div style="font-weight:600;font-size:15px;">${escapeHtml(m.name)}</div>
            <div style="font-size:12.5px;color:var(--tf-text-secondary);">${escapeHtml(
              m.jobTitle || 'Team Member'
            )} &middot; ${escapeHtml(m.email)}</div>
          </div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;">${projectsHtml}</div>
        <div>
          <div style="font-size:12px;font-weight:600;color:var(--tf-text-secondary);margin-bottom:8px;">Assigned Tasks (${
            m.assignedTasks.length
          })</div>
          <div class="compact-list">${tasksHtml}</div>
        </div>
      `;

      card.querySelectorAll('[data-team-task]').forEach((el) => {
        el.addEventListener('click', () => modals.openTaskDetailModal(el.dataset.teamTask));
      });

      grid.appendChild(card);
    });
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// --- SETTINGS / PROFILE VIEW ---
function loadSettingsView() {
  if (!state.user) return;
  state.selectedAvatarColor = state.user.avatarColor || '#8B7CF6';

  const previewAvatar = document.getElementById('settings-avatar-preview');
  previewAvatar.textContent = getInitials(state.user.name);
  previewAvatar.style.backgroundColor = state.selectedAvatarColor;

  document.getElementById('settings-name-preview').textContent = state.user.name;
  document.getElementById('settings-email-preview').textContent = state.user.email;
  document.getElementById('settings-name').value = state.user.name;
  document.getElementById('settings-title').value = state.user.jobTitle || 'Team Member';
  document.getElementById('settings-email').value = state.user.email;
  document.getElementById('settings-theme').value = state.user.themePreference || 'light';

  const swatches = document.getElementById('avatar-color-swatches');
  swatches.innerHTML = '';
  AVATAR_COLORS.forEach((hex) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `color-swatch${hex.toLowerCase() === state.selectedAvatarColor.toLowerCase() ? ' is-selected' : ''}`;
    btn.style.backgroundColor = hex;
    btn.addEventListener('click', () => {
      state.selectedAvatarColor = hex;
      previewAvatar.style.backgroundColor = hex;
      swatches.querySelectorAll('.color-swatch').forEach((s) => s.classList.remove('is-selected'));
      btn.classList.add('is-selected');
    });
    swatches.appendChild(btn);
  });
}

// --- DRAWERS & DROPDOWNS ---
function closeMobileSidebar() {
  document.getElementById('app-sidebar')?.classList.remove('is-open');
  document.getElementById('sidebar-backdrop')?.classList.remove('is-open');
}

function openNotifDrawer() {
  document.getElementById('notif-drawer')?.classList.add('is-open');
  document.getElementById('notif-drawer-backdrop')?.classList.add('is-open');
  loadNotifications();
}

function closeNotifDrawer() {
  document.getElementById('notif-drawer')?.classList.remove('is-open');
  document.getElementById('notif-drawer-backdrop')?.classList.remove('is-open');
}

async function handleLogout() {
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
  } catch {}
  disconnectSocket();
  clearAuthSession();
  window.location.href = '/login';
}

// --- GLOBAL SEARCH ---
function setupGlobalSearch() {
  const input = document.getElementById('global-search-input');
  const popover = document.getElementById('search-results-popover');
  let timer;

  input?.addEventListener('input', () => {
    const q = input.value.trim();
    clearTimeout(timer);
    if (!q) {
      popover.classList.remove('is-open');
      popover.innerHTML = '';
      return;
    }
    timer = setTimeout(async () => {
      try {
        const res = await apiRequest(`/api/dashboard/search?q=${encodeURIComponent(q)}`);
        popover.innerHTML = '';

        const total = res.projects.length + res.tasks.length + res.members.length;
        if (!total) {
          popover.innerHTML =
            '<div style="padding:14px;font-size:13px;color:var(--tf-text-secondary);text-align:center;">No matching results found.</div>';
          popover.classList.add('is-open');
          return;
        }

        if (res.projects.length) {
          const title = document.createElement('div');
          title.className = 'search-group-title';
          title.textContent = 'Projects';
          popover.appendChild(title);
          res.projects.forEach((p) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'search-result-item';
            btn.innerHTML = `<span>${escapeHtml(p.name)}</span><span class="badge badge-status-todo">Board</span>`;
            btn.addEventListener('click', () => {
              popover.classList.remove('is-open');
              openProjectBoard(p.id);
            });
            popover.appendChild(btn);
          });
        }

        if (res.tasks.length) {
          const title = document.createElement('div');
          title.className = 'search-group-title';
          title.textContent = 'Tasks';
          popover.appendChild(title);
          res.tasks.forEach((t) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'search-result-item';
            btn.innerHTML = `<span>${escapeHtml(t.title)}</span><span style="font-size:12px;color:var(--tf-text-secondary);">${escapeHtml(
              t.projectId?.name || ''
            )}</span>`;
            btn.addEventListener('click', () => {
              popover.classList.remove('is-open');
              modals.openTaskDetailModal(t._id);
            });
            popover.appendChild(btn);
          });
        }

        if (res.members.length) {
          const title = document.createElement('div');
          title.className = 'search-group-title';
          title.textContent = 'Team Members';
          popover.appendChild(title);
          res.members.forEach((m) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'search-result-item';
            btn.innerHTML = `<span>${escapeHtml(m.name)}</span><span style="font-size:12px;color:var(--tf-text-secondary);">${escapeHtml(
              m.email
            )}</span>`;
            btn.addEventListener('click', () => {
              popover.classList.remove('is-open');
              switchView('team');
            });
            popover.appendChild(btn);
          });
        }

        popover.classList.add('is-open');
      } catch {}
    }, 220);
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.global-search-wrap')) {
      popover?.classList.remove('is-open');
    }
  });
}

// --- BOOTSTRAP APP ---
document.addEventListener('DOMContentLoaded', async () => {
  if (window.lucide) window.lucide.createIcons();

  try {
    const me = await apiRequest('/api/auth/me');
    state.user = me.user;
    updateCachedUser(me.user);
  } catch {
    clearAuthSession();
    window.location.replace('/login');
    return;
  }

  renderUserChrome();

  kanban = createKanbanController({
    getState: () => state,
    onOpenTask: (taskId) => modals.openTaskDetailModal(taskId),
    onTasksChanged: () => {
      kanban.updateColumnCounts();
    },
  });

  modals = createModalsController({
    getState: () => state,
    onWorkspaceCreated: async (ws) => {
      state.workspaces.push(ws);
      state.activeWorkspace = ws;
      localStorage.setItem(WORKSPACE_STORAGE_KEY, ws._id);
      joinWorkspaceRoom(ws._id);
      renderWorkspaceSwitcher();
      await refreshProjectsCache();
      switchView('overview');
    },
    onProjectSaved: async (project, isNew) => {
      await refreshProjectsCache();
      if (isNew) {
        openProjectBoard(project._id);
      } else if (state.currentView === 'board' && state.activeProject?._id === project._id) {
        state.activeProject = project;
        renderBoardHeader(project);
      } else {
        loadProjectsView();
        if (state.currentView === 'overview') loadOverview();
      }
    },
    onTaskSaved: async (task, isNew) => {
      if (state.currentView === 'board' && state.activeProject?._id === (task.projectId?._id || task.projectId)) {
        const idx = state.boardTasks.findIndex((t) => t._id === task._id);
        if (idx >= 0) {
          state.boardTasks[idx] = task;
        } else {
          state.boardTasks.push(task);
        }
        kanban.renderBoard(state.boardTasks, isNew ? task._id : null);
      } else if (state.currentView === 'tasks') {
        loadMyTasks();
      } else if (state.currentView === 'calendar') {
        loadCalendarView();
      } else if (state.currentView === 'overview') {
        loadOverview();
      }
    },
    onTaskDeleted: (taskId) => {
      state.boardTasks = state.boardTasks.filter((t) => t._id !== taskId);
      if (state.currentView === 'board') kanban.renderBoard(state.boardTasks);
      if (state.currentView === 'tasks') loadMyTasks();
      if (state.currentView === 'calendar') loadCalendarView();
      if (state.currentView === 'overview') loadOverview();
    },
    onMembersUpdated: async (project) => {
      await refreshProjectsCache();
      if (state.activeProject?._id === project._id) {
        state.activeProject = project;
        renderBoardHeader(project);
        resetBoardFilters(project);
      }
      if (state.currentView === 'team') loadTeamView();
      if (state.currentView === 'projects') loadProjectsView();
    },
  });

  await loadWorkspaces();
  await Promise.all([refreshProjectsCache(), loadOverview(), loadNotifications()]);

  initSocket({
    onNotification: (notification) => {
      state.notifications.unshift(notification);
      state.unreadCount += 1;
      updateNotificationBadges();
      renderNotificationList(document.getElementById('notif-drawer-list'), state.notifications);
      renderNotificationList(document.getElementById('notifications-page-list'), state.notifications);
      showToast(notification.message, 'info');
    },
    onTaskCreated: (task) => {
      if (state.currentView === 'board' && state.activeProject?._id === (task.projectId?._id || task.projectId)) {
        if (!state.boardTasks.some((t) => t._id === task._id)) {
          state.boardTasks.push(task);
          kanban.renderBoard(state.boardTasks, task._id);
        }
      }
    },
    onTaskUpdated: (task) => {
      if (state.currentView === 'board' && state.activeProject?._id === (task.projectId?._id || task.projectId)) {
        const idx = state.boardTasks.findIndex((t) => t._id === task._id);
        if (idx >= 0) {
          state.boardTasks[idx] = task;
          kanban.renderBoard(state.boardTasks);
        }
      }
    },
    onTaskMoved: ({ task }) => {
      if (state.currentView === 'board' && state.activeProject?._id === (task.projectId?._id || task.projectId)) {
        const idx = state.boardTasks.findIndex((t) => t._id === task._id);
        if (idx >= 0) {
          state.boardTasks[idx] = task;
          kanban.renderBoard(state.boardTasks);
        }
      }
    },
    onTaskDeleted: ({ taskId }) => {
      modals.closeDetailIfMatching(taskId);
      state.boardTasks = state.boardTasks.filter((t) => t._id !== taskId);
      if (state.currentView === 'board') kanban.renderBoard(state.boardTasks);
    },
    onCommentCreated: ({ taskId }) => {
      modals.handleRealTimeComment(taskId);
    },
    onCommentDeleted: ({ taskId }) => {
      modals.handleRealTimeComment(taskId);
    },
    onProjectUpdated: (project) => {
      refreshProjectsCache();
      if (state.currentView === 'board' && state.activeProject?._id === project._id) {
        state.activeProject = project;
        renderBoardHeader(project);
      }
    },
    onProjectDeleted: ({ projectId }) => {
      refreshProjectsCache();
      if (state.currentView === 'board' && state.activeProject?._id === projectId) {
        showToast('This project was deleted by the owner.', 'info');
        switchView('projects');
      }
    },
    onMessage: (msg) => {
      if (state.currentView !== 'messages') return;
      const matchesProject =
        state.activeChannel.type === 'project' && msg.projectId === state.activeChannel.id;
      const matchesWs =
        state.activeChannel.type === 'workspace' &&
        !msg.projectId &&
        msg.workspaceId === state.activeChannel.id;
      if (matchesProject || matchesWs) {
        if (!state.channelMessages.some((m) => m._id === msg._id)) {
          state.channelMessages.push(msg);
          const feed = document.getElementById('messages-feed');
          if (feed.querySelector('.empty-state')) feed.innerHTML = '';
          feed.appendChild(renderMessageBubble(msg));
          feed.scrollTop = feed.scrollHeight;
        }
      }
    },
  });

  // Wire Sidebar & Navigation
  document.querySelectorAll('.sidebar-item[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  document.querySelectorAll('[data-nav-view]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.navView));
  });

  document.getElementById('open-sidebar-btn')?.addEventListener('click', () => {
    document.getElementById('app-sidebar')?.classList.add('is-open');
    document.getElementById('sidebar-backdrop')?.classList.add('is-open');
  });
  document.getElementById('close-sidebar-btn')?.addEventListener('click', closeMobileSidebar);
  document.getElementById('sidebar-backdrop')?.addEventListener('click', closeMobileSidebar);

  // Dropdowns (Workspace Switcher, Create, Profile)
  const wsBtn = document.getElementById('workspace-switcher-btn');
  const wsMenu = document.getElementById('workspace-dropdown');
  const createBtn = document.getElementById('topbar-create-btn');
  const createMenu = document.getElementById('create-dropdown');
  const profileBtn = document.getElementById('profile-menu-btn');
  const profileMenu = document.getElementById('profile-dropdown');

  wsBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    createMenu?.classList.remove('is-open');
    profileMenu?.classList.remove('is-open');
    const open = wsMenu?.classList.toggle('is-open');
    wsBtn.setAttribute('aria-expanded', String(Boolean(open)));
  });

  createBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    wsMenu?.classList.remove('is-open');
    profileMenu?.classList.remove('is-open');
    const open = createMenu?.classList.toggle('is-open');
    createBtn.setAttribute('aria-expanded', String(Boolean(open)));
  });

  profileBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    wsMenu?.classList.remove('is-open');
    createMenu?.classList.remove('is-open');
    const open = profileMenu?.classList.toggle('is-open');
    profileBtn.setAttribute('aria-expanded', String(Boolean(open)));
  });

  document.addEventListener('click', () => {
    wsMenu?.classList.remove('is-open');
    createMenu?.classList.remove('is-open');
    profileMenu?.classList.remove('is-open');
  });

  // Quick Action Buttons
  document.getElementById('new-workspace-menu-btn')?.addEventListener('click', () => modals.openWorkspaceModal());
  document.getElementById('quick-new-workspace')?.addEventListener('click', () => modals.openWorkspaceModal());
  document.getElementById('quick-new-project')?.addEventListener('click', () => modals.openProjectModal());
  document.getElementById('quick-new-template')?.addEventListener('click', () =>
    modals.openProjectModal(null, { useTemplate: true })
  );
  document.getElementById('quick-new-task')?.addEventListener('click', () => modals.openCreateTaskModal());
  document.getElementById('overview-new-project-btn')?.addEventListener('click', () => modals.openProjectModal());
  document.getElementById('overview-new-task-btn')?.addEventListener('click', () => modals.openCreateTaskModal());
  document.getElementById('projects-new-btn')?.addEventListener('click', () => modals.openProjectModal());
  document.getElementById('projects-template-btn')?.addEventListener('click', () =>
    modals.openProjectModal(null, { useTemplate: true })
  );
  document.getElementById('mytasks-new-btn')?.addEventListener('click', () => modals.openCreateTaskModal());
  document.getElementById('calendar-new-task-btn')?.addEventListener('click', () => modals.openCreateTaskModal());
  document.getElementById('team-invite-btn')?.addEventListener('click', () => modals.openInviteModal());

  // Calendar controls
  document.getElementById('calendar-prev-btn')?.addEventListener('click', () => {
    state.calendarDate = new Date(
      state.calendarDate.getFullYear(),
      state.calendarDate.getMonth() - 1,
      1
    );
    loadCalendarView();
  });
  document.getElementById('calendar-next-btn')?.addEventListener('click', () => {
    state.calendarDate = new Date(
      state.calendarDate.getFullYear(),
      state.calendarDate.getMonth() + 1,
      1
    );
    loadCalendarView();
  });
  document.getElementById('calendar-today-btn')?.addEventListener('click', () => {
    state.calendarDate = new Date();
    loadCalendarView();
  });

  // Team Messaging compose
  document.getElementById('message-compose-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('message-compose-input');
    const text = input.value.trim();
    if (!text) return;
    const btn = document.getElementById('message-send-btn');
    setButtonLoading(btn, true, '...');
    try {
      const payload = {
        text,
        workspaceId: state.activeWorkspace?._id,
        projectId: state.activeChannel.type === 'project' ? state.activeChannel.id : null,
      };
      const res = await apiRequest('/api/messages', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      input.value = '';
      if (!state.channelMessages.some((m) => m._id === res.message._id)) {
        state.channelMessages.push(res.message);
        const feed = document.getElementById('messages-feed');
        if (feed.querySelector('.empty-state')) feed.innerHTML = '';
        feed.appendChild(renderMessageBubble(res.message));
        feed.scrollTop = feed.scrollHeight;
      }
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  });

  // Board buttons & filters
  document.getElementById('board-back-btn')?.addEventListener('click', () => switchView('projects'));
  document.getElementById('board-invite-btn')?.addEventListener('click', () => {
    if (state.activeProject) modals.openInviteModal(state.activeProject._id);
  });
  document.getElementById('board-edit-project-btn')?.addEventListener('click', () => {
    if (state.activeProject) modals.openProjectModal(state.activeProject);
  });
  document.getElementById('board-add-task-btn')?.addEventListener('click', () => {
    if (state.activeProject) modals.openCreateTaskModal({ projectId: state.activeProject._id });
  });
  document.querySelectorAll('[data-quick-col]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.activeProject) {
        modals.openCreateTaskModal({
          projectId: state.activeProject._id,
          defaultStatus: btn.dataset.quickCol,
        });
      }
    });
  });

  [
    'board-search-input',
    'board-filter-priority',
    'board-filter-status',
    'board-filter-assignee',
    'board-filter-due',
    'board-sort-select',
  ].forEach((id) => {
    const el = document.getElementById(id);
    el?.addEventListener(id === 'board-search-input' ? 'input' : 'change', applyBoardFilters);
  });

  document.getElementById('projects-search-input')?.addEventListener('input', loadProjectsView);
  document.getElementById('projects-status-filter')?.addEventListener('change', loadProjectsView);

  [
    'mytasks-search',
    'mytasks-scope',
    'mytasks-status',
    'mytasks-priority',
    'mytasks-due',
    'mytasks-sort',
  ].forEach((id) => {
    const el = document.getElementById(id);
    el?.addEventListener(id === 'mytasks-search' ? 'input' : 'change', loadMyTasks);
  });

  // Notification Drawer
  document.getElementById('notif-bell-btn')?.addEventListener('click', openNotifDrawer);
  document.getElementById('close-notif-drawer-btn')?.addEventListener('click', closeNotifDrawer);
  document.getElementById('notif-drawer-backdrop')?.addEventListener('click', closeNotifDrawer);
  document.getElementById('drawer-mark-all-btn')?.addEventListener('click', markAllNotificationsRead);
  document.getElementById('notif-page-mark-all')?.addEventListener('click', markAllNotificationsRead);

  // Profile & Settings
  document.getElementById('dropdown-go-settings')?.addEventListener('click', () => switchView('settings'));
  document.getElementById('dropdown-toggle-theme')?.addEventListener('click', async () => {
    const next = state.user.themePreference === 'dark' ? 'light' : 'dark';
    try {
      const res = await apiRequest('/api/auth/profile', {
        method: 'PUT',
        body: JSON.stringify({ themePreference: next }),
      });
      state.user = res.user;
      updateCachedUser(res.user);
      renderUserChrome();
      if (state.currentView === 'settings') loadSettingsView();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('profile-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('save-profile-btn');
    const alertEl = document.getElementById('profile-alert');
    const payload = {
      name: document.getElementById('settings-name').value.trim(),
      jobTitle: document.getElementById('settings-title').value.trim(),
      avatarColor: state.selectedAvatarColor,
      themePreference: document.getElementById('settings-theme').value,
    };

    setButtonLoading(btn, true, 'Saving...');
    try {
      const res = await apiRequest('/api/auth/profile', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      state.user = res.user;
      updateCachedUser(res.user);
      renderUserChrome();
      loadSettingsView();
      if (alertEl) {
        alertEl.textContent = res.message;
        alertEl.className = 'form-alert is-visible is-success';
      }
      showToast('Profile saved.', 'success');
    } catch (err) {
      if (alertEl) {
        alertEl.textContent = err.message;
        alertEl.className = 'form-alert is-visible is-error';
      }
    } finally {
      setButtonLoading(btn, false);
    }
  });

  document.getElementById('password-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const alertEl = document.getElementById('password-alert');
    const btn = document.getElementById('save-password-btn');
    const currentPassword = document.getElementById('current-password').value;
    const newPassword = document.getElementById('change-new-password').value;
    const confirmPassword = document.getElementById('change-confirm-password').value;

    if (newPassword !== confirmPassword) {
      alertEl.textContent = 'New passwords do not match.';
      alertEl.className = 'form-alert is-visible is-error';
      return;
    }

    setButtonLoading(btn, true, 'Updating...');
    try {
      const res = await apiRequest('/api/auth/password', {
        method: 'PUT',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      e.currentTarget.reset();
      alertEl.textContent = res.message;
      alertEl.className = 'form-alert is-visible is-success';
      showToast('Password updated.', 'success');
    } catch (err) {
      alertEl.textContent = err.message;
      alertEl.className = 'form-alert is-visible is-error';
    } finally {
      setButtonLoading(btn, false);
    }
  });

  document.getElementById('sidebar-logout-btn')?.addEventListener('click', handleLogout);
  document.getElementById('dropdown-logout-btn')?.addEventListener('click', handleLogout);
  document.getElementById('settings-logout-btn')?.addEventListener('click', handleLogout);

  setupGlobalSearch();
});
