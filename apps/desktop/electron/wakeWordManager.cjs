const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ensureWinRtBinary, parseNativeVoiceLine } = require('./voiceCapture.cjs');

function resolveWakeWorkerPath() {
  const localPath = path.join(__dirname, 'scripts', 'wakeWordWorker.py');
  const unpacked = localPath.replace(/app\.asar([\\/])/i, 'app.asar.unpacked$1');
  return unpacked !== localPath && fs.existsSync(unpacked) ? unpacked : localPath;
}

function resolveWakePythonPath() {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const venvPy = path.join(localAppData, 'Personal-AI-Assistant', 'whisper-venv', 'Scripts', 'python.exe');
  return fs.existsSync(venvPy) ? venvPy : '';
}

function createWakeWordManager({
  spawnImpl = spawn,
  winRtCacheDir = path.join(os.tmpdir(), 'astrix-voice-bin'),
  pythonPath = resolveWakePythonPath(),
  workerPath = resolveWakeWorkerPath(),
  platform = process.platform,
  onWakeDetected = () => {},
  onDiag = () => {},
  onError = () => {},
} = {}) {
  let audioProc = null;
  let kwsProc = null;
  let running = false;
  let lineBuf = '';

  function stop() {
    running = false;
    if (audioProc) {
      try {
        audioProc.stdin?.write('stop\n');
      } catch {}
      try {
        audioProc.kill();
      } catch {}
      audioProc = null;
    }
    if (kwsProc) {
      try {
        kwsProc.kill();
      } catch {}
      kwsProc = null;
    }
    lineBuf = '';
  }

  function start({ sensitivity = 0.55 } = {}) {
    if (running || platform !== 'win32') {
      return { ok: running };
    }
    if (!pythonPath || !fs.existsSync(pythonPath) || !fs.existsSync(workerPath)) {
      return { ok: false, reason: 'wake_runtime_missing' };
    }
    const exePath = ensureWinRtBinary({ winRtCacheDir });
    if (!exePath) {
      return { ok: false, reason: 'wasapi_binary_unavailable' };
    }

    running = true;
    lineBuf = '';
    kwsProc = spawnImpl(pythonPath, [workerPath], {
      windowsHide: true,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        ASTRIX_WAKE_SENSITIVITY: String(sensitivity),
        PYTHONUNBUFFERED: '1',
      },
    });

    audioProc = spawnImpl(exePath, ['--wake-stream'], {
      windowsHide: true,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    audioProc.stdout?.on('data', (chunk) => {
      if (kwsProc && kwsProc.stdin && kwsProc.stdin.writable) {
        kwsProc.stdin.write(chunk);
      }
    });

    audioProc.stderr?.on('data', (chunk) => {
      const txt = chunk.toString('utf8').trim();
      if (txt) {
        console.log('[wake:mic]', txt);
        const evt = parseNativeVoiceLine(txt);
        if (evt) onDiag(evt);
      }
    });

    kwsProc.stdout?.on('data', (chunk) => {
      lineBuf += chunk.toString('utf8');
      const lines = lineBuf.split(/\r?\n/);
      lineBuf = lines.pop() || '';
      for (const line of lines) {
        const evt = parseNativeVoiceLine(line);
        if (!evt) continue;
        if (evt.type === 'wake') {
          console.log('[wake] DETECTED:', evt);
          onWakeDetected(evt);
        } else if (evt.type === 'diag' || evt.type === 'boot') {
          onDiag(evt);
        } else if (evt.type === 'wake_error') {
          console.error('[wake] ERROR:', evt);
          onError(evt);
        }
      }
    });

    const handleExit = () => {
      if (running) {
        stop();
      }
    };
    audioProc.on('close', handleExit);
    kwsProc.on('close', handleExit);

    return { ok: true };
  }

  return {
    start,
    stop,
    isRunning: () => running,
  };
}

module.exports = { createWakeWordManager };
