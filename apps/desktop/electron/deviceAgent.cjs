const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { resolveSharedFile } = require('./sharedLoader.cjs');
const {
  AUTH_TARGETS,
  FINANCIAL_APPS,
  createActionResult,
  validateActionRequest,
} = require(resolveSharedFile('actions.cjs'));
const { createUiAutomationClient } = require('./uiAutomation.cjs');
const { evaluatePopupAction, summarizeWindowObservation } = require('./adapters/antigravityAdapter.cjs');

function executableExists(candidatePath) {
  if (fs.existsSync(candidatePath)) {
    return true;
  }
  try {
    // Windows 11 Store app execution aliases (e.g. Microsoft\WindowsApps\mspaint.exe) use
    // IO_REPARSE_TAG_APPEXECLINK where fs.existsSync returns false but lstatSync succeeds.
    fs.lstatSync(candidatePath);
    return true;
  } catch {
    return false;
  }
}

function resolveAppOrWebTarget(targetId) {
  const localAppData = process.env.LOCALAPPDATA || '';
  const appData = process.env.APPDATA || '';
  const startMenuPrograms = appData
    ? path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs')
    : '';
  const commonStartMenu = process.env.ProgramData
    ? path.join(process.env.ProgramData, 'Microsoft', 'Windows', 'Start Menu', 'Programs')
    : '';

  const nativeCandidates = {
    whatsapp: [
      localAppData ? path.join(localAppData, 'Microsoft', 'WindowsApps', 'WhatsApp.exe') : '',
      localAppData ? path.join(localAppData, 'WhatsApp', 'WhatsApp.exe') : '',
      startMenuPrograms ? path.join(startMenuPrograms, 'WhatsApp.lnk') : '',
      commonStartMenu ? path.join(commonStartMenu, 'WhatsApp.lnk') : '',
    ],
    instagram: [
      localAppData ? path.join(localAppData, 'Microsoft', 'WindowsApps', 'Instagram.exe') : '',
      startMenuPrograms ? path.join(startMenuPrograms, 'Instagram.lnk') : '',
      commonStartMenu ? path.join(commonStartMenu, 'Instagram.lnk') : '',
    ],
    chatgpt: [
      localAppData ? path.join(localAppData, 'Microsoft', 'WindowsApps', 'ChatGPT.exe') : '',
      localAppData ? path.join(localAppData, 'Programs', 'ChatGPT', 'ChatGPT.exe') : '',
    ],
  };

  const candidates = (nativeCandidates[targetId] || []).filter(Boolean);
  for (const candidate of candidates) {
    if (executableExists(candidate)) {
      return candidate;
    }
  }
  return null;
}

function resolveAppExecutable(appId) {
  const systemRoot = process.env.SystemRoot || 'C:\\Windows';
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const localAppData = process.env.LOCALAPPDATA || '';

  const candidatesByApp = {
    notepad: [
      path.join(systemRoot, 'System32', 'notepad.exe'),
      localAppData ? path.join(localAppData, 'Microsoft', 'WindowsApps', 'notepad.exe') : '',
    ],
    calculator: [
      path.join(systemRoot, 'System32', 'calc.exe'),
      localAppData ? path.join(localAppData, 'Microsoft', 'WindowsApps', 'calc.exe') : '',
    ],
    explorer: [path.join(systemRoot, 'explorer.exe')],
    paint: [
      path.join(systemRoot, 'System32', 'mspaint.exe'),
      localAppData ? path.join(localAppData, 'Microsoft', 'WindowsApps', 'mspaint.exe') : '',
    ],
    chrome: [
      path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      localAppData ? path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    ],
    edge: [
      path.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ],
    vscode: [
      localAppData ? path.join(localAppData, 'Programs', 'Microsoft VS Code', 'Code.exe') : '',
      path.join(programFiles, 'Microsoft VS Code', 'Code.exe'),
    ],
    antigravity: [
      localAppData ? path.join(localAppData, 'Programs', 'Antigravity IDE', 'Antigravity IDE.exe') : '',
      localAppData ? path.join(localAppData, 'Programs', 'Antigravity', 'Antigravity.exe') : '',
      path.join(programFiles, 'Antigravity IDE', 'Antigravity IDE.exe'),
      path.join(programFiles, 'Antigravity', 'Antigravity.exe'),
    ],
  };

  const candidates = (candidatesByApp[appId] || []).filter(Boolean);
  for (const candidate of candidates) {
    if (executableExists(candidate)) {
      return candidate;
    }
  }
  return null;
}

function defaultSpawnApp(executablePath, args = []) {
  return new Promise((resolve, reject) => {
    const child = spawn(executablePath, args, {
      shell: false,
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });

    let settled = false;

    child.once('error', (error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    });

    child.once('spawn', () => {
      if (!settled) {
        settled = true;
        child.unref();
        resolve({ pid: child.pid });
      }
    });
  });
}

function isPathInsideRoot(candidatePath, rootPath) {
  const normalizedRoot = path.resolve(rootPath).toLowerCase();
  const normalizedCandidate = path.resolve(candidatePath).toLowerCase();
  return (
    normalizedCandidate === normalizedRoot ||
    normalizedCandidate.startsWith(`${normalizedRoot}${path.sep}`)
  );
}

function resolveNearestExistingPath(targetPath, existsSyncFn) {
  let current = path.resolve(targetPath);
  while (!existsSyncFn(current)) {
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return current;
}

function resolveSafeWorkspaceTarget(rootId, relativePath, deps) {
  const rootPath = path.resolve(deps.app.getPath(rootId));
  if (!deps.existsSync(rootPath)) {
    return {
      ok: false,
      error: `Authorized root folder "${rootId}" does not exist on disk (${rootPath}).`,
    };
  }

  const targetPath = relativePath ? path.resolve(rootPath, relativePath) : rootPath;
  if (!isPathInsideRoot(targetPath, rootPath)) {
    return { ok: false, error: 'Resolved path escapes authorized workspace root.' };
  }

  if (relativePath && path.resolve(targetPath).toLowerCase() === rootPath.toLowerCase()) {
    return { ok: false, error: 'Target path cannot match workspace root directly.' };
  }

  if (deps.realpathSync) {
    try {
      const realRoot = deps.realpathSync(rootPath);
      const nearestExisting = resolveNearestExistingPath(targetPath, deps.existsSync);
      const realNearest = deps.realpathSync(nearestExisting);
      if (!isPathInsideRoot(realNearest, realRoot)) {
        return {
          ok: false,
          error: 'Symlink or junction target escapes authorized workspace root.',
        };
      }
    } catch (error) {
      return {
        ok: false,
        error: `Failed to verify workspace path containment: ${error.message}`,
      };
    }
  }

  return { ok: true, rootPath, targetPath };
}

const UWP_APP_URIS = {
  camera: 'microsoft.windows.camera:',
};

const LAUNCH_WINDOW_FILTERS = {
  notepad: [{ processName: 'notepad', titleContains: 'Notepad' }],
  calculator: [
    { processName: 'CalculatorApp', titleContains: 'Calculator' },
    { processName: 'ApplicationFrameHost', titleContains: 'Calculator' },
  ],
  explorer: [{ processName: 'explorer', titleContains: '' }],
  paint: [{ processName: 'mspaint', titleContains: 'Paint' }],
  chrome: [{ processName: 'chrome', titleContains: 'Chrome' }],
  edge: [{ processName: 'msedge', titleContains: 'Edge' }],
  vscode: [{ processName: 'Code', titleContains: 'Visual Studio Code' }],
  antigravity: [{ processName: 'Antigravity', titleContains: 'Antigravity' }],
  camera: [{ processName: 'WindowsCamera', titleContains: 'Camera' }],
  whatsapp: [{ processName: 'WhatsApp', titleContains: 'WhatsApp' }],
  instagram: [{ processName: 'Instagram', titleContains: 'Instagram' }],
  chatgpt: [{ processName: 'ChatGPT', titleContains: 'ChatGPT' }],
};

const BROWSER_PROCESS_NAMES = new Set([
  'chrome',
  'msedge',
  'firefox',
  'brave',
  'opera',
  'vivaldi',
  'arc',
]);

const BROWSER_WINDOW_FILTERS = [{ processName: '', titleContains: '' }];

function waitShort(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function checkProcessAlive(pid) {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) {
    return null;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error && error.code === 'EPERM') {
      return true;
    }
    return false;
  }
}

async function verifyLaunchedWindow({ filters = [], pid = null, titleHint = '', isBrowser = false }, deps) {
  if (typeof deps.verifyLaunch === 'function') {
    return deps.verifyLaunch({ filters, pid, titleHint, isBrowser });
  }

  const listWindows = deps.uiAutomation && typeof deps.uiAutomation.listWindows === 'function'
    ? deps.uiAutomation.listWindows.bind(deps.uiAutomation)
    : null;

  const isProcessAliveFn = typeof deps.isProcessAlive === 'function'
    ? deps.isProcessAlive
    : checkProcessAlive;

  if (!listWindows) {
    const alive = isProcessAliveFn(pid);
    return {
      verified: false,
      verificationStatus: 'verification_unavailable',
      processAlive: alive,
      windows: [],
      note: 'Window inspection is unavailable in this runtime.',
    };
  }

  const pollDelays = Array.isArray(deps.launchVerifyPollDelays)
    ? deps.launchVerifyPollDelays
    : [0, 150, 350, 600];

  let sawUnavailable = false;
  for (let i = 0; i < pollDelays.length; i += 1) {
    if (pollDelays[i] > 0) {
      await waitShort(pollDelays[i]);
    }
    for (const filter of filters) {
      let res;
      try {
        res = await listWindows(filter);
      } catch {
        res = { ok: false, windows: [] };
      }
      if (res && res.ok && Array.isArray(res.windows) && res.windows.length > 0) {
        const candidateWindows = isBrowser
          ? res.windows.filter((w) =>
              BROWSER_PROCESS_NAMES.has(
                String(w.processName || '')
                  .trim()
                  .replace(/\.exe$/i, '')
                  .toLowerCase(),
              ),
            )
          : res.windows;
        if (candidateWindows.length === 0) {
          continue;
        }
        const cleanTitleHint = typeof titleHint === 'string' ? titleHint.trim().toLowerCase() : '';
        const hintMatched = cleanTitleHint
          ? candidateWindows.find((w) => String(w.title || '').toLowerCase().includes(cleanTitleHint))
          : null;
        return {
          verified: true,
          verificationStatus: isBrowser
            ? hintMatched
              ? 'host_window_verified'
              : 'browser_window_verified'
            : 'window_verified',
          processAlive: isProcessAliveFn(pid),
          windows: candidateWindows.slice(0, 3).map((w) => ({
            pid: w.pid ?? null,
            processName: w.processName || '',
            title: w.title || '',
          })),
          matchedTitle: (hintMatched || candidateWindows[0]).title || '',
        };
      }
      const queryAvailable = Boolean(
        res && (res.ok || (res.command === 'list-windows' && Array.isArray(res.windows) && !res.errorCode)),
      );
      if (!queryAvailable) {
        sawUnavailable = true;
      }
    }
    if (sawUnavailable) {
      break;
    }
  }

  const alive = isProcessAliveFn(pid);
  if (sawUnavailable) {
    return {
      verified: false,
      verificationStatus: 'verification_unavailable',
      processAlive: alive,
      windows: [],
      note: 'Active window verification was unavailable in this session.',
    };
  }

  return {
    verified: false,
    verificationStatus: 'window_not_observed',
    processAlive: alive,
    windows: [],
    note: 'Launch command completed, but no matching active window was observed.',
  };
}

async function handleOpenApp({ requestId, contract, params }, deps) {
  const executablePath = deps.resolveAppExecutable(params.appId);
  const appLabel = contract.allowedApps[params.appId].label;
  const appFilters = LAUNCH_WINDOW_FILTERS[params.appId] || [{ processName: '', titleContains: appLabel }];

  if (!executablePath && UWP_APP_URIS[params.appId]) {
    try {
      if (deps.shell && typeof deps.shell.openExternal === 'function') {
        await deps.shell.openExternal(UWP_APP_URIS[params.appId]);
      } else {
        const explorerExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe');
        await deps.spawnApp(explorerExe, ['shell:AppsFolder\\Microsoft.WindowsCamera_8wekyb3d8bbwe!App']);
      }
      const verification = await verifyLaunchedWindow({ filters: appFilters }, deps);
      return createActionResult({
        ok: true,
        actionId: 'open_app',
        requestId,
        status: 'executed',
        message: verification.verified
          ? `Launched ${appLabel} and verified active window ("${verification.matchedTitle || appLabel}").`
          : `Launched ${appLabel} via Windows protocol (${verification.verificationStatus === 'verification_unavailable' ? 'window verification unavailable' : 'active window not observed yet'}).`,
        details: {
          appId: params.appId,
          launchMethod: 'windows_uwp_protocol',
          uri: UWP_APP_URIS[params.appId],
          verified: verification.verified,
          verificationStatus: verification.verificationStatus,
          verifiedWindows: verification.windows,
        },
      });
    } catch (error) {
      return createActionResult({
        ok: false,
        actionId: 'open_app',
        requestId,
        status: 'error',
        message: `Failed to launch ${appLabel}: ${error.message}`,
        details: { appId: params.appId, verified: false },
      });
    }
  }

  if (!executablePath) {
    return createActionResult({
      ok: false,
      actionId: 'open_app',
      requestId,
      status: 'error',
      message: `${appLabel} executable was not found on this Windows system.`,
      details: { appId: params.appId, verified: false },
    });
  }

  try {
    const launchInfo = await deps.spawnApp(executablePath, []);
    const pid = launchInfo?.pid ?? null;
    const verification = await verifyLaunchedWindow({ filters: appFilters, pid }, deps);
    return createActionResult({
      ok: true,
      actionId: 'open_app',
      requestId,
      status: 'executed',
      message: verification.verified
        ? `Launched ${appLabel} and verified active window ("${verification.matchedTitle || appLabel}").`
        : `Launched ${appLabel} (${verification.verificationStatus === 'verification_unavailable' ? 'window verification unavailable' : 'window could not be observed yet'}).`,
      details: {
        appId: params.appId,
        executablePath,
        pid,
        verified: verification.verified,
        verificationStatus: verification.verificationStatus,
        verifiedWindows: verification.windows,
      },
    });
  } catch (error) {
    return createActionResult({
      ok: false,
      actionId: 'open_app',
      requestId,
      status: 'error',
      message: `Failed to launch ${appLabel}: ${error.message}`,
      details: { appId: params.appId, verified: false },
    });
  }
}

