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
  onBackToModeSelect,
  onOpenSettings,
  onLogout,
}) {
  const [voicePhase, setVoicePhase] = useState('idle'); // 'idle' | 'listening' | 'processing' | 'error'
  const [micAudioLevel, setMicAudioLevel] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [transcriptPreview, setTranscriptPreview] = useState('');
  const [voiceNotice, setVoiceNotice] = useState('');
  const [voiceErrorCode, setVoiceErrorCode] = useState('');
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

  async function handleToggleMicrophone() {
    if (voicePhase === 'listening' || voicePhase === 'processing') {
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
      setVoicePhase('listening');
      captureRef.current = await startLiveVoiceCapture({
        locale: preferredLocale || 'en-US',
        onPhase: (nextPhase) => {
          if (nextPhase === 'listening' || nextPhase === 'processing') {
            setVoicePhase(nextPhase);
          }
        },
        onAudioLevel: (lvl) => {
          setMicAudioLevel(lvl);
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
            prev === 'listening' || prev === 'processing' ? 'idle' : prev,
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
          <div className="privacy-pill" title="Microphone stays off until you start listening">
            <span
              className={`privacy-pill__dot ${
                voicePhase === 'listening' ? 'privacy-pill__dot--live' : ''
              }`}
              aria-hidden="true"
            />
            <span>
              {voicePhase === 'listening'
                ? micAudioLevel > 1
                  ? `Microphone Live (${micAudioLevel}%)`
                  : 'Microphone Live'
                : voicePhase === 'processing'
                  ? 'Processing Speech'
                  : voiceDisplay.label !== 'Idle'
                    ? voiceDisplay.label
                    : wakeWordEnabled
                      ? 'Wake phrase "ASTRIX" required'
                      : 'Mic Standby'}
            </span>
          </div>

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
            aria-label={voicePhase === 'listening' ? 'Stop listening' : 'Start voice command'}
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

          {voiceNotice && (
            <div className="voice-notice" role="status">
              <p>{voiceNotice}</p>
              <div className="voice-notice__actions">
                {voiceErrorCode === 'speech-privacy-required' && hasDesktopBridge && (
                  <button
                    type="button"
                    className="voice-notice__action-btn"
                    onClick={handleOpenSpeechSettings}
                  >
                    Open Windows Speech Settings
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
              voicePhase === 'listening' || voicePhase === 'processing'
                ? 'voice-ctrl-btn--active'
                : ''
            }`}
            onClick={handleToggleMicrophone}
          >
            {voicePhase === 'listening'
              ? 'Stop Listening'
              : voicePhase === 'processing'
                ? 'Processing Speech...'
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
            disabled={voicePhase !== 'listening' && voicePhase !== 'processing' && status === 'Idle'}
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
