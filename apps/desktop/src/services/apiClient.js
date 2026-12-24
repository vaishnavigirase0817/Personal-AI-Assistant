import { getAuthClient } from './firebase.js';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:4000/api').replace(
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

async function getCurrentIdToken(forceRefresh = false) {
  const auth = getAuthClient();
  const user = auth?.currentUser;
  if (!user) {
    throw new ApiClientError(401, 'NOT_AUTHENTICATED', 'You must sign in to continue.');
  }
  return user.getIdToken(forceRefresh);
}

export function createApiClient() {
  let sessionExpiredHandler = null;

  function setSessionExpiredHandler(handler) {
    sessionExpiredHandler = typeof handler === 'function' ? handler : null;
  }

  async function request(method, pathSuffix, body = undefined, retryAuth = true) {
    const token = await getCurrentIdToken(false);
    const response = await fetch(`${API_BASE_URL}${pathSuffix}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    if (response.status === 401 && retryAuth) {
      try {
        const freshToken = await getCurrentIdToken(true);
        const retryResponse = await fetch(`${API_BASE_URL}${pathSuffix}`, {
          method,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${freshToken}`,
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        const retryJson = await retryResponse.json();
        if (retryResponse.ok) {
          return retryJson;
        }
        if (retryResponse.status === 401 && sessionExpiredHandler) {
          sessionExpiredHandler();
        }
        throw new ApiClientError(
          retryResponse.status,
          retryJson?.error?.code || 'API_ERROR',
          retryJson?.error?.message || 'Request failed.',
        );
      } catch (err) {
        if (err instanceof ApiClientError) {
          throw err;
        }
        if (sessionExpiredHandler) {
          sessionExpiredHandler();
        }
        throw new ApiClientError(401, 'TOKEN_EXPIRED', 'Session expired. Please sign in again.');
      }
    }

    const json = await response.json();
    if (!response.ok) {
      if (response.status === 401 && sessionExpiredHandler) {
        sessionExpiredHandler();
      }
      throw new ApiClientError(
        response.status,
        json?.error?.code || 'API_ERROR',
        json?.error?.message || 'Request failed.',
      );
    }

    return json;
  }

  return {
    setSessionExpiredHandler,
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
    registerDevice: (payload) => request('POST', '/devices', payload),
    listDevices: () => request('GET', '/devices'),
    updateDevice: (deviceId, updates) =>
      request('PATCH', `/devices/${encodeURIComponent(deviceId)}`, updates),
    unregisterDevice: (deviceId) =>
      request('DELETE', `/devices/${encodeURIComponent(deviceId)}`),
  };
}