async function handleOpenUrl({ requestId, params }, deps) {
  try {
    await deps.shell.openExternal(params.url);
    let urlHost = '';
    try {
      const host = new URL(params.url).hostname.replace(/^www\./i, '');
      const primaryLabel = host.split('.')[0] || '';
      urlHost = primaryLabel.length >= 3 ? primaryLabel : host;
    } catch {
      urlHost = '';
    }
    const verification = await verifyLaunchedWindow(
      { filters: BROWSER_WINDOW_FILTERS, titleHint: urlHost, isBrowser: true },
      deps,
    );
    return createActionResult({
      ok: true,
      actionId: 'open_url',
      requestId,
      status: 'executed',
      message: verification.verified
        ? `Opened URL in default browser: ${params.url} (verified active browser window: "${verification.matchedTitle || 'browser'}").`
        : `Sent URL to default browser: ${params.url} (${verification.verificationStatus === 'verification_unavailable' ? 'browser window verification unavailable' : 'no active browser window observed yet'}).`,
      details: {
        url: params.url,
        verified: verification.verified,
        verificationStatus: verification.verificationStatus,
        verifiedWindows: verification.windows,
      },
    });
  } catch (error) {
    return createActionResult({
      ok: false,
      actionId: 'open_url',
      requestId,
      status: 'error',
      message: `Failed to open URL: ${error.message}`,
      details: { url: params.url, verified: false },
    });
  }
}

async function handleOpenKnownFolder({ requestId, contract, params }, deps) {
  let folderPath;
  try {
    folderPath = deps.app.getPath(params.folderId);
  } catch (error) {
    return createActionResult({
      ok: false,
      actionId: 'open_known_folder',
      requestId,
      status: 'error',
      message: `Unable to resolve folder "${params.folderId}": ${error.message}`,
      details: { folderId: params.folderId },
    });
  }

  if (!deps.existsSync(folderPath)) {
    return createActionResult({
      ok: false,
      actionId: 'open_known_folder',
      requestId,
      status: 'error',
      message: `Folder path does not exist: ${folderPath}`,
      details: { folderId: params.folderId, folderPath },
    });
  }

  const openError = await deps.shell.openPath(folderPath);
  if (openError) {
    return createActionResult({
      ok: false,
      actionId: 'open_known_folder',
      requestId,
      status: 'error',
      message: `Failed to open ${contract.allowedFolders[params.folderId].label}: ${openError}`,
      details: { folderId: params.folderId, folderPath },
    });
  }

  return createActionResult({
    ok: true,
    actionId: 'open_known_folder',
    requestId,
    status: 'executed',
    message: `Opened ${contract.allowedFolders[params.folderId].label} folder.`,
    details: { folderId: params.folderId, folderPath },
  });
}

async function handleListKnownFolder({ requestId, contract, params }, deps) {
  let folderPath;
  try {
    folderPath = deps.app.getPath(params.folderId);
  } catch (error) {
    return createActionResult({
      ok: false,
      actionId: 'list_known_folder',
      requestId,
      status: 'error',
      message: `Unable to resolve folder "${params.folderId}": ${error.message}`,
    });
  }

  if (!deps.existsSync(folderPath)) {
    return createActionResult({
      ok: false,
      actionId: 'list_known_folder',
      requestId,
      status: 'error',
      message: `Folder path does not exist: ${folderPath}`,
    });
  }

  try {
    const entries = deps.fs.readdirSync(folderPath, { withFileTypes: true });
    const extFilter = params.extension || '';
    const items = [];

    for (const entry of entries) {
      if (extFilter) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith(extFilter)) {
          continue;
        }
      }

      const fullPath = path.join(folderPath, entry.name);
      let sizeBytes = null;
      let modifiedAt = null;
      try {
        const stat = deps.fs.statSync(fullPath);
        sizeBytes = stat.size;
        modifiedAt = stat.mtime.toISOString();
      } catch {
        // Skip unreadable stat metadata cleanly
      }

      items.push({
        name: entry.name,
        type: entry.isDirectory() ? 'folder' : 'file',
        sizeBytes,
        modifiedAt,
      });

      if (items.length >= 100) {
        break;
      }
    }

    const folderLabel = contract.allowedFolders[params.folderId].label;
    const filterLabel = extFilter ? ` matching ${extFilter}` : '';
    return createActionResult({
      ok: true,
      actionId: 'list_known_folder',
      requestId,
      status: 'executed',
      message: `Found ${items.length} item${items.length === 1 ? '' : 's'}${filterLabel} in ${folderLabel}.`,
      details: {
        folderId: params.folderId,
        folderPath,
        extension: extFilter || null,
        totalReturned: items.length,
        items,
      },
    });
  } catch (error) {
    return createActionResult({
      ok: false,
      actionId: 'list_known_folder',
      requestId,
      status: 'error',
      message: `Failed to list folder: ${error.message}`,
    });
  }
}

async function handleCreateFolder({ requestId, params }, deps) {
  const resolved = resolveSafeWorkspaceTarget(params.rootId, params.relativePath, deps);
  if (!resolved.ok) {
    return createActionResult({
      ok: false,
      actionId: 'create_folder',
      requestId,
      status: 'rejected',
      message: resolved.error,
    });
  }

  try {
    const alreadyExists = deps.existsSync(resolved.targetPath);
    if (alreadyExists) {
      const stat = deps.fs.statSync(resolved.targetPath);
      if (!stat.isDirectory()) {
        return createActionResult({
          ok: false,
          actionId: 'create_folder',
          requestId,
          status: 'error',
          message: `Cannot create folder because a file already exists at ${resolved.targetPath}.`,
        });
      }
    } else {
      deps.fs.mkdirSync(resolved.targetPath, { recursive: true });
    }

    // Independently verify folder existence & directory type on disk
    if (!deps.existsSync(resolved.targetPath) || !deps.fs.statSync(resolved.targetPath).isDirectory()) {
      return createActionResult({
        ok: false,
        actionId: 'create_folder',
        requestId,
        status: 'error',
        message: `Directory verification failed after creation: ${resolved.targetPath}`,
      });
    }

    return createActionResult({
      ok: true,
      actionId: 'create_folder',
      requestId,
      status: 'executed',
      message: alreadyExists
        ? `Verified existing folder on disk: ${resolved.targetPath}`
        : `Created and verified folder on disk: ${resolved.targetPath}`,
      details: {
        rootId: params.rootId,
        relativePath: params.relativePath,
        folderPath: resolved.targetPath,
        alreadyExisted: alreadyExists,
        verified: true,
      },
    });
  } catch (error) {
    return createActionResult({
      ok: false,
      actionId: 'create_folder',
      requestId,
      status: 'error',
      message: `Failed to create folder: ${error.message}`,
    });
  }
}

async function handleWriteFile({ requestId, params, userApproved }, deps) {
  const resolved = resolveSafeWorkspaceTarget(params.rootId, params.relativePath, deps);
  if (!resolved.ok) {
    return createActionResult({
      ok: false,
      actionId: 'write_file',
      requestId,
      status: 'rejected',
      message: resolved.error,
    });
  }

  const fileExists = deps.existsSync(resolved.targetPath);
  if (fileExists && (!params.overwrite || userApproved !== true)) {
    return createActionResult({
      ok: false,
      actionId: 'write_file',
      requestId,
      status: 'confirmation_required',
      message: `File already exists at ${resolved.targetPath}. Explicit confirmation is required before overwriting it.`,
      details: {
        rootId: params.rootId,
        relativePath: params.relativePath,
        filePath: resolved.targetPath,
        requiresOverwriteApproval: true,
      },
    });
  }

  try {
    const parentDir = path.dirname(resolved.targetPath);
    if (!deps.existsSync(parentDir)) {
      deps.fs.mkdirSync(parentDir, { recursive: true });
    }

    const writeFlag = fileExists ? 'w' : 'wx';
    deps.fs.writeFileSync(resolved.targetPath, params.content, {
      encoding: 'utf8',
      flag: writeFlag,
    });

    const bytesWritten = Buffer.byteLength(params.content, 'utf8');
    const lineCount = params.content.split(/\r?\n/).length;

    return createActionResult({
      ok: true,
      actionId: 'write_file',
      requestId,
      status: 'executed',
      message: fileExists
        ? `Overwrote and saved file: ${resolved.targetPath}`
        : `Created and saved file: ${resolved.targetPath}`,
      details: {
        rootId: params.rootId,
        relativePath: params.relativePath,
        filePath: resolved.targetPath,
        bytesWritten,
        lineCount,
        overwroteExisting: fileExists,
      },
    });
  } catch (error) {
    return createActionResult({
      ok: false,
      actionId: 'write_file',
      requestId,
      status: 'error',
      message: `Failed to write file: ${error.message}`,
    });
  }
}

async function handleReadFile({ requestId, params }, deps) {
  const resolved = resolveSafeWorkspaceTarget(params.rootId, params.relativePath, deps);
  if (!resolved.ok) {
    return createActionResult({
      ok: false,
      actionId: 'read_file',
      requestId,
      status: 'rejected',
      message: resolved.error,
    });
  }

  if (!deps.existsSync(resolved.targetPath)) {
    return createActionResult({
      ok: false,
      actionId: 'read_file',
      requestId,
      status: 'error',
      message: `File does not exist: ${resolved.targetPath}`,
    });
  }

  try {
    const stat = deps.fs.statSync(resolved.targetPath);
    if (!stat.isFile()) {
      return createActionResult({
        ok: false,
        actionId: 'read_file',
        requestId,
        status: 'error',
        message: `Target is not a file: ${resolved.targetPath}`,
      });
    }
    if (stat.size > 524288) {
      return createActionResult({
        ok: false,
        actionId: 'read_file',
        requestId,
        status: 'error',
        message: 'File exceeds maximum readable size (512 KB).',
      });
    }

    const content = deps.fs.readFileSync(resolved.targetPath, 'utf8');
    return createActionResult({
      ok: true,
      actionId: 'read_file',
      requestId,
      status: 'executed',
      message: `Read ${stat.size} bytes from ${resolved.targetPath}.`,
      details: {
        rootId: params.rootId,
        relativePath: params.relativePath,
        filePath: resolved.targetPath,
        sizeBytes: stat.size,
        content,
      },
    });
  } catch (error) {
    return createActionResult({
      ok: false,
      actionId: 'read_file',
      requestId,
      status: 'error',
      message: `Failed to read file: ${error.message}`,
    });
  }
}

async function handleVerifyFile({ requestId, params }, deps) {
  const resolved = resolveSafeWorkspaceTarget(params.rootId, params.relativePath, deps);
  if (!resolved.ok) {
    return createActionResult({
      ok: false,
      actionId: 'verify_file',
      requestId,
      status: 'rejected',
      message: resolved.error,
    });
  }

  if (!deps.existsSync(resolved.targetPath)) {
    return createActionResult({
      ok: false,
      actionId: 'verify_file',
      requestId,
      status: 'error',
      message: `Verification failed: file not found at ${resolved.targetPath}.`,
    });
  }

  try {
    const stat = deps.fs.statSync(resolved.targetPath);
    if (!stat.isFile()) {
      return createActionResult({
        ok: false,
        actionId: 'verify_file',
        requestId,
        status: 'error',
        message: `Verification failed: path is not a file (${resolved.targetPath}).`,
      });
    }

    const content = deps.fs.readFileSync(resolved.targetPath, 'utf8');
    if (params.expectedSnippet && !content.includes(params.expectedSnippet)) {
      return createActionResult({
        ok: false,
        actionId: 'verify_file',
        requestId,
        status: 'error',
        message: `Verification failed: saved file does not contain expected code snippet.`,
        details: { filePath: resolved.targetPath, sizeBytes: stat.size },
      });
    }

    const lineCount = content.split(/\r?\n/).length;
    return createActionResult({
      ok: true,
      actionId: 'verify_file',
      requestId,
      status: 'executed',
      message: `Verified saved file on disk (${stat.size} bytes, ${lineCount} lines): ${resolved.targetPath}`,
      details: {
        rootId: params.rootId,
        relativePath: params.relativePath,
        filePath: resolved.targetPath,
        sizeBytes: stat.size,
        lineCount,
        verified: true,
      },
    });
  } catch (error) {
    return createActionResult({
      ok: false,
      actionId: 'verify_file',
      requestId,
      status: 'error',
      message: `Verification failed: ${error.message}`,
    });
  }
}

async function handleOpenInVscode({ requestId, params }, deps) {
  const codeExe = deps.resolveAppExecutable('vscode');
  if (!codeExe) {
    return createActionResult({
      ok: false,
      actionId: 'open_in_vscode',
      requestId,
      status: 'error',
      message: 'Visual Studio Code executable (Code.exe) was not found on this system.',
    });
  }

  const args = [];
  let workspacePath = null;
  let filePath = null;

  if (params.workspaceRelativePath) {
    const wsResolved = resolveSafeWorkspaceTarget(params.rootId, params.workspaceRelativePath, deps);
    if (!wsResolved.ok) {
      return createActionResult({
        ok: false,
        actionId: 'open_in_vscode',
        requestId,
        status: 'rejected',
        message: wsResolved.error,
      });
    }
    workspacePath = wsResolved.targetPath;
    args.push(workspacePath);
  }

  if (params.fileRelativePath) {
    const fileResolved = resolveSafeWorkspaceTarget(params.rootId, params.fileRelativePath, deps);
    if (!fileResolved.ok) {
      return createActionResult({
        ok: false,
        actionId: 'open_in_vscode',
        requestId,
        status: 'rejected',
        message: fileResolved.error,
      });
    }
    if (!deps.existsSync(fileResolved.targetPath)) {
      return createActionResult({
        ok: false,
        actionId: 'open_in_vscode',
        requestId,
        status: 'error',
        message: `Cannot open missing file in VS Code: ${fileResolved.targetPath}`,
      });
    }
    filePath = fileResolved.targetPath;
    args.push('--goto', `${filePath}:1:1`);
  }

  try {
    const launchInfo = await deps.spawnApp(codeExe, args);
    const pid = launchInfo?.pid ?? null;
    const expectedTitleHint = filePath
      ? path.basename(filePath)
      : workspacePath
        ? path.basename(workspacePath)
        : 'Visual Studio Code';
    const verification = await verifyLaunchedWindow(
      {
        filters: LAUNCH_WINDOW_FILTERS.vscode,
        pid,
        titleHint: expectedTitleHint,
      },
      deps,
    );
    const baseMsg = filePath
      ? `Opened ${path.basename(filePath)} in Visual Studio Code`
      : `Opened workspace in Visual Studio Code`;
    return createActionResult({
      ok: true,
      actionId: 'open_in_vscode',
      requestId,
      status: 'executed',
      message: verification.verified
        ? `${baseMsg} and verified active window ("${verification.matchedTitle || 'Visual Studio Code'}").`
        : `${baseMsg} (${verification.verificationStatus === 'verification_unavailable' ? 'window verification unavailable' : 'window could not be observed yet'}).`,
      details: {
        workspacePath,
        filePath,
        pid,
        verified: verification.verified,
        verificationStatus: verification.verificationStatus,
        verifiedWindows: verification.windows,
      },
    });
  } catch (error) {
    return createActionResult({
      ok: false,
      actionId: 'open_in_vscode',
      requestId,
      status: 'error',
      message: `Failed to open Visual Studio Code: ${error.message}`,
      details: { verified: false },
    });
  }
}

