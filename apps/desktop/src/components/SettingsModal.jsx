import { useEffect, useState } from 'react';
import { ASSISTANT_STATUSES } from '../data/demoAssistant.js';

export function SettingsModal({
  isOpen,
  userProfile,
  devices,
  assistantName,
  status,
  reducedMotion,
  permissions,
  preferredMode,
  wakeWordEnabled,
  voiceModel = 'base.en',
  voiceEngineStatus = null,
  backgroundSettings = null,
  shortcuts,
  onClose,
  onSaveProfile,
  onRegisterCurrentDevice,
  onUnregisterDevice,
  onChangeAssistantName,
  onChangeStatus,
  onToggleReducedMotion,
  onUpdatePermissions,
  onChangePreferredMode,
  onToggleWakeWord,
  onChangeVoiceModel,
  onSetupWhisper,
  onUpdateBackgroundSettings,
  onSaveShortcuts,
  onClearChat,
  onLogout,
}) {
  const [activeTab, setActiveTab] = useState('permissions'); // 'permissions' | 'voice_shortcuts' | 'profile' | 'devices'
  const [draftProfileName, setDraftProfileName] = useState(null);
  const [profileFeedback, setProfileFeedback] = useState('');
  const [draftGlobalVoice, setDraftGlobalVoice] = useState(null);
  const [draftGlobalChat, setDraftGlobalChat] = useState(null);
  const [shortcutFeedback, setShortcutFeedback] = useState('');
  const [whisperFeedback, setWhisperFeedback] = useState('');
  const [isSettingUpWhisper, setIsSettingUpWhisper] = useState(false);
  const profileNameInput = draftProfileName ?? (userProfile?.displayName || '');
  const globalVoiceInput = draftGlobalVoice ?? (shortcuts?.globalVoice || 'CommandOrControl+Shift+V');
  const globalChatInput = draftGlobalChat ?? (shortcuts?.globalChat || 'CommandOrControl+Shift+C');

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

  async function handleProfileSubmit(event) {
    event.preventDefault();
    setProfileFeedback('');
    if (!profileNameInput.trim()) {
      setProfileFeedback('Display name cannot be empty.');
      return;
    }
    try {
      await onSaveProfile({ displayName: profileNameInput.trim() });
      setDraftProfileName(null);
      setProfileFeedback('Profile saved.');
    } catch (error) {
      setProfileFeedback(error.message || 'Could not update profile.');
    }
  }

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
              Account, Devices & Permission Policy
            </h2>
            <p className="modal-panel__subtitle">
              User-scoped settings for {userProfile?.email || 'authenticated account'}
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

        <div className="modal-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'permissions'}
            className={`modal-tab ${activeTab === 'permissions' ? 'modal-tab--active' : ''}`}
            onClick={() => setActiveTab('permissions')}
          >
            Permissions &amp; Core
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'voice_shortcuts'}
            className={`modal-tab ${activeTab === 'voice_shortcuts' ? 'modal-tab--active' : ''}`}
            onClick={() => setActiveTab('voice_shortcuts')}
          >
            Voice &amp; Shortcuts
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'profile'}
            className={`modal-tab ${activeTab === 'profile' ? 'modal-tab--active' : ''}`}
            onClick={() => setActiveTab('profile')}
          >
            Profile
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'devices'}
            className={`modal-tab ${activeTab === 'devices' ? 'modal-tab--active' : ''}`}
            onClick={() => setActiveTab('devices')}
          >
            Devices ({devices.length})
          </button>
        </div>

        <div className="modal-panel__body">
          {activeTab === 'voice_shortcuts' && (
            <>
              <div className="setting-field">
                <span className="setting-field__label">Default Startup Mode</span>
                <div className="status-selector">
                  {[
                    { id: null, label: 'Ask After Login' },
                    { id: 'voice', label: 'Voice Mode' },
                    { id: 'chat', label: 'Command Mode' },
                  ].map((option) => (
                    <button
                      key={String(option.id)}
                      type="button"
                      className={`status-option ${
                        preferredMode === option.id ? 'status-option--active' : ''
                      }`}
                      onClick={() => onChangePreferredMode(option.id)}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="setting-toggle">
                <div>
                  <span className="setting-field__label">
                    Require &ldquo;ASTRIX&rdquo; Wake Phrase
                  </span>
                  <span className="setting-field__hint">
                    When enabled in Voice mode, spoken transcripts only trigger actions if they start
                    with &ldquo;ASTRIX&rdquo;. Microphone capture activates only when you click
                    Start Listening.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(wakeWordEnabled)}
                  onChange={onToggleWakeWord}
                />
              </label>

              <div className="setting-meta">
                <div className="setting-meta__row">
                  <span>In-App Voice Chord</span>
                  <code>{shortcuts?.inAppChordVoice || 'Tab+V'}</code>
                </div>
                <div className="setting-meta__row">
                  <span>In-App Command Chord</span>
                  <code>{shortcuts?.inAppChordChat || 'Tab+C'}</code>
                </div>
              </div>

              {desktopInfo && (
                <div className="setting-field">
                  <span className="setting-field__label">
                    Offline Speech Recognition Engine (Whisper)
                  </span>
                  <span className="setting-field__hint">
                    Runs 100% locally via faster-whisper without sending voice recordings to cloud
                    servers. Recommended for this CPU: base.en (~141 MB, ~1.5s latency).
                  </span>
                  <div className="status-selector">
                    {[
                      { id: 'base.en', label: 'base.en (Recommended)' },
                      { id: 'small.en', label: 'small.en (Higher Accuracy, Slower)' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`status-option ${
                          voiceModel === opt.id ? 'status-option--active' : ''
                        }`}
                        onClick={() => onChangeVoiceModel?.(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <div className="setting-meta">
                    <div className="setting-meta__row">
                      <span>Offline Status</span>
                      <strong>
                        {voiceEngineStatus?.whisperReadyOffline
                          ? `Ready Offline (${voiceEngineStatus.whisperModel || voiceModel})`
                          : voiceEngineStatus?.whisperRuntimeInstalled
                            ? 'Model Not Cached'
                            : 'Python Runtime Missing'}
                      </strong>
                    </div>
                    <div className="setting-meta__row">
                      <span>Restricted Fallback</span>
                      <span>
                        {voiceEngineStatus?.sapiFallbackAvailable
                          ? 'Windows SAPI Command Grammar (Short Commands)'
                          : 'Unavailable'}
                      </span>
                    </div>
                  </div>
                  <div className="inline-input-row">
                    <button
                      type="button"
                      className="primary-btn"
                      disabled={isSettingUpWhisper}
                      onClick={async () => {
                        if (!onSetupWhisper) return;
                        setIsSettingUpWhisper(true);
                        setWhisperFeedback('');
                        try {
                          const res = await onSetupWhisper(voiceModel);
                          setWhisperFeedback(res?.message || 'Setup checked.');
                        } finally {
                          setIsSettingUpWhisper(false);
                        }
                      }}
                    >
                      {isSettingUpWhisper
                        ? 'Preparing Offline Model...'
                        : 'Verify / Download Whisper Model'}
                    </button>
                    {whisperFeedback && (
                      <span className="setting-field__hint">{whisperFeedback}</span>
                    )}
                  </div>
                </div>
              )}

              <form
                className="setting-field"
                onSubmit={async (event) => {
                  event.preventDefault();
                  setShortcutFeedback('');
                  const res = await onSaveShortcuts({
                    globalVoice: globalVoiceInput,
                    globalChat: globalChatInput,
                  });
                  if (res?.ok) {
                    setDraftGlobalVoice(null);
                    setDraftGlobalChat(null);
                    setShortcutFeedback(
                      desktopInfo
                        ? 'Global shortcuts updated and registered cleanly.'
                        : 'Shortcut preferences saved (system-wide shortcuts apply in Electron desktop).',
                    );
                  } else {
                    setShortcutFeedback(res?.error || 'Could not update shortcuts.');
                  }
                }}
              >
                <span className="setting-field__label">
                  System-Wide Global Shortcuts (Electron Desktop)
                </span>
                <span className="setting-field__hint">
                  Windows OS hotkeys require Ctrl / Alt / Shift modifiers (e.g.
                  CommandOrControl+Shift+V), while Tab+V and Tab+C work reliably inside ASTRIX.
                </span>
                <div className="shortcut-inputs">
                  <label className="setting-field">
                    <span className="setting-field__hint">Global Voice Shortcut</span>
                    <input
                      type="text"
                      className="setting-input"
                      value={globalVoiceInput}
                      onChange={(e) => setDraftGlobalVoice(e.target.value)}
                      placeholder="CommandOrControl+Shift+V"
                    />
                  </label>
                  <label className="setting-field">
                    <span className="setting-field__hint">Global Command Shortcut</span>
                    <input
                      type="text"
                      className="setting-input"
                      value={globalChatInput}
                      onChange={(e) => setDraftGlobalChat(e.target.value)}
                      placeholder="CommandOrControl+Shift+C"
                    />
                  </label>
                </div>
                <div className="inline-input-row">
                  <button type="submit" className="primary-btn">
                    Apply Shortcuts
                  </button>
                  {shortcutFeedback && (
                    <span className="setting-field__hint">{shortcutFeedback}</span>
                  )}
                </div>
              </form>

              {desktopInfo && backgroundSettings && (
                <div className="setting-field">
                  <span className="setting-field__label">
                    Background Assistant &amp; Windows Auto-Start
                  </span>
                  <span className="setting-field__hint">
                    Keep ASTRIX reachable from the Windows tray and floating Mini Assistant when
                    closing the main window. Always-on wake-word monitoring activates in Stage 3;
                    tray, mute, pause, and Mini mic capture operate locally right now.
                  </span>

                  <label className="setting-toggle">
                    <div>
                      <span className="setting-field__label">Keep Running When Main Window Closes</span>
                      <span className="setting-field__hint">
                        Closing the main window hides it to the system tray instead of quitting.
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(backgroundSettings.backgroundAssistantEnabled)}
                      onChange={(e) =>
                        onUpdateBackgroundSettings?.({
                          backgroundAssistantEnabled: Boolean(e.target.checked),
                        })
                      }
                    />
                  </label>

                  <label className="setting-toggle">
                    <div>
                      <span className="setting-field__label">Show Floating Mini Assistant</span>
                      <span className="setting-field__hint">
                        Displays the compact draggable white pill above other desktop apps.
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(backgroundSettings.miniAssistantVisible)}
                      onChange={(e) =>
                        onUpdateBackgroundSettings?.({
                          miniAssistantVisible: Boolean(e.target.checked),
                        })
                      }
                    />
                  </label>

                  <label className="setting-toggle">
                    <div>
                      <span className="setting-field__label">
                        Start ASTRIX Automatically at Windows Sign-in (Opt-in)
                      </span>
                      <span className="setting-field__hint">
                        Uses standard Windows login items to launch ASTRIX silently in the tray at
                        sign-in.
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(backgroundSettings.autoStartAtLogin)}
                      onChange={(e) =>
                        onUpdateBackgroundSettings?.({
                          autoStartAtLogin: Boolean(e.target.checked),
                        })
                      }
                    />
                  </label>

                  <label className="setting-toggle">
                    <div>
                      <span className="setting-field__label">Pause Listening</span>
                      <span className="setting-field__hint">
                        Pauses standby state on the Mini Assistant and Tray.
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(backgroundSettings.paused)}
                      onChange={(e) =>
                        onUpdateBackgroundSettings?.({
                          miniAssistantPaused: Boolean(e.target.checked),
                        })
                      }
                    />
                  </label>

                  <label className="setting-toggle">
                    <div>
                      <span className="setting-field__label">Mute Microphone</span>
                      <span className="setting-field__hint">
                        Immediately blocks desktop voice capture until unmuted.
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(backgroundSettings.muted)}
                      onChange={(e) =>
                        onUpdateBackgroundSettings?.({
                          miniAssistantMuted: Boolean(e.target.checked),
                        })
                      }
                    />
                  </label>
                </div>
              )}
            </>
          )}

          {activeTab === 'profile' && (
            <>
              <form className="setting-field" onSubmit={handleProfileSubmit}>
                <span className="setting-field__label">Account Display Name</span>
                <div className="inline-input-row">
                  <input
                    type="text"
                    className="setting-input"
                    value={profileNameInput}
                    onChange={(event) => setDraftProfileName(event.target.value)}
                    placeholder="Your name"
                  />
                  <button type="submit" className="primary-btn">
                    Save
                  </button>
                </div>
                {profileFeedback && <span className="setting-field__hint">{profileFeedback}</span>}
              </form>

              <div className="setting-meta">
                <div className="setting-meta__row">
                  <span>Email</span>
                  <span>{userProfile?.email || '—'}</span>
                </div>
                <div className="setting-meta__row">
                  <span>User ID</span>
                  <span>{userProfile?.uid || '—'}</span>
                </div>
                <div className="setting-meta__row">
                  <span>Desktop Shell</span>
                  <span>{desktopInfo?.appName || 'Browser Preview'}</span>
                </div>
                <div className="setting-meta__row">
                  <span>Theme</span>
                  <span>Permanent Light Mode</span>
                </div>
              </div>
            </>
          )}

          {activeTab === 'devices' && (
            <div className="setting-field">
              <div className="devices-header">
                <span className="setting-field__label">Your Registered Devices</span>
                <button type="button" className="ghost-btn" onClick={onRegisterCurrentDevice}>
                  Sync This PC
                </button>
              </div>

              {devices.length === 0 ? (
                <div className="folder-results__empty">
                  No registered devices recorded yet. Click &ldquo;Sync This PC&rdquo; to register
                  this Windows machine.
                </div>
              ) : (
                <ul className="device-list">
                  {devices.map((device) => (
                    <li key={device.id} className="device-item">
                      <div>
                        <div className="device-item__name">{device.deviceName}</div>
                        <div className="device-item__meta">
                          {device.platform} · {device.status} · Last seen{' '}
                          {device.lastSeenAt
                            ? new Date(device.lastSeenAt).toLocaleString()
                            : 'recently'}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="ghost-btn"
                        onClick={() => onUnregisterDevice(device.id)}
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {activeTab === 'permissions' && (
            <>
              <label className="setting-field">
                <span className="setting-field__label">Assistant Name</span>
                <input
                  type="text"
                  className="setting-input"
                  value={assistantName}
                  onChange={(event) => onChangeAssistantName(event.target.value)}
                  placeholder="ASTRIX"
                />
              </label>

              <div className="setting-field">
                <span className="setting-field__label">
                  A. Normal Actions (Automatic when enabled)
                </span>

                <label className="setting-toggle">
                  <div>
                    <span className="setting-field__label">
                      Allow Ordinary Apps, Folders & Searches
                    </span>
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
                    <span className="setting-field__label">
                      Allow Workspace Files & Code Workflows
                    </span>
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
                <span className="setting-field__label">
                  B–D. Protected Categories (Always Confirm)
                </span>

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
                    <span className="setting-field__label">
                      D. High-Impact & Destructive Actions
                    </span>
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
            </>
          )}
        </div>

        <div className="modal-panel__footer">
          <div className="modal-panel__footer-left">
            <button type="button" className="ghost-btn" onClick={onClearChat}>
              Clear Task Run
            </button>
            <button type="button" className="ghost-btn" onClick={onLogout}>
              Logout
            </button>
          </div>
          <button type="button" className="primary-btn" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
