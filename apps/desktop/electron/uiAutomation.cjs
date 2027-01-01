const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const UIA_TIMEOUT_MS = 12000;

function resolveUiaScriptPath() {
  const localPath = path.join(__dirname, 'scripts', 'uiaBridge.ps1');
  const unpackedCandidate = localPath.replace(/app\.asar([\\/])/i, 'app.asar.unpacked$1');
  if (unpackedCandidate !== localPath && fs.existsSync(unpackedCandidate)) {
    return unpackedCandidate;
  }
  return localPath;
}

function parseBridgeJson(stdout) {
  const trimmed = typeof stdout === 'string' ? stdout.trim() : '';
  if (!trimmed) {
    return {
      ok: false,
      errorCode: 'empty_uia_output',
      message: 'Windows UI Automation bridge returned no output.',
    };
  }
  const lines = trimmed.split(/\r?\n/).reverse();
  for (const line of lines) {
    if (line.startsWith('{') && line.endsWith('}')) {
      try {
        return JSON.parse(line);
      } catch {
        // Check earlier line
      }
    }
  }
  return {
    ok: false,
    errorCode: 'malformed_uia_output',
    message: 'Unable to parse Windows UI Automation response.',
  };
}

function createUiAutomationClient({
  execFileImpl = execFile,
  scriptPath = resolveUiaScriptPath(),
  platform = process.platform,
} = {}) {
  const DISCOVERY_CACHE_TTL_MS = 45000;
  const DISCOVERY_CACHE_MAX_ENTRIES = 24;
  const discoveryCache = new Map();

  function runBridge(args) {
    if (platform !== 'win32') {
      return Promise.resolve({
        ok: false,
        errorCode: 'unsupported_platform',
        message: 'Windows UI Automation requires win32.',
      });
    }
    if (!fs.existsSync(scriptPath)) {
      return Promise.resolve({
        ok: false,
        errorCode: 'missing_uia_script',
        message: 'uiaBridge.ps1 helper is missing from Electron resources.',
      });
    }

    return new Promise((resolve) => {
      execFileImpl(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, ...args],
        { windowsHide: true, timeout: UIA_TIMEOUT_MS, maxBuffer: 1024 * 1024 },
        (error, stdout, stderr) => {
          const parsed = parseBridgeJson(stdout);
          if (error && !parsed.message) {
            resolve({
              ok: false,
              errorCode: error.killed ? 'uia_timeout' : 'uia_exec_failed',
              message: (stderr && String(stderr).trim()) || error.message,
            });
            return;
          }
          resolve(parsed);
        },
      );
    });
  }

  function buildTargetArgs({ processName = '', titleContains = '' } = {}) {
    const args = [];
    if (processName) args.push('-ProcessName', processName);
    if (titleContains) args.push('-TitleContains', titleContains);
    return args;
  }

  return {
    listWindows(filter = {}) {
      return runBridge(['-Command', 'list-windows', ...buildTargetArgs(filter)]);
    },
    readWindowUi(filter = {}, maxElements = 60) {
      return runBridge([
        '-Command',
        'read-ui',
        ...buildTargetArgs(filter),
        '-MaxElements',
        String(maxElements),
      ]);
    },
    clickUiControl({
      processName = '',
      titleContains = '',
      controlName = '',
      automationId = '',
      controlType = '',
    } = {}) {
      const args = ['-Command', 'click-control', ...buildTargetArgs({ processName, titleContains })];
      if (controlName) args.push('-ControlName', controlName);
      if (automationId) args.push('-AutomationId', automationId);
      if (controlType) args.push('-ControlType', controlType);
      return runBridge(args);
    },
    typeUiText({
      processName = '',
      titleContains = '',
      controlName = '',
      automationId = '',
      text = '',
    } = {}) {
      const args = ['-Command', 'type-control', ...buildTargetArgs({ processName, titleContains })];
      if (controlName) args.push('-ControlName', controlName);
      if (automationId) args.push('-AutomationId', automationId);
      args.push('-TextValue', text);
      return runBridge(args);
    },
    captureWindowScreenshot({ processName = '', titleContains = '', outputPath = '' } = {}) {
      const args = [
        '-Command',
        'screenshot',
        ...buildTargetArgs({ processName, titleContains }),
        '-OutputPath',
        outputPath,
      ];
      return runBridge(args);
    },
    discoverApplications({ query = '', source = 'all', maxResults = 12, bypassCache = false } = {}) {
      const cacheKey = `${String(source || 'all').toLowerCase()}|${String(query || '').trim().toLowerCase()}|${Number(maxResults) || 12}`;
      const now = Date.now();
      if (!bypassCache && discoveryCache.has(cacheKey)) {
        const entry = discoveryCache.get(cacheKey);
        if (entry && now - entry.ts < DISCOVERY_CACHE_TTL_MS) {
          return Promise.resolve({ ...entry.value, cached: true });
        }
        discoveryCache.delete(cacheKey);
      }
      const args = ['-Command', 'discover-apps', '-DiscoverySource', source, '-MaxElements', String(maxResults)];
      if (query) args.push('-Query', query);
      return runBridge(args).then((res) => {
        if (res?.ok && Array.isArray(res.apps)) {
          if (discoveryCache.size >= DISCOVERY_CACHE_MAX_ENTRIES) {
            const oldestKey = discoveryCache.keys().next().value;
            if (oldestKey !== undefined) discoveryCache.delete(oldestKey);
          }
          discoveryCache.set(cacheKey, { ts: Date.now(), value: res });
        }
        return res;
      });
    },
    invalidateDiscoveryCache() {
      discoveryCache.clear();
    },
    manageWindow({
      operation = '',
      processName = '',
      titleContains = '',
      x,
      y,
      width,
      height,
    } = {}) {
      if (operation === 'close') {
        discoveryCache.clear();
      }
      const args = [
        '-Command',
        'window-op',
        '-Operation',
        operation,
        ...buildTargetArgs({ processName, titleContains }),
      ];
      if (Number.isInteger(x)) args.push('-CoordX', String(x));
      if (Number.isInteger(y)) args.push('-CoordY', String(y));
      if (Number.isInteger(width)) args.push('-Width', String(width));
      if (Number.isInteger(height)) args.push('-Height', String(height));
      return runBridge(args);
    },
    mouseAction({
      action = 'click',
      processName = '',
      titleContains = '',
      controlName = '',
      automationId = '',
      x,
      y,
      scrollDelta,
    } = {}) {
      const args = [
        '-Command',
        'mouse-action',
        '-Operation',
        action,
        ...buildTargetArgs({ processName, titleContains }),
      ];
      if (controlName) args.push('-ControlName', controlName);
      if (automationId) args.push('-AutomationId', automationId);
      if (Number.isInteger(x)) args.push('-CoordX', String(x));
      if (Number.isInteger(y)) args.push('-CoordY', String(y));
      if (Number.isInteger(scrollDelta)) args.push('-ScrollDelta', String(scrollDelta));
      return runBridge(args);
    },
    keyboardAction({
      mode = 'type_text',
      text = '',
      keys = '',
      processName = '',
      titleContains = '',
    } = {}) {
      const args = [
        '-Command',
        'keyboard-action',
        '-Operation',
        mode,
        ...buildTargetArgs({ processName, titleContains }),
      ];
      if (text) args.push('-TextValue', text);
      if (keys) args.push('-Keys', keys);
      return runBridge(args);
    },
  };
}

module.exports = {
  createUiAutomationClient,
  parseBridgeJson,
};