async function handleOpenFinancialApp({ requestId, params, userApproved }, deps) {
  if (userApproved !== true) {
    return createActionResult({
      ok: false,
      actionId: 'open_financial_app',
      requestId,
      status: 'denied',
      message: 'Opening a financial application requires explicit user confirmation.',
    });
  }

  const serviceMeta = FINANCIAL_APPS[params.serviceId];
  try {
    await deps.shell.openExternal(serviceMeta.url);
    return createActionResult({
      ok: true,
      actionId: 'open_financial_app',
      requestId,
      status: 'executed',
      message: `Opened ${serviceMeta.label} (${serviceMeta.url}) after explicit approval. Any payment or transfer still requires a separate confirmation.`,
      details: {
        serviceId: params.serviceId,
        serviceLabel: serviceMeta.label,
        url: serviceMeta.url,
        kind: serviceMeta.kind,
      },
    });
  } catch (error) {
    return createActionResult({
      ok: false,
      actionId: 'open_financial_app',
      requestId,
      status: 'error',
      message: `Failed to open ${serviceMeta.label}: ${error.message}`,
    });
  }
}

async function handleAuthAction({ requestId, params, userApproved }, deps) {
  if (userApproved !== true) {
    return createActionResult({
      ok: false,
      actionId: 'auth_action',
      requestId,
      status: 'denied',
      message: 'Authentication actions always require explicit user confirmation.',
    });
  }

  const targetLabel = AUTH_TARGETS[params.targetId]?.label || params.targetUrl;
  try {
    await deps.shell.openExternal(params.targetUrl);
    return createActionResult({
      ok: true,
      actionId: 'auth_action',
      requestId,
      status: 'executed',
      message: `Opened trusted ${targetLabel} page (${params.authIntent}). Enter your password or OTP directly inside the trusted browser window; this session does not authorize other account actions.`,
      details: {
        targetId: params.targetId,
        authIntent: params.authIntent,
        url: params.targetUrl,
      },
    });
  } catch (error) {
    return createActionResult({
      ok: false,
      actionId: 'auth_action',
      requestId,
      status: 'error',
      message: `Failed to open trusted sign-in page for ${targetLabel}: ${error.message}`,
    });
  }
}

async function handleInitiatePayment({ requestId, params, userApproved }, deps) {
  if (userApproved !== true) {
    return createActionResult({
      ok: false,
      actionId: 'initiate_payment',
      requestId,
      status: 'denied',
      message: 'Payment actions always require a separate explicit user confirmation.',
    });
  }

  const serviceMeta = FINANCIAL_APPS[params.serviceId];
  try {
    await deps.shell.openExternal(serviceMeta.url);
    return createActionResult({
      ok: true,
      actionId: 'initiate_payment',
      requestId,
      status: 'executed',
      message: `Payment handoff approved for ${params.currency} ${params.amount} to ${params.recipient} via ${serviceMeta.label}. Complete UPI/PIN/OTP verification directly in ${serviceMeta.label}.`,
      details: {
        serviceId: params.serviceId,
        serviceLabel: serviceMeta.label,
        recipient: params.recipient,
        amount: params.amount,
        currency: params.currency,
      },
    });
  } catch (error) {
    return createActionResult({
      ok: false,
      actionId: 'initiate_payment',
      requestId,
      status: 'error',
      message: `Failed to open ${serviceMeta.label} for payment handoff: ${error.message}`,
    });
  }
}

async function handleDeleteFile({ requestId, params, userApproved }, deps) {
  if (userApproved !== true) {
    return createActionResult({
      ok: false,
      actionId: 'delete_file',
      requestId,
      status: 'denied',
      message: 'Deleting files always requires explicit user confirmation.',
    });
  }

  const resolved = resolveSafeWorkspaceTarget(params.rootId, params.relativePath, deps);
  if (!resolved.ok) {
    return createActionResult({
      ok: false,
      actionId: 'delete_file',
      requestId,
      status: 'rejected',
      message: resolved.error,
    });
  }

  if (!deps.existsSync(resolved.targetPath)) {
    return createActionResult({
      ok: false,
      actionId: 'delete_file',
      requestId,
      status: 'error',
      message: `File does not exist: ${resolved.targetPath}`,
    });
  }

  try {
    const stat = deps.fs.lstatSync(resolved.targetPath);
    if (!stat.isFile()) {
      return createActionResult({
        ok: false,
        actionId: 'delete_file',
        requestId,
        status: 'rejected',
        message: 'Only regular files can be deleted with delete_file.',
      });
    }

    deps.fs.unlinkSync(resolved.targetPath);
    return createActionResult({
      ok: true,
      actionId: 'delete_file',
      requestId,
      status: 'executed',
      message: `Deleted file: ${resolved.targetPath}`,
      details: {
        rootId: params.rootId,
        relativePath: params.relativePath,
        filePath: resolved.targetPath,
      },
    });
  } catch (error) {
    return createActionResult({
      ok: false,
      actionId: 'delete_file',
      requestId,
      status: 'error',
      message: `Failed to delete file: ${error.message}`,
    });
  }
}

async function handleOpenAppOrWeb({ requestId, contract, params }, deps) {
  const targetMeta = contract.allowedTargets[params.targetId];
  const resolveNativeFn = deps.resolveAppOrWebTarget || resolveAppOrWebTarget;
  const nativePath = resolveNativeFn(params.targetId);
  const targetFilters = LAUNCH_WINDOW_FILTERS[params.targetId] || [
    { processName: '', titleContains: targetMeta.label },
  ];

  if (nativePath) {
    try {
      if (nativePath.toLowerCase().endsWith('.lnk')) {
        const openErr = await deps.shell.openPath(nativePath);
        if (openErr) {
          throw new Error(openErr);
        }
        const verification = await verifyLaunchedWindow({ filters: targetFilters }, deps);
        return createActionResult({
          ok: true,
          actionId: 'open_app_or_web',
          requestId,
          status: 'executed',
          message: verification.verified
            ? `Opened ${targetMeta.label} desktop application and verified window ("${verification.matchedTitle || targetMeta.label}").`
            : `Opened ${targetMeta.label} desktop application (${verification.verificationStatus === 'verification_unavailable' ? 'window verification unavailable' : 'window could not be observed yet'}).`,
          details: {
            targetId: params.targetId,
            launchMethod: 'native_shortcut',
            executablePath: nativePath,
            verified: verification.verified,
            verificationStatus: verification.verificationStatus,
            verifiedWindows: verification.windows,
          },
        });
      }

      const launchInfo = await deps.spawnApp(nativePath, []);
      const pid = launchInfo?.pid ?? null;
      const verification = await verifyLaunchedWindow({ filters: targetFilters, pid }, deps);
      return createActionResult({
        ok: true,
        actionId: 'open_app_or_web',
        requestId,
        status: 'executed',
        message: verification.verified
          ? `${targetMeta.label} desktop application is opening and active window verified ("${verification.matchedTitle || targetMeta.label}").`
          : `${targetMeta.label} desktop application is opening (${verification.verificationStatus === 'verification_unavailable' ? 'window verification unavailable' : 'window not observed yet'}).`,
        details: {
          targetId: params.targetId,
          launchMethod: 'native_app',
          executablePath: nativePath,
          pid,
          verified: verification.verified,
          verificationStatus: verification.verificationStatus,
          verifiedWindows: verification.windows,
        },
      });
    } catch {
      // Fall through cleanly to official web fallback if desktop binary fails to launch
    }
  }

  if (!targetMeta.fallbackUrl) {
    return createActionResult({
      ok: false,
      actionId: 'open_app_or_web',
      requestId,
      status: 'error',
      message: `${targetMeta.label} is not installed on this device and no web fallback is configured.`,
      details: { targetId: params.targetId, verified: false },
    });
  }

  try {
    await deps.shell.openExternal(targetMeta.fallbackUrl);
    const verification = await verifyLaunchedWindow(
      { filters: BROWSER_WINDOW_FILTERS, titleHint: targetMeta.label, isBrowser: true },
      deps,
    );
    return createActionResult({
      ok: true,
      actionId: 'open_app_or_web',
      requestId,
      status: 'executed',
      message: verification.verified
        ? `${targetMeta.label} desktop app was not found locally; opened ${targetMeta.label} Web (${targetMeta.fallbackUrl}) in your default browser (active browser window verified).`
        : `${targetMeta.label} desktop app was not found locally; opened ${targetMeta.label} Web (${targetMeta.fallbackUrl}) in your default browser (${verification.verificationStatus === 'verification_unavailable' ? 'window verification unavailable' : 'browser window not observed yet'}).`,
      details: {
        targetId: params.targetId,
        launchMethod: 'browser_fallback',
        fallbackUrl: targetMeta.fallbackUrl,
        verified: verification.verified,
        verificationStatus: verification.verificationStatus,
        verifiedWindows: verification.windows,
      },
    });
  } catch (error) {
    return createActionResult({
      ok: false,
      actionId: 'open_app_or_web',
      requestId,
      status: 'error',
      message: `Failed to launch ${targetMeta.label}: ${error.message}`,
      details: { targetId: params.targetId, verified: false },
    });
  }
}

function execFilePromise(execFileFn, command, args, options) {
  return new Promise((resolve) => {
    const child = execFileFn(command, args, { ...options, shell: false }, (error, stdout, stderr) => {
      resolve({
        exitCode: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
        killed: Boolean(error?.killed),
        errorMessage: error ? error.message : '',
        stdout: typeof stdout === 'string' ? stdout : String(stdout || ''),
        stderr: typeof stderr === 'string' ? stderr : String(stderr || ''),
      });
    });
    if (child && child.stdin && typeof child.stdin.end === 'function') {
      try {
        child.stdin.end();
      } catch {
        // Ignore already-closed stdin
      }
    }
  });
}

function resolveNodeExecutable(existsSyncFn) {
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const candidates = [
    path.join(programFiles, 'nodejs', 'node.exe'),
    'node',
  ];
  for (const candidate of candidates) {
    if (candidate === 'node' || existsSyncFn(candidate)) {
      return candidate;
    }
  }
  return 'node';
}

function resolveTargetFilter(params) {
  const appProcessHints = {
    antigravity: { processName: 'Antigravity', titleContains: 'Antigravity' },
    vscode: { processName: 'Code', titleContains: 'Visual Studio Code' },
    chrome: { processName: 'chrome', titleContains: 'Chrome' },
    edge: { processName: 'msedge', titleContains: 'Edge' },
    notepad: { processName: 'notepad', titleContains: 'Notepad' },
    calculator: { processName: 'CalculatorApp', titleContains: 'Calculator' },
    explorer: { processName: 'explorer', titleContains: '' },
    paint: { processName: 'mspaint', titleContains: 'Paint' },
    gitbash: { processName: 'mintty', titleContains: '' },
    whatsapp: { processName: 'WhatsApp', titleContains: 'WhatsApp' },
    telegram: { processName: 'Telegram', titleContains: 'Telegram' },
    teams: { processName: 'ms-teams', titleContains: 'Teams' },
    slack: { processName: 'slack', titleContains: 'Slack' },
    discord: { processName: 'Discord', titleContains: 'Discord' },
  };
  const key = typeof params.appId === 'string' ? params.appId.trim().toLowerCase() : '';
  if (key && appProcessHints[key]) {
    return appProcessHints[key];
  }
  return {
    processName: params.processName || '',
    titleContains: params.titleContains || '',
  };
}

async function handleDetectAppWindow({ requestId, params }, deps) {
  const filter = resolveTargetFilter(params);
  const uiRes = await deps.uiAutomation.listWindows(filter);
  const windows = Array.isArray(uiRes.windows) ? uiRes.windows : [];
  if (!uiRes.ok || windows.length === 0) {
    return createActionResult({
      ok: false,
      actionId: 'detect_app_window',
      requestId,
      status: 'error',
      message: `No running window matched ${params.appId || params.titleContains || params.processName}.`,
      details: { filter, windows: [] },
    });
  }
  return createActionResult({
    ok: true,
    actionId: 'detect_app_window',
    requestId,
    status: 'executed',
    message: `Detected ${windows.length} running window(s): "${windows[0].title}" (${windows[0].processName}).`,
    details: { filter, windows, verified: true },
  });
}

async function handleReadWindowUi({ requestId, params }, deps) {
  const filter = resolveTargetFilter(params);
  const uiRes = await deps.uiAutomation.readWindowUi(filter, params.maxElements || 60);
  if (!uiRes.ok) {
    return createActionResult({
      ok: false,
      actionId: 'read_window_ui',
      requestId,
      status: 'error',
      message: uiRes.message || 'Unable to inspect application UI.',
      details: { filter, errorCode: uiRes.errorCode || 'uia_failed' },
    });
  }
  const observation = summarizeWindowObservation(uiRes, params.titleContains || params.processName || 'Application');
  return createActionResult({
    ok: true,
    actionId: 'read_window_ui',
    requestId,
    status: 'executed',
    message: observation.message,
    details: {
      ...observation,
      elementCount: uiRes.elementCount || 0,
      verified: true,
    },
  });
}

async function handleCaptureWindowScreenshot({ requestId, params }, deps) {
  const filter = resolveTargetFilter(params);
  const wsCheck = resolveSafeWorkspaceTarget('documents', 'PersonalAI-Workspace/.astrix-screenshots', deps);
  if (!wsCheck.ok) {
    return createActionResult({
      ok: false,
      actionId: 'capture_window_screenshot',
      requestId,
      status: 'error',
      message: wsCheck.error,
    });
  }
  deps.fs.mkdirSync(wsCheck.targetPath, { recursive: true });
  const fileName = `${params.label || 'window-check'}-${Date.now()}.png`;
  const outputPath = path.join(wsCheck.targetPath, fileName);

  const shotRes = await deps.uiAutomation.captureWindowScreenshot({
    ...filter,
    outputPath,
  });
  if (!shotRes.ok) {
    return createActionResult({
      ok: false,
      actionId: 'capture_window_screenshot',
      requestId,
      status: 'error',
      message: shotRes.message || 'Failed to capture verification screenshot.',
      details: { filter, errorCode: shotRes.errorCode || 'screenshot_failed' },
    });
  }
  const existsOnDisk = deps.existsSync(outputPath);
  return createActionResult({
    ok: existsOnDisk,
    actionId: 'capture_window_screenshot',
    requestId,
    status: existsOnDisk ? 'executed' : 'error',
    message: existsOnDisk
      ? `Captured verification screenshot (${shotRes.width}x${shotRes.height}) at Documents/PersonalAI-Workspace/.astrix-screenshots/${fileName}.`
      : 'Screenshot file was not created on disk.',
    details: {
      windowTitle: shotRes.window?.title || '',
      processName: shotRes.window?.processName || '',
      outputPath,
      width: shotRes.width,
      height: shotRes.height,
      verified: existsOnDisk,
    },
  });
}

