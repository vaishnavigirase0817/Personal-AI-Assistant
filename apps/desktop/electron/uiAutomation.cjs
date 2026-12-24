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
  };
}

module.exports = {
  createUiAutomationClient,
  parseBridgeJson,
};
