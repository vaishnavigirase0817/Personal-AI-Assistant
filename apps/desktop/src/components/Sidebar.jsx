export function Sidebar({
  assistantName,
  userProfile,
  conversations,
  persistedTasks = [],
  activeConversationId,
  isCollapsed,
  onToggleCollapse,
  onNewConversation,
  onSelectConversation,
  onDeleteConversation,
  onInspectPersistedTask,
  onOpenSettings,
  onLogout,
}) {
  const displayName = userProfile?.displayName || userProfile?.email || 'User';
  const initials = displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');

  return (
    <aside className={`sidebar ${isCollapsed ? 'sidebar--collapsed' : ''}`} aria-label="Sidebar">
      <div className="sidebar__header">
        <div className="brand">
          <img
            src="./astrix-logo.png"
            alt={assistantName}
            className={`astrix-logo ${
              isCollapsed ? 'astrix-logo--sidebar-collapsed' : 'astrix-logo--sidebar'
            }`}
          />
          {!isCollapsed && (
            <div className="brand__text">
              <span className="brand__tag">Automation Core</span>
            </div>
          )}
        </div>

        <button
          type="button"
          className="icon-button"
          onClick={onToggleCollapse}
          title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
            {isCollapsed ? (
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 6l6 6-6 6" />
            ) : (
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 6l-6 6 6 6" />
            )}
          </svg>
        </button>
      </div>

      <div className="sidebar__actions">
        <button
          type="button"
          className="new-chat-btn"
          onClick={onNewConversation}
          title="New task run"
        >
          <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14M5 12h14" />
          </svg>
          {!isCollapsed && <span>New Task Run</span>}
        </button>
      </div>

      {!isCollapsed && (
        <div className="sidebar__history">
          <div className="sidebar__section-label">Task History</div>
          <ul className="history-list">
            {conversations.map((conversation) => {
              const isActive = conversation.id === activeConversationId;
              const lastMessage = conversation.messages?.[conversation.messages.length - 1];
              const previewText =
                lastMessage?.content ||
                conversation.lastMessagePreview ||
                'Ready for task command';

              return (
                <li key={conversation.id} className="history-row">
                  <button
                    type="button"
                    className={`history-item ${isActive ? 'history-item--active' : ''}`}
                    onClick={() => onSelectConversation(conversation.id)}
                  >
                    <div className="history-item__top">
                      <span className="history-item__title">{conversation.title}</span>
                      <span className="history-item__time">{conversation.updatedAtLabel}</span>
                    </div>
                    <div className="history-item__preview">{previewText}</div>
                  </button>
                  {conversations.length > 1 && (
                    <button
                      type="button"
                      className="history-delete-btn"
                      onClick={() => onDeleteConversation(conversation.id)}
                      title="Delete conversation"
                      aria-label={`Delete ${conversation.title}`}
                    >
                      ×
                    </button>
                  )}
                </li>
              );
            })}
          </ul>

          {persistedTasks.length > 0 && (
            <div className="sidebar__persisted">
              <div className="sidebar__section-label sidebar__section-label--spaced">
                Persisted Task Runs
              </div>
              <ul className="history-list history-list--compact">
                {persistedTasks.slice(0, 10).map((task) => (
                  <li key={task.taskId} className="history-row">
                    <button
                      type="button"
                      className="history-item history-item--compact"
                      onClick={() => onInspectPersistedTask?.(task)}
                      title={task.instruction}
                    >
                      <div className="history-item__top">
                        <span className="history-item__title">{task.instruction}</span>
                        <span className={`task-history-badge task-history-badge--${task.displayState}`}>
                          {task.displayStatusLabel}
                        </span>
                      </div>
                      <div className="history-item__preview">
                        {task.completedSteps}/{task.totalSteps} steps ·{' '}
                        {task.sourceMode === 'voice' ? 'Voice' : 'Command'}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <div className="sidebar__footer">
        {!isCollapsed && (
          <div className="user-pill" title={userProfile?.email || displayName}>
            <span className="user-pill__avatar" aria-hidden="true">
              {initials || 'U'}
            </span>
            <div className="user-pill__info">
              <span className="user-pill__name">{displayName}</span>
              <span className="user-pill__email">{userProfile?.email || ''}</span>
            </div>
          </div>
        )}

        <div className="sidebar__footer-actions">
          <button
            type="button"
            className="sidebar-footer-btn"
            onClick={onOpenSettings}
            title="Settings"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
              />
              <circle cx="12" cy="12" r="3" />
            </svg>
            {!isCollapsed && <span>Settings</span>}
          </button>

          <button
            type="button"
            className="sidebar-footer-btn sidebar-footer-btn--logout"
            onClick={onLogout}
            title="Sign out"
            aria-label="Sign out"
          >
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2h6a2 2 0 012 2v1"
              />
            </svg>
            {!isCollapsed && <span>Logout</span>}
          </button>
        </div>
      </div>
    </aside>
  );
}