async function handleClickUiControl({ requestId, params }, deps) {
  const clickRes = await deps.uiAutomation.clickUiControl({
    processName: params.processName || '',
    titleContains: params.titleContains || '',
    controlName: params.controlName || '',
    automationId: params.automationId || '',
    controlType: params.controlType || 'Button',
  });
  if (!clickRes.ok) {
    return createActionResult({
      ok: false,
      actionId: 'click_ui_control',
      requestId,
      status: 'error',
      message: clickRes.message || 'Could not click the requested accessible UI control.',
      details: clickRes,
    });
  }
  return createActionResult({
    ok: true,
    actionId: 'click_ui_control',
    requestId,
    status: 'executed',
    message: `Invoked control "${clickRes.controlName || params.controlName || params.automationId}" in "${clickRes.window?.title || params.processName}" via ${clickRes.method || 'UIAutomation'}.`,
    details: { ...clickRes, verified: true },
  });
}

async function handleTypeUiText({ requestId, params }, deps) {
  const typeRes = await deps.uiAutomation.typeUiText({
    processName: params.processName || '',
    titleContains: params.titleContains || '',
    controlName: params.controlName || '',
    automationId: params.automationId || '',
    text: params.text,
  });
  if (!typeRes.ok) {
    return createActionResult({
      ok: false,
      actionId: 'type_ui_text',
      requestId,
      status: 'error',
      message: typeRes.message || 'Could not enter text into the requested accessible input.',
      details: typeRes,
    });
  }
  return createActionResult({
    ok: true,
    actionId: 'type_ui_text',
    requestId,
    status: 'executed',
    message: `Entered text into accessible control "${typeRes.controlName || params.controlName || params.automationId}" via ${typeRes.method || 'UIAutomation'}.`,
    details: { ...typeRes, verified: true },
  });
}

async function handleAppPopupAction({ requestId, params, userApproved }, deps) {
  const filter = {
    processName: params.processName || '',
    titleContains: params.titleContains || params.appName || '',
  };
  const uiRes = await deps.uiAutomation.readWindowUi(filter, 60);
  if (!uiRes.ok) {
    return createActionResult({
      ok: false,
      actionId: 'handle_app_popup',
      requestId,
      status: 'error',
      message: uiRes.message || 'Target application window could not be inspected for popups.',
      details: { filter, errorCode: uiRes.errorCode || 'window_not_found' },
    });
  }

  const observation = summarizeWindowObservation(uiRes, params.appName || params.titleContains || 'Application');
  if (!observation.hasPopup || !observation.popup) {
    return createActionResult({
      ok: true,
      actionId: 'handle_app_popup',
      requestId,
      status: 'executed',
      message: observation.rendererAccessibilityExposed
        ? `No popup dialog is currently open in "${uiRes.window?.title}".`
        : `No OS-level modal popup detected for "${uiRes.window?.title}" (Chromium internal renderer elements are not exposed over UIA).`,
      details: {
        ...observation,
        popupHandled: false,
        verified: true,
      },
    });
  }

  const evaluated = evaluatePopupAction(observation.popup, {
    preferredButtons: params.preferredButtons,
    allowRoutineContinuation: Boolean(params.allowRoutineContinuation),
  });

  if (evaluated.classification.requiresConfirmation && !userApproved) {
    return createActionResult({
      ok: false,
      actionId: 'handle_app_popup',
      requestId,
      status: 'confirmation_required',
      message: `Popup "${observation.popup.title}" detected in ${observation.popup.ownerApp}: ${evaluated.classification.reason}`,
      details: {
        permissionCategory: evaluated.classification.permissionCategory,
        popup: observation.popup,
        recommendedButton: evaluated.chosenButton,
        reason: evaluated.classification.reason,
      },
    });
  }

  if (!evaluated.chosenButton) {
    return createActionResult({
      ok: false,
      actionId: 'handle_app_popup',
      requestId,
      status: 'confirmation_required',
      message: `Popup "${observation.popup.title}" has ambiguous buttons (${observation.popup.buttons.join(', ') || 'none'}). User decision required.`,
      details: { popup: observation.popup },
    });
  }

  const clickRes = await deps.uiAutomation.clickUiControl({
    ...filter,
    controlName: evaluated.chosenButton,
    controlType: 'Button',
  });
  if (!clickRes.ok) {
    return createActionResult({
      ok: false,
      actionId: 'handle_app_popup',
      requestId,
      status: 'error',
      message: `Failed to click "${evaluated.chosenButton}" on popup "${observation.popup.title}": ${clickRes.message}`,
      details: { popup: observation.popup, clickRes },
    });
  }

  const verifyRes = await deps.uiAutomation.readWindowUi(filter, 30);
  const postObservation = summarizeWindowObservation(verifyRes, params.appName || 'Application');
  const closed = !postObservation.hasPopup || postObservation.popup?.title !== observation.popup.title;

  return createActionResult({
    ok: closed,
    actionId: 'handle_app_popup',
    requestId,
    status: closed ? 'executed' : 'error',
    message: closed
      ? `Handled routine popup "${observation.popup.title}" by invoking "${evaluated.chosenButton}" and verified dialog closed.`
      : `Clicked "${evaluated.chosenButton}" on "${observation.popup.title}", but the dialog remained visible.`,
    details: {
      popupHandled: true,
      buttonClicked: evaluated.chosenButton,
      popup: observation.popup,
      verifiedClosed: closed,
      verified: closed,
    },
  });
}

async function handleWaitForAppState({ requestId, params }, deps) {
  const filter = resolveTargetFilter(params);
  const uiRes = await deps.uiAutomation.readWindowUi(filter, 60);
  if (!uiRes.ok) {
    return createActionResult({
      ok: false,
      actionId: 'wait_for_app_state',
      requestId,
      status: 'error',
      message: uiRes.message || 'Application window is not available during status check.',
      details: { state: 'not_running', filter },
    });
  }
  const observation = summarizeWindowObservation(uiRes, params.titleContains || params.processName || 'Application');
  return createActionResult({
    ok: true,
    actionId: 'wait_for_app_state',
    requestId,
    status: 'executed',
    message: observation.message,
    details: {
      ...observation,
      verified: true,
    },
  });
}

async function handleInspectWorkspaceProject({ requestId, params }, deps) {
  const wsCheck = resolveSafeWorkspaceTarget(params.rootId, params.workspaceRelativePath || '', deps);
  if (!wsCheck.ok) {
    return createActionResult({
      ok: false,
      actionId: 'inspect_workspace_project',
      requestId,
      status: 'error',
      message: wsCheck.error,
    });
  }
  if (!deps.existsSync(wsCheck.targetPath)) {
    return createActionResult({
      ok: false,
      actionId: 'inspect_workspace_project',
      requestId,
      status: 'error',
      message: `Project path "${params.rootId}/${params.workspaceRelativePath || '.'}" does not exist.`,
    });
  }

  const entries = deps.fs.readdirSync(wsCheck.targetPath, { withFileTypes: true });
  const files = [];
  const folders = [];
  for (const entry of entries) {
    if (entry.isDirectory()) {
      folders.push(entry.name);
    } else if (entry.isFile()) {
      files.push(entry.name);
    }
  }

  let scripts = [];
  if (files.includes('package.json')) {
    try {
      const pkg = JSON.parse(deps.fs.readFileSync(path.join(wsCheck.targetPath, 'package.json'), 'utf8'));
      scripts = Object.keys(pkg.scripts || {});
    } catch {
      // Ignore malformed package.json
    }
  }

  const javaFiles = files.filter((f) => f.endsWith('.java'));
  const jsFiles = files.filter((f) => /\.(?:js|mjs|cjs|jsx)$/.test(f));
  const pyFiles = files.filter((f) => f.endsWith('.py'));

  return createActionResult({
    ok: true,
    actionId: 'inspect_workspace_project',
    requestId,
    status: 'executed',
    message: `Inspected workspace project "${params.rootId}/${params.workspaceRelativePath || '.'}" (${files.length} files, ${folders.length} folders).`,
    details: {
      rootId: params.rootId,
      workspaceRelativePath: params.workspaceRelativePath || '',
      projectPath: wsCheck.targetPath,
      files: files.slice(0, 50),
      folders: folders.slice(0, 30),
      npmScripts: scripts,
      javaFiles,
      jsFiles,
      pyFiles,
      verified: true,
    },
  });
}

