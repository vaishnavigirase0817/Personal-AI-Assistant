const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const electron = require('electron');
const { createActionResult, validateActionRequest } = require('../../../shared/actions.cjs');
const { executeDeviceAction } = require('./deviceAgent.cjs');
const { startGooglePkceSignIn } = require('./oauthGoogle.cjs');

process.on('uncaughtException', (error) => {
  console.error('[electron] Uncaught exception:', error);
});

process.on('unhandledRejection', (reason) => {
  console.error('[electron] Unhandled rejection:', reason);
});

if (typeof electron === 'string' || !electron.app || !electron.BrowserWindow) {
  console.error(
    '[electron] Electron APIs are unavailable (ELECTRON_RUN_AS_NODE may be set in the environment).',
  );
  process.exit(1);
}

const { app, BrowserWindow, ipcMain, session, shell } = electron;

console.log('[electron] Process starting...', {
  pid: process.pid,
  platform: process.platform,
  electronVersion: process.versions.electron,
  nodeVersion: process.versions.node,
  isPackaged: app.isPackaged,
  nodeEnv: process.env.NODE_ENV || 'unset',
});

const DEV_SERVER_URL = 'http://127.0.0.1:5173';
const DEV_SERVER_ORIGIN = new URL(DEV_SERVER_URL).origin;
const PROD_INDEX_PATH = path.resolve(__dirname, '..', 'dist', 'index.html');
const isDev = !app.isPackaged && process.env.NODE_ENV !== 'production';

const BACKEND_CONNECT_ORIGINS = [
  'http://127.0.0.1:4000',
  'http://localhost:4000',
  'https://identitytoolkit.googleapis.com',
  'https://securetoken.googleapis.com',
  'https://www.googleapis.com',
].join(' ');

const PROD_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: https://lh3.googleusercontent.com",
  "font-src 'self'",
  `connect-src 'self' ${BACKEND_CONNECT_ORIGINS}`,
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join('; ');

const DEV_CSP = [
  `default-src 'self' ${DEV_SERVER_ORIGIN}`,
  `script-src 'self' 'unsafe-inline' ${DEV_SERVER_ORIGIN}`,
  `style-src 'self' 'unsafe-inline' ${DEV_SERVER_ORIGIN}`,
  `img-src 'self' data: ${DEV_SERVER_ORIGIN} https://lh3.googleusercontent.com`,
  `font-src 'self' ${DEV_SERVER_ORIGIN}`,
  `connect-src 'self' ${DEV_SERVER_ORIGIN} ws://127.0.0.1:5173 ${BACKEND_CONNECT_ORIGINS}`,
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join('; ');

function configureAppPaths() {
  const appDataPath = app.getPath('appData');
  const userDataPath = path.join(appDataPath, 'Personal-AI-Assistant');
  const sessionDataPath = path.join(userDataPath, 'SessionData');
  const cachePath = path.join(userDataPath, 'Cache');

  fs.mkdirSync(userDataPath, { recursive: true });
  fs.mkdirSync(sessionDataPath, { recursive: true });

  app.setPath('userData', userDataPath);
  app.setPath('sessionData', sessionDataPath);

  try {
    app.getPath('cache');
    fs.mkdirSync(cachePath, { recursive: true });
    app.setPath('cache', cachePath);
  } catch (error) {
    console.log(
      '[electron] app.setPath("cache", ...) is not supported in this Electron version; using sessionData for cache:',
      error.message,
    );
  }

  console.log('[electron] Configured paths:', {
    userData: app.getPath('userData'),
    sessionData: app.getPath('sessionData'),
  });
}

configureAppPaths();

let mainWindow = null;

// Authoritative risk-based permission state in the main process.
// Financial, authentication, and high-impact confirmations cannot be disabled.
const permissionPolicy = {
  allowSafeActions: true,
  allowWorkspaceFiles: true,
  requireConfirmationForFinancial: true,
  requireConfirmationForAuth: true,
  requireConfirmationForSensitive: true,
};

// Single-use confirmation tracking and sanitized status log (zero credentials/secrets stored).
const consumedApprovalRequestIds = new Set();
const actionStatusLog = [];

function recordActionStatus({ requestId, actionId, classification, status }) {
  actionStatusLog.push({
    requestId: requestId || 'untracked',
    actionId,
    permissionCategory: classification?.permissionCategory || 'unknown',
    riskLevel: classification?.riskLevel || 'unknown',
    status,
    timestamp: new Date().toISOString(),
  });
  if (actionStatusLog.length > 200) {
    actionStatusLog.shift();
  }
}

function isAuthorizedSender(event) {
  return Boolean(
    mainWindow &&
      event.sender === mainWindow.webContents &&
      event.senderFrame === mainWindow.webContents.mainFrame,
  );
}

function isAllowedNavigation(navigationUrl) {
  try {
    const parsed = new URL(navigationUrl);
    if (isDev) {
      return parsed.origin === DEV_SERVER_ORIGIN;
    }
    if (parsed.protocol !== 'file:') {
      return false;
    }
    return path.resolve(fileURLToPath(parsed)) === PROD_INDEX_PATH;
  } catch {
    return false;
  }
}

function configureSecurityPolicies() {
  const activeCsp = isDev ? DEV_CSP : PROD_CSP;

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const responseHeaders = { ...details.responseHeaders };
    responseHeaders['Content-Security-Policy'] = [activeCsp];
    callback({ responseHeaders });
  });

  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    console.warn('[electron] Denied renderer permission request:', permission);
    callback(false);
  });

  session.defaultSession.setPermissionCheckHandler(() => false);
}

