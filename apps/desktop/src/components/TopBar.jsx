import { useEffect, useState } from 'react';

export function TopBar({
  conversationTitle,
  status,
  hasMessages,
  isSidebarCollapsed,
  shortcuts,
  floatingStateLabel = 'Visible',
  onShowFloatingAssistant,
  keepOnScreen = true,
  onToggleKeepOnScreen,
  startWithWindows = false,
  onToggleStartWithWindows,
  onToggleSidebar,
  onSwitchToVoice,
  onOpenModeSelect,
  onClearChat,
  onOpenSettings,
}) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const formattedDate = now.toLocaleDateString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  const formattedTime = now.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  return (
    <header className="topbar">
      <div className="topbar__left">
        {isSidebarCollapsed && (
          <button
            type="button"
            className="icon-button"
            onClick={onToggleSidebar}
            title="Expand sidebar"
            aria-label="Expand sidebar"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>
        )}

        <div className="topbar__title-group">
          <h1 className="topbar__title">{conversationTitle}</h1>
          <div className={`status-pill status-pill--${status.toLowerCase()}`} role="status">
            <span className="status-pill__dot" aria-hidden="true" />
            <span className="status-pill__text">{status}</span>
          </div>
        </div>
      </div>

      <div className="topbar__right">
        {onShowFloatingAssistant && (
          <button
            type="button"
            className="floating-assistant-cta"
            onClick={onShowFloatingAssistant}
            title={`Show ASTRIX Floating Assistant (${floatingStateLabel})`}
          >
            <svg
              viewBox="0 0 24 24"
              width="14"
              height="14"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <rect x="3" y="4" width="18" height="14" rx="2.5" />
              <rect x="11" y="10" width="8" height="5" rx="1.2" fill="currentColor" fillOpacity="0.3" />
            </svg>
            <span>✦ SHOW ASTRIX FLOATING ASSISTANT</span>
            <span className="floating-assistant-cta__status">{String(floatingStateLabel).toUpperCase()}</span>
          </button>
        )}

        {onToggleKeepOnScreen && (
          <button
            type="button"
            className="ghost-btn"
            aria-pressed={Boolean(keepOnScreen)}
            onClick={onToggleKeepOnScreen}
            title="Keep ASTRIX Floating Assistant on top of other windows"
          >
            KEEP ON SCREEN: {keepOnScreen ? 'ON' : 'OFF'}
          </button>
        )}

        {onToggleStartWithWindows && (
          <button
            type="button"
            className="ghost-btn"
            aria-pressed={Boolean(startWithWindows)}
            onClick={onToggleStartWithWindows}
            title="Start ASTRIX Floating Assistant with Windows"
          >
            START WITH WINDOWS: {startWithWindows ? 'ON' : 'OFF'}
          </button>
        )}

        <button
          type="button"
          className="ghost-btn"
          onClick={onSwitchToVoice}
          title={`Switch to Voice Mode (${shortcuts?.inAppChordVoice || 'Tab+V'})`}
        >
          Voice Mode ({shortcuts?.inAppChordVoice || 'Tab+V'})
        </button>

        <button
          type="button"
          className="ghost-btn"
          onClick={onOpenModeSelect}
          title="Return to mode selection"
        >
          Modes
        </button>

        <button
          type="button"
          className="ghost-btn"
          onClick={onClearChat}
          disabled={!hasMessages}
          title="Clear current task run"
        >
          Clear
        </button>

        <div className="clock-display" aria-label="Current date and time">
          <span className="clock-display__time">{formattedTime}</span>
          <span className="clock-display__date">{formattedDate}</span>
        </div>

        <button
          type="button"
          className="icon-button"
          onClick={onOpenSettings}
          title="Open settings"
          aria-label="Open settings"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
            />
            <circle cx="12" cy="12" r="3" />
          </svg>
        </button>
      </div>
    </header>
  );
}
