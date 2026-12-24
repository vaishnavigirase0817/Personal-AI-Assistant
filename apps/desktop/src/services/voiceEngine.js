export function getSpeechRecognitionConstructor() {
  if (typeof window === 'undefined') {
    return null;
  }
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

export function inspectVoiceCapabilities() {
  const hasMediaDevices = Boolean(
    typeof navigator !== 'undefined' &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function',
  );
  const SpeechCtor = getSpeechRecognitionConstructor();
  return {
    hasMediaDevices,
    hasSpeechRecognition: Boolean(SpeechCtor),
    hasSpeechSynthesis: Boolean(typeof window !== 'undefined' && window.speechSynthesis),
  };
}

export function parseSpokenTranscript(rawTranscript, { wakeWordRequired = false } = {}) {
  const trimmed = typeof rawTranscript === 'string' ? rawTranscript.trim() : '';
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
        reason: 'Wake word "ASTRIX" was not spoken at the start of the command.',
      };
    }
    const commandAfterWake = (match[1] || '').trim();
    if (!commandAfterWake) {
      return {
        ignored: true,
        commandText: '',
        reason: 'Heard wake word "ASTRIX". Please include an instruction after saying ASTRIX.',
      };
    }
    return { ignored: false, commandText: commandAfterWake, wakeDetected: true };
  }

  const cleaned = match && match[1] ? match[1].trim() : trimmed;
  return {
    ignored: false,
    commandText: cleaned,
    wakeDetected: Boolean(match),
  };
}

export function mapSpeechError(errorCode) {
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission was denied. Allow microphone access in your system or browser settings to use Voice mode.';
    case 'audio-capture':
      return 'No working microphone input device was found.';
    case 'no-speech':
      return 'No speech was detected. Try speaking clearly closer to your microphone.';
    case 'network':
      return 'Speech-to-text service is unavailable in this Chromium runtime (network or proprietary Speech API endpoint blocked). Open in Chrome or switch to Command mode (Tab + C).';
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
  locale = 'en-US',
  onInterim,
  onFinal,
  onError,
  onEnd,
}) {
  const { hasMediaDevices, hasSpeechRecognition } = inspectVoiceCapabilities();
  if (!hasMediaDevices) {
    throw new Error('Microphone capture API (navigator.mediaDevices) is unavailable.');
  }

  // Request explicit OS/browser microphone consent before opening speech recognition
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  stream.getTracks().forEach((track) => track.stop());

  if (!hasSpeechRecognition) {
    throw new Error(
      'Web Speech Recognition is unavailable in this Electron/Chromium runtime. Use typed Command mode (Tab + C) or Chrome preview.',
    );
  }

  const SpeechCtor = getSpeechRecognitionConstructor();
  const recognition = new SpeechCtor();
  recognition.lang = locale;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;
  recognition.continuous = false;

  let finished = false;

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
    if (finalText && onFinal) {
      finished = true;
      onFinal(finalText.trim());
    }
  };

  recognition.onerror = (event) => {
    const friendly = mapSpeechError(event?.error);
    if (friendly && onError) {
      onError(friendly, event?.error);
    }
  };

  recognition.onend = () => {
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
