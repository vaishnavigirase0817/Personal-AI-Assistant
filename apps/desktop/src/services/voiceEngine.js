export function deriveVoiceDisplayState({
  assistantName = 'ASTRIX',
  voicePhase = 'idle',
  voiceErrorCode = '',
  hasSpeechRecognition = true,
  status = 'Idle',
  executionStage = 'idle',
  activeExecutionMessage = null,
} = {}) {
  if (voicePhase === 'preparing') {
    return {
      coreStatus: 'Thinking',
      label: 'Preparing mic',
      headline: 'Starting Microphone — wait before speaking...',
    };
  }
  if (voicePhase === 'listening') {
    return { coreStatus: 'Listening', label: 'Listening', headline: 'Listening for your voice command...' };
  }
  if (voicePhase === 'processing') {
    return { coreStatus: 'Thinking', label: 'Processing speech', headline: 'Processing speech...' };
  }
  if (voicePhase === 'error') {
    if (voiceErrorCode === 'not-allowed' || voiceErrorCode === 'service-not-allowed') {
      return { coreStatus: 'Idle', label: 'Microphone permission denied', headline: 'Microphone permission denied' };
    }
    if (
      voiceErrorCode === 'speech-privacy-required' ||
      voiceErrorCode === 'whisper-unavailable' ||
      voiceErrorCode === 'whisper-model-missing' ||
      voiceErrorCode === 'network' ||
      voiceErrorCode === 'unsupported_platform' ||
      voiceErrorCode === 'missing_script'
    ) {
      return {
        coreStatus: 'Idle',
        label:
          voiceErrorCode === 'whisper-unavailable' || voiceErrorCode === 'whisper-model-missing'
            ? 'Offline Whisper unavailable'
            : 'Speech recognition unavailable',
        headline:
          voiceErrorCode === 'whisper-unavailable' || voiceErrorCode === 'whisper-model-missing'
            ? 'Offline Whisper is not ready — setup Whisper or use SAPI fallback'
            : 'Speech recognition unavailable',
      };
    }
    return { coreStatus: 'Idle', label: 'Failed', headline: 'Voice capture failed — retry or use Command mode' };
  }
  if (!hasSpeechRecognition) {
    return { coreStatus: 'Idle', label: 'Speech recognition unavailable', headline: 'Speech recognition unavailable' };
  }
  if (status === 'Thinking') {
    if (executionStage === 'planning') {
      return { coreStatus: 'Thinking', label: 'Planning action', headline: 'Planning action...' };
    }
    return { coreStatus: 'Thinking', label: 'Understanding command', headline: 'Understanding command...' };
  }
  if (status === 'Responding' || executionStage === 'executing') {
    return { coreStatus: 'Responding', label: 'Executing', headline: 'Executing and verifying actions...' };
  }

  const planSteps = activeExecutionMessage?.plan?.steps || [];
  if (
    executionStage === 'awaiting_approval' ||
    planSteps.some((step) => step.status === 'awaiting_approval')
  ) {
    return { coreStatus: 'Idle', label: 'Waiting for approval', headline: 'Waiting for your explicit approval' };
  }
  if (
    executionStage === 'failed' ||
    planSteps.some(
      (step) =>
        step.status === 'error' ||
        step.status === 'rejected' ||
        step.status === 'denied' ||
        step.status === 'blocked',
    )
  ) {
    return { coreStatus: 'Idle', label: 'Failed', headline: 'Task failed or blocked' };
  }
  if (
    executionStage === 'completed' ||
    (planSteps.length > 0 && planSteps.every((step) => step.status === 'executed'))
  ) {
    return { coreStatus: 'Idle', label: 'Successfully completed', headline: 'Successfully completed' };
  }

  return {
    coreStatus: 'Idle',
    label: 'Idle',
    headline: `Tap the orb to speak to ${assistantName}`,
  };
}

