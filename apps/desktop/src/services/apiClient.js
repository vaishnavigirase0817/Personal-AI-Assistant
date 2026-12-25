import { getAuthClient } from './firebase.js';

const API_BASE_URL = (import.meta.env?.VITE_API_BASE_URL || 'http://127.0.0.1:4000/api').replace(
  /\/+$/,
  '',
);

export class ApiClientError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function parseJsonSafely(response) {
  if (!response || typeof response.json !== 'function') {
    return null;
  }
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function defaultGetIdToken(forceRefresh = false) {
  const auth = getAuthClient();
  const user = auth?.currentUser;
  if (!user) {
    throw new ApiClientError(401, 'NOT_AUTHENTICATED', 'You must sign in to continue.');
  }
  return user.getIdToken(forceRefresh);
}

export function createApiClient({
  fetchFn = typeof fetch === 'function' ? fetch : null,
  getIdTokenFn = defaultGetIdToken,
  win = typeof window !== 'undefined' ? window : null,
} = {}) {
  let sessionExpiredHandler = null;

  function setSessionExpiredHandler(handler) {
    sessionExpiredHandler = typeof handler === 'function' ? handler : null;
  }

  function hasElectronBackendProxy() {
    return Boolean(win?.desktopAPI && typeof win.desktopAPI.backendRequest === 'function');
  }

  function isPackagedFileRuntime() {
    return Boolean(win?.location?.protocol === 'file:');
  }

  async function executeTransport(method, pathSuffix, { token = '', body = undefined } = {}) {
    if (isPackagedFileRuntime() && hasElectronBackendProxy()) {
      const ipcRes = await win.desktopAPI.backendRequest({ method, pathSuffix, token, body });
      if (ipcRes?.networkError) {
        throw new TypeError(ipcRes.message || 'Failed to fetch');
      }
      return {
        ok: Boolean(ipcRes?.ok),
        status: Number(ipcRes?.status || 503),
        json: ipcRes?.json || null,
      };
    }

    if (typeof fetchFn !== 'function') {
      throw new ApiClientError(503, 'FETCH_UNAVAILABLE', 'HTTP client is unavailable.');
    }

    try {
      const headers = { 'Content-Type': 'application/json' };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const response = await fetchFn(`${API_BASE_URL}${pathSuffix}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const json = await parseJsonSafely(response);
      return { ok: response.ok, status: response.status, json };
    } catch (fetchErr) {
      // Fallback through Electron main IPC proxy if browser CORS / Origin restriction blocks loopback
      if (hasElectronBackendProxy()) {
        const ipcRes = await win.desktopAPI.backendRequest({ method, pathSuffix, token, body });
        if (!ipcRes?.networkError) {
          return {
            ok: Boolean(ipcRes?.ok),
            status: Number(ipcRes?.status || 503),
            json: ipcRes?.json || null,
          };
        }
      }
      throw fetchErr;
    }
  }

  async function request(method, pathSuffix, body = undefined, retryAuth = true) {
    const token = await getIdTokenFn(false);
    const first = await executeTransport(method, pathSuffix, { token, body });

    if (first.status === 401 && retryAuth) {
      let freshToken;
      try {
        freshToken = await getIdTokenFn(true);
      } catch {
        if (sessionExpiredHandler) {
          sessionExpiredHandler();
        }
        throw new ApiClientError(401, 'TOKEN_EXPIRED', 'Session expired. Please sign in again.');
      }

      const retry = await executeTransport(method, pathSuffix, { token: freshToken, body });
      if (retry.ok) {
        return retry.json || {};
      }
      if (retry.status === 401 && sessionExpiredHandler) {
        sessionExpiredHandler();
      }
      throw new ApiClientError(
        retry.status,
        retry.json?.error?.code || 'API_ERROR',
        retry.json?.error?.message || `Request failed with HTTP ${retry.status}.`,
      );
    }

    if (!first.ok) {
      if (first.status === 401 && sessionExpiredHandler) {
        sessionExpiredHandler();
      }
      throw new ApiClientError(
        first.status,
        first.json?.error?.code || 'API_ERROR',
        first.json?.error?.message || `Request failed with HTTP ${first.status}.`,
      );
    }

    return first.json || {};
  }

  return {
    setSessionExpiredHandler,
    async checkHealth() {
      try {
        const res = await executeTransport('GET', '/health');
        return { ok: Boolean(res.ok && res.json?.ok), offline: false, ...(res.json || {}) };
      } catch (err) {
        return { ok: false, offline: true, message: err?.message || 'Backend unreachable' };
      }
    },
    verifySession: () => request('POST', '/auth/verify'),
    getProfile: () => request('GET', '/users/profile'),
    updateProfile: (updates) => request('PATCH', '/users/profile', updates),
    getPreferences: () => request('GET', '/users/preferences'),
    updatePreferences: (updates) => request('PUT', '/users/preferences', updates),
    listConversations: () => request('GET', '/conversations'),
    createConversation: (title) => request('POST', '/conversations', { title }),
    getConversationMessages: (conversationId) =>
      request('GET', `/conversations/${encodeURIComponent(conversationId)}/messages`),
    saveConversationMessage: (conversationId, message) =>
      request('POST', `/conversations/${encodeURIComponent(conversationId)}/messages`, message),
    clearConversationMessages: (conversationId) =>
      request('DELETE', `/conversations/${encodeURIComponent(conversationId)}/messages`),
    deleteConversation: (conversationId) =>
      request('DELETE', `/conversations/${encodeURIComponent(conversationId)}`),
    listTasks: () => request('GET', '/tasks'),
    upsertTask: (taskPayload) => request('POST', '/tasks', taskPayload),
    updateTask: (taskId, updates) =>
      request('PATCH', `/tasks/${encodeURIComponent(taskId)}`, updates),
    deleteTask: (taskId) => request('DELETE', `/tasks/${encodeURIComponent(taskId)}`),
    getPlannerStatus: () => request('GET', '/planner/status'),
    planWithAI: (instruction, context = null) =>
      request('POST', '/planner/plan', { instruction, ...(context ? { context } : {}) }),
    registerDevice: (payload) => request('POST', '/devices', payload),
    listDevices: () => request('GET', '/devices'),
    updateDevice: (deviceId, updates) =>
      request('PATCH', `/devices/${encodeURIComponent(deviceId)}`, updates),
    unregisterDevice: (deviceId) =>
      request('DELETE', `/devices/${encodeURIComponent(deviceId)}`),
  };
}