function resolveWorkspaceEntryRelativePath(workspaceRelativePath, entryFile) {
  const cleanEntry = String(entryFile || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  if (!cleanEntry) {
    return { ok: false, error: 'Entry file path cannot be empty.' };
  }
  if (/^[A-Za-z]:/.test(cleanEntry) || cleanEntry.startsWith('/') || cleanEntry.split('/').includes('..')) {
    return { ok: false, error: 'Entry file path escapes the authorized workspace boundary.' };
  }

  const cleanWs = String(workspaceRelativePath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
  if (!cleanWs) {
    return { ok: true, relativePath: cleanEntry };
  }
  if (/^[A-Za-z]:/.test(cleanWs) || cleanWs.startsWith('/') || cleanWs.split('/').includes('..')) {
    return { ok: false, error: 'Workspace path escapes the authorized workspace boundary.' };
  }

  const lowerEntry = cleanEntry.toLowerCase();
  const lowerWs = cleanWs.toLowerCase();
  if (lowerEntry === lowerWs) {
    return { ok: false, error: 'Entry file must point to a file inside the workspace folder.' };
  }
  if (lowerEntry.startsWith(`${lowerWs}/`)) {
    return { ok: true, relativePath: cleanEntry };
  }
  return { ok: true, relativePath: `${cleanWs}/${cleanEntry}` };
}

async function handleRunWorkspaceProgram({ requestId, params }, deps) {
  const wsCheck = resolveSafeWorkspaceTarget(params.rootId, params.workspaceRelativePath || '', deps);
  if (!wsCheck.ok || !deps.existsSync(wsCheck.targetPath)) {
    return createActionResult({
      ok: false,
      actionId: 'run_workspace_program',
      requestId,
      status: 'error',
      message: wsCheck.ok
        ? `Workspace folder "${params.rootId}/${params.workspaceRelativePath || '.'}" does not exist.`
        : wsCheck.error,
    });
  }

  const workspaceDir = wsCheck.targetPath;
  const execFn = deps.execFile || execFile;
  let entryFullPath = '';
  if (params.entryFile) {
    const entryRel = resolveWorkspaceEntryRelativePath(params.workspaceRelativePath, params.entryFile);
    if (!entryRel.ok) {
      return createActionResult({
        ok: false,
        actionId: 'run_workspace_program',
        requestId,
        status: 'rejected',
        message: entryRel.error,
      });
    }
    const entryCheck = resolveSafeWorkspaceTarget(params.rootId, entryRel.relativePath, deps);
    if (!entryCheck.ok || !isPathInsideRoot(entryCheck.targetPath, workspaceDir)) {
      return createActionResult({
        ok: false,
        actionId: 'run_workspace_program',
        requestId,
        status: 'rejected',
        message: entryCheck.ok
          ? `Entry file "${entryRel.relativePath}" escapes workspace folder "${params.workspaceRelativePath || '.'}".`
          : entryCheck.error,
      });
    }
    if (!deps.existsSync(entryCheck.targetPath)) {
      return createActionResult({
        ok: false,
        actionId: 'run_workspace_program',
        requestId,
        status: 'error',
        message: `Entry file "${entryRel.relativePath}" does not exist.`,
      });
    }
    entryFullPath = entryCheck.targetPath;
  }

  const execOpts = { cwd: workspaceDir, timeout: 15000, maxBuffer: 512 * 1024, windowsHide: true };
  if (params.runner === 'java_run') {
    const compileRes = await execFilePromise(execFn, 'javac', [entryFullPath], execOpts);
    if (compileRes.exitCode !== 0) {
      return createActionResult({
        ok: false,
        actionId: 'run_workspace_program',
        requestId,
        status: 'error',
        message: `Java compilation failed (exit ${compileRes.exitCode}): ${(compileRes.stderr || compileRes.errorMessage).trim()}`,
        details: { phase: 'compile', ...compileRes },
      });
    }
    const className = path.basename(entryFullPath, '.java');
    const runRes = await execFilePromise(execFn, 'java', ['-cp', path.dirname(entryFullPath), className], execOpts);
    return createActionResult({
      ok: runRes.exitCode === 0,
      actionId: 'run_workspace_program',
      requestId,
      status: runRes.exitCode === 0 ? 'executed' : 'error',
      message:
        runRes.exitCode === 0
          ? `Compiled and ran ${className}.java successfully.\nOutput:\n${(runRes.stdout || '(no stdout)').trim()}`
          : `Java execution failed (exit ${runRes.exitCode}): ${(runRes.stderr || runRes.errorMessage).trim()}`,
      details: { phase: 'run', className, ...runRes, verified: runRes.exitCode === 0 },
    });
  }

  if (params.runner === 'node_run') {
    const nodeBin = resolveNodeExecutable(deps.existsSync);
    const runRes = await execFilePromise(execFn, nodeBin, [entryFullPath], execOpts);
    return createActionResult({
      ok: runRes.exitCode === 0,
      actionId: 'run_workspace_program',
      requestId,
      status: runRes.exitCode === 0 ? 'executed' : 'error',
      message:
        runRes.exitCode === 0
          ? `Ran ${path.basename(entryFullPath)} with Node.\nOutput:\n${(runRes.stdout || '(no stdout)').trim()}`
          : `Node execution failed (exit ${runRes.exitCode}): ${(runRes.stderr || runRes.errorMessage).trim()}`,
      details: { ...runRes, verified: runRes.exitCode === 0 },
    });
  }

  if (params.runner === 'python_run') {
    const runRes = await execFilePromise(execFn, 'python', [entryFullPath], execOpts);
    return createActionResult({
      ok: runRes.exitCode === 0,
      actionId: 'run_workspace_program',
      requestId,
      status: runRes.exitCode === 0 ? 'executed' : 'error',
      message:
        runRes.exitCode === 0
          ? `Ran ${path.basename(entryFullPath)} with Python.\nOutput:\n${(runRes.stdout || '(no stdout)').trim()}`
          : `Python execution failed (exit ${runRes.exitCode}): ${(runRes.stderr || runRes.errorMessage).trim()}`,
      details: { ...runRes, verified: runRes.exitCode === 0 },
    });
  }

  // npm_test | npm_lint | npm_build via npm-cli.js directly with node (shell: false)
  const npmScriptMap = {
    npm_test: ['test'],
    npm_lint: ['run', 'lint'],
    npm_build: ['run', 'build'],
  };
  const npmCli = path.join(
    process.env.ProgramFiles || 'C:\\Program Files',
    'nodejs',
    'node_modules',
    'npm',
    'bin',
    'npm-cli.js',
  );
  const nodeBin = resolveNodeExecutable(deps.existsSync);
  const args = deps.existsSync(npmCli)
    ? [npmCli, ...npmScriptMap[params.runner]]
    : npmScriptMap[params.runner];
  const bin = deps.existsSync(npmCli) ? nodeBin : 'npm';
  const runRes = await execFilePromise(execFn, bin, args, execOpts);
  return createActionResult({
    ok: runRes.exitCode === 0,
    actionId: 'run_workspace_program',
    requestId,
    status: runRes.exitCode === 0 ? 'executed' : 'error',
    message:
      runRes.exitCode === 0
        ? `Completed "${params.runner}" in ${params.workspaceRelativePath || '.'}.\n${(runRes.stdout || '').trim().slice(-400)}`
        : `"${params.runner}" reported failures (exit ${runRes.exitCode}):\n${(runRes.stderr || runRes.stdout || runRes.errorMessage).trim().slice(-600)}`,
    details: { runner: params.runner, ...runRes, verified: runRes.exitCode === 0 },
  });
}

function computeDeleteApprovalToken(targetPath, targetType, method) {
  return crypto
    .createHash('sha256')
    .update(`delete_path|${String(targetPath).toLowerCase()}|${targetType}|${method}`)
    .digest('hex')
    .slice(0, 24);
}

function getProtectedDeletePolicy(deps) {
  const systemDrive = (process.env.SystemDrive || 'C:').replace(/\\+$/, '');
  const systemRoot = path.resolve(process.env.SystemRoot || `${systemDrive}\\Windows`);
  const programFiles = path.resolve(process.env.ProgramFiles || `${systemDrive}\\Program Files`);
  const programFilesX86 = path.resolve(
    process.env['ProgramFiles(x86)'] || `${systemDrive}\\Program Files (x86)`,
  );
  const programData = path.resolve(process.env.ProgramData || `${systemDrive}\\ProgramData`);
  const homeDir = path.resolve(deps.osHomedir ? deps.osHomedir() : os.homedir());
  const usersDir = path.dirname(homeDir);
  const astrixRepoRoot = path.resolve(__dirname, '..', '..', '..');

  const blockedSubtrees = [
    systemRoot,
    programFiles,
    programFilesX86,
    programData,
    path.resolve(`${systemDrive}\\Recovery`),
    path.resolve(`${systemDrive}\\System Volume Information`),
    path.resolve(`${systemDrive}\\$Recycle.Bin`),
    path.resolve(`${systemDrive}\\PerfLogs`),
    path.resolve(`${systemDrive}\\Boot`),
    path.join(homeDir, 'AppData', 'Roaming'),
    path.join(homeDir, 'AppData', 'LocalLow'),
    path.join(homeDir, 'AppData', 'Local', 'Microsoft'),
    path.join(homeDir, 'AppData', 'Local', 'Programs'),
    path.join(homeDir, 'AppData', 'Local', 'Packages'),
    path.join(homeDir, '.ssh'),
    path.join(homeDir, '.gnupg'),
    path.join(homeDir, '.gemini'),
    astrixRepoRoot,
  ];

  if (deps.app && typeof deps.app.getPath === 'function') {
    for (const appKey of ['userData', 'exe']) {
      try {
        const val = deps.app.getPath(appKey);
        if (val) {
          const resolved = path.resolve(val);
          const checkTarget = appKey === 'exe' ? path.dirname(resolved) : resolved;
          if (/^(?:personal-ai-assistant|astrix)$/i.test(path.basename(checkTarget))) {
            blockedSubtrees.push(checkTarget);
          }
        }
      } catch {
        // Ignore unavailable app path key in test mocks
      }
    }
    if (typeof deps.app.getAppPath === 'function') {
      try {
        const appPath = deps.app.getAppPath();
        if (appPath) blockedSubtrees.push(path.resolve(appPath));
      } catch {
        // Ignore
      }
    }
  }

  const blockedExactRoots = [
    usersDir,
    homeDir,
    path.join(homeDir, 'OneDrive'),
    path.join(homeDir, 'OneDrive', 'Desktop'),
    path.join(homeDir, 'OneDrive', 'Documents'),
    path.join(homeDir, 'Desktop'),
    path.join(homeDir, 'Documents'),
    path.join(homeDir, 'Downloads'),
    path.join(homeDir, 'Pictures'),
    path.join(homeDir, 'Music'),
    path.join(homeDir, 'Videos'),
    path.join(homeDir, 'AppData'),
    path.join(homeDir, 'AppData', 'Local'),
    path.resolve(os.tmpdir()),
  ];

  if (deps.app && typeof deps.app.getPath === 'function') {
    for (const libKey of ['desktop', 'documents', 'downloads']) {
      try {
        const val = deps.app.getPath(libKey);
        if (val) blockedExactRoots.push(path.resolve(val));
      } catch {
        // Ignore
      }
    }
  }

  return {
    blockedSubtrees: blockedSubtrees.map((p) => p.toLowerCase()),
    blockedExactRoots: blockedExactRoots.map((p) => p.toLowerCase()),
  };
}

function isPathProtectedFromDeletion(candidatePath, policy) {
  const normalized = path.resolve(candidatePath).replace(/\\+$/, '').toLowerCase();
  if (/^[a-z]:$/.test(normalized)) {
    return 'Drive roots cannot be deleted.';
  }
  for (const exact of policy.blockedExactRoots) {
    if (normalized === exact.replace(/\\+$/, '')) {
      return `Protected root folder "${candidatePath}" cannot be deleted directly; specify a subfolder or file inside it.`;
    }
  }
  for (const subtree of policy.blockedSubtrees) {
    const cleanSubtree = subtree.replace(/\\+$/, '');
    if (normalized === cleanSubtree || normalized.startsWith(`${cleanSubtree}${path.sep}`)) {
      return `Protected system, application, or ASTRIX directory "${candidatePath}" cannot be deleted.`;
    }
  }
  return null;
}

function inspectAncestorSymlinks(targetPath, fsImpl) {
  const resolved = path.resolve(targetPath);
  const parsed = path.parse(resolved);
  const rel = resolved.slice(parsed.root.length);
  const parts = rel.split(/[\\/]+/).filter(Boolean);
  let cur = parsed.root;
  // Check every ancestor above target (parts.length - 1)
  for (let i = 0; i < parts.length - 1; i += 1) {
    cur = path.join(cur, parts[i]);
    if (!fsImpl.existsSync(cur)) {
      return { ok: false, error: `Parent directory does not exist: ${cur}` };
    }
    const st = fsImpl.lstatSync(cur);
    if (st.isSymbolicLink()) {
      return {
        ok: false,
        error: `Path traverses through symbolic link/junction "${cur}", which is blocked for safety.`,
      };
    }
  }
  return { ok: true };
}

function resolveSafeDeleteTarget(params, deps) {
  const fsImpl = deps.fs || fs;
  let candidatePath = '';

  if (params.targetPath) {
    candidatePath = path.resolve(params.targetPath);
  } else {
    const ws = resolveSafeWorkspaceTarget(params.rootId, params.relativePath, deps);
    if (!ws.ok) {
      return { ok: false, error: ws.error };
    }
    candidatePath = ws.targetPath;
  }

  const policy = getProtectedDeletePolicy(deps);
  const directProtectedMsg = isPathProtectedFromDeletion(candidatePath, policy);
  if (directProtectedMsg) {
    return { ok: false, error: directProtectedMsg };
  }

  const ancestorCheck = inspectAncestorSymlinks(candidatePath, fsImpl);
  if (!ancestorCheck.ok) {
    return ancestorCheck;
  }

  if (!deps.existsSync(candidatePath)) {
    return { ok: false, error: `Target does not exist on disk: ${candidatePath}` };
  }

  let lstat;
  try {
    lstat = fsImpl.lstatSync(candidatePath);
  } catch (error) {
    return { ok: false, error: `Cannot inspect target "${candidatePath}": ${error.message}` };
  }

  if (lstat.isSymbolicLink()) {
    return {
      ok: false,
      error: `Target "${candidatePath}" is a symbolic link or junction. Deleting symlinks/junctions via automated delete is blocked to prevent unintended external target impact.`,
    };
  }

  if (deps.realpathSync) {
    try {
      const parentReal = deps.realpathSync(path.dirname(candidatePath));
      const realFull = path.join(parentReal, path.basename(candidatePath));
      const realProtectedMsg = isPathProtectedFromDeletion(realFull, policy);
      if (realProtectedMsg) {
        return { ok: false, error: realProtectedMsg };
      }
      candidatePath = realFull;
    } catch (error) {
      return { ok: false, error: `Failed to verify canonical target path: ${error.message}` };
    }
  }

  const targetType = lstat.isDirectory() ? 'folder' : lstat.isFile() ? 'file' : 'other';
  if (targetType === 'other') {
    return { ok: false, error: `Unsupported filesystem entry type at "${candidatePath}".` };
  }
  if (params.expectedType && params.expectedType !== 'auto' && params.expectedType !== targetType) {
    return {
      ok: false,
      error: `Target "${candidatePath}" is a ${targetType}, not a ${params.expectedType}.`,
    };
  }

  return {
    ok: true,
    targetPath: candidatePath,
    targetType,
    lstat,
    isOneDrive: /[\\/]onedrive(?:[\\/]|$)/i.test(candidatePath),
  };
}

function inspectDirectoryImpact(targetPath, targetType, lstat, fsImpl) {
  if (targetType === 'file') {
    return {
      fileCount: 1,
      folderCount: 0,
      totalBytes: Number(lstat.size || 0),
      empty: false,
      truncated: false,
      impactSummary: `Single file (${Number(lstat.size || 0)} bytes)`,
    };
  }

  let fileCount = 0;
  let folderCount = 0;
  let totalBytes = 0;
  let truncated = false;
  const maxEntries = 5000;
  const stack = [targetPath];

  while (stack.length > 0) {
    const dir = stack.pop();
    const entries = fsImpl.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (fileCount + folderCount >= maxEntries) {
        truncated = true;
        break;
      }
      if (entry.isSymbolicLink && entry.isSymbolicLink()) {
        // Never follow nested symlinks out of target; count entry conservatively
        fileCount += 1;
        continue;
      }
      if (entry.isDirectory()) {
        folderCount += 1;
        stack.push(path.join(dir, entry.name));
      } else {
        fileCount += 1;
        try {
          const st = fsImpl.lstatSync(path.join(dir, entry.name));
          totalBytes += Number(st.size || 0);
        } catch {
          // Skip transient stat
        }
      }
    }
    if (truncated) break;
  }

  const empty = fileCount === 0 && folderCount === 0;
  return {
    fileCount,
    folderCount,
    totalBytes,
    empty,
    truncated,
    impactSummary: empty
      ? 'Empty folder (0 nested items)'
      : `Folder and its contents (${fileCount}${truncated ? '+' : ''} file${fileCount === 1 ? '' : 's'}, ${folderCount} subfolder${folderCount === 1 ? '' : 's'})`,
  };
}

async function moveTargetToRecycleBin(targetPath, targetType, deps) {
  if (typeof deps.trashItem === 'function') {
    await deps.trashItem(targetPath);
    return { ok: true, backend: 'injected_trash_item' };
  }
  if (deps.shell && typeof deps.shell.trashItem === 'function') {
    await deps.shell.trashItem(targetPath);
    return { ok: true, backend: 'electron_shell_trashItem' };
  }

  const scriptPath = path.join(__dirname, 'scripts', 'trashBridge.ps1');
  const unpackedScript = scriptPath.replace(/app\.asar([\\/])/i, 'app.asar.unpacked$1');
  const resolvedScript =
    unpackedScript !== scriptPath && fs.existsSync(unpackedScript) ? unpackedScript : scriptPath;

  const execFn = deps.execFile || execFile;
  const run = await execFilePromise(
    execFn,
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      resolvedScript,
      '-TargetPath',
      targetPath,
      '-TargetType',
      targetType,
    ],
    { timeout: 15000, maxBuffer: 256 * 1024, windowsHide: true },
  );

  if (run.exitCode !== 0) {
    let parsedMsg = run.stderr || run.errorMessage || 'Recycle Bin operation failed.';
    try {
      const parsed = JSON.parse(String(run.stdout || '').trim());
      if (parsed?.message) parsedMsg = parsed.message;
    } catch {
      // Keep stderr message
    }
    throw new Error(parsedMsg);
  }
  return { ok: true, backend: 'windows_recycle_bin_fileio' };
}

async function handleInspectDeleteTarget({ requestId, params }, deps) {
  const resolved = resolveSafeDeleteTarget(params, deps);
  if (!resolved.ok) {
    return createActionResult({
      ok: false,
      actionId: 'inspect_delete_target',
      requestId,
      status: 'rejected',
      message: resolved.error,
    });
  }

  const impact = inspectDirectoryImpact(
    resolved.targetPath,
    resolved.targetType,
    resolved.lstat,
    deps.fs,
  );
  const method = params.method || 'recycle_bin';
  const oneDriveNote = resolved.isOneDrive
    ? 'This item is inside a OneDrive-synchronized folder. Moving it to Recycle Bin or deleting it may also affect synced cloud copies across devices.'
    : '';
  const approvalToken = computeDeleteApprovalToken(
    resolved.targetPath,
    resolved.targetType,
    method,
  );

  return createActionResult({
    ok: true,
    actionId: 'inspect_delete_target',
    requestId,
    status: 'executed',
    message: `Verified ${resolved.targetType} at "${resolved.targetPath}" (${impact.impactSummary}). Awaiting confirmation to ${method === 'permanent' ? 'permanently delete' : 'move to Recycle Bin'}.`,
    details: {
      verified: true,
      targetPath: resolved.targetPath,
      targetType: resolved.targetType,
      method,
      isOneDrive: resolved.isOneDrive,
      oneDriveNote,
      ...impact,
      approvalToken,
      binding: {
        targetPath: resolved.targetPath,
        confirmedTargetPath: resolved.targetPath,
        confirmedTargetType: resolved.targetType,
        confirmedMethod: method,
        approvalToken,
      },
    },
  });
}

