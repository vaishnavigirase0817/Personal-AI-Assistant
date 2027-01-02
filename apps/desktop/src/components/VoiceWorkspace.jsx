import { useCallback, useEffect, useRef, useState } from 'react';
import {
  cancelSpokenAudio,
  deriveVoiceDisplayState,
  inspectVoiceCapabilities,
  parseSpokenTranscript,
  speakShortStatus,
  startLiveVoiceCapture,
} from '../services/voiceEngine.js';
import { AssistantCore } from './AssistantCore.jsx';
import { TaskPlanCard } from './TaskPlanCard.jsx';

const VOICE_EXAMPLE_COMMANDS = [
  'ASTRIX, open Instagram',
  'ASTRIX, open WhatsApp',
  'ASTRIX, create a folder named College Projects on my Desktop',
  'ASTRIX, search for information about artificial intelligence',
];

export function VoiceWorkspace({
  assistantName,
  status,
  executionStage = 'idle',
  wakeWordEnabled,
  preferredLocale,
  voiceModel = 'base.en',
  voiceEngineStatus = null,
  onChangeLocale,
  onSetupWhisper,
  reducedMotion,
  activeExecutionMessage,
  shortcuts,
  hasDesktopBridge,
  backendNotice,
  onExecuteInstruction,
  onCancelExecution,
  onApproveStep,
  onDenyStep,
  onPauseTask,
  onResumeTask,
  onCancelTask,
  onSwitchToChat,
  floatingStateLabel = 'Visible',
  onShowFloatingAssistant,
  keepOnScreen = true,
  onToggleKeepOnScreen,
  startWithWindows = false,
  onToggleStartWithWindows,
  onBackToModeSelect,
  onOpenSettings,
  onLogout,
}) {
  const [voicePhase, setVoicePhase] = useState('idle'); // 'idle' | 'preparing' | 'listening' | 'processing' | 'error'
  const [micAudioLevel, setMicAudioLevel] = useState(0);
  const [micStatus, setMicStatus] = useState(voiceEngineStatus?.microphone || null);
  const [isBoostingMic, setIsBoostingMic] = useState(false);
  const [isSettingUpWhisper, setIsSettingUpWhisper] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [transcriptPreview, setTranscriptPreview] = useState('');
  const [voiceNotice, setVoiceNotice] = useState('');
  const [voiceErrorCode, setVoiceErrorCode] = useState('');
  const [spaceHoldActive, setSpaceHoldActive] = useState(false);
  const spaceHoldTimerRef = useRef(null);
  const captureRef = useRef(null);
  const startingCaptureRef = useRef(false);
  const lastSpokenMsgKeyRef = useRef(
    activeExecutionMessage
      ? `${activeExecutionMessage.id || ''}:${activeExecutionMessage.content || ''}`
      : '',
  );
  const capabilities = inspectVoiceCapabilities();

  const stopActiveCapture = useCallback(() => {
    if (captureRef.current) {
      captureRef.current.abort();
      captureRef.current = null;
    }
    setMicAudioLevel(0);
    setVoicePhase('idle');
  }, []);

  useEffect(() => {
    const desktopApi = typeof window !== 'undefined' ? window.desktopAPI : null;
    if (desktopApi && typeof desktopApi.checkMicrophoneStatus === 'function') {
      desktopApi
        .checkMicrophoneStatus()
        .then((info) => {
          if (info && info.available) {
            setMicStatus(info);
          }
        })
        .catch(() => {});
    }
    return () => {
      if (captureRef.current) {
        captureRef.current.abort();
        captureRef.current = null;
      }
      cancelSpokenAudio();
    };
  }, []);

  useEffect(() => {
    if (!activeExecutionMessage || status !== 'Idle') {
      return;
    }
    const msgKey = `${activeExecutionMessage.id || ''}:${activeExecutionMessage.content || ''}`;
    if (msgKey === lastSpokenMsgKeyRef.current) {
      return;
    }
    if (activeExecutionMessage.content && !isMuted) {
      lastSpokenMsgKeyRef.current = msgKey;
      speakShortStatus(activeExecutionMessage.content.slice(0, 180), { muted: isMuted });
    }
  }, [activeExecutionMessage, status, isMuted]);

  async function handleToggleMicrophone(options = {}) {
    const requestedEngineMode =
      options && typeof options === 'object' && options.engineMode === 'sapi-fallback'
        ? 'sapi-fallback'
        : 'whisper';

    if (voicePhase === 'listening') {
      captureRef.current?.stop();
      return;
    }
    if (voicePhase === 'preparing' || voicePhase === 'processing') {
      startingCaptureRef.current = false;
      stopActiveCapture();
      return;
    }
    if (startingCaptureRef.current || status === 'Thinking' || status === 'Responding') {
      return;
    }

    startingCaptureRef.current = true;
    setMicAudioLevel(0);
    setVoiceNotice('');
    setVoiceErrorCode('');
    setTranscriptPreview('');

    try {
      setVoicePhase(capabilities.hasNativeDesktopVoice ? 'preparing' : 'listening');
      captureRef.current = await startLiveVoiceCapture({
        locale: preferredLocale || 'auto',
        model: voiceModel || 'base.en',
        engineMode: requestedEngineMode,
        onPhase: (nextPhase) => {
          if (
            nextPhase === 'preparing' ||
            nextPhase === 'listening' ||
            nextPhase === 'processing'
          ) {
            setVoicePhase(nextPhase);
          }
        },
        onAudioLevel: (lvl) => {
          setMicAudioLevel(lvl);
        },
        onMicStatus: (info) => {
          if (info && typeof info === 'object') {
            setMicStatus(info);
          }
        },
        onInterim: (interim) => {
          setTranscriptPreview(interim);
        },
        onFinal: (finalTranscript) => {
          startingCaptureRef.current = false;
          captureRef.current = null;
          setMicAudioLevel(0);
          setVoicePhase('idle');
          setVoiceErrorCode('');
          setTranscriptPreview(finalTranscript);

          const parsed = parseSpokenTranscript(finalTranscript, {
            wakeWordRequired: wakeWordEnabled,
          });
          if (parsed.ignored) {
            setVoiceNotice(parsed.reason);
            return;
          }
          onExecuteInstruction(parsed.commandText);
        },
        onError: (friendlyError, errorCode = '') => {
          startingCaptureRef.current = false;
          captureRef.current = null;
          setMicAudioLevel(0);
          setVoicePhase('error');
          setVoiceErrorCode(errorCode);
          setVoiceNotice(friendlyError);
        },
        onEnd: () => {
          startingCaptureRef.current = false;
          captureRef.current = null;
          setMicAudioLevel(0);
          setVoicePhase((prev) =>
            prev === 'preparing' || prev === 'listening' || prev === 'processing'
              ? 'idle'
              : prev,
          );
        },
      });
    } catch (error) {
      startingCaptureRef.current = false;
      captureRef.current = null;
      setVoicePhase('error');
      setVoiceErrorCode('');
      setVoiceNotice(error?.message || 'Unable to start microphone capture.');
    }
  }

  async function handleOpenSpeechSettings() {
    const desktopApi = typeof window !== 'undefined' ? window.desktopAPI : null;
    if (desktopApi && typeof desktopApi.openSpeechPrivacySettings === 'function') {
      await desktopApi.openSpeechPrivacySettings();
    }
  }

  async function handleBoostMicrophone() {
    const desktopApi = typeof window !== 'undefined' ? window.desktopAPI : null;
    if (!desktopApi || typeof desktopApi.boostMicrophoneVolume !== 'function' || isBoostingMic) {
      return;
    }
    setIsBoostingMic(true);
    try {
      const updated = await desktopApi.boostMicrophoneVolume(85);
      if (updated && updated.available) {
        setMicStatus(updated);
        if (updated.ok) {
          setVoiceNotice('');
          setVoiceErrorCode('');
        }
      }
    } catch {
      // Non-fatal
    } finally {
      setIsBoostingMic(false);
    }
  }

  async function handleOpenSoundSettings() {
    const desktopApi = typeof window !== 'undefined' ? window.desktopAPI : null;
    if (desktopApi && typeof desktopApi.openSoundSettings === 'function') {
      await desktopApi.openSoundSettings();
    }
  }

  async function handleSetupWhisperClick() {
    if (!onSetupWhisper || isSettingUpWhisper) {
      return;
    }
    setIsSettingUpWhisper(true);
    try {
      const res = await onSetupWhisper(voiceModel || 'base.en');
      if (res?.ok) {
        setVoiceErrorCode('');
        setVoiceNotice(res.message || 'Offline Whisper speech model is ready.');
      } else {
        setVoiceNotice(res?.message || 'Unable to set up offline Whisper model.');
      }
    } finally {
      setIsSettingUpWhisper(false);
    }
  }

  function handleStopOrCancel() {
    stopActiveCapture();
    cancelSpokenAudio();
    onCancelExecution?.();
  }

  function handleToggleMute() {
    setIsMuted((prev) => {
      const next = !prev;
      if (next) {
        cancelSpokenAudio();
      }
      return next;
    });
  }

  const voiceDisplay = deriveVoiceDisplayState({
    assistantName,
    voicePhase,
    voiceErrorCode,
    hasSpeechRecognition: capabilities.hasSpeechRecognition,
    status,
    executionStage,
    activeExecutionMessage,
  });
  const effectiveCoreStatus = voiceDisplay.coreStatus;
  const statusHeadline = voiceDisplay.headline;

  const spaceStateRef = useRef({ voicePhase, isMuted, handleToggleMicrophone });
  useEffect(() => {
    spaceStateRef.current = { voicePhase, isMuted, handleToggleMicrophone };
  });

  useEffect(() => {
    const isEditableTarget = (target) => {
      if (!target || typeof target.tagName !== 'string') return false;
      const tag = target.tagName.toUpperCase();
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.isContentEditable);
    };

    const clearHoldTimer = () => {
      if (spaceHoldTimerRef.current) {
        clearTimeout(spaceHoldTimerRef.current);
        spaceHoldTimerRef.current = null;
      }
      setSpaceHoldActive(false);
    };

    const onKeyDown = (event) => {
      if (event.code !== 'Space' || event.repeat) return;
      if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) return;
      const { voicePhase: phase, isMuted: muted, handleToggleMicrophone: toggleMic } = spaceStateRef.current;
      if (phase !== 'idle' || muted || spaceHoldTimerRef.current) return;

      setSpaceHoldActive(true);
      spaceHoldTimerRef.current = setTimeout(() => {
        spaceHoldTimerRef.current = null;
        setSpaceHoldActive(false);
        toggleMic();
      }, 600);
    };

    const onKeyUp = (event) => {
      if (event.code === 'Space') {
        clearHoldTimer();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clearHoldTimer);
    return () => {
      clearHoldTimer();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearHoldTimer);
    };
  }, []);

  return (
    <div className="voice-shell">
      <div className="ambient-grid" aria-hidden="true" />

      <header className="voice-topbar">
        <div className="mode-brand">
          <img
            src="./astrix-logo.png"
            alt="ASTRIX"
            className="astrix-logo astrix-logo--header"
          />
          <span className="voice-mode-badge">Voice Mode</span>
        </div>

        <div className="voice-topbar__right">
          {hasDesktopBridge && (
            <span
              className="voice-locale-pill"
              title={
                voiceEngineStatus?.whisperReadyOffline
                  ? `Primary speech engine: Offline Whisper (${voiceEngineStatus.whisperModel || voiceModel})`
                  : 'Offline Whisper setup status'
              }
            >
              <span className="voice-locale-pill__label">Engine</span>
              <strong>
                {voiceEngineStatus?.whisperReadyOffline
                  ? `Whisper (${voiceEngineStatus.whisperModel || voiceModel})`
                  : voiceEngineStatus
                    ? 'Whisper Setup Needed'
                    : `Whisper (${voiceModel})`}
              </strong>
            </span>
          )}

          {hasDesktopBridge && (
            <label className="voice-locale-pill" title="Speech recognition accent and language">
              <span className="voice-locale-pill__label">Lang</span>
              <select
                className="voice-locale-pill__select"
                value={preferredLocale || 'auto'}
                onChange={(e) => onChangeLocale?.(e.target.value)}
                aria-label="Speech recognition language"
              >
                <option value="auto">Auto (System)</option>
                <option value="en-IN">English (India)</option>
                <option value="en-US">English (US)</option>
                <option value="en-GB">English (UK)</option>
              </select>
            </label>
          )}

          <div
            className="privacy-pill"
            title={
              micStatus?.name
                ? `${micStatus.name} (Windows input volume: ${micStatus.volume}%)`
                : 'Microphone stays off until you start listening'
            }
          >
            <span
              className={`privacy-pill__dot ${
                voicePhase === 'listening' ? 'privacy-pill__dot--live' : ''
              }`}
              aria-hidden="true"
            />
            <span>
              {voicePhase === 'preparing'
                ? 'Starting Mic...'
                : voicePhase === 'listening'
                  ? micAudioLevel > 1
                    ? `Microphone Live (${micAudioLevel}%)`
                    : 'Microphone Live'
                  : voicePhase === 'processing'
                    ? 'Processing Speech'
                    : voiceDisplay.label !== 'Idle'
                      ? voiceDisplay.label
                      : micStatus?.available && micStatus.volume >= 0
                        ? micStatus.muted
                          ? 'Mic Muted'
                          : `Mic Ready (${micStatus.volume}%)`
                        : wakeWordEnabled
                          ? 'Wake phrase "ASTRIX" required'
                          : 'Mic Standby'}
            </span>
          </div>

          {onShowFloatingAssistant && (
            <button
              type="button"
              className="floating-assistant-cta"
              onClick={onShowFloatingAssistant}
              title={`Show ASTRIX Floating Assistant (${floatingStateLabel})`}
            >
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
          <button type="button" className="ghost-btn" onClick={onSwitchToChat}>
            Command Mode ({shortcuts.inAppChordChat})
          </button>
          <button type="button" className="ghost-btn" onClick={onBackToModeSelect}>
            Modes
          </button>
          <button type="button" className="ghost-btn" onClick={onOpenSettings}>
            Settings
          </button>
          <button type="button" className="ghost-btn" onClick={onLogout}>
            Logout
          </button>
        </div>
      </header>

      {!hasDesktopBridge && (
        <div className="backend-banner" role="status">
          Browser Preview Mode: Speech input can be tested when supported, while local Windows
          device execution requires launching the ASTRIX Electron desktop application.
        </div>
      )}

      {backendNotice && (
        <div className="backend-banner" role="status">
          {backendNotice}
        </div>
      )}

      <main className="voice-stage">
        <div className="voice-orb-area">
          <button
            type="button"
            className={`voice-orb-button ${
              voicePhase === 'listening' ? 'voice-orb-button--listening' : ''
            }`}
            onClick={handleToggleMicrophone}
            aria-label={
              voicePhase === 'preparing' || voicePhase === 'listening'
                ? 'Stop listening'
                : 'Start voice command'
            }
          >
            <AssistantCore
              status={effectiveCoreStatus}
              compact={false}
              reducedMotion={reducedMotion}
            />
          </button>

          <h1 className="voice-stage__headline">{statusHeadline}</h1>

          {transcriptPreview && (
            <div className="voice-transcript-box" aria-live="polite">
              <span className="voice-transcript-box__label">Recognized Speech</span>
              <p className="voice-transcript-box__text">&ldquo;{transcriptPreview}&rdquo;</p>
            </div>
          )}

          {hasDesktopBridge && micStatus?.available && (micStatus.muted || (micStatus.volume >= 0 && micStatus.volume < 55)) && !voiceNotice && (
            <div className="voice-notice" role="status">
              <p>
                {micStatus.muted
                  ? `Windows microphone (${micStatus.name}) is currently muted.`
                  : `Your Windows microphone (${micStatus.name}) input volume is low (${micStatus.volume}%), which can cause missed or misheard speech.`}
              </p>
              <div className="voice-notice__actions">
                <button
                  type="button"
                  className="voice-notice__action-btn"
                  onClick={handleBoostMicrophone}
                  disabled={isBoostingMic}
                >
                  {isBoostingMic
                    ? 'Adjusting Mic...'
                    : micStatus.muted
                      ? 'Unmute & Set Mic to 85%'
                      : 'Boost Mic Volume to 85%'}
                </button>
                <button
                  type="button"
                  className="voice-notice__action-btn"
                  onClick={handleOpenSoundSettings}
                >
                  Open Windows Sound Settings
                </button>
              </div>
            </div>
          )}

          {voiceNotice && (
            <div className="voice-notice" role="status">
              <p>{voiceNotice}</p>
              <div className="voice-notice__actions">
                {(voiceErrorCode === 'whisper-model-missing' ||
                  voiceErrorCode === 'whisper-unavailable') &&
                  hasDesktopBridge && (
                    <>
                      <button
                        type="button"
                        className="voice-notice__action-btn"
                        onClick={handleSetupWhisperClick}
                        disabled={isSettingUpWhisper}
                      >
                        {isSettingUpWhisper
                          ? 'Setting up Whisper...'
                          : 'Setup Offline Whisper Model'}
                      </button>
                      <button
                        type="button"
                        className="voice-notice__action-btn"
                        onClick={() => handleToggleMicrophone({ engineMode: 'sapi-fallback' })}
                      >
                        Use SAPI Command Fallback (Short Commands)
                      </button>
                    </>
                  )}
                {voiceErrorCode === 'speech-privacy-required' && hasDesktopBridge && (
                  <button
                    type="button"
                    className="voice-notice__action-btn"
                    onClick={handleOpenSpeechSettings}
                  >
                    Open Windows Speech Settings
                  </button>
                )}
                {hasDesktopBridge && micStatus?.available && (micStatus.muted || (micStatus.volume >= 0 && micStatus.volume < 55)) && (
                  <button
                    type="button"
                    className="voice-notice__action-btn"
                    onClick={handleBoostMicrophone}
                    disabled={isBoostingMic}
                  >
                    {isBoostingMic ? 'Adjusting Mic...' : 'Boost Mic Volume to 85%'}
                  </button>
                )}
                {(voiceErrorCode === 'audio-capture' || voiceErrorCode === 'not-allowed') && hasDesktopBridge && (
                  <button
                    type="button"
                    className="voice-notice__action-btn"
                    onClick={handleOpenSoundSettings}
                  >
                    Open Windows Sound Settings
                  </button>
                )}
                <button
                  type="button"
                  className="voice-notice__action-btn"
                  onClick={handleToggleMicrophone}
                >
                  Retry Voice
                </button>
                <button type="button" className="text-link" onClick={onSwitchToChat}>
                  Switch to typed Command mode ({shortcuts.inAppChordChat})
                </button>
              </div>
            </div>
          )}

          {!capabilities.hasSpeechRecognition && !voiceNotice && (
            <div className="voice-notice" role="status">
              <p>
                SpeechRecognition API is not exposed in this runtime. Switch to Command mode (
                {shortcuts.inAppChordChat}) to type commands directly.
              </p>
            </div>
          )}
        </div>

        <div className="voice-controls-dock">
          <button
            type="button"
            className={`voice-ctrl-btn voice-ctrl-btn--primary ${
              voicePhase === 'preparing' ||
              voicePhase === 'listening' ||
              voicePhase === 'processing'
                ? 'voice-ctrl-btn--active'
                : ''
            }`}
            onClick={handleToggleMicrophone}
          >
            {spaceHoldActive
              ? 'Hold Spacebar (0.6s) to activate mic...'
              : voicePhase === 'preparing'
                ? 'Starting Mic...'
                : voicePhase === 'listening'
                  ? 'Finish & Run'
                  : voicePhase === 'processing'
                    ? 'Transcribing...'
                    : 'Start Listening'}
          </button>

          <button
            type="button"
            className={`voice-ctrl-btn ${isMuted ? 'voice-ctrl-btn--muted' : ''}`}
            onClick={handleToggleMute}
          >
            {isMuted ? 'Unmute Speech' : 'Mute Speech'}
          </button>

          <button
            type="button"
            className="voice-ctrl-btn voice-ctrl-btn--danger"
            onClick={handleStopOrCancel}
            disabled={
              voicePhase !== 'preparing' &&
              voicePhase !== 'listening' &&
              voicePhase !== 'processing' &&
              status === 'Idle'
            }
          >
            Cancel Task
          </button>

          <button type="button" className="voice-ctrl-btn" onClick={onSwitchToChat}>
            Type Command ({shortcuts.inAppChordChat})
          </button>
        </div>

        {activeExecutionMessage ? (
          <section className="voice-execution-card" aria-label="Execution status">
            <div className="voice-execution-card__summary">
              <span className="voice-execution-card__eyebrow">Task Execution Status</span>
              <p className="voice-execution-card__text">{activeExecutionMessage.content}</p>
            </div>
            {activeExecutionMessage.plan && (
              <TaskPlanCard
                messageId={activeExecutionMessage.id}
                plan={activeExecutionMessage.plan}
                onApproveStep={onApproveStep}
                onDenyStep={onDenyStep}
                onPauseTask={onPauseTask}
                onResumeTask={onResumeTask}
                onCancelTask={onCancelTask}
              />
            )}
          </section>
        ) : (
          <div className="voice-examples">
            <span className="voice-examples__label">Quick voice / test commands</span>
            <div className="prompt-chips">
              {VOICE_EXAMPLE_COMMANDS.map((cmd) => (
                <button
                  key={cmd}
                  type="button"
                  className="prompt-chip"
                  onClick={() => {
                    setTranscriptPreview(cmd);
                    onExecuteInstruction(cmd);
                  }}
                >
                  {cmd}
                </button>
              ))}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
