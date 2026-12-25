const { execFileSync, spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ALLOWED_LOCALES = new Set(['auto', 'en-US', 'en-IN', 'en-GB']);
const ALLOWED_WHISPER_MODELS = new Set(['tiny.en', 'base.en', 'small.en']);
const ALLOWED_ENGINE_MODES = new Set(['whisper', 'sapi-fallback']);
const NATIVE_CAPTURE_TIMEOUT_MS = 35000;
const WHISPER_TRANSCRIBE_TIMEOUT_MS = 28000;

function resolveUnpackedScriptPath(filename) {
  const localPath = path.join(__dirname, 'scripts', filename);
  // External tools cannot read files packed inside app.asar; electron-builder
  // extracts matching asarUnpack entries into app.asar.unpacked alongside resources/.
  const unpackedCandidate = localPath.replace(/app\.asar([\\/])/i, 'app.asar.unpacked$1');
  if (unpackedCandidate !== localPath && fs.existsSync(unpackedCandidate)) {
    return unpackedCandidate;
  }
  return localPath;
}

function resolveVoiceScriptPath() {
  return resolveUnpackedScriptPath('voiceCapture.ps1');
}

function resolveWinRtSourcePath() {
  return resolveUnpackedScriptPath('AstrixWinRtSpeech.cs');
}

function resolveWhisperWorkerPath() {
  return resolveUnpackedScriptPath('whisperWorker.py');
}

function resolveWhisperPythonPath() {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const venvPy = path.join(localAppData, 'Personal-AI-Assistant', 'whisper-venv', 'Scripts', 'python.exe');
  return fs.existsSync(venvPy) ? venvPy : '';
}

function resolveDefaultWhisperCacheDir() {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(localAppData, 'Personal-AI-Assistant', 'whisper-models');
}

function normalizeLocale(rawLocale) {
  const candidate = typeof rawLocale === 'string' ? rawLocale.trim() : '';
  if (ALLOWED_LOCALES.has(candidate)) {
    return candidate;
  }
  return 'en-US';
}

function normalizeWhisperModel(rawModel) {
  const candidate = typeof rawModel === 'string' ? rawModel.trim() : '';
  if (ALLOWED_WHISPER_MODELS.has(candidate)) {
    return candidate;
  }
  return 'base.en';
}

function normalizeEngineMode(rawMode) {
  const candidate = typeof rawMode === 'string' ? rawMode.trim() : '';
  if (ALLOWED_ENGINE_MODES.has(candidate)) {
    return candidate;
  }
  return 'whisper';
}

function isWhisperModelCached(cacheDir, modelName = 'base.en') {
  const safeModel = normalizeWhisperModel(modelName);
  if (!cacheDir || !fs.existsSync(cacheDir)) {
    return false;
  }
  const snapshotsDir = path.join(cacheDir, `models--Systran--faster-whisper-${safeModel}`, 'snapshots');
  if (!fs.existsSync(snapshotsDir)) {
    return false;
  }
  try {
    const entries = fs.readdirSync(snapshotsDir, { withFileTypes: true });
    return entries.some(
      (entry) =>
        entry.isDirectory() && fs.existsSync(path.join(snapshotsDir, entry.name, 'model.bin')),
    );
  } catch {
    return false;
  }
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
        engine: typeof parsed.engine === 'string' ? parsed.engine : 'sapi',
        locale: typeof parsed.locale === 'string' ? parsed.locale : '',
        micName: typeof parsed.micName === 'string' ? parsed.micName : '',
        micVolume: typeof parsed.micVolume === 'number' ? parsed.micVolume : -1,
        maxAudioLevel: typeof parsed.maxAudioLevel === 'number' ? parsed.maxAudioLevel : 0,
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

function findFirstMatchRecursive(baseDir, targetFileName, maxDepth = 4) {
  if (!baseDir || !fs.existsSync(baseDir) || maxDepth < 0) {
    return null;
  }
  let entries;
  try {
    entries = fs.readdirSync(baseDir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (entry.isFile() && entry.name.toLowerCase() === targetFileName.toLowerCase()) {
      return path.join(baseDir, entry.name);
    }
  }
  if (maxDepth === 0) {
    return null;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const found = findFirstMatchRecursive(path.join(baseDir, entry.name), targetFileName, maxDepth - 1);
      if (found) {
        return found;
      }
    }
  }
  return null;
}

function ensureWinRtBinary({
  winRtSourcePath = resolveWinRtSourcePath(),
  winRtCacheDir = path.join(os.tmpdir(), 'astrix-voice-bin'),
} = {}) {
  if (process.platform !== 'win32' || !fs.existsSync(winRtSourcePath)) {
    return null;
  }

  const windir = process.env.WINDIR || 'C:\\Windows';
  const fxDir = path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319');
  const cscPath = path.join(fxDir, 'csc.exe');

  if (!fs.existsSync(cscPath)) {
    return null;
  }

  const sourceBytes = fs.readFileSync(winRtSourcePath);
  const hash = crypto.createHash('sha256').update(sourceBytes).digest('hex').slice(0, 12);
  fs.mkdirSync(winRtCacheDir, { recursive: true });
  const exePath = path.join(winRtCacheDir, `AstrixWasapiSpeech-${hash}.exe`);
  if (fs.existsSync(exePath)) {
    return exePath;
  }

  const gacMsil = path.join(windir, 'Microsoft.NET', 'assembly', 'GAC_MSIL');
  const sysRuntime =
    findFirstMatchRecursive(path.join(gacMsil, 'System.Runtime'), 'System.Runtime.dll', 3) ||
    findFirstMatchRecursive(fxDir, 'System.Runtime.dll', 2);

  const compileArgs = ['/nologo', '/optimize+', '/target:exe', `/out:${exePath}`];
  if (sysRuntime) {
    compileArgs.push(`/reference:${sysRuntime}`);
  }
  compileArgs.push(winRtSourcePath);

  try {
    execFileSync(cscPath, compileArgs, {
      windowsHide: true,
      shell: false,
      timeout: 15000,
      stdio: 'pipe',
    });
    return fs.existsSync(exePath) ? exePath : null;
  } catch {
    return null;
  }
}

function safeUnlink(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Non-fatal temp cleanup
  }
}

function createNativeVoiceManager({
  spawnImpl = spawn,
  execFileImpl = null,
  scriptPath = resolveVoiceScriptPath(),
  winRtSourcePath = resolveWinRtSourcePath(),
  winRtCacheDir = path.join(os.tmpdir(), 'astrix-voice-bin'),
  whisperWorkerPath = resolveWhisperWorkerPath(),
  whisperPythonPath = resolveWhisperPythonPath(),
  whisperModelCacheDir = resolveDefaultWhisperCacheDir(),
  whisperModel = 'base.en',
  winRtBinaryPath = null,
  allowCustomSpawnWhisper = false,
  platform = process.platform,
  onPhaseChange = () => {},
  onInterim = () => {},
  onAudioLevel = () => {},
  onMicStatus = () => {},
} = {}) {
  let activeChild = null;
  let cancelledByUser = false;
  let captureGen = 0;

  // Persistent Whisper Python worker state
  let workerChild = null;
  let workerLineBuf = '';
  let workerBooted = false;
  let workerReqSeq = 0;
  let lastWorkerError = '';
  const pendingWorkerReqs = new Map();

  function rejectAllPendingWorker(message) {
    for (const [, entry] of pendingWorkerReqs.entries()) {
      clearTimeout(entry.timer);
      entry.resolve({ ok: false, errorCode: 'worker_exited', error: message });
    }
    pendingWorkerReqs.clear();
  }

  function hasWhisperRuntimeFiles() {
    return (
      platform === 'win32' &&
      Boolean(whisperPythonPath) &&
      fs.existsSync(whisperPythonPath) &&
      fs.existsSync(whisperWorkerPath)
    );
  }

  function ensureWhisperWorker() {
    if (!hasWhisperRuntimeFiles()) {
      return null;
    }

    if (workerChild && !workerChild.killed && workerChild.exitCode === null) {
      return workerChild;
    }

    workerBooted = false;
    workerLineBuf = '';
    lastWorkerError = '';
    const child = spawnImpl(whisperPythonPath, [whisperWorkerPath], {
      windowsHide: true,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        ASTRIX_WHISPER_MODEL: normalizeWhisperModel(whisperModel),
        ASTRIX_WHISPER_CACHE: whisperModelCacheDir,
        HF_HUB_DISABLE_SYMLINKS_WARNING: '1',
        PYTHONUNBUFFERED: '1',
      },
    });
    workerChild = child;

    child.stdout?.on('data', (chunk) => {
      workerLineBuf += chunk.toString('utf8');
      const lines = workerLineBuf.split(/\r?\n/);
      workerLineBuf = lines.pop() || '';
      for (const line of lines) {
        const evt = parseNativeVoiceLine(line);
        if (!evt) continue;
        if (evt.type === 'boot') {
          workerBooted = Boolean(evt.ok);
          continue;
        }
        if (evt.type === 'startup_error') {
          lastWorkerError = evt.error || 'Whisper failed to start.';
          rejectAllPendingWorker(lastWorkerError);
          continue;
        }
        const id = typeof evt.id === 'string' ? evt.id : '';
        if (id && pendingWorkerReqs.has(id)) {
          const entry = pendingWorkerReqs.get(id);
          pendingWorkerReqs.delete(id);
          clearTimeout(entry.timer);
          entry.resolve(evt);
        }
      }
    });

    child.stderr?.on('data', (chunk) => {
      const text = chunk.toString('utf8').trim();
      if (text) {
        lastWorkerError = text.slice(0, 300);
      }
    });

    child.on('error', (err) => {
      if (workerChild === child) {
        workerChild = null;
      }
      lastWorkerError = err?.message || 'Whisper worker process error.';
      rejectAllPendingWorker(lastWorkerError);
    });

    child.on('close', () => {
      if (workerChild === child) {
        workerChild = null;
      }
      workerBooted = false;
      rejectAllPendingWorker(lastWorkerError || 'Whisper worker exited unexpectedly.');
    });

    return child;
  }

  function resetWhisperWorker() {
    if (workerChild) {
      try {
        workerChild.kill();
      } catch {
        // Ignore kill error
      }
      workerChild = null;
    }
    workerBooted = false;
    rejectAllPendingWorker('Whisper worker restarted.');
  }

  function sendWorkerRequest(payload, timeoutMs = WHISPER_TRANSCRIBE_TIMEOUT_MS) {
    const child = ensureWhisperWorker();
    if (!child || !child.stdin || !child.stdin.writable) {
      return Promise.resolve({
        ok: false,
        errorCode: 'whisper_unavailable',
        error: lastWorkerError || 'Whisper background worker is not available.',
      });
    }
    workerReqSeq += 1;
    const reqId = `w-${workerReqSeq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (pendingWorkerReqs.has(reqId)) {
          pendingWorkerReqs.delete(reqId);
          resetWhisperWorker();
          resolve({
            ok: false,
            errorCode: 'worker_timeout',
            error: 'Whisper speech transcription timed out.',
          });
        }
      }, timeoutMs);
      pendingWorkerReqs.set(reqId, { resolve, timer });
      try {
        child.stdin.write(`${JSON.stringify({ ...payload, id: reqId })}\n`);
      } catch (err) {
        pendingWorkerReqs.delete(reqId);
        clearTimeout(timer);
        resetWhisperWorker();
        resolve({
          ok: false,
          errorCode: 'worker_write_error',
          error: err?.message || 'Failed to send audio to Whisper worker.',
        });
      }
    });
  }

  async function sendWorkerWithRecovery(payload, timeoutMs = WHISPER_TRANSCRIBE_TIMEOUT_MS) {
    const first = await sendWorkerRequest(payload, timeoutMs);
    if (first?.ok) {
      return first;
    }
    const recoverable =
      first?.errorCode === 'worker_exited' ||
      first?.errorCode === 'worker_timeout' ||
      first?.errorCode === 'worker_write_error';
    if (!recoverable || cancelledByUser) {
      return first;
    }
    // Single clean recovery attempt on worker crash or stall
    resetWhisperWorker();
    return sendWorkerRequest(payload, timeoutMs);
  }

  async function warmUpEngine(modelOverride = whisperModel) {
    const targetModel = normalizeWhisperModel(modelOverride);
    if (!hasWhisperRuntimeFiles()) {
      return {
        ok: false,
        available: false,
        errorCode: 'whisper-unavailable',
        error: 'Local offline Python Whisper runtime was not found.',
      };
    }
    ensureWinRtBinary({ winRtSourcePath, winRtCacheDir });
    if (!isWhisperModelCached(whisperModelCacheDir, targetModel)) {
      return {
        ok: false,
        available: false,
        errorCode: 'model_missing',
        error: `Whisper model "${targetModel}" is not downloaded yet.`,
      };
    }
    return sendWorkerWithRecovery(
      { action: 'warmup', model: targetModel, allowDownload: false },
      45000,
    );
  }

  async function setupWhisperEngine({ model = whisperModel } = {}) {
    const targetModel = normalizeWhisperModel(model);
    if (!hasWhisperRuntimeFiles()) {
      return {
        ok: false,
        errorCode: 'whisper-unavailable',
        message: 'Local Python environment for Whisper is not installed on this system.',
      };
    }
    ensureWinRtBinary({ winRtSourcePath, winRtCacheDir });
    const res = await sendWorkerRequest(
      { action: 'setup', model: targetModel, allowDownload: true },
      300000,
    );
    return {
      ok: Boolean(res?.ok),
      model: targetModel,
      status: res?.status || (res?.ok ? 'ready' : 'error'),
      errorCode: res?.errorCode || (res?.ok ? '' : 'setup_failed'),
      message: res?.ok
        ? `Offline Whisper model (${targetModel}) is downloaded and ready.`
        : res?.error || 'Unable to set up offline Whisper model.',
    };
  }

  function getVoiceEngineStatus({ model = whisperModel } = {}) {
    const targetModel = normalizeWhisperModel(model);
    const hasPythonRuntime = hasWhisperRuntimeFiles();
    const modelCached = isWhisperModelCached(whisperModelCacheDir, targetModel);
    const hasSapiFallback = platform === 'win32' && fs.existsSync(scriptPath);
    const mic = checkMicrophoneStatus();
    return {
      ok: true,
      platform,
      primaryEngine: 'whisper',
      whisperModel: targetModel,
      whisperRuntimeInstalled: hasPythonRuntime,
      whisperModelCached: modelCached,
      whisperReadyOffline: hasPythonRuntime && modelCached,
      whisperWorkerBooted: workerBooted,
      sapiFallbackAvailable: hasSapiFallback,
      microphone: mic,
    };
  }

  function dispose() {
    cancelActiveCapture();
    if (workerChild) {
      try {
        if (workerChild.stdin && workerChild.stdin.writable) {
          workerChild.stdin.write('{"id":"bye","action":"shutdown"}\n');
        }
      } catch {
        // Ignore write error on dispose
      }
      try {
        workerChild.kill();
      } catch {
        // Ignore kill error
      }
      workerChild = null;
    }
    workerBooted = false;
    rejectAllPendingWorker('Speech manager disposed.');
  }

  function finishActiveCapture() {
    if (!activeChild) {
      return { ok: true, finished: false };
    }
    try {
      if (activeChild.stdin && activeChild.stdin.writable) {
        activeChild.stdin.write('finish\n');
        return { ok: true, finished: true };
      }
    } catch {
      // Fall through if stdin closed
    }
    return { ok: false, finished: false };
  }

  function cancelActiveCapture() {
    captureGen += 1;
    if (!activeChild) {
      return { ok: true, cancelled: false };
    }
    cancelledByUser = true;
    try {
      if (activeChild.stdin && activeChild.stdin.writable) {
        activeChild.stdin.write('cancel\n');
      }
    } catch {
      // Ignore write error
    }
    try {
      activeChild.kill();
    } catch {
      // Ignore already exited child
    }
    activeChild = null;
    return { ok: true, cancelled: true };
  }

  function runCaptureWavBinary(winRtExe, wavOutPath, partialPrefixPath, myGen, targetModel) {
    const partialTempFiles = [];
    let partialChain = Promise.resolve();

    return new Promise((resolve) => {
      let settled = false;
      let lineBuf = '';
      let stderrAll = '';
      let capturedEvt = null;
      let resultEvt = null;
      let timedOut = false;

      const finish = async (payload) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        if (activeChild === child) {
          activeChild = null;
        }
        try {
          await partialChain;
        } catch {
          // Ignore partial error
        }
        for (const tmpPartial of partialTempFiles) {
          safeUnlink(tmpPartial);
        }
        resolve(payload);
      };

      const child = spawnImpl(winRtExe, ['--capture-wav', wavOutPath, partialPrefixPath], {
        windowsHide: true,
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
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
          kind: 'result',
          result: {
            ok: false,
            status: 'no_speech',
            transcript: '',
            errorCode: 'no-speech',
            message: 'Voice listening timed out with no speech detected.',
          },
        });
      }, NATIVE_CAPTURE_TIMEOUT_MS);

      child.stdout?.on('data', (chunk) => {
        lineBuf += chunk.toString('utf8');
        const lines = lineBuf.split(/\r?\n/);
        lineBuf = lines.pop() || '';
        for (const line of lines) {
          const evt = parseNativeVoiceLine(line);
          if (!evt) continue;
          if (evt.type === 'phase' && typeof evt.phase === 'string') {
            onPhaseChange(evt.phase);
          } else if (evt.type === 'interim' && typeof evt.text === 'string') {
            onInterim(evt.text);
          } else if (evt.type === 'audio' && typeof evt.level === 'number') {
            onAudioLevel(evt.level);
          } else if (evt.type === 'mic') {
            onMicStatus({
              available: Boolean(evt.available),
              name: typeof evt.name === 'string' ? evt.name : '',
              volume: typeof evt.volume === 'number' ? evt.volume : -1,
              muted: Boolean(evt.muted),
              permissionDenied: Boolean(evt.permissionDenied),
            });
          } else if (evt.type === 'partial_wav' && typeof evt.wavPath === 'string') {
            const snapPath = evt.wavPath;
            partialTempFiles.push(snapPath);
            // Queue lightweight non-blocking partial preview without overlapping worker calls
            partialChain = partialChain.then(async () => {
              if (settled || cancelledByUser || myGen !== captureGen) {
                safeUnlink(snapPath);
                return;
              }
              const partialRes = await sendWorkerRequest(
                {
                  action: 'partial',
                  model: targetModel,
                  wavPath: snapPath,
                  allowDownload: false,
                },
                12000,
              );
              safeUnlink(snapPath);
              if (
                !settled &&
                !cancelledByUser &&
                myGen === captureGen &&
                partialRes?.ok &&
                typeof partialRes.transcript === 'string' &&
                partialRes.transcript.trim()
              ) {
                onInterim(partialRes.transcript.trim());
              }
            });
          } else if (evt.type === 'captured' && evt.ok) {
            capturedEvt = evt;
          } else if (evt.type === 'result' && typeof evt.ok === 'boolean') {
            resultEvt = evt;
          }
        }
      });

      child.stderr?.on('data', (chunk) => {
        stderrAll += chunk.toString('utf8');
      });

      child.on('error', (err) => {
        finish({
          kind: 'result',
          result: {
            ok: false,
            status: 'error',
            transcript: '',
            errorCode: 'process_error',
            message: err?.message || 'Unable to launch Windows microphone recorder.',
          },
        });
      });

      child.on('close', (code) => {
        if (timedOut) {
          return;
        }
        if (cancelledByUser || myGen !== captureGen) {
          cancelledByUser = false;
          finish({
            kind: 'result',
            result: {
              ok: false,
              status: 'aborted',
              transcript: '',
              errorCode: 'aborted',
              message: '',
            },
          });
          return;
        }
        if (capturedEvt) {
          finish({ kind: 'captured', captured: capturedEvt });
          return;
        }
        if (resultEvt) {
          finish({
            kind: 'result',
            result: {
              ok: Boolean(resultEvt.ok),
              status: resultEvt.status || 'no_speech',
              transcript: resultEvt.transcript || '',
              errorCode: resultEvt.errorCode || 'no-speech',
              message: resultEvt.message || '',
              micName: resultEvt.micName || '',
              micVolume: typeof resultEvt.micVolume === 'number' ? resultEvt.micVolume : -1,
              maxAudioLevel: typeof resultEvt.maxAudioLevel === 'number' ? resultEvt.maxAudioLevel : 0,
            },
          });
          return;
        }
        finish({
          kind: 'result',
          result: {
            ok: false,
            status: 'error',
            transcript: '',
            errorCode: 'process_error',
            message: stderrAll.trim() || `Audio recorder exited with code ${code}.`,
          },
        });
      });
    });
  }

  function runStreamingBinary(binary, args) {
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

      const child = spawnImpl(binary, args, {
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
          } else if (evt?.type === 'mic') {
            onMicStatus({
              available: Boolean(evt.available),
              name: typeof evt.name === 'string' ? evt.name : '',
              volume: typeof evt.volume === 'number' ? evt.volume : -1,
              muted: Boolean(evt.muted),
              permissionDenied: Boolean(evt.permissionDenied),
            });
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

  function runSapiScriptCapture(safeLocale) {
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

    return runStreamingBinary('powershell.exe', args);
  }

  async function startCapture({
    locale = 'auto',
    model = whisperModel,
    engineMode = 'whisper',
  } = {}) {
    if (platform !== 'win32') {
      return {
        ok: false,
        status: 'unsupported',
        transcript: '',
        errorCode: 'unsupported_platform',
        message: 'Native Windows speech recognition is only available on Windows.',
      };
    }

    // Never allow two recognition engines to open the same microphone concurrently
    cancelActiveCapture();
    cancelledByUser = false;
    captureGen += 1;
    const myGen = captureGen;

    const safeLocale = normalizeLocale(locale);
    const targetModel = normalizeWhisperModel(model);
    const requestedEngine = normalizeEngineMode(engineMode);
    const hasCustomRunner = typeof execFileImpl === 'function' || spawnImpl !== spawn;

    // Unit-test hook: legacy mocked spawnImpl/execFileImpl routes into SAPI test runner unless Whisper flow is selected
    if (hasCustomRunner && !allowCustomSpawnWhisper) {
      if (!fs.existsSync(scriptPath)) {
        return {
          ok: false,
          status: 'error',
          transcript: '',
          errorCode: 'missing_script',
          message: 'Voice recognition helper script is missing from the desktop package.',
        };
      }
      return runSapiScriptCapture(safeLocale);
    }

    // Restricted SAPI Command Grammar Fallback (only when explicitly requested by caller/user)
    if (requestedEngine === 'sapi-fallback') {
      const micInfo = checkMicrophoneStatus();
      if (micInfo.permissionDenied) {
        return {
          ok: false,
          status: 'denied',
          transcript: '',
          errorCode: 'not-allowed',
          message:
            'Microphone access is blocked in Windows Privacy Settings. Enable desktop microphone access and try again.',
          micName: micInfo.name,
          micVolume: micInfo.volume,
          maxAudioLevel: 0,
        };
      }
      if (micInfo.available) {
        onMicStatus(micInfo);
        if (micInfo.muted) {
          return {
            ok: false,
            status: 'denied',
            transcript: '',
            errorCode: 'not-allowed',
            message: `Your microphone (${micInfo.name}) is muted in Windows Sound Settings.`,
            micName: micInfo.name,
            micVolume: micInfo.volume,
            maxAudioLevel: 0,
          };
        }
      }
      if (!fs.existsSync(scriptPath)) {
        return {
          ok: false,
          status: 'error',
          transcript: '',
          errorCode: 'missing_script',
          message: 'Restricted Windows Speech fallback script is missing.',
        };
      }
      return runSapiScriptCapture(safeLocale);
    }

    // Primary Engine: Local Offline Whisper (faster-whisper + CoreAudio WASAPI)
    const fallbackAvailable = fs.existsSync(scriptPath);
    if (!hasWhisperRuntimeFiles()) {
      return {
        ok: false,
        status: 'whisper_unavailable',
        transcript: '',
        errorCode: 'whisper-unavailable',
        fallbackAvailable,
        message:
          'Offline Whisper speech runtime (Python venv / whisperWorker.py) is not installed. Run local Whisper setup or use the restricted SAPI command fallback for short preset commands.',
      };
    }

    if (!isWhisperModelCached(whisperModelCacheDir, targetModel)) {
      return {
        ok: false,
        status: 'whisper_unavailable',
        transcript: '',
        errorCode: 'whisper-model-missing',
        fallbackAvailable,
        whisperModel: targetModel,
        message: `Offline Whisper model "${targetModel}" is not downloaded yet. Download the model once for offline recognition, or use the restricted SAPI command fallback for short preset commands.`,
      };
    }

    const winRtExe = winRtBinaryPath || ensureWinRtBinary({ winRtSourcePath, winRtCacheDir });
    if (!winRtExe) {
      return {
        ok: false,
        status: 'whisper_unavailable',
        transcript: '',
        errorCode: 'whisper-unavailable',
        fallbackAvailable,
        message:
          'Windows CoreAudio microphone capture helper could not be compiled (.NET Framework csc.exe missing). Use the restricted SAPI command fallback for short commands.',
      };
    }

    const warmupPromise = sendWorkerWithRecovery(
      { action: 'warmup', model: targetModel, allowDownload: false },
      45000,
    ).catch((err) => ({ ok: false, error: err?.message || 'Whisper warmup error.' }));

    const idSeed = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const wavPath = path.join(os.tmpdir(), `astrix-voice-${idSeed}.wav`);
    const partialPrefix = path.join(os.tmpdir(), `astrix-voice-partial-${idSeed}`);

    try {
      const capOutcome = await runCaptureWavBinary(
        winRtExe,
        wavPath,
        partialPrefix,
        myGen,
        targetModel,
      );
      if (capOutcome.kind !== 'captured') {
        return capOutcome.result;
      }

      if (cancelledByUser || myGen !== captureGen) {
        cancelledByUser = false;
        return {
          ok: false,
          status: 'aborted',
          transcript: '',
          errorCode: 'aborted',
          message: '',
        };
      }

      onInterim('Transcribing your voice offline...');
      const warmRes = await warmupPromise;
      if (!warmRes?.ok) {
        return {
          ok: false,
          status: 'whisper_unavailable',
          transcript: '',
          errorCode: 'whisper-unavailable',
          fallbackAvailable,
          message:
            warmRes?.error ||
            'Offline Whisper engine failed to initialize. You can retry or switch to the restricted SAPI command fallback for short commands.',
        };
      }

      if (cancelledByUser || myGen !== captureGen) {
        cancelledByUser = false;
        return {
          ok: false,
          status: 'aborted',
          transcript: '',
          errorCode: 'aborted',
          message: '',
        };
      }

      const transRes = await sendWorkerWithRecovery({
        action: 'transcribe',
        model: targetModel,
        wavPath: capOutcome.captured.wavPath || wavPath,
        locale: safeLocale,
        allowDownload: false,
      });

      if (cancelledByUser || myGen !== captureGen) {
        cancelledByUser = false;
        return {
          ok: false,
          status: 'aborted',
          transcript: '',
          errorCode: 'aborted',
          message: '',
        };
      }

      const micName = capOutcome.captured.micName || '';
      const micVolume =
        typeof capOutcome.captured.micVolume === 'number' ? capOutcome.captured.micVolume : -1;
      const maxAudioLevel =
        typeof capOutcome.captured.maxAudioLevel === 'number'
          ? capOutcome.captured.maxAudioLevel
          : 0;

      if (!transRes?.ok) {
        return {
          ok: false,
          status: 'whisper_unavailable',
          transcript: '',
          errorCode: 'whisper-unavailable',
          fallbackAvailable,
          micName,
          micVolume,
          maxAudioLevel,
          message:
            transRes?.error ||
            'Offline Whisper worker encountered an error. Retry Whisper or use the restricted SAPI command fallback.',
        };
      }

      const cleanText = typeof transRes.transcript === 'string' ? transRes.transcript.trim() : '';
      if (cleanText) {
        return {
          ok: true,
          status: 'recognized',
          transcript: cleanText,
          errorCode: '',
          message: 'Speech recognized offline via Whisper.',
          engine: 'whisper',
          whisperModel: targetModel,
          latencyMs: typeof transRes.latencyMs === 'number' ? transRes.latencyMs : null,
          locale: safeLocale,
          micName,
          micVolume,
          maxAudioLevel,
        };
      }

      return {
        ok: false,
        status: 'no_speech',
        transcript: '',
        errorCode: 'no-speech',
        message:
          'Could not hear clear words in your speech. Speak clearly closer to your microphone and try again.',
        engine: 'whisper',
        whisperModel: targetModel,
        locale: safeLocale,
        micName,
        micVolume,
        maxAudioLevel,
      };
    } finally {
      safeUnlink(wavPath);
    }
  }

  function checkMicrophoneStatus() {
    if (platform !== 'win32') {
      return {
        ok: false,
        available: false,
        permissionDenied: false,
        name: '',
        volume: -1,
        muted: false,
      };
    }
    const winRtExe = winRtBinaryPath || ensureWinRtBinary({ winRtSourcePath, winRtCacheDir });
    if (!winRtExe) {
      return {
        ok: false,
        available: false,
        permissionDenied: false,
        name: '',
        volume: -1,
        muted: false,
      };
    }
    try {
      const raw = execFileSync(winRtExe, ['--check-mic'], {
        windowsHide: true,
        shell: false,
        timeout: 4000,
        encoding: 'utf8',
      });
      const parsed = parseNativeVoiceLine(raw);
      return parsed
        ? {
            ok: Boolean(parsed.ok),
            available: Boolean(parsed.available),
            permissionDenied: Boolean(parsed.permissionDenied),
            name: typeof parsed.name === 'string' ? parsed.name : '',
            volume: typeof parsed.volume === 'number' ? parsed.volume : -1,
            muted: Boolean(parsed.muted),
          }
        : {
            ok: false,
            available: false,
            permissionDenied: false,
            name: '',
            volume: -1,
            muted: false,
          };
    } catch {
      return {
        ok: false,
        available: false,
        permissionDenied: false,
        name: '',
        volume: -1,
        muted: false,
      };
    }
  }

  function boostMicrophoneVolume(targetPercent = 85) {
    if (platform !== 'win32') {
      return { ok: false, available: false, name: '', volume: -1, muted: false };
    }
    const winRtExe = winRtBinaryPath || ensureWinRtBinary({ winRtSourcePath, winRtCacheDir });
    if (!winRtExe) {
      return { ok: false, available: false, name: '', volume: -1, muted: false };
    }
    const safeTarget = Number.isFinite(Number(targetPercent))
      ? Math.max(50, Math.min(100, Math.round(Number(targetPercent))))
      : 85;
    try {
      const raw = execFileSync(winRtExe, ['--boost-mic', String(safeTarget)], {
        windowsHide: true,
        shell: false,
        timeout: 4000,
        encoding: 'utf8',
      });
      const parsed = parseNativeVoiceLine(raw);
      return parsed
        ? {
            ok: Boolean(parsed.ok),
            available: Boolean(parsed.available),
            permissionDenied: Boolean(parsed.permissionDenied),
            name: typeof parsed.name === 'string' ? parsed.name : '',
            volume: typeof parsed.volume === 'number' ? parsed.volume : -1,
            muted: Boolean(parsed.muted),
          }
        : { ok: false, available: false, name: '', volume: -1, muted: false };
    } catch {
      return { ok: false, available: false, name: '', volume: -1, muted: false };
    }
  }

  return {
    boostMicrophoneVolume,
    cancelActiveCapture,
    checkMicrophoneStatus,
    dispose,
    finishActiveCapture,
    getVoiceEngineStatus,
    resetWhisperWorker,
    setupWhisperEngine,
    startCapture,
    warmUpEngine,
  };
}

module.exports = {
  ALLOWED_ENGINE_MODES,
  ALLOWED_LOCALES,
  ALLOWED_WHISPER_MODELS,
  createNativeVoiceManager,
  ensureWinRtBinary,
  isWhisperModelCached,
  normalizeEngineMode,
  normalizeLocale,
  normalizeWhisperModel,
  parseNativeVoiceLine,
  parseNativeVoiceOutput,
  resolveDefaultWhisperCacheDir,
  resolveVoiceScriptPath,
  resolveWhisperPythonPath,
  resolveWhisperWorkerPath,
  resolveWinRtSourcePath,
};