async function handleDeletePath({ requestId, params, userApproved }, deps) {
  if (userApproved !== true) {
    return createActionResult({
      ok: false,
      actionId: 'delete_path',
      requestId,
      status: 'denied',
      message: 'File or folder deletion always requires explicit user confirmation.',
    });
  }

  const resolved = resolveSafeDeleteTarget(params, deps);
  if (!resolved.ok) {
    return createActionResult({
      ok: false,
      actionId: 'delete_path',
      requestId,
      status: 'rejected',
      message: resolved.error,
    });
  }

  const method = params.method || 'recycle_bin';
  const normalizedTargetLower = resolved.targetPath.toLowerCase();

  // Enforce strict target, type, and method binding when present (and verify approvalToken if provided)
  if (
    !params.confirmedTargetPath ||
    path.resolve(params.confirmedTargetPath).toLowerCase() !== normalizedTargetLower
  ) {
    return createActionResult({
      ok: false,
      actionId: 'delete_path',
      requestId,
      status: 'rejected',
      message:
        'Approval target mismatch: deletion aborted because confirmedTargetPath does not strictly match the resolved target.',
    });
  }
  if (
    params.confirmedTargetType &&
    params.confirmedTargetType !== resolved.targetType
  ) {
    return createActionResult({
      ok: false,
      actionId: 'delete_path',
      requestId,
      status: 'rejected',
      message: `Target type mismatch: expected ${params.confirmedTargetType} but found ${resolved.targetType}.`,
    });
  }
  if (params.confirmedMethod && params.confirmedMethod !== method) {
    return createActionResult({
      ok: false,
      actionId: 'delete_path',
      requestId,
      status: 'rejected',
      message: `Deletion method mismatch: approved "${params.confirmedMethod}" but requested "${method}".`,
    });
  }
  const expectedToken = computeDeleteApprovalToken(
    resolved.targetPath,
    resolved.targetType,
    method,
  );
  if (params.approvalToken && params.approvalToken !== expectedToken) {
    return createActionResult({
      ok: false,
      actionId: 'delete_path',
      requestId,
      status: 'rejected',
      message: 'Approval token mismatch: target or deletion parameters changed after inspection.',
    });
  }

  const parentDir = path.dirname(resolved.targetPath);
  const siblingsBefore = deps.fs
    .readdirSync(parentDir)
    .filter((name) => name.toLowerCase() !== path.basename(resolved.targetPath).toLowerCase());

  const impact = inspectDirectoryImpact(
    resolved.targetPath,
    resolved.targetType,
    resolved.lstat,
    deps.fs,
  );

  try {
    let deleteBackend = 'fs_rmSync';
    if (method === 'recycle_bin') {
      const trashRes = await moveTargetToRecycleBin(resolved.targetPath, resolved.targetType, deps);
      deleteBackend = trashRes.backend;
    } else {
      deps.fs.rmSync(resolved.targetPath, {
        recursive: resolved.targetType === 'folder',
        force: false,
      });
    }

    const stillExists = deps.existsSync(resolved.targetPath);
    if (stillExists) {
      return createActionResult({
        ok: false,
        actionId: 'delete_path',
        requestId,
        status: 'error',
        message: `Verification failed: "${resolved.targetPath}" still exists after ${method === 'recycle_bin' ? 'Recycle Bin move' : 'permanent deletion'}.`,
        details: { verified: false, targetPath: resolved.targetPath, method },
      });
    }

    const siblingsAfter = deps.fs.readdirSync(parentDir);
    const unaffectedSiblings = siblingsBefore.every((name) => siblingsAfter.includes(name));

    return createActionResult({
      ok: true,
      actionId: 'delete_path',
      requestId,
      status: 'executed',
      message:
        method === 'recycle_bin'
          ? `Moved ${resolved.targetType} "${resolved.targetPath}" to the Windows Recycle Bin (${impact.impactSummary}) and verified removal from original location.`
          : `Permanently deleted ${resolved.targetType} "${resolved.targetPath}" (${impact.impactSummary}) and verified removal from disk.`,
      details: {
        verified: true,
        existedBefore: true,
        targetPath: resolved.targetPath,
        targetType: resolved.targetType,
        method,
        deleteBackend,
        recoverable: method === 'recycle_bin',
        isOneDrive: resolved.isOneDrive,
        unaffectedSiblings,
        ...impact,
      },
    });
  } catch (error) {
    const isLock = /EBUSY|EPERM|EACCES|locked|being used by another process/i.test(error?.message || '');
    return createActionResult({
      ok: false,
      actionId: 'delete_path',
      requestId,
      status: 'error',
      message: isLock
        ? `Cannot complete deletion because an item in "${resolved.targetPath}" is locked or permission was denied: ${error.message}`
        : `Deletion failed without falling back to unsafe operations: ${error.message}`,
      details: {
        verified: false,
        targetPath: resolved.targetPath,
        method,
        lockedOrDenied: isLock,
      },
    });
  }
}

const MESSAGING_WEB_FALLBACKS = {
  whatsapp: { label: 'WhatsApp', url: 'https://web.whatsapp.com' },
  telegram: { label: 'Telegram', url: 'https://web.telegram.org' },
  teams: { label: 'Microsoft Teams', url: 'https://teams.microsoft.com' },
  slack: { label: 'Slack', url: 'https://app.slack.com' },
  gmail: { label: 'Gmail', url: 'https://mail.google.com' },
  outlook: { label: 'Outlook', url: 'https://outlook.live.com' },
  discord: { label: 'Discord', url: 'https://discord.com/app' },
};

const DISALLOWED_EXECUTABLE_BASENAMES = new Set([
  'powershell.exe', 'pwsh.exe', 'cmd.exe', 'wscript.exe', 'cscript.exe',
  'mshta.exe', 'regedit.exe', 'msiexec.exe', 'runas.exe',
]);

async function handleDiscoverApplications({ requestId, params }, deps) {
  const discoverFn = deps.uiAutomation && typeof deps.uiAutomation.discoverApplications === 'function'
    ? deps.uiAutomation.discoverApplications.bind(deps.uiAutomation)
    : null;
  if (!discoverFn) {
    return createActionResult({
      ok: false,
      actionId: 'discover_applications',
      requestId,
      status: 'error',
      message: 'Application discovery service is unavailable in this runtime.',
    });
  }
  const res = await discoverFn({
    query: params.query || '',
    source: params.source || 'all',
    maxResults: params.maxResults || 12,
  });
  const apps = Array.isArray(res?.apps) ? res.apps : [];
  return createActionResult({
    ok: true,
    actionId: 'discover_applications',
    requestId,
    status: 'executed',
    message: apps.length > 0
      ? `Found ${apps.length} installed application match(es)${params.query ? ` for "${params.query}"` : ''} (top match: ${apps[0].name} via ${apps[0].source}).`
      : `No installed applications or shortcuts matched${params.query ? ` "${params.query}"` : ''}.`,
    details: { count: apps.length, apps, verified: true },
  });
}

function buildDynamicAppWindowFilters(appName, executablePath = '') {
  const baseName = executablePath ? path.basename(executablePath, path.extname(executablePath)) : '';
  const filters = [];
  if (/git\s*bash/i.test(`${appName} ${baseName}`)) {
    filters.push({ processName: 'mintty', titleContains: '' });
    filters.push({ processName: 'git-bash', titleContains: '' });
  }
  if (baseName) {
    filters.push({ processName: baseName, titleContains: '' });
  }
  if (appName) {
    filters.push({ processName: '', titleContains: appName });
  }
  return filters.length > 0 ? filters : [{ processName: '', titleContains: '' }];
}

async function handleLaunchApplication({ requestId, params }, deps) {
  let chosen = {
    name: params.appQuery || path.basename(params.shortcutPath || params.executablePath || params.appUserModelId || 'Application'),
    source: params.source || 'all',
    shortcutPath: params.shortcutPath || '',
    executablePath: params.executablePath || '',
    appUserModelId: params.appUserModelId || '',
  };

  if (!chosen.shortcutPath && !chosen.executablePath && !chosen.appUserModelId && params.appQuery) {
    if (deps.uiAutomation && typeof deps.uiAutomation.discoverApplications === 'function' && params.source !== 'allowlist') {
      const disc = await deps.uiAutomation.discoverApplications({
        query: params.appQuery,
        source: params.source || 'all',
        maxResults: 6,
      });
      if (disc?.ok && Array.isArray(disc.apps) && disc.apps.length > 0) {
        chosen = { ...disc.apps[0], source: disc.apps[0].source || chosen.source };
      }
    }

    if (!chosen.shortcutPath && !chosen.executablePath && !chosen.appUserModelId) {
      const normalizedKey = params.appQuery.toLowerCase().replace(/\s+/g, '');
      const knownId = normalizedKey === 'vs code' || normalizedKey === 'vscode' ? 'vscode' : normalizedKey;
      const resolvedAllowlist = deps.resolveAppExecutable(knownId);
      if (resolvedAllowlist) {
        chosen.executablePath = resolvedAllowlist;
        chosen.source = 'allowlist';
      } else {
        const allowOrWeb = (deps.resolveAppOrWebTarget || resolveAppOrWebTarget)(knownId);
        if (allowOrWeb) {
          if (allowOrWeb.toLowerCase().endsWith('.lnk')) chosen.shortcutPath = allowOrWeb;
          else chosen.executablePath = allowOrWeb;
          chosen.source = 'allowlist';
        }
      }
    }
  }

  if (!chosen.shortcutPath && !chosen.executablePath && !chosen.appUserModelId) {
    return createActionResult({
      ok: false,
      actionId: 'launch_application',
      requestId,
      status: 'error',
      message: `Could not locate application "${params.appQuery}" on Desktop shortcuts, Start Menu, registry, or Store apps.`,
      details: { appQuery: params.appQuery || '', source: params.source || 'all', verified: false },
    });
  }

  if (chosen.executablePath) {
    const exeName = path.basename(chosen.executablePath).toLowerCase();
    if (DISALLOWED_EXECUTABLE_BASENAMES.has(exeName)) {
      return createActionResult({
        ok: false,
        actionId: 'launch_application',
        requestId,
        status: 'rejected',
        message: `Direct launch of "${exeName}" is blocked by security policy.`,
      });
    }
  }

  let pid = null;
  let launchMethod = 'discovered';
  try {
    if (chosen.shortcutPath) {
      if (!deps.existsSync(chosen.shortcutPath)) {
        throw new Error(`Shortcut does not exist: ${chosen.shortcutPath}`);
      }
      const openErr = await deps.shell.openPath(chosen.shortcutPath);
      if (openErr) throw new Error(openErr);
      launchMethod = `${chosen.source || 'shortcut'}_shortcut`;
    } else if (chosen.executablePath) {
      const launchInfo = await deps.spawnApp(chosen.executablePath, []);
      pid = launchInfo?.pid ?? null;
      launchMethod = `${chosen.source || 'executable'}_binary`;
    } else if (chosen.appUserModelId) {
      if (!/^[A-Za-z0-9._!\\-]+$/.test(chosen.appUserModelId)) {
        throw new Error('Invalid AppUserModelId format.');
      }
      const explorerExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe');
      const launchInfo = await deps.spawnApp(explorerExe, [`shell:AppsFolder\\${chosen.appUserModelId}`]);
      pid = launchInfo?.pid ?? null;
      launchMethod = 'uwp_apps_folder';
    }
  } catch (error) {
    return createActionResult({
      ok: false,
      actionId: 'launch_application',
      requestId,
      status: 'error',
      message: `Failed to launch "${chosen.name}": ${error.message}`,
      details: { ...chosen, verified: false },
    });
  }

  const filters = buildDynamicAppWindowFilters(chosen.name, chosen.executablePath);
  const verification = await verifyLaunchedWindow({ filters, pid, titleHint: chosen.name }, deps);
  return createActionResult({
    ok: true,
    actionId: 'launch_application',
    requestId,
    status: 'executed',
    message: verification.verified
      ? `Launched ${chosen.name} (${launchMethod}) and verified active window ("${verification.matchedTitle || chosen.name}").`
      : `Launched ${chosen.name} (${launchMethod}, ${verification.verificationStatus === 'verification_unavailable' ? 'window verification unavailable' : 'window not observed yet'}).`,
    details: {
      name: chosen.name,
      source: chosen.source,
      launchMethod,
      shortcutPath: chosen.shortcutPath || null,
      executablePath: chosen.executablePath || null,
      pid,
      verified: verification.verified,
      verificationStatus: verification.verificationStatus,
      verifiedWindows: verification.windows,
    },
  });
}

async function handleManageWindow({ requestId, params }, deps) {
  const filter = resolveTargetFilter(params);
  if (!deps.uiAutomation || typeof deps.uiAutomation.manageWindow !== 'function') {
    return createActionResult({
      ok: false,
      actionId: 'manage_window',
      requestId,
      status: 'error',
      message: 'Window management bridge is unavailable in this runtime.',
    });
  }
  const res = await deps.uiAutomation.manageWindow({
    operation: params.operation,
    processName: filter.processName,
    titleContains: filter.titleContains,
    x: params.x,
    y: params.y,
    width: params.width,
    height: params.height,
  });
  if (!res?.ok) {
    return createActionResult({
      ok: false,
      actionId: 'manage_window',
      requestId,
      status: 'error',
      message: res?.message || `Unable to ${params.operation} window for ${params.appId || params.titleContains || params.processName}.`,
      details: { filter, operation: params.operation, errorCode: res?.errorCode || 'window_op_failed' },
    });
  }
  const targetTitle = res.window?.title || params.appId || params.processName || params.titleContains;
  return createActionResult({
    ok: true,
    actionId: 'manage_window',
    requestId,
    status: 'executed',
    message:
      res.message ||
      `${params.operation.charAt(0).toUpperCase() + params.operation.slice(1)} window "${targetTitle}"${res.verified ? ' (verified)' : ''}.`,
    details: {
      operation: params.operation,
      verified: Boolean(res.verified),
      isMaximized: Boolean(res.isMaximized),
      window: res.window || null,
    },
  });
}

async function handleDesktopMouseAction({ requestId, params }, deps) {
  if (!deps.uiAutomation || typeof deps.uiAutomation.mouseAction !== 'function') {
    return createActionResult({
      ok: false,
      actionId: 'desktop_mouse_action',
      requestId,
      status: 'error',
      message: 'Mouse automation bridge is unavailable.',
    });
  }
  const res = await deps.uiAutomation.mouseAction({
    action: params.action,
    processName: params.processName || '',
    titleContains: params.titleContains || '',
    controlName: params.controlName || '',
    automationId: params.automationId || '',
    x: params.x,
    y: params.y,
    scrollDelta: params.scrollDelta,
  });
  return createActionResult({
    ok: Boolean(res?.ok),
    actionId: 'desktop_mouse_action',
    requestId,
    status: res?.ok ? 'executed' : 'error',
    message: res?.ok
      ? `Executed mouse ${params.action}${res.method ? ` (${res.method})` : ''}.`
      : res?.message || `Mouse ${params.action} failed.`,
    details: { ...res, verified: Boolean(res?.ok) },
  });
}

async function handleDesktopKeyboardAction({ requestId, params, userApproved }, deps) {
  if (!deps.uiAutomation || typeof deps.uiAutomation.keyboardAction !== 'function') {
    return createActionResult({
      ok: false,
      actionId: 'desktop_keyboard_action',
      requestId,
      status: 'error',
      message: 'Keyboard automation bridge is unavailable.',
    });
  }
  if ((params.processName || params.titleContains) && typeof deps.uiAutomation.listWindows === 'function') {
    const winCheck = await deps.uiAutomation.listWindows({
      processName: params.processName || '',
      titleContains: params.titleContains || '',
    });
    const matchedTitle = String(winCheck?.windows?.[0]?.title || '').toLowerCase();
    if (!userApproved && /\b(?:sign in|login|password|otp|pin|bank|payment|uac)\b/i.test(matchedTitle)) {
      return createActionResult({
        ok: false,
        actionId: 'desktop_keyboard_action',
        requestId,
        status: 'confirmation_required',
        message: 'Target window appears to involve authentication or financial input; explicit confirmation required.',
      });
    }
  }
  const res = await deps.uiAutomation.keyboardAction({
    mode: params.mode,
    text: params.text || '',
    keys: params.keys || '',
    processName: params.processName || '',
    titleContains: params.titleContains || '',
  });
  return createActionResult({
    ok: Boolean(res?.ok),
    actionId: 'desktop_keyboard_action',
    requestId,
    status: res?.ok ? 'executed' : 'error',
    message: res?.ok
      ? params.mode === 'press_keys'
        ? `Sent keyboard shortcut "${params.keys}".`
        : `Typed ${params.text.length} characters into focused window.`
      : res?.message || 'Keyboard action failed.',
    details: { ...res, verified: Boolean(res?.ok) },
  });
}

