import { useEffect } from 'react';
import { ASSISTANT_STATUSES } from '../data/demoAssistant.js';

export function SettingsModal({
  isOpen,
  assistantName,
  status,
  reducedMotion,
  permissions,
  onClose,
  onChangeAssistantName,
  onChangeStatus,
  onToggleReducedMotion,
  onUpdatePermissions,
  onClearChat,
}) {
  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }

    function handleEscape(event) {
      if (event.key === 'Escape') {
        onClose();
      }
    }

    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const desktopInfo = typeof window !== 'undefined' ? window.desktopAPI : null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={onClose}
    >
      <div className="modal-panel" onClick={(event) => event.stopPropagation()}>
        <div className="modal-panel__header">
          <div>
            <h2 id="settings-modal-title" className="modal-panel__title">
              Assistant Settings & Permission Policy
            </h2>
            <p className="modal-panel__subtitle">
              4-category risk-based permission boundaries enforced in the Electron main process
            </p>
          </div>
          <button
            type="button"
            className="icon-button"
            onClick={onClose}
            aria-label="Close settings"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <div className="modal-panel__body">
          <label className="setting-field">
            <span className="setting-field__label">Assistant Name</span>
            <input
              type="text"
              className="setting-input"
              value={assistantName}
              onChange={(event) => onChangeAssistantName(event.target.value)}
              placeholder="Personal AI"
            />
          </label>

          <div className="setting-field">
            <span className="setting-field__label">A. Normal Actions (Automatic when enabled)</span>

            <label className="setting-toggle">
              <div>
                <span className="setting-field__label">Allow Ordinary Apps, Folders & Searches</span>
                <span className="setting-field__hint">
                  Open Notepad/VS Code/Chrome, open Downloads, list files, and search the web directly.
                </span>
              </div>
              <input
                type="checkbox"
                checked={permissions.allowSafeActions}
                onChange={() =>
                  onUpdatePermissions({
                    ...permissions,
                    allowSafeActions: !permissions.allowSafeActions,
                  })
                }
              />
            </label>

            <label className="setting-toggle">
              <div>
                <span className="setting-field__label">Allow Workspace Files & Code Workflows</span>
                <span className="setting-field__hint">
                  Create folders/new files, write code, read workspace files, and open files in VS Code.
                </span>
              </div>
              <input
                type="checkbox"
                checked={permissions.allowWorkspaceFiles}
                onChange={() =>
                  onUpdatePermissions({
                    ...permissions,
                    allowWorkspaceFiles: !permissions.allowWorkspaceFiles,
                  })
                }
              />
            </label>
          </div>

          <div className="setting-field">
            <span className="setting-field__label">B–D. Protected Categories (Always Confirm)</span>

            <label className="setting-toggle setting-toggle--locked">
              <div>
                <span className="setting-field__label">B. Financial Applications</span>
                <span className="setting-field__hint">
                  PhonePe, Google Pay, Paytm, banking, UPI, and investment apps always require confirmation.
                </span>
              </div>
              <input type="checkbox" checked readOnly disabled />
            </label>

            <label className="setting-toggle setting-toggle--locked">
              <div>
                <span className="setting-field__label">C. Authentication & Login</span>
                <span className="setting-field__hint">
                  Sign-in workflows and account security pages always require confirmation; secrets are never collected.
                </span>
              </div>
              <input type="checkbox" checked readOnly disabled />
            </label>

            <label className="setting-toggle setting-toggle--locked">
              <div>
                <span className="setting-field__label">D. High-Impact & Destructive Actions</span>
                <span className="setting-field__hint">
                  Payments, deleting files, and overwriting existing files always require per-action approval.
                </span>
              </div>
              <input type="checkbox" checked readOnly disabled />
            </label>
          </div>

          <div className="setting-field">
            <span className="setting-field__label">Preview Core Status</span>
            <div className="status-selector">
              {ASSISTANT_STATUSES.map((item) => (
                <button
                  key={item}
                  type="button"
                  className={`status-option ${status === item ? 'status-option--active' : ''}`}
                  onClick={() => onChangeStatus(item)}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>

          <label className="setting-toggle">
            <div>
              <span className="setting-field__label">Reduced Core Motion</span>
              <span className="setting-field__hint">
                Slows orbital core animations while keeping visual indicators active.
              </span>
            </div>
            <input
              type="checkbox"
              checked={reducedMotion}
              onChange={onToggleReducedMotion}
            />
          </label>

          <div className="setting-meta">
            <div className="setting-meta__row">
              <span>Desktop Shell</span>
              <span>{desktopInfo?.appName || 'Browser Preview'}</span>
            </div>
            <div className="setting-meta__row">
              <span>Platform</span>
              <span>{desktopInfo?.platform || 'web'}</span>
            </div>
            <div className="setting-meta__row">
              <span>Theme</span>
              <span>Permanent Light Mode</span>
            </div>
          </div>
        </div>

        <div className="modal-panel__footer">
          <button type="button" className="ghost-btn" onClick={onClearChat}>
            Clear Active Chat
          </button>
          <button type="button" className="primary-btn" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