export function getSpeechRecognitionConstructor(win = typeof window !== 'undefined' ? window : null) {
  if (!win) {
    return null;
  }
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export function inspectVoiceCapabilities(
  win = typeof window !== 'undefined' ? window : null,
  nav = typeof navigator !== 'undefined' ? navigator : null,
) {
  const hasMediaDevices = Boolean(
    nav &&
      nav.mediaDevices &&
      typeof nav.mediaDevices.getUserMedia === 'function',
  );
  const hasNativeDesktopVoice = Boolean(
    win &&
      win.desktopAPI &&
      typeof win.desktopAPI.startNativeVoiceCapture === 'function',
  );
  const SpeechCtor = getSpeechRecognitionConstructor(win);
  return {
    hasMediaDevices,
    hasNativeDesktopVoice,
    hasSpeechRecognition: Boolean(SpeechCtor || hasNativeDesktopVoice),
    hasSpeechSynthesis: Boolean(win && win.speechSynthesis),
  };
}

export function normalizeSpokenBrandTokens(text) {
  if (typeof text !== 'string' || !text) {
    return '';
  }
  return text
    .replace(/\bchat\s+gpt\b/gi, 'ChatGPT')
    .replace(/\bjava\s+script\b/gi, 'JavaScript')
    .replace(/\bwhats\s+app\b/gi, 'WhatsApp')
    .replace(/\byou\s+tube\b/gi, 'YouTube')
    .replace(/\bgit\s+hub\b/gi, 'GitHub')
    .replace(/\bv\s*s\s+code\b/gi, 'VS Code')
    .replace(/\banti[\s-]+gravity\b/gi, 'Antigravity')
    .replace(/\b(?:asterix|asterisk|astryx|astrichs|astriks)\b/gi, 'ASTRIX')
    .replace(/\b(open|launch|start|close|minimize|maximize|switch\s+to)\s+crow\b/gi, '$1 Chrome');
}

export function collapseRepeatedSpokenPhrase(text) {
  const clean = typeof text === 'string' ? text.trim() : '';
  if (!clean) {
    return '';
  }
  const repMatch = clean.match(/^(.{3,80}?)(?:[\s,;.?]+)\1(?:[\s,;.?]+\1)*[.!?]*$/i);
  if (repMatch && repMatch[1]) {
    return repMatch[1].trim();
  }
  return clean;
}

export function parseSpokenTranscript(rawTranscript, { wakeWordRequired = false } = {}) {
  const normalized = normalizeSpokenBrandTokens(rawTranscript);
  const trimmed = collapseRepeatedSpokenPhrase(normalized);
  if (!trimmed) {
    return { ignored: true, commandText: '', reason: 'No speech detected.' };
  }

  const wakeRegex = /^(?:hey\s+)?astrix(?:[\s,:-]+(.*))?$/i;
  const match = trimmed.match(wakeRegex);

  if (wakeWordRequired) {
    if (!match) {
      return {
        ignored: true,
        commandText: '',
        rawTranscript,
        reason: 'Wake word "ASTRIX" was not spoken at the start of the command.',
      };
    }
    const commandAfterWake = collapseRepeatedSpokenPhrase((match[1] || '').trim());
    if (!commandAfterWake) {
      return {
        ignored: true,
        commandText: '',
        rawTranscript,
        reason: 'Heard wake word "ASTRIX". Please include an instruction after saying ASTRIX.',
      };
    }
    return { ignored: false, commandText: commandAfterWake, rawTranscript, wakeDetected: true };
  }

  const cleaned = collapseRepeatedSpokenPhrase(match && match[1] ? match[1].trim() : trimmed);
  return {
    ignored: false,
    commandText: cleaned,
    rawTranscript,
    wakeDetected: Boolean(match),
  };
}

export function mapSpeechError(errorCode) {
  switch (errorCode) {
    case 'whisper-unavailable':
      return 'Offline Whisper runtime is unavailable. Verify local setup or use the restricted SAPI command fallback for short preset commands.';
    case 'whisper-model-missing':
      return 'Offline Whisper speech model is not downloaded yet. Click Setup Offline Whisper Model or use the restricted SAPI command fallback for short preset commands.';
    case 'speech-privacy-required':
      return 'Windows Online Speech Recognition is turned off. Open Windows Speech Settings, enable "Online speech recognition", then tap Start Listening again.';
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission was denied. Allow microphone access in your system or browser settings to use Voice mode.';
    case 'audio-capture':
      return 'No working microphone input device was found.';
    case 'no-speech':
      return 'No clear speech was detected. Tap Start Listening and speak clearly into your microphone.';
    case 'network':
      return 'Speech-to-text service is unavailable in this runtime. Check internet access or switch to typed Command mode (Tab + C).';
    case 'aborted':
      return '';
    default:
      return `Voice recognition failed (${errorCode || 'unknown_error'}).`;
  }
}

export function speakShortStatus(text, { muted = false } = {}) {
  if (muted || typeof window === 'undefined' || !window.speechSynthesis || !text) {
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1.02;
    utterance.pitch = 1.0;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Non-fatal if speech synthesis is unavailable
  }
}

export function cancelSpokenAudio() {
  if (typeof window !== 'undefined' && window.speechSynthesis) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore synthesis cancel errors
    }
  }
}

