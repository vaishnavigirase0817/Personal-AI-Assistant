const { redactSensitiveSecrets } = require('../../../shared/actions.cjs');

class ApiError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

const FORBIDDEN_SECRET_KEYS = new Set([
  'password',
  'pin',
  'cvv',
  'cvc',
  'otp',
  'secret',
  'privatekey',
  'accesstoken',
  'refreshtoken',
  'idtoken',
]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function assertNoForbiddenKeys(obj) {
  if (!isPlainObject(obj)) {
    return;
  }
  for (const [key, val] of Object.entries(obj)) {
    if (FORBIDDEN_SECRET_KEYS.has(key.toLowerCase())) {
      throw new ApiError(
        400,
        'FORBIDDEN_CREDENTIAL_FIELD',
        `Field "${key}" is forbidden. Never send passwords, PINs, OTPs, or tokens to storage.`,
      );
    }
    if (isPlainObject(val)) {
      assertNoForbiddenKeys(val);
    }
  }
}

function validateSafeId(rawId, label = 'id') {
  if (typeof rawId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(rawId.trim())) {
    throw new ApiError(400, 'INVALID_ID', `Invalid ${label}.`);
  }
  return rawId.trim();
}

function validateProfileUpdate(body) {
  if (!isPlainObject(body)) {
    throw new ApiError(400, 'INVALID_BODY', 'Request body must be a JSON object.');
  }
  assertNoForbiddenKeys(body);

  const updates = {};
  if (body.displayName !== undefined) {
    if (typeof body.displayName !== 'string' || !body.displayName.trim() || body.displayName.trim().length > 80) {
      throw new ApiError(400, 'INVALID_DISPLAY_NAME', 'displayName must be 1 to 80 characters.');
    }
    updates.displayName = redactSensitiveSecrets(body.displayName.trim());
  }

  if (body.photoURL !== undefined) {
    if (body.photoURL === null || body.photoURL === '') {
      updates.photoURL = '';
    } else if (typeof body.photoURL === 'string') {
      let parsed;
      try {
        parsed = new URL(body.photoURL.trim());
      } catch {
        throw new ApiError(400, 'INVALID_PHOTO_URL', 'photoURL must be a valid URL.');
      }
      if (parsed.protocol !== 'https:') {
        throw new ApiError(400, 'INVALID_PHOTO_URL', 'photoURL must use https.');
      }
      updates.photoURL = parsed.toString();
    } else {
      throw new ApiError(400, 'INVALID_PHOTO_URL', 'photoURL must be a string.');
    }
  }

  if (Object.keys(updates).length === 0) {
    throw new ApiError(400, 'EMPTY_UPDATE', 'No valid profile fields provided.');
  }

  return updates;
}

function validatePreferencesUpdate(body) {
  if (!isPlainObject(body)) {
    throw new ApiError(400, 'INVALID_BODY', 'Request body must be a JSON object.');
  }
  assertNoForbiddenKeys(body);

  const sanitized = {};

  if (body.assistantSettings !== undefined) {
    if (!isPlainObject(body.assistantSettings)) {
      throw new ApiError(400, 'INVALID_PREFERENCES', 'assistantSettings must be an object.');
    }
    const rawName = body.assistantSettings.assistantName;
    const assistantName =
      typeof rawName === 'string' && rawName.trim()
        ? redactSensitiveSecrets(rawName.trim().slice(0, 60))
        : 'Personal AI';
    sanitized.assistantSettings = { assistantName };
  }

  if (body.permissionSettings !== undefined) {
    if (!isPlainObject(body.permissionSettings)) {
      throw new ApiError(400, 'INVALID_PREFERENCES', 'permissionSettings must be an object.');
    }
    // Sensitive confirmations remain mandatory and cannot be disabled by client payload.
    sanitized.permissionSettings = {
      allowSafeActions:
        typeof body.permissionSettings.allowSafeActions === 'boolean'
          ? body.permissionSettings.allowSafeActions
          : true,
      allowWorkspaceFiles:
        typeof body.permissionSettings.allowWorkspaceFiles === 'boolean'
          ? body.permissionSettings.allowWorkspaceFiles
          : true,
      requireConfirmationForFinancial: true,
      requireConfirmationForAuth: true,
      requireConfirmationForSensitive: true,
    };
  }

  if (body.voiceSettings !== undefined) {
    if (!isPlainObject(body.voiceSettings)) {
      throw new ApiError(400, 'INVALID_PREFERENCES', 'voiceSettings must be an object.');
    }
    sanitized.voiceSettings = {
      enabled: false,
      preferredLocale:
        typeof body.voiceSettings.preferredLocale === 'string'
          ? body.voiceSettings.preferredLocale.trim().slice(0, 20)
          : 'en-US',
    };
  }

  if (body.interfaceSettings !== undefined) {
    if (!isPlainObject(body.interfaceSettings)) {
      throw new ApiError(400, 'INVALID_PREFERENCES', 'interfaceSettings must be an object.');
    }
    sanitized.interfaceSettings = {
      theme: 'light',
      reducedMotion: Boolean(body.interfaceSettings.reducedMotion),
    };
  }

  if (Object.keys(sanitized).length === 0) {
    throw new ApiError(400, 'EMPTY_UPDATE', 'No valid preference sections provided.');
  }

  return sanitized;
}

function validateConversationCreate(body) {
  if (!isPlainObject(body)) {
    throw new ApiError(400, 'INVALID_BODY', 'Request body must be a JSON object.');
  }
  assertNoForbiddenKeys(body);

  const rawTitle = body.title === undefined ? 'New Session' : body.title;
  if (typeof rawTitle !== 'string' || !rawTitle.trim() || rawTitle.trim().length > 160) {
    throw new ApiError(400, 'INVALID_TITLE', 'Conversation title must be 1 to 160 characters.');
  }
  return {
    title: redactSensitiveSecrets(rawTitle.trim()),
  };
}

function validateMessageCreate(body) {
  if (!isPlainObject(body)) {
    throw new ApiError(400, 'INVALID_BODY', 'Request body must be a JSON object.');
  }
  assertNoForbiddenKeys(body);

  const allowedRoles = new Set(['user', 'assistant', 'system']);
  if (typeof body.role !== 'string' || !allowedRoles.has(body.role)) {
    throw new ApiError(400, 'INVALID_ROLE', 'Message role must be user, assistant, or system.');
  }

  if (typeof body.content !== 'string' || !body.content.trim() || body.content.length > 16000) {
    throw new ApiError(400, 'INVALID_CONTENT', 'Message content must be 1 to 16000 characters.');
  }

  const allowedStatuses = new Set(['sent', 'completed', 'awaiting_approval', 'incomplete', 'error']);
  const status =
    typeof body.status === 'string' && allowedStatuses.has(body.status) ? body.status : 'completed';

  const result = {
    role: body.role,
    content: redactSensitiveSecrets(body.content),
    status,
  };

  if (body.planSummary !== undefined && body.planSummary !== null) {
    if (!isPlainObject(body.planSummary)) {
      throw new ApiError(400, 'INVALID_PLAN_SUMMARY', 'planSummary must be a plain object.');
    }
    assertNoForbiddenKeys(body.planSummary);
    result.planSummary = {
      title:
        typeof body.planSummary.title === 'string'
          ? redactSensitiveSecrets(body.planSummary.title.slice(0, 140))
          : 'Task Plan',
      totalSteps: Number(body.planSummary.totalSteps || 0),
      completedSteps: Number(body.planSummary.completedSteps || 0),
    };
  }

  return result;
}

function validateDeviceRegister(body) {
  if (!isPlainObject(body)) {
    throw new ApiError(400, 'INVALID_BODY', 'Request body must be a JSON object.');
  }
  assertNoForbiddenKeys(body);

  const allowedPlatforms = new Set(['win32', 'android', 'darwin', 'linux']);
  if (typeof body.platform !== 'string' || !allowedPlatforms.has(body.platform)) {
    throw new ApiError(400, 'INVALID_PLATFORM', 'Unsupported device platform.');
  }

  if (
    typeof body.deviceName !== 'string' ||
    !body.deviceName.trim() ||
    body.deviceName.trim().length > 120
  ) {
    throw new ApiError(400, 'INVALID_DEVICE_NAME', 'deviceName must be 1 to 120 characters.');
  }

  const payload = {
    deviceName: redactSensitiveSecrets(body.deviceName.trim()),
    platform: body.platform,
    appVersion:
      typeof body.appVersion === 'string' ? body.appVersion.trim().slice(0, 32) : '0.0.0',
  };

  if (body.deviceId !== undefined) {
    payload.deviceId = validateSafeId(body.deviceId, 'deviceId');
  }

  return payload;
}

function validateDeviceUpdate(body) {
  if (!isPlainObject(body)) {
    throw new ApiError(400, 'INVALID_BODY', 'Request body must be a JSON object.');
  }
  assertNoForbiddenKeys(body);

  const updates = {};
  if (body.deviceName !== undefined) {
    if (
      typeof body.deviceName !== 'string' ||
      !body.deviceName.trim() ||
      body.deviceName.trim().length > 120
    ) {
      throw new ApiError(400, 'INVALID_DEVICE_NAME', 'deviceName must be 1 to 120 characters.');
    }
    updates.deviceName = redactSensitiveSecrets(body.deviceName.trim());
  }

  if (body.status !== undefined) {
    if (body.status !== 'online' && body.status !== 'offline') {
      throw new ApiError(400, 'INVALID_DEVICE_STATUS', 'status must be online or offline.');
    }
    updates.status = body.status;
  }

  if (body.touchLastSeen === true) {
    updates.lastSeenAt = new Date().toISOString();
  }

  if (Object.keys(updates).length === 0) {
    throw new ApiError(400, 'EMPTY_UPDATE', 'No valid device fields provided.');
  }

  return updates;
}

module.exports = {
  ApiError,
  validateConversationCreate,
  validateDeviceRegister,
  validateDeviceUpdate,
  validateMessageCreate,
  validatePreferencesUpdate,
  validateProfileUpdate,
  validateSafeId,
};
