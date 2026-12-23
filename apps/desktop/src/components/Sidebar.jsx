export function Sidebar({
  assistantName,
  conversations,
  activeConversationId,
  isCollapsed,
  onToggleCollapse,
  onNewConversation,
  onSelectConversation,
  onOpenSettings,
}) {
  return (
    <aside className={`sidebar ${isCollapsed ? 'sidebar--collapsed' : ''}`} aria-label="Sidebar">
      <div className="sidebar__header">
        <div className="brand">
          <div className="brand__logo" aria-hidden="true">
            <svg viewBox="0 0 32 32" width="22" height="22">
              <circle
                cx="16"
                cy="16"
                r="13"
                fill="none"
                stroke="#00d4ff"
                strokeWidth="1.8"
                strokeDasharray="18 6"
              />
              <circle cx="16" cy="16" r="6" fill="#00d4ff" opacity="0.85" />
            </svg>
          </div>
          {!isCollapsed && (
            <div className="brand__text">
              <span className="brand__name">{assistantName}</span>
              <span className="brand__tag">Desktop Core</span>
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
          title="New conversation"
        >
          <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14M5 12h14" />
          </svg>
          {!isCollapsed && <span>New Conversation</span>}
        </button>
      </div>

      {!isCollapsed && (
        <div className="sidebar__history">
          <div className="sidebar__section-label">Chat History</div>
          <ul className="history-list">
            {conversations.map((conversation) => {
              const isActive = conversation.id === activeConversationId;
              const lastMessage = conversation.messages[conversation.messages.length - 1];

              return (
                <li key={conversation.id}>
                  <button
                    type="button"
                    className={`history-item ${isActive ? 'history-item--active' : ''}`}
                    onClick={() => onSelectConversation(conversation.id)}
                  >
                    <div className="history-item__top">
                      <span className="history-item__title">{conversation.title}</span>
                      <span className="history-item__time">{conversation.updatedAt}</span>
                    </div>
                    <div className="history-item__preview">
                      {lastMessage ? lastMessage.content : 'Ready for new prompt'}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="sidebar__footer">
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
      </div>
    </aside>
  );
}