function getSearchRootsForAction(params, deps) {
  const fsImpl = deps.fs || fs;
  const homeDir = path.resolve(deps.osHomedir ? deps.osHomedir() : os.homedir());
  const rootIds = params.rootId ? [params.rootId] : ['desktop', 'documents', 'downloads'];
  const locations = [];
  const seenDirs = new Set();

  const pushDir = (rootId, dirPath, label = rootId) => {
    const resolved = path.resolve(dirPath);
    const key = resolved.toLowerCase();
    if (!seenDirs.has(key) && deps.existsSync(resolved)) {
      seenDirs.add(key);
      locations.push({ rootId, baseDir: resolved, label });
    }
  };

  for (const rId of rootIds) {
    try {
      const base = deps.app.getPath(rId);
      const startDir = params.relativePath ? path.resolve(base, params.relativePath) : base;
      if (isPathInsideRoot(startDir, base) && !fsImpl.lstatSync?.(startDir)?.isSymbolicLink?.()) {
        pushDir(rId, startDir);
      }
    } catch {
      // Ignore unavailable root
    }
    if (!params.relativePath) {
      if (rId === 'desktop') {
        const oneDriveDesktop = path.join(homeDir, 'OneDrive', 'Desktop');
        if (deps.existsSync(oneDriveDesktop)) pushDir('desktop', oneDriveDesktop, 'desktop (OneDrive)');
      }
      if (rId === 'documents') {
        const oneDriveDocs = path.join(homeDir, 'OneDrive', 'Documents');
        if (deps.existsSync(oneDriveDocs)) pushDir('documents', oneDriveDocs, 'documents (OneDrive)');
      }
    }
  }
  return locations;
}

async function handleSearchFiles({ requestId, params }, deps) {
  const fsImpl = deps.fs || fs;
  const locations = getSearchRootsForAction(params, deps);
  const queryLower = (params.query || '').toLowerCase();
  const extFilter = (params.extension || '').toLowerCase();
  const wantType = params.targetType || 'all';
  const maxDepth = params.maxDepth || 4;
  const maxResults = params.maxResults || 20;
  const matches = [];
  const seenPaths = new Set();
  const skipDirs = new Set(['node_modules', '.git', '$recycle.bin', 'system volume information']);

  function walk(rootId, rootBase, currentDir, depth) {
    if (matches.length >= maxResults || depth > maxDepth) return;
    let entries;
    try {
      entries = fsImpl.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (matches.length >= maxResults) break;
      const nameLower = entry.name.toLowerCase();
      if (entry.isSymbolicLink?.()) continue;
      const full = path.join(currentDir, entry.name);
      const isDir = entry.isDirectory();
      const rel = path.relative(rootBase, full).replace(/\\/g, '/');

      const typeOk =
        wantType === 'all' || (wantType === 'folder' && isDir) || (wantType === 'file' && !isDir);
      const queryOk = !queryLower || nameLower.includes(queryLower);
      const extOk = !extFilter || (!isDir && nameLower.endsWith(extFilter));

      if (typeOk && queryOk && extOk) {
        const key = full.toLowerCase();
        if (!seenPaths.has(key)) {
          seenPaths.add(key);
          let sizeBytes = null;
          if (!isDir) {
            try { sizeBytes = fsImpl.statSync(full).size; } catch {}
          }
          matches.push({
            name: entry.name,
            type: isDir ? 'folder' : 'file',
            rootId,
            relativePath: rel,
            fullPath: full,
            sizeBytes,
          });
        }
      }

      if (isDir && !skipDirs.has(nameLower) && depth < maxDepth) {
        walk(rootId, rootBase, full, depth + 1);
      }
    }
  }

  for (const loc of locations) {
    walk(loc.rootId, loc.baseDir, loc.baseDir, 0);
  }

  return createActionResult({
    ok: true,
    actionId: 'search_files',
    requestId,
    status: 'executed',
    message:
      matches.length > 0
        ? `Found ${matches.length} matching item(s): ${matches[0].fullPath}`
        : 'No matching files or folders were found in Desktop, Documents, or Downloads.',
    details: { count: matches.length, matches, verified: true },
  });
}

function resolveUserPathSpec(spec, deps) {
  const fsImpl = deps.fs || fs;
  const candidate = resolveSafeDeleteTarget(spec, deps);
  if (!candidate.ok) return candidate;
  const policy = getProtectedDeletePolicy(deps);
  const prot = isPathProtectedFromDeletion(candidate.targetPath, policy);
  if (prot) return { ok: false, error: prot };
  if (!fsImpl.existsSync(candidate.targetPath)) {
    return { ok: false, error: `Source path does not exist: ${candidate.targetPath}` };
  }
  return candidate;
}

function resolveDestTargetPath(spec, rootKey, relKey, pathKey, deps) {
  const fsImpl = deps.fs || fs;
  let destPath = '';
  if (spec[pathKey]) {
    destPath = path.resolve(spec[pathKey]);
  } else {
    const ws = resolveSafeWorkspaceTarget(spec[rootKey], spec[relKey], deps);
    if (!ws.ok) return { ok: false, error: ws.error };
    destPath = ws.targetPath;
  }
  const policy = getProtectedDeletePolicy(deps);
  const prot = isPathProtectedFromDeletion(destPath, policy);
  if (prot) return { ok: false, error: prot };
  const parentDir = path.dirname(destPath);
  if (!fsImpl.existsSync(parentDir)) {
    fsImpl.mkdirSync(parentDir, { recursive: true });
  }
  const ancestorCheck = inspectAncestorSymlinks(destPath, fsImpl);
  if (!ancestorCheck.ok) return ancestorCheck;
  return { ok: true, targetPath: destPath };
}

function copyDirectoryRecursiveSync(fsImpl, srcDir, dstDir) {
  fsImpl.mkdirSync(dstDir, { recursive: true });
  const entries = fsImpl.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink?.()) continue;
    const s = path.join(srcDir, entry.name);
    const d = path.join(dstDir, entry.name);
    if (entry.isDirectory()) copyDirectoryRecursiveSync(fsImpl, s, d);
    else fsImpl.copyFileSync(s, d);
  }
}

async function handleRenamePath({ requestId, params, userApproved }, deps) {
  const fsImpl = deps.fs || fs;
  const resolved = resolveUserPathSpec(params, deps);
  if (!resolved.ok) {
    return createActionResult({ ok: false, actionId: 'rename_path', requestId, status: 'rejected', message: resolved.error });
  }
  const srcPath = resolved.targetPath;
  const destPath = path.join(path.dirname(srcPath), params.newName);
  const policy = getProtectedDeletePolicy(deps);
  const prot = isPathProtectedFromDeletion(destPath, policy);
  if (prot) {
    return createActionResult({ ok: false, actionId: 'rename_path', requestId, status: 'rejected', message: prot });
  }
  if (fsImpl.existsSync(destPath) && srcPath.toLowerCase() !== destPath.toLowerCase()) {
    if (!params.overwrite || !userApproved) {
      return createActionResult({
        ok: false,
        actionId: 'rename_path',
        requestId,
        status: params.overwrite ? 'confirmation_required' : 'error',
        message: `Destination already exists: ${destPath}. Explicit overwrite confirmation is required.`,
      });
    }
  }
  try {
    fsImpl.renameSync(srcPath, destPath);
    const verified = fsImpl.existsSync(destPath) && (srcPath.toLowerCase() === destPath.toLowerCase() || !fsImpl.existsSync(srcPath));
    return createActionResult({
      ok: verified,
      actionId: 'rename_path',
      requestId,
      status: verified ? 'executed' : 'error',
      message: verified ? `Renamed "${path.basename(srcPath)}" to "${path.basename(destPath)}" and verified on disk.` : 'Rename could not be verified on disk.',
      details: { previousPath: srcPath, newPath: destPath, verified },
    });
  } catch (error) {
    return createActionResult({ ok: false, actionId: 'rename_path', requestId, status: 'error', message: `Failed to rename: ${error.message}` });
  }
}

async function handleMovePath({ requestId, params, userApproved }, deps) {
  const fsImpl = deps.fs || fs;
  const srcSpec = params.sourcePath
    ? { targetPath: params.sourcePath }
    : { rootId: params.sourceRootId, relativePath: params.sourceRelativePath };
  const resolvedSrc = resolveUserPathSpec(srcSpec, deps);
  if (!resolvedSrc.ok) {
    return createActionResult({ ok: false, actionId: 'move_path', requestId, status: 'rejected', message: resolvedSrc.error });
  }
  const resolvedDest = resolveDestTargetPath(params, 'destRootId', 'destRelativePath', 'destPath', deps);
  if (!resolvedDest.ok) {
    return createActionResult({ ok: false, actionId: 'move_path', requestId, status: 'rejected', message: resolvedDest.error });
  }
  const srcPath = resolvedSrc.targetPath;
  const dstPath = resolvedDest.targetPath;
  if (fsImpl.existsSync(dstPath) && (!params.overwrite || !userApproved)) {
    return createActionResult({
      ok: false,
      actionId: 'move_path',
      requestId,
      status: params.overwrite ? 'confirmation_required' : 'error',
      message: `Destination already exists: ${dstPath}. Explicit overwrite confirmation is required.`,
    });
  }
  try {
    try {
      fsImpl.renameSync(srcPath, dstPath);
    } catch (err) {
      if (err && err.code === 'EXDEV') {
        if (resolvedSrc.targetType === 'folder') {
          copyDirectoryRecursiveSync(fsImpl, srcPath, dstPath);
          fsImpl.rmSync(srcPath, { recursive: true, force: true });
        } else {
          fsImpl.copyFileSync(srcPath, dstPath);
          fsImpl.unlinkSync(srcPath);
        }
      } else {
        throw err;
      }
    }
    const verified = fsImpl.existsSync(dstPath) && !fsImpl.existsSync(srcPath);
    return createActionResult({
      ok: verified,
      actionId: 'move_path',
      requestId,
      status: verified ? 'executed' : 'error',
      message: verified ? `Moved "${srcPath}" to "${dstPath}" and verified.` : 'Move verification failed.',
      details: { sourcePath: srcPath, destPath: dstPath, verified },
    });
  } catch (error) {
    return createActionResult({ ok: false, actionId: 'move_path', requestId, status: 'error', message: `Failed to move item: ${error.message}` });
  }
}

async function handleCopyPath({ requestId, params, userApproved }, deps) {
  const fsImpl = deps.fs || fs;
  const srcSpec = params.sourcePath
    ? { targetPath: params.sourcePath }
    : { rootId: params.sourceRootId, relativePath: params.sourceRelativePath };
  const resolvedSrc = resolveUserPathSpec(srcSpec, deps);
  if (!resolvedSrc.ok) {
    return createActionResult({ ok: false, actionId: 'copy_path', requestId, status: 'rejected', message: resolvedSrc.error });
  }
  const resolvedDest = resolveDestTargetPath(params, 'destRootId', 'destRelativePath', 'destPath', deps);
  if (!resolvedDest.ok) {
    return createActionResult({ ok: false, actionId: 'copy_path', requestId, status: 'rejected', message: resolvedDest.error });
  }
  const srcPath = resolvedSrc.targetPath;
  const dstPath = resolvedDest.targetPath;
  if (fsImpl.existsSync(dstPath) && (!params.overwrite || !userApproved)) {
    return createActionResult({
      ok: false,
      actionId: 'copy_path',
      requestId,
      status: params.overwrite ? 'confirmation_required' : 'error',
      message: `Destination already exists: ${dstPath}. Explicit overwrite confirmation is required.`,
    });
  }
  try {
    if (resolvedSrc.targetType === 'folder') {
      copyDirectoryRecursiveSync(fsImpl, srcPath, dstPath);
    } else {
      fsImpl.copyFileSync(srcPath, dstPath);
    }
    const verified = fsImpl.existsSync(dstPath);
    return createActionResult({
      ok: verified,
      actionId: 'copy_path',
      requestId,
      status: verified ? 'executed' : 'error',
      message: verified ? `Copied "${path.basename(srcPath)}" to "${dstPath}" and verified.` : 'Copy verification failed.',
      details: { sourcePath: srcPath, destPath: dstPath, verified },
    });
  } catch (error) {
    return createActionResult({ ok: false, actionId: 'copy_path', requestId, status: 'error', message: `Failed to copy item: ${error.message}` });
  }
}

async function handleOpenFile({ requestId, params }, deps) {
  const fsImpl = deps.fs || fs;
  const resolved = resolveUserPathSpec(params, deps);
  if (!resolved.ok) {
    return createActionResult({ ok: false, actionId: 'open_file', requestId, status: 'rejected', message: resolved.error });
  }
  const filePath = resolved.targetPath;
  const stat = fsImpl.lstatSync(filePath);
  if (!stat.isFile()) {
    return createActionResult({ ok: false, actionId: 'open_file', requestId, status: 'error', message: `Target is not a regular file: ${filePath}` });
  }
  try {
    if (params.appId === 'vscode' || params.appId === 'notepad') {
      const exe = deps.resolveAppExecutable(params.appId);
      if (!exe) {
        return createActionResult({ ok: false, actionId: 'open_file', requestId, status: 'error', message: `${params.appId} executable was not found.` });
      }
      const launchInfo = await deps.spawnApp(exe, [filePath]);
      const verification = await verifyLaunchedWindow(
        { filters: LAUNCH_WINDOW_FILTERS[params.appId] || [], pid: launchInfo?.pid ?? null, titleHint: path.basename(filePath) },
        deps,
      );
      return createActionResult({
        ok: true,
        actionId: 'open_file',
        requestId,
        status: 'executed',
        message: `Opened "${path.basename(filePath)}" in ${params.appId}${verification.verified ? ' (window verified)' : ''}.`,
        details: { filePath, appId: params.appId, verified: verification.verified, verificationStatus: verification.verificationStatus },
      });
    }
    const openErr = await deps.shell.openPath(filePath);
    if (openErr) throw new Error(openErr);
    return createActionResult({
      ok: true,
      actionId: 'open_file',
      requestId,
      status: 'executed',
      message: `Opened file "${path.basename(filePath)}" (${filePath}).`,
      details: { filePath, verified: true },
    });
  } catch (error) {
    return createActionResult({ ok: false, actionId: 'open_file', requestId, status: 'error', message: `Failed to open file: ${error.message}` });
  }
}

