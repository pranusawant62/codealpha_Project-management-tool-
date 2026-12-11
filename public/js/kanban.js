import { apiRequest } from './api.js';
import { escapeHtml, getInitials, showToast } from './motion.js';

const COLUMNS = ['backlog', 'todo', 'in_progress', 'done'];
const PRIORITY_LABELS = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
};

export function createKanbanController({ getState, onOpenTask, onTasksChanged }) {
  const sortables = [];

  function destroySortables() {
    while (sortables.length) {
      const instance = sortables.pop();
      instance.destroy();
    }
  }

  function formatDueDate(dueDate, status) {
    if (!dueDate) return null;
    const d = new Date(dueDate);
    if (Number.isNaN(d.getTime())) return null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const isOverdue = status !== 'done' && d < today;
    const label = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    return { label, isOverdue };
  }

  function buildTaskCard(task, animateEnter = false) {
    const card = document.createElement('article');
    card.className = `task-card${animateEnter ? ' is-entering' : ''}`;
    card.dataset.taskId = task._id;
    card.tabIndex = 0;

    const labelsHtml =
      Array.isArray(task.labels) && task.labels.length
        ? `<div class="task-labels">${task.labels
            .map((l) => `<span class="task-label-chip">${escapeHtml(l)}</span>`)
            .join('')}</div>`
        : '';

    const due = formatDueDate(task.dueDate, task.status);
    const dueHtml = due
      ? `<span class="task-due${due.isOverdue ? ' is-overdue' : ''}">
           <i data-lucide="calendar" style="width:12px;height:12px;"></i>
           <span>${escapeHtml(due.label)}</span>
         </span>`
      : '<span></span>';

    const assigneeHtml = task.assignedTo
      ? `<span class="avatar avatar-sm" title="${escapeHtml(task.assignedTo.name)}" style="background:${escapeHtml(
          task.assignedTo.avatarColor || '#8B7CF6'
        )};">${escapeHtml(getInitials(task.assignedTo.name))}</span>`
      : '';

    const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
    const doneSubtasks = subtasks.filter((s) => s.completed).length;
    const deps = Array.isArray(task.dependencies) ? task.dependencies : [];
    const blockedCount = deps.filter((d) => d && d.status && d.status !== 'done').length;
    const attachCount = Array.isArray(task.attachments) ? task.attachments.length : 0;

    const metaChips = [];
    if (subtasks.length) {
      metaChips.push(
        `<span class="task-due" title="Subtasks"><i data-lucide="check-square" style="width:12px;height:12px;"></i>${doneSubtasks}/${subtasks.length}</span>`
      );
    }
    if (blockedCount > 0) {
      metaChips.push(
        `<span class="task-due is-overdue" title="Blocked by ${blockedCount} incomplete task(s)"><i data-lucide="link-2" style="width:12px;height:12px;"></i>Blocked (${blockedCount})</span>`
      );
    }
    if (attachCount > 0) {
      metaChips.push(
        `<span class="task-due" title="Attachments"><i data-lucide="paperclip" style="width:12px;height:12px;"></i>${attachCount}</span>`
      );
    }

    card.innerHTML = `
      <div class="task-card-title">${escapeHtml(task.title)}</div>
      ${task.description ? `<p class="task-card-desc">${escapeHtml(task.description)}</p>` : ''}
      ${labelsHtml}
      ${
        metaChips.length
          ? `<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px;">${metaChips.join('')}</div>`
          : ''
      }
      <div class="task-card-footer">
        <div style="display:flex;align-items:center;gap:8px;">
          <span class="badge badge-priority-${escapeHtml(task.priority)}">${
      PRIORITY_LABELS[task.priority] || 'Medium'
    }</span>
          ${dueHtml}
        </div>
        ${assigneeHtml}
      </div>
    `;

    card.addEventListener('click', () => onOpenTask(task._id));
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onOpenTask(task._id);
      }
    });

    return card;
  }

  function updateColumnCounts() {
    for (const status of COLUMNS) {
      const list = document.querySelector(`[data-col-list="${status}"]`);
      const badge = document.querySelector(`[data-count-for="${status}"]`);
      if (list && badge) {
        badge.textContent = String(list.querySelectorAll('.task-card').length);
      }
    }
    const project = getState().activeProject;
    if (project) {
      const total = COLUMNS.reduce((acc, st) => {
        const list = document.querySelector(`[data-col-list="${st}"]`);
        return acc + (list ? list.querySelectorAll('.task-card').length : 0);
      }, 0);
      const doneList = document.querySelector('[data-col-list="done"]');
      const done = doneList ? doneList.querySelectorAll('.task-card').length : 0;
      const pct = total > 0 ? Math.round((done / total) * 100) : 0;
      const badge = document.getElementById('board-completion-badge');
      if (badge) badge.textContent = `${pct}% Done`;
    }
  }

  function renderBoard(tasks, newlyAddedId = null) {
    destroySortables();

    for (const status of COLUMNS) {
      const list = document.querySelector(`[data-col-list="${status}"]`);
      if (list) list.innerHTML = '';
    }

    const statusFilter = document.getElementById('board-filter-status')?.value || '';
    document.querySelectorAll('.kanban-column').forEach((col) => {
      const colStatus = col.dataset.status;
      col.style.display = !statusFilter || statusFilter === colStatus ? 'flex' : 'none';
    });

    for (const task of tasks) {
      const list = document.querySelector(`[data-col-list="${task.status}"]`);
      if (list) {
        list.appendChild(buildTaskCard(task, task._id === newlyAddedId));
      }
    }

    if (window.lucide) {
      window.lucide.createIcons({ nodes: Array.from(document.querySelectorAll('#kanban-board [data-lucide]')) });
    }

    updateColumnCounts();
    initSortableColumns();
  }

  function initSortableColumns() {
    if (typeof window.Sortable !== 'function') return;
    const isViewer = getState().activeProjectRole === 'viewer';

    for (const status of COLUMNS) {
      const listEl = document.querySelector(`[data-col-list="${status}"]`);
      const colEl = listEl?.closest('.kanban-column');
      if (!listEl) continue;

      const sortable = new window.Sortable(listEl, {
        group: 'teamflow-kanban',
        disabled: isViewer,
        animation: 180,
        ghostClass: 'sortable-ghost',
        chosenClass: 'sortable-chosen',
        draggable: '.task-card',
        delayOnTouchOnly: true,
        delay: 120,
        onStart: () => {
          colEl?.classList.add('is-drag-over');
        },
        onMove: (evt) => {
          document.querySelectorAll('.kanban-column').forEach((c) => c.classList.remove('is-drag-over'));
          evt.to?.closest('.kanban-column')?.classList.add('is-drag-over');
        },
        onEnd: async (evt) => {
          document.querySelectorAll('.kanban-column').forEach((c) => c.classList.remove('is-drag-over'));

          const taskId = evt.item?.dataset?.taskId;
          const targetStatus = evt.to?.dataset?.colList;
          const newIndex = evt.newIndex ?? 0;

          if (!taskId || !targetStatus) return;

          const orderedIds = Array.from(evt.to.querySelectorAll('.task-card')).map(
            (el) => el.dataset.taskId
          );

          // Update local state immediately for snappy UX
          const tasks = getState().boardTasks;
          const taskObj = tasks.find((t) => t._id === taskId);
          const prevStatus = taskObj?.status;
          const prevOrder = taskObj?.order;
          if (taskObj) {
            taskObj.status = targetStatus;
            taskObj.order = newIndex;
          }
          updateColumnCounts();

          try {
            const res = await apiRequest(`/api/tasks/${taskId}/move`, {
              method: 'PATCH',
              body: JSON.stringify({
                status: targetStatus,
                order: newIndex,
                orderedIds,
              }),
            });
            if (taskObj && res.task) {
              Object.assign(taskObj, res.task);
            }
            onTasksChanged?.();
          } catch (err) {
            // Rollback on failure
            if (taskObj) {
              taskObj.status = prevStatus;
              taskObj.order = prevOrder;
            }
            showToast(err.message || 'Could not save task position.', 'error');
            renderBoard(getState().boardTasks);
          }
        },
      });

      sortables.push(sortable);
    }
  }

  return {
    renderBoard,
    updateColumnCounts,
  };
}
