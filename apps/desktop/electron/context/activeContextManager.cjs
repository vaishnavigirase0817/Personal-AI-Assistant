const { spawn } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const { createContextHistory } = require('./contextHistory.cjs');
const { ensureWindowContextBinary, normalizeWindowContext } = require('./windowContext.cjs');

function createActiveContextManager({
  spawnImpl = spawn,
  cacheDir = path.join(os.tmpdir(), 'astrix-voice-bin'),
  platform = process.platform,
  onContextChanged = () => {},
} = {}) {
  const history = createContextHistory({ maxEntries: 25 });
  let watcherProc = null;
  let paused = false;
  let lineBuf = '';
  let currentContext = {
    activeApplication: 'Desktop',
    processName: '',
    windowTitle: '',
    browserName: '',
    handle: 0,
    pid: 0,
    isMinimized: false,
    bounds: null,
    confidence: 0,
    timestamp: new Date().toISOString(),
  };

  function handleLine(line) {
    const clean = String(line || '').trim();
    if (!clean.startsWith('{') || !clean.endsWith('}')) return;
    let parsed;
    try {
      parsed = JSON.parse(clean);
    } catch {
      return;
    }
    const norm = normalizeWindowContext(parsed);
    if (!norm || norm.ignoredSelf) return;

    currentContext = {
      ...norm,
      confidence: 0.9,
    };
    history.push(currentContext);
    onContextChanged({ ...currentContext, recentContexts: history.list() });
  }

  function start() {
    if (watcherProc || paused || platform !== 'win32') {
      return { ok: Boolean(watcherProc) };
    }
    const exePath = ensureWindowContextBinary({ cacheDir });
    if (!exePath) {
      return { ok: false, reason: 'window_context_binary_unavailable' };
    }
    lineBuf = '';
    watcherProc = spawnImpl(exePath, ['--watch'], {
      windowsHide: true,
      shell: false,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    watcherProc.stdout?.on('data', (chunk) => {
      lineBuf += chunk.toString('utf8');
      const lines = lineBuf.split(/\r?\n/);
      lineBuf = lines.pop() || '';
      for (const line of lines) {
        handleLine(line);
      }
    });
    watcherProc.on('close', () => {
      watcherProc = null;
    });
    return { ok: true };
  }

  function stop() {
    if (watcherProc) {
      try {
        watcherProc.kill();
      } catch {}
      watcherProc = null;
    }
    lineBuf = '';
  }

  function pause() {
    paused = true;
    stop();
  }

  function resume() {
    paused = false;
    return start();
  }

  function getSnapshot() {
    return {
      ...currentContext,
      recentContexts: history.list(),
    };
  }

  return {
    start,
    stop,
    pause,
    resume,
    getSnapshot,
    isRunning: () => Boolean(watcherProc),
  };
}

module.exports = { createActiveContextManager };