async function handleEditWorkspaceFile({ requestId, params }, deps) {
  const fsImpl = deps.fs || fs;
  const resolved = resolveSafeWorkspaceTarget(params.rootId, params.relativePath, deps);
  if (!resolved.ok) {
    return createActionResult({ ok: false, actionId: 'edit_workspace_file', requestId, status: 'rejected', message: resolved.error });
  }
  const filePath = resolved.targetPath;
  if (typeof params.content === 'string') {
    if (!deps.existsSync(filePath) && !params.createIfMissing) {
      return createActionResult({ ok: false, actionId: 'edit_workspace_file', requestId, status: 'error', message: `File does not exist: ${filePath}` });
    }
    fsImpl.mkdirSync(path.dirname(filePath), { recursive: true });
    fsImpl.writeFileSync(filePath, params.content, 'utf8');
    const saved = fsImpl.readFileSync(filePath, 'utf8');
    const verified = saved === params.content;
    return createActionResult({
      ok: verified,
      actionId: 'edit_workspace_file',
      requestId,
      status: verified ? 'executed' : 'error',
      message: verified ? `Updated "${params.relativePath}" (${Buffer.byteLength(saved, 'utf8')} bytes) and verified on disk.` : 'Updated file content mismatch.',
      details: { filePath, verified },
    });
  }

  if (!deps.existsSync(filePath)) {
    return createActionResult({ ok: false, actionId: 'edit_workspace_file', requestId, status: 'error', message: `File does not exist: ${filePath}` });
  }
  const current = fsImpl.readFileSync(filePath, 'utf8');
  if (!current.includes(params.findText)) {
    return createActionResult({
      ok: false,
      actionId: 'edit_workspace_file',
      requestId,
      status: 'error',
      message: `Target snippet was not found in "${params.relativePath}".`,
    });
  }
  const nextText = params.replaceAll
    ? current.split(params.findText).join(params.replaceText)
    : current.replace(params.findText, params.replaceText);
  fsImpl.writeFileSync(filePath, nextText, 'utf8');
  const verified = fsImpl.readFileSync(filePath, 'utf8') === nextText;
  return createActionResult({
    ok: verified,
    actionId: 'edit_workspace_file',
    requestId,
    status: verified ? 'executed' : 'error',
    message: verified ? `Edited "${params.relativePath}" and verified changes on disk.` : 'Edit verification failed.',
    details: { filePath, verified },
  });
}

function decodeHtmlEntitiesMinimal(str) {
  return str
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&nbsp;/gi, ' ');
}

function isBlockedInternalHost(hostname) {
  const lower = String(hostname || '').toLowerCase();
  return !lower || lower === 'localhost' || lower === '::1' || lower.endsWith('.local') || lower.endsWith('.internal') || /^127\.|^10\.|^192\.168\.|^169\.254\.|^0\./.test(lower);
}

async function handleFetchWebPage({ requestId, params }, deps) {
  const fetchFn = deps.fetch || (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) {
    return createActionResult({ ok: false, actionId: 'fetch_web_page', requestId, status: 'error', message: 'Network fetch API is unavailable.' });
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetchFn(params.url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'ASTRIX-Desktop-Agent/1.0' },
    });
    if (res.url) {
      try {
        const finalHost = new URL(res.url).hostname;
        if (isBlockedInternalHost(finalHost)) {
          return createActionResult({ ok: false, actionId: 'fetch_web_page', requestId, status: 'rejected', message: 'Redirect to private or internal host is blocked.' });
        }
      } catch {}
    }
    if (!res.ok) {
      return createActionResult({ ok: false, actionId: 'fetch_web_page', requestId, status: 'error', message: `Website returned HTTP ${res.status}.` });
    }
    const html = await res.text();
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? decodeHtmlEntitiesMinimal(titleMatch[1].replace(/\s+/g, ' ').trim()) : '';
    const cleaned = decodeHtmlEntitiesMinimal(
      html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    ).slice(0, params.maxChars || 2500);

    return createActionResult({
      ok: true,
      actionId: 'fetch_web_page',
      requestId,
      status: 'executed',
      message: `Extracted readable summary from "${title || params.url}" (${cleaned.length} chars).`,
      details: {
        url: res.url || params.url,
        title,
        textSummary: cleaned,
        verified: Boolean(cleaned || title),
      },
    });
  } catch (error) {
    return createActionResult({ ok: false, actionId: 'fetch_web_page', requestId, status: 'error', message: `Failed to fetch webpage: ${error.message}` });
  } finally {
    clearTimeout(timer);
  }
}

async function handlePrepareMessage({ requestId, params }, deps) {
  const meta = MESSAGING_WEB_FALLBACKS[params.appId] || { label: params.appId, url: '' };
  const recipient = params.recipient;
  const msgText = params.messageText || '';
  const digits = recipient.replace(/[^\d+]/g, '');

  let launchSummary = '';
  let verification = { verified: false, verificationStatus: 'verification_unavailable', windows: [] };

  try {
    if (params.appId === 'whatsapp' && /^\+?\d{8,15}$/.test(digits)) {
      const cleanDigits = digits.replace(/^\+/, '');
      const waUrl = `https://wa.me/${cleanDigits}${msgText ? `?text=${encodeURIComponent(msgText)}` : ''}`;
      await deps.shell.openExternal(waUrl);
      launchSummary = `Opened WhatsApp link for ${recipient}`;
    } else if ((params.appId === 'gmail' || params.appId === 'outlook') && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
      const mailto = `mailto:${encodeURIComponent(recipient)}?subject=${encodeURIComponent(params.subject || '')}&body=${encodeURIComponent(msgText)}`;
      await deps.shell.openExternal(mailto);
      launchSummary = `Opened email composer for ${recipient}`;
    } else {
      const nativeCandidate = (deps.resolveAppOrWebTarget || resolveAppOrWebTarget)(params.appId);
      if (nativeCandidate) {
        if (nativeCandidate.toLowerCase().endsWith('.lnk')) {
          await deps.shell.openPath(nativeCandidate);
        } else {
          await deps.spawnApp(nativeCandidate, []);
        }
        launchSummary = `Opened ${meta.label} desktop application`;
      } else if (meta.url) {
        await deps.shell.openExternal(meta.url);
        launchSummary = `Opened ${meta.label} (${meta.url})`;
      }
    }
    const targetFilter = resolveTargetFilter({ appId: params.appId });
    verification = await verifyLaunchedWindow(
      {
        filters: targetFilter.processName ? [targetFilter, ...BROWSER_WINDOW_FILTERS] : BROWSER_WINDOW_FILTERS,
        titleHint: meta.label,
        isBrowser: !targetFilter.processName,
      },
      deps,
    );
  } catch (error) {
    return createActionResult({
      ok: false,
      actionId: 'prepare_message',
      requestId,
      status: 'error',
      message: `Failed to open ${meta.label} to prepare message: ${error.message}`,
    });
  }

  return createActionResult({
    ok: true,
    actionId: 'prepare_message',
    requestId,
    status: 'executed',
    message: `${launchSummary}. Draft prepared for "${recipient}" — nothing has been sent yet.`,
    details: {
      prepared: true,
      sent: false,
      appId: params.appId,
      recipient,
      messageText: msgText,
      verified: verification.verified,
      verificationStatus: verification.verificationStatus,
    },
  });
}

async function handleSendExternalMessage({ requestId, params, userApproved }, deps) {
  if (userApproved !== true) {
    return createActionResult({
      ok: false,
      actionId: 'send_external_message',
      requestId,
      status: 'denied',
      message: 'Sending external messages always requires explicit user confirmation.',
    });
  }
  const meta = MESSAGING_WEB_FALLBACKS[params.appId] || { label: params.appId };
  const targetFilter = resolveTargetFilter({ appId: params.appId });
  if (!deps.uiAutomation || typeof deps.uiAutomation.readWindowUi !== 'function') {
    return createActionResult({
      ok: false,
      actionId: 'send_external_message',
      requestId,
      status: 'error',
      message: `Cannot verify automated message delivery in ${meta.label} (UI automation unavailable). Please review and press Send inside ${meta.label}.`,
      details: { verified: false, sent: false },
    });
  }
  const uiRes = await deps.uiAutomation.readWindowUi(
    targetFilter.processName ? targetFilter : { titleContains: meta.label },
    50,
  );
  const sendBtn = (uiRes?.buttons || []).find((b) => /\bsend\b/i.test(String(b.name || '')));
  if (!uiRes?.ok || !sendBtn) {
    return createActionResult({
      ok: false,
      actionId: 'send_external_message',
      requestId,
      status: 'error',
      message: `Approved sending to ${params.recipient} in ${meta.label}, but no accessible "Send" button was exposed by ${meta.label}'s window UI. ASTRIX will not claim it was sent; please press Send inside ${meta.label}.`,
      details: { verified: false, sent: false, appId: params.appId, recipient: params.recipient },
    });
  }
  const clickRes = await deps.uiAutomation.clickUiControl({
    ...(targetFilter.processName ? targetFilter : { titleContains: meta.label }),
    controlName: sendBtn.name,
    automationId: sendBtn.automationId || '',
  });
  return createActionResult({
    ok: Boolean(clickRes?.ok),
    actionId: 'send_external_message',
    requestId,
    status: clickRes?.ok ? 'executed' : 'error',
    message: clickRes?.ok
      ? `Invoked "${sendBtn.name}" in ${meta.label} for ${params.recipient} after explicit approval.`
      : `Failed to click Send in ${meta.label}: ${clickRes?.message || 'unknown error'}`,
    details: { verified: Boolean(clickRes?.ok), sent: Boolean(clickRes?.ok), appId: params.appId, recipient: params.recipient },
  });
}

const ACTION_HANDLERS = {
  open_app: handleOpenApp,
  open_app_or_web: handleOpenAppOrWeb,
  open_url: handleOpenUrl,
  open_known_folder: handleOpenKnownFolder,
  list_known_folder: handleListKnownFolder,
  create_folder: handleCreateFolder,
  write_file: handleWriteFile,
  read_file: handleReadFile,
  verify_file: handleVerifyFile,
  open_in_vscode: handleOpenInVscode,
  open_financial_app: handleOpenFinancialApp,
  auth_action: handleAuthAction,
  initiate_payment: handleInitiatePayment,
  delete_file: handleDeleteFile,
  detect_app_window: handleDetectAppWindow,
  read_window_ui: handleReadWindowUi,
  capture_window_screenshot: handleCaptureWindowScreenshot,
  click_ui_control: handleClickUiControl,
  type_ui_text: handleTypeUiText,
  handle_app_popup: handleAppPopupAction,
  wait_for_app_state: handleWaitForAppState,
  inspect_workspace_project: handleInspectWorkspaceProject,
  run_workspace_program: handleRunWorkspaceProgram,
  inspect_delete_target: handleInspectDeleteTarget,
  delete_path: handleDeletePath,
  discover_applications: handleDiscoverApplications,
  launch_application: handleLaunchApplication,
  manage_window: handleManageWindow,
  desktop_mouse_action: handleDesktopMouseAction,
  desktop_keyboard_action: handleDesktopKeyboardAction,
  search_files: handleSearchFiles,
  rename_path: handleRenamePath,
  move_path: handleMovePath,
  copy_path: handleCopyPath,
  open_file: handleOpenFile,
  edit_workspace_file: handleEditWorkspaceFile,
  fetch_web_page: handleFetchWebPage,
  prepare_message: handlePrepareMessage,
  send_external_message: handleSendExternalMessage,
};

function isPermissionGrantedForAction(contract, classification, permissionPolicy, userApproved) {
  if (classification.requiresConfirmation === true) {
    return userApproved === true;
  }
  if (userApproved === true) {
    return true;
  }
  if (classification.permissionCategory === 'normal') {
    if (contract.settingsGroup === 'safeActions') {
      return Boolean(permissionPolicy?.allowSafeActions);
    }
    if (contract.settingsGroup === 'workspaceFiles') {
      return Boolean(permissionPolicy?.allowWorkspaceFiles);
    }
  }
  return false;
}

async function executeDeviceAction(rawRequest, overrides = {}) {
  const requestId =
    rawRequest && typeof rawRequest.requestId === 'string' ? rawRequest.requestId : '';
  const actionId =
    rawRequest && typeof rawRequest.actionId === 'string' ? rawRequest.actionId : 'unknown';

  const platform = overrides.platform || process.platform;
  if (platform !== 'win32') {
    return createActionResult({
      ok: false,
      actionId,
      requestId,
      status: 'rejected',
      message: `Unsupported platform "${platform}". The Windows device agent runs only on win32.`,
    });
  }

  const validation = validateActionRequest(rawRequest);
  if (!validation.valid) {
    return createActionResult({
      ok: false,
      actionId,
      requestId,
      status: 'rejected',
      message: validation.error,
    });
  }

  const { contract, classification, request } = validation;
  const permissionPolicy = overrides.permissionPolicy || {
    allowSafeActions: true,
    allowWorkspaceFiles: true,
  };
  const userApproved = rawRequest?.userApproved === true;

  if (!isPermissionGrantedForAction(contract, classification, permissionPolicy, userApproved)) {
    return createActionResult({
      ok: false,
      actionId: request.actionId,
      requestId: request.requestId,
      status: 'confirmation_required',
      message: classification.requiresConfirmation
        ? `${classification.classificationReason} Explicit confirmation is required.`
        : 'Permission for this normal action category is currently disabled in Settings; explicit confirmation is required.',
      details: {
        permissionCategory: classification.permissionCategory,
        involvesMoney: classification.involvesMoney,
        involvesSensitiveAuth: classification.involvesSensitiveAuth,
        targetSummary: classification.targetSummary,
      },
    });
  }

  const handler = ACTION_HANDLERS[request.actionId];
  if (!handler) {
    return createActionResult({
      ok: false,
      actionId: request.actionId,
      requestId: request.requestId,
      status: 'rejected',
      message: `No handler registered for action "${request.actionId}".`,
    });
  }

  const deps = {
    app: overrides.app,
    shell: overrides.shell,
    fs: overrides.fs || fs,
    fetch: overrides.fetch,
    execFile: overrides.execFile || execFile,
    trashItem: overrides.trashItem,
    osHomedir: overrides.osHomedir,
    uiAutomation: overrides.uiAutomation || createUiAutomationClient(),
    verifyLaunch: overrides.verifyLaunch,
    isProcessAlive: overrides.isProcessAlive,
    launchVerifyPollDelays: overrides.launchVerifyPollDelays,
    resolveAppExecutable: overrides.resolveAppExecutable || resolveAppExecutable,
    resolveAppOrWebTarget: overrides.resolveAppOrWebTarget || resolveAppOrWebTarget,
    spawnApp: overrides.spawnApp || defaultSpawnApp,
    existsSync: overrides.existsSync || (overrides.fs ? overrides.fs.existsSync : fs.existsSync),
    realpathSync:
      overrides.realpathSync !== undefined
        ? overrides.realpathSync
        : overrides.fs
          ? overrides.fs.realpathSync
          : fs.realpathSync,
  };

  return handler(
    {
      requestId: request.requestId,
      contract,
      classification,
      params: request.params,
      userApproved,
    },
    deps,
  );
}

module.exports = {
  executeDeviceAction,
  isPermissionGrantedForAction,
  resolveAppExecutable,
  resolveAppOrWebTarget,
  resolveSafeWorkspaceTarget,
  resolveWorkspaceEntryRelativePath,
  verifyLaunchedWindow,
};