export async function startLiveVoiceCapture({
  locale = 'auto',
  model = 'base.en',
  engineMode = 'whisper',
  onInterim,
  onAudioLevel,
  onMicStatus,
  onPhase,
  onFinal,
  onError,
  onEnd,
  win = typeof window !== 'undefined' ? window : null,
  nav = typeof navigator !== 'undefined' ? navigator : null,
}) {
  const { hasMediaDevices, hasNativeDesktopVoice, hasSpeechRecognition } = inspectVoiceCapabilities(win, nav);

  if (hasNativeDesktopVoice) {
    let cancelled = false;
    let finalDelivered = false;
    const unsubscribePhase =
      typeof win.desktopAPI.onNativeVoicePhase === 'function'
        ? win.desktopAPI.onNativeVoicePhase((payload) => {
            if (!cancelled && payload?.phase) {
              onPhase?.(payload.phase);
            }
          })
        : () => {};
    const unsubscribeInterim =
      typeof win.desktopAPI.onNativeVoiceInterim === 'function'
        ? win.desktopAPI.onNativeVoiceInterim((payload) => {
            if (!cancelled && payload?.text) {
              onInterim?.(payload.text);
            }
          })
        : () => {};
    const unsubscribeAudio =
      typeof win.desktopAPI.onNativeVoiceAudio === 'function'
        ? win.desktopAPI.onNativeVoiceAudio((payload) => {
            if (!cancelled && typeof payload?.level === 'number') {
              onAudioLevel?.(payload.level);
            }
          })
        : () => {};
    const unsubscribeMic =
      typeof win.desktopAPI.onNativeVoiceMic === 'function'
        ? win.desktopAPI.onNativeVoiceMic((payload) => {
            if (!cancelled && payload) {
              onMicStatus?.(payload);
            }
          })
        : () => {};
    const cleanupSubscriptions = () => {
      unsubscribePhase();
      unsubscribeInterim();
      unsubscribeAudio();
      unsubscribeMic();
    };

    onPhase?.(
      typeof win.desktopAPI.onNativeVoicePhase === 'function' ? 'preparing' : 'listening',
    );

    win.desktopAPI
      .startNativeVoiceCapture({ locale, model, engineMode })
      .then((res) => {
        cleanupSubscriptions();
        if (cancelled || res?.status === 'aborted' || res?.errorCode === 'aborted') {
          onEnd?.({ completedWithFinal: false });
          return;
        }
        const transcript = typeof res?.transcript === 'string' ? res.transcript.trim() : '';
        if (res?.ok && transcript) {
          if (!finalDelivered) {
            finalDelivered = true;
            onPhase?.('processing');
            onFinal?.(transcript);
          }
          onEnd?.({ completedWithFinal: true });
          return;
        }
        const errorCode = res?.errorCode || 'no-speech';
        const friendly = res?.message || mapSpeechError(errorCode);
        if (friendly) {
          onError?.(friendly, errorCode);
        }
        onEnd?.({ completedWithFinal: false });
      })
      .catch((err) => {
        cleanupSubscriptions();
        if (!cancelled) {
          onError?.(err?.message || 'Unable to run Windows speech recognition.', 'native_ipc_error');
        }
        onEnd?.({ completedWithFinal: false });
      });

    return {
      stop() {
        if (typeof win.desktopAPI.finishNativeVoiceCapture === 'function') {
          win.desktopAPI.finishNativeVoiceCapture().catch(() => {});
          return;
        }
        cancelled = true;
        cleanupSubscriptions();
        win.desktopAPI.cancelNativeVoiceCapture?.().catch(() => {});
      },
      abort() {
        cancelled = true;
        cleanupSubscriptions();
        win.desktopAPI.cancelNativeVoiceCapture?.().catch(() => {});
      },
    };
  }

  if (!hasMediaDevices || !nav?.mediaDevices?.getUserMedia) {
    throw new Error('Microphone capture API (navigator.mediaDevices) is unavailable.');
  }

  // Browser Web Speech path: request explicit OS/browser microphone consent before opening speech recognition
  const stream = await nav.mediaDevices.getUserMedia({ audio: true });
  stream.getTracks().forEach((track) => track.stop());

  if (!hasSpeechRecognition) {
    throw new Error(
      'Web Speech Recognition is unavailable in this runtime. Use typed Command mode (Tab + C) or Chrome preview.',
    );
  }

  const SpeechCtor = getSpeechRecognitionConstructor(win);
  const recognition = new SpeechCtor();
  recognition.lang = locale;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;
  recognition.continuous = false;

  let finished = false;
  let errorNotified = false;
  onPhase?.('listening');

  recognition.onspeechend = () => {
    if (!finished) {
      onPhase?.('processing');
    }
  };

  recognition.onresult = (event) => {
    let interim = '';
    let finalText = '';
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const part = event.results[i][0]?.transcript || '';
      if (event.results[i].isFinal) {
        finalText += part;
      } else {
        interim += part;
      }
    }
    if (interim && onInterim) {
      onInterim(interim.trim());
    }
    const cleanFinal = finalText.trim();
    if (cleanFinal && !finished && onFinal) {
      finished = true;
      onPhase?.('processing');
      onFinal(cleanFinal);
    }
  };

  recognition.onerror = (event) => {
    errorNotified = true;
    const friendly = mapSpeechError(event?.error);
    if (friendly && onError) {
      onError(friendly, event?.error);
    }
  };

  recognition.onend = () => {
    if (!finished && !errorNotified && onError) {
      onError(mapSpeechError('no-speech'), 'no-speech');
    }
    if (onEnd) {
      onEnd({ completedWithFinal: finished });
    }
  };

  recognition.start();

  return {
    stop() {
      try {
        recognition.stop();
      } catch {
        // Ignore stop errors if already ended
      }
    },
    abort() {
      try {
        recognition.abort();
      } catch {
        // Ignore abort errors
      }
    },
  };
}
