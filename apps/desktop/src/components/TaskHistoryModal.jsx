import { useEffect } from 'react';

export function TaskHistoryModal({
  task,
  isBusy = false,
  onClose,
  onRerunTask,
}) {
  useEffect(() => {
    if (!task) {
      return undefined;
    }
    function handleEscape(event) {
      if (event.key === 'Escape') {
        onClose?.();
      }
    }
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [task, onClose]);

  if (!task) {
    return null;
  }

  const timeLabel = task.updatedAt
    ? new Date(task.updatedAt).toLocaleString()
    : task.createdAt
      ? new Date(task.createdAt).toLocaleString()
      : 'Previous session';

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="task-history-modal-title"
      onClick={onClose}
    >
      <div className="modal-panel" onClick={(event) => event.stopPropagation()}>
        <div className="modal-panel__header">
          <div>
            <h2 id="task-history-modal-title" className="modal-panel__title">
              Persisted Task Run
            </h2>
            <p className="modal-panel__subtitle">
              {task.sourceMode === 'voice' ? 'Voice command' : 'Text command'} · {timeLabel}
            </p>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label="Close task details"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <div className="modal-panel__body">
          <div className="task-inspector__summary">
            <div className="task-inspector__top-row">
              <span className={`task-history-badge task-history-badge--${task.displayState}`}>
                {task.displayStatusLabel}
              </span>
              <span className="plan-card__progress">
                {task.completedSteps}/{task.totalSteps} steps
              </span>
            </div>
            <p className="task-inspector__instruction">{task.instruction}</p>
            <p className="task-inspector__status-msg">{task.statusMessage}</p>
          </div>

          {task.wasInterrupted && (
            <div className="auth-alert auth-alert--warn" role="status">
              This task was interrupted when the previous session ended. Completed steps and
              sensitive execution parameters are never re-run automatically. Click{' '}
              <strong>Rerun Task</strong> below only if you want to plan and run it fresh.
            </div>
          )}

          {task.steps && task.steps.length > 0 && (
            <div className="setting-field">
              <span className="setting-field__label">Recorded Step Summary</span>
              <ol className="device-list">
                {task.steps.map((step, index) => (
                  <li key={`${step.stepId}-${index}`} className="device-item">
                    <div>
                      <div className="device-item__name">
                        {index + 1}. {step.label}
                      </div>
                      <div className="device-item__meta">
                        {step.actionId} · {step.status}
                        {step.resultMessage ? ` — ${step.resultMessage}` : ''}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          )}

          <div className="modal-panel__footer-actions">
            <button
              type="button"
              className="primary-btn"
              disabled={isBusy}
              onClick={() => onRerunTask?.(task)}
            >
              Rerun Task
            </button>
            <button type="button" className="ghost-btn" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
