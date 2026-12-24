import { useState } from 'react';
import { AssistantCore } from './AssistantCore.jsx';

export function ModeSelectionScreen({
  userProfile,
  lastSelectedMode,
  shortcuts,
  reducedMotion,
  onSelectMode,
  onOpenSettings,
  onLogout,
}) {
  const [rememberChoice, setRememberChoice] = useState(true);
  const displayName = userProfile?.displayName || userProfile?.email || 'User';

  return (
    <div className="mode-shell">
      <div className="ambient-grid" aria-hidden="true" />

      <header className="mode-topbar">
        <div className="mode-brand">
          <img
            src="./astrix-logo.png"
            alt="ASTRIX"
            className="astrix-logo astrix-logo--header"
          />
          <span className="mode-brand__sub">Device Automation Control</span>
        </div>

        <div className="mode-topbar__actions">
          <span className="mode-user-chip">{displayName}</span>
          <button type="button" className="ghost-btn" onClick={onOpenSettings}>
            Settings
          </button>
          <button type="button" className="ghost-btn" onClick={onLogout}>
            Logout
          </button>
        </div>
      </header>

      <main className="mode-main">
        <div className="mode-hero">
          <AssistantCore status="Idle" compact={false} reducedMotion={reducedMotion} />
          <h1 className="mode-hero__title">Choose how to control your device</h1>
          <p className="mode-hero__subtitle">
            Both modes execute validated, permission-guarded workflows on your authorized Windows PC
            and sync task results to your account.
          </p>
        </div>

        <div className="mode-cards">
          <button
            type="button"
            className={`mode-card mode-card--voice ${
              lastSelectedMode === 'voice' ? 'mode-card--recommended' : ''
            }`}
            onClick={() => onSelectMode('voice', rememberChoice)}
          >
            <div className="mode-card__top">
              <span className="mode-card__badge">Voice Control</span>
              <span className="mode-card__shortcut">{shortcuts.inAppChordVoice}</span>
            </div>
            <h2 className="mode-card__title">Go with Voice</h2>
            <p className="mode-card__desc">
              Speak natural instructions through the glowing ASTRIX core orb with live listening
              state, execution feedback, mute, stop, and cancel controls.
            </p>
            <div className="mode-card__meta">
              <span>Example: &ldquo;ASTRIX, open Instagram.&rdquo;</span>
              <span>Global shortcut: {shortcuts.globalVoice.replace('CommandOrControl', 'Ctrl')}</span>
            </div>
          </button>

          <button
            type="button"
            className={`mode-card mode-card--chat ${
              lastSelectedMode === 'chat' ? 'mode-card--recommended' : ''
            }`}
            onClick={() => onSelectMode('chat', rememberChoice)}
          >
            <div className="mode-card__top">
              <span className="mode-card__badge">Command Center</span>
              <span className="mode-card__shortcut">{shortcuts.inAppChordChat}</span>
            </div>
            <h2 className="mode-card__title">Go with Chat</h2>
            <p className="mode-card__desc">
              Type focused instructions in a streamlined command workspace prioritizing execution
              steps, live verification, and task controls instead of chat bubbles.
            </p>
            <div className="mode-card__meta">
              <span>Example: &ldquo;Open VS Code and create a Java project.&rdquo;</span>
              <span>Global shortcut: {shortcuts.globalChat.replace('CommandOrControl', 'Ctrl')}</span>
            </div>
          </button>
        </div>

        <label className="mode-remember">
          <input
            type="checkbox"
            checked={rememberChoice}
            onChange={(e) => setRememberChoice(e.target.checked)}
          />
          <span>Remember my selected mode for future sessions (switch anytime with Tab+V / Tab+C)</span>
        </label>
      </main>
    </div>
  );
}
