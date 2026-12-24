const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ALLOWED_LOCALES = new Set(['en-US', 'en-IN', 'en-GB']);
const NATIVE_CAPTURE_TIMEOUT_MS = 25000;

function resolveVoiceScriptPath() {
  const localPath = path.join(__dirname, 'scripts', 'voiceCapture.ps1');
  // External powershell.exe cannot read files packed inside app.asar; electron-builder
  // extracts matching asarUnpack entries into app.asar.unpacked alongside resources/.
  const unpackedCandidate = localPath.replace(/app\.asar([\\/])/i, 'app.asar.unpacked$1');
  if (unpackedCandidate !== localPath && fs.existsSync(unpackedCandidate)) {
    return unpackedCandidate;
  }
  return localPath;
}

function normalizeLocale(rawLocale) {
  const candidate = typeof rawLocale === 'string' ? rawLocale.trim() : '';
  if (ALLOWED_LOCALES.has(candidate)) {
    return candidate;
  }
  return 'en-US';
}

function parseNativeVoiceLine(line) {
  const clean = typeof line === 'string' ? line.trim() : '';
  if (!clean.startsWith('{') || !clean.endsWith('}')) {
    return null;
  }
  try {
    return JSON.parse(clean);
  } catch {
    return null;
  }
}

function parseNativeVoiceOutput(stdoutText) {
  const trimmed = typeof stdoutText === 'string' ? stdoutText.trim() : '';
  if (!trimmed) {
    return {
      ok: false,
      status: 'error',
      transcript: '',
      errorCode: 'empty_output',
      message: 'Windows speech recognition returned no output.',
    };
  }

  const lines = trimmed.split(/\r?\n/).reverse();
  for (const line of lines) {
    const parsed = parseNativeVoiceLine(line);
    if (parsed && typeof parsed.ok === 'boolean') {
      return {
        ok: parsed.ok,
        status: typeof parsed.status === 'string' ? parsed.status : parsed.ok ? 'recognized' : 'error',
        transcript: typeof parsed.transcript === 'string' ? parsed.transcript.trim() : '',
        errorCode: typeof parsed.errorCode === 'string' ? parsed.errorCode : '',
        message: typeof parsed.message === 'string' ? parsed.message : '',
      };
    }
  }

  return {
    ok: false,
    status: 'error',
    transcript: '',
    errorCode: 'malformed_output',
    message: 'Unable to parse Windows speech recognition response.',
  };
}