function getOrCreateDeviceIdentity() {
  const identityPath = path.join(app.getPath('userData'), 'device-identity.json');
  try {
    if (fs.existsSync(identityPath)) {
      const parsed = JSON.parse(fs.readFileSync(identityPath, 'utf8'));
      if (parsed && typeof parsed.deviceId === 'string' && parsed.deviceId.trim()) {
        return {
          deviceId: parsed.deviceId.trim(),
          deviceName: os.hostname() || parsed.deviceName || 'Windows PC',
          platform: process.platform,
        };
      }
    }
  } catch {
    // Regenerate clean device identity if file is unreadable
  }

  const identity = {
    deviceId: `win-${crypto.randomUUID()}`,
    deviceName: os.hostname() || 'Windows PC',
    platform: process.platform,
  };
  try {
    fs.writeFileSync(identityPath, JSON.stringify(identity, null, 2), 'utf8');
  } catch {
    // Ignore disk write failure and return ephemeral identity
  }
  return identity;
}

function registerIpcHandlers() {
  ipcMain.handle('assistant:get-device-identity', (event) => {
    if (!isAuthorizedSender(event)) {
      throw new Error('Unauthorized IPC sender.');
    }
    return getOrCreateDeviceIdentity();
  });

  ipcMain.handle('assistant:google-signin', async (event, payload) => {
    if (!isAuthorizedSender(event)) {
      throw new Error('Unauthorized IPC sender.');
    }
    const clientId = payload && typeof payload.clientId === 'string' ? payload.clientId : '';
    return startGooglePkceSignIn({ clientId, shell });
  });

  ipcMain.handle('assistant:get-permissions', (event) => {
    if (!isAuthorizedSender(event)) {
      throw new Error('Unauthorized IPC sender.');
    }
    return { ...permissionPolicy };
  });

  ipcMain.handle('assistant:update-permissions', (event, rawPermissions) => {
    if (!isAuthorizedSender(event)) {
      throw new Error('Unauthorized IPC sender.');
    }
    if (!rawPermissions || typeof rawPermissions !== 'object' || Array.isArray(rawPermissions)) {
      throw new Error('Invalid permissions payload.');
    }
    if (typeof rawPermissions.allowSafeActions === 'boolean') {
      permissionPolicy.allowSafeActions = rawPermissions.allowSafeActions;
    }
    if (typeof rawPermissions.allowWorkspaceFiles === 'boolean') {
      permissionPolicy.allowWorkspaceFiles = rawPermissions.allowWorkspaceFiles;
    }
    return { ...permissionPolicy };
  });

  ipcMain.handle('assistant:execute-action', async (event, rawPayload) => {
    if (!isAuthorizedSender(event)) {
      return createActionResult({
        ok: false,
        status: 'rejected',
        message: 'Unauthorized IPC sender.',
      });
    }

    if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
      return createActionResult({
        ok: false,
        status: 'rejected',
        message: 'IPC action payload must be a plain object.',
      });
    }

    const sanitizedRequest = {
      requestId: typeof rawPayload.requestId === 'string' ? rawPayload.requestId : '',
      actionId: rawPayload.actionId,
      params: rawPayload.params,
      userApproved: rawPayload.userApproved === true,
    };

    const validation = validateActionRequest(sanitizedRequest);
    if (!validation.valid) {
      return createActionResult({
        ok: false,
        actionId:
          typeof sanitizedRequest.actionId === 'string' ? sanitizedRequest.actionId : 'unknown',
        requestId: sanitizedRequest.requestId,
        status: 'rejected',
        message: validation.error,
      });
    }

    const { classification, request } = validation;
    if (classification.requiresConfirmation && sanitizedRequest.userApproved) {
      if (!request.requestId) {
        return createActionResult({
          ok: false,
          actionId: request.actionId,
          requestId: '',
          status: 'rejected',
          message: 'Sensitive actions require a unique per-action requestId.',
        });
      }
      if (consumedApprovalRequestIds.has(request.requestId)) {
        return createActionResult({
          ok: false,
          actionId: request.actionId,
          requestId: request.requestId,
          status: 'rejected',
          message:
            'Confirmation replay rejected. Each financial, auth, or high-impact action requires a fresh approval.',
        });
      }
      consumedApprovalRequestIds.add(request.requestId);
    }

    const result = await executeDeviceAction(
      {
        ...request,
        userApproved: sanitizedRequest.userApproved,
      },
      {
        app,
        shell,
        permissionPolicy: { ...permissionPolicy },
      },
    );

    recordActionStatus({
      requestId: request.requestId,
      actionId: request.actionId,
      classification,
      status: result.status,
    });

    return result;
  });
}

function createMainWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    backgroundColor: '#f8fafc',
    title: 'Personal AI Assistant',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  console.log('[electron] BrowserWindow created:', {
    id: window.id,
    target: isDev ? DEV_SERVER_URL : 'dist/index.html',
  });

  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  window.webContents.on('will-attach-webview', (event) => {
    console.warn('[electron] Blocked webview attachment.');
    event.preventDefault();
  });

  window.webContents.on('will-navigate', (event, navigationUrl) => {
    if (!isAllowedNavigation(navigationUrl)) {
      console.warn('[electron] Blocked unexpected navigation:', navigationUrl);
      event.preventDefault();
    }
  });

  window.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      console.error('[electron] did-fail-load:', {
        errorCode,
        errorDescription,
        validatedURL,
        isMainFrame,
      });
    },
  );

  window.webContents.on('render-process-gone', (_event, details) => {
    console.error('[electron] render-process-gone:', details);
  });

  window.once('ready-to-show', () => {
    console.log('[electron] Window ready-to-show');
    window.show();
  });

  window.on('closed', () => {
    console.log('[electron] Main window closed');
    if (mainWindow === window) {
      mainWindow = null;
    }
  });

  if (isDev) {
    window.loadURL(DEV_SERVER_URL).catch((error) => {
      console.error('[electron] Failed to load dev URL:', error);
    });
  } else {
    window.loadFile(PROD_INDEX_PATH).catch((error) => {
      console.error('[electron] Failed to load production index.html:', error);
    });
  }

  mainWindow = window;
  return window;
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
console.log('[electron] requestSingleInstanceLock:', gotSingleInstanceLock);

if (!gotSingleInstanceLock) {
  console.warn('[electron] Another instance holds the single-instance lock; quitting.');
  app.quit();
} else {
  app.on('second-instance', () => {
    console.log('[electron] second-instance event received');
    if (!mainWindow) {
      return;
    }
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    console.log('[electron] app.whenReady() resolved');

    if (process.platform === 'win32') {
      app.setAppUserModelId('com.personalai.assistant');
    }

    configureSecurityPolicies();
    registerIpcHandlers();
    createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    console.log('[electron] window-all-closed');
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