function createNativeVoiceManager({
  spawnImpl = spawn,
  execFileImpl = null,
  scriptPath = resolveVoiceScriptPath(),
  platform = process.platform,
  onPhaseChange = () => {},
  onInterim = () => {},
  onAudioLevel = () => {},
} = {}) {
  let activeChild = null;
  let cancelledByUser = false;

  function cancelActiveCapture() {
    if (!activeChild) {
      return { ok: true, cancelled: false };
    }
    cancelledByUser = true;
    try {
      activeChild.kill();
    } catch {
      // Ignore already exited child
    }
    activeChild = null;
    return { ok: true, cancelled: true };
  }

  function startCapture({ locale = 'en-US' } = {}) {
    if (platform !== 'win32') {
      return Promise.resolve({
        ok: false,
        status: 'unsupported',
        transcript: '',
        errorCode: 'unsupported_platform',
        message: 'Native Windows speech recognition is only available on Windows.',
      });
    }

    if (!fs.existsSync(scriptPath)) {
      return Promise.resolve({
        ok: false,
        status: 'error',
        transcript: '',
        errorCode: 'missing_script',
        message: 'Voice recognition helper script is missing from the desktop package.',
      });
    }

    cancelActiveCapture();
    cancelledByUser = false;

    const safeLocale = normalizeLocale(locale);
    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      scriptPath,
      '-Locale',
      safeLocale,
    ];

    // Support legacy test injection when only execFileImpl is provided
    if (typeof execFileImpl === 'function') {
      return new Promise((resolve) => {
        const child = execFileImpl(
          'powershell.exe',
          args,
          {
            windowsHide: true,
            shell: false,
            timeout: NATIVE_CAPTURE_TIMEOUT_MS,
            maxBuffer: 256 * 1024,
          },
          (error, stdout, stderr) => {
            if (activeChild === child) {
              activeChild = null;
            }
            if (cancelledByUser) {
              cancelledByUser = false;
              resolve({ ok: false, status: 'aborted', transcript: '', errorCode: 'aborted', message: '' });
              return;
            }
            const parsed = parseNativeVoiceOutput(stdout);
            if (parsed.errorCode !== 'empty_output' && parsed.errorCode !== 'malformed_output') {
              resolve(parsed);
              return;
            }
            if (error) {
              resolve({
                ok: false,
                status: 'error',
                transcript: '',
                errorCode: 'process_error',
                message: (stderr && String(stderr).trim()) || error.message || 'Voice capture failed.',
              });
              return;
            }
            resolve(parsed);
          },
        );
        activeChild = child;
      });
    }

    return new Promise((resolve) => {
      let settled = false;
      let stdoutAll = '';
      let lineBuf = '';
      let stderrAll = '';
      let timedOut = false;

      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        if (activeChild === child) {
          activeChild = null;
        }
        resolve(result);
      };

      const child = spawnImpl('powershell.exe', args, {
        windowsHide: true,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      activeChild = child;

      const timeoutId = setTimeout(() => {
        timedOut = true;
        try {
          child.kill();
        } catch {
          // Ignore timeout kill error
        }
        finish({
          ok: false,
          status: 'no_speech',
          transcript: '',
          errorCode: 'no-speech',
          message: 'Voice listening timed out with no speech detected.',
        });
      }, NATIVE_CAPTURE_TIMEOUT_MS);

      child.stdout?.on('data', (chunk) => {
        const text = chunk.toString('utf8');
        stdoutAll += text;
        lineBuf += text;
        const lines = lineBuf.split(/\r?\n/);
        lineBuf = lines.pop() || '';
        for (const line of lines) {
          const evt = parseNativeVoiceLine(line);
          if (evt?.type === 'phase' && typeof evt.phase === 'string') {
            onPhaseChange(evt.phase);
          } else if (evt?.type === 'interim' && typeof evt.text === 'string') {
            onInterim(evt.text);
          } else if (evt?.type === 'audio' && typeof evt.level === 'number') {
            onAudioLevel(evt.level);
          }
        }
      });

      child.stderr?.on('data', (chunk) => {
        stderrAll += chunk.toString('utf8');
      });

      child.on('error', (err) => {
        finish({
          ok: false,
          status: 'error',
          transcript: '',
          errorCode: 'process_error',
          message: err?.message || 'Unable to launch Windows speech recognition.',
        });
      });

      child.on('close', (code) => {
        if (timedOut) {
          return;
        }
        if (cancelledByUser) {
          cancelledByUser = false;
          finish({
            ok: false,
            status: 'aborted',
            transcript: '',
            errorCode: 'aborted',
            message: '',
          });
          return;
        }

        const parsed = parseNativeVoiceOutput(stdoutAll);
        if (parsed.errorCode !== 'empty_output' && parsed.errorCode !== 'malformed_output') {
          finish(parsed);
          return;
        }

        if (code !== 0) {
          finish({
            ok: false,
            status: 'error',
            transcript: '',
            errorCode: 'process_error',
            message: stderrAll.trim() || `Windows speech recognition exited with code ${code}.`,
          });
          return;
        }

        finish(parsed);
      });
    });
  }

  return {
    cancelActiveCapture,
    startCapture,
  };
}

module.exports = {
  ALLOWED_LOCALES,
  createNativeVoiceManager,
  normalizeLocale,
  parseNativeVoiceLine,
  parseNativeVoiceOutput,
  resolveVoiceScriptPath,
};
