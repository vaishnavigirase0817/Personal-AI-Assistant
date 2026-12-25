const contracts = require('./actionContracts.json');
const { classifyDialogOrControl } = require('./popupPolicy.cjs');

const ACTION_CONTRACTS = Object.freeze(contracts.actions);
const AUTHORIZED_WORKSPACE_ROOTS = Object.freeze(contracts.authorizedWorkspaceRoots);
const PERMISSION_CATEGORIES = Object.freeze(contracts.permissionCategories);
const FINANCIAL_APPS = Object.freeze(contracts.financialApps);
const AUTH_TARGETS = Object.freeze(contracts.authTargets);
const SUPPORTED_ACTION_IDS = Object.freeze(Object.keys(ACTION_CONTRACTS));
const ALLOWED_PROTOCOLS = new Set(ACTION_CONTRACTS.open_url.allowedProtocols);

const PLACEHOLDER_URL_HOSTS = new Set([
  'example.com',
  'www.example.com',
  'example.org',
  'www.example.org',
  'example.net',
  'www.example.net',
  'example.edu',
  'www.example.edu',
  'your-domain.com',
  'yourdomain.com',
  'placeholder.com',
  'sample.com',
  'website.com',
  'site.com',
  'test.com',
]);

function isPlaceholderUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    if (PLACEHOLDER_URL_HOSTS.has(host)) {
      return true;
    }
    return host === 'example' || host.endsWith('.example') || host.endsWith('.example.com');
  } catch {
    return false;
  }
}

const INVALID_WINDOWS_CHARS = /[<>:"|?*]/;
const RESERVED_WINDOWS_NAMES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
]);

// Domain/path indicators used by the centralized classifier so even open_url cannot bypass risk checks
const FINANCIAL_HOST_INDICATORS = [
  'phonepe',
  'pay.google',
  'paytm',
  'bhimupi',
  'paypal',
  'razorpay',
  'stripe',
  'zerodha',
  'groww',
  'hdfcbank',
  'icicibank',
  'onlinesbi',
  'kotak',
  'axisbank',
  'upwork.com/ab/payments',
  'robinhood',
  'coinbase',
  'binance',
];

const PAYMENT_PATH_INDICATORS = [
  '/pay',
  '/payment',
  '/checkout',
  '/upi',
  '/transfer',
  '/send-money',
  '/billing',
  '/wallet',
  '/cart/buy',
];

const AUTH_HOST_INDICATORS = [
  'accounts.google.',
  'login.microsoftonline.',
  'login.live.',
  'appleid.apple.',
  'auth0.',
  'okta.',
];

const AUTH_PATH_INDICATORS = [
  '/login',
  '/signin',
  '/sign-in',
  '/auth',
  '/oauth',
  '/sso',
  '/password',
  '/account/security',
  '/two-factor',
  '/2fa',
  '/mfa',
];

const SECRET_PATTERN =
  /\b(password|passcode|pin|cvv|cvc|otp|one[- ]time[- ]password|secret|api[-_ ]?key)\b\s*[:=]?\s*([^\s,;]{2,})/gi;

function redactSensitiveSecrets(text) {
  if (typeof text !== 'string') {
    return '';
  }
  return text.replace(SECRET_PATTERN, (_match, label) => `${label}: [REDACTED_SECRET]`);
}

function containsSensitiveSecret(text) {
  if (typeof text !== 'string') {
    return false;
  }
  SECRET_PATTERN.lastIndex = 0;
  return SECRET_PATTERN.test(text);
}

function hasControlChars(value) {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function hasControlOrWhitespace(value) {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function hasOnlyAllowedKeys(obj, allowedKeys) {
  return Object.keys(obj).every((key) => allowedKeys.includes(key));
}

function createActionResult({
  ok,
  actionId = 'unknown',
  requestId = '',
  status,
  message,
  details = null,
}) {
  return {
    ok: Boolean(ok),
    actionId: typeof actionId === 'string' ? actionId : 'unknown',
    requestId: typeof requestId === 'string' ? requestId : '',
    status,
    message: redactSensitiveSecrets(String(message || '')),
    details,
    timestamp: new Date().toISOString(),
  };
}

function validateWorkspaceRelativePath(rawPath, { allowEmpty = false } = {}) {
  if (typeof rawPath !== 'string') {
    return { valid: false, error: 'Path must be a string.' };
  }

  if (hasControlChars(rawPath)) {
    return { valid: false, error: 'Path must not contain control characters.' };
  }

  const trimmed = rawPath.trim();
  if (!trimmed) {
    if (allowEmpty) {
      return { valid: true, relativePath: '' };
    }
    return { valid: false, error: 'Relative path must be a non-empty string.' };
  }

  if (trimmed.length > 240) {
    return { valid: false, error: 'Relative path exceeds 240 character limit.' };
  }

  if (trimmed.startsWith('/') || trimmed.startsWith('\\') || /^[A-Za-z]:/.test(trimmed)) {
    return { valid: false, error: 'Absolute paths and drive prefixes are not allowed.' };
  }

  const segments = trimmed.split(/[\\/]+/);
  const cleanSegments = [];
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') {
      return { valid: false, error: 'Path traversal or empty path segments are not allowed.' };
    }
    if (INVALID_WINDOWS_CHARS.test(segment)) {
      return { valid: false, error: `Invalid Windows path character in "${segment}".` };
    }
    if (segment.endsWith('.') || segment.endsWith(' ')) {
      return { valid: false, error: `Invalid trailing dot or space in "${segment}".` };
    }
    const baseName = segment.split('.')[0].toUpperCase();
    if (RESERVED_WINDOWS_NAMES.has(baseName)) {
      return { valid: false, error: `Reserved Windows device name "${segment}" is not allowed.` };
    }
    cleanSegments.push(segment);
  }

  return { valid: true, relativePath: cleanSegments.join('/') };
}

function validateWorkspaceRootId(rawRootId) {
  if (typeof rawRootId !== 'string' || !rawRootId.trim()) {
    return { valid: false, error: 'Parameter "rootId" must be a non-empty string.' };
  }
  const rootId = rawRootId.trim().toLowerCase();
  if (!Object.hasOwn(AUTHORIZED_WORKSPACE_ROOTS, rootId)) {
    return {
      valid: false,
      error: `Workspace root "${rawRootId}" is not authorized. Allowed roots: ${Object.keys(
        AUTHORIZED_WORKSPACE_ROOTS,
      ).join(', ')}.`,
    };
  }
  return { valid: true, rootId };
}

function validateOpenApp(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.open_app.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for open_app.' };
  }

  const rawAppId = params.appId;
  if (typeof rawAppId !== 'string' || !rawAppId.trim()) {
    return { valid: false, error: 'Parameter "appId" must be a non-empty string.' };
  }

  const appId = rawAppId.trim().toLowerCase();
  if (!Object.hasOwn(ACTION_CONTRACTS.open_app.allowedApps, appId)) {
    return {
      valid: false,
      error: `Application "${rawAppId}" is not in the allowlisted ordinary apps.`,
    };
  }

  return { valid: true, params: { appId } };
}

function validateOpenAppOrWeb(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.open_app_or_web.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for open_app_or_web.' };
  }

  const rawTargetId = params.targetId;
  if (typeof rawTargetId !== 'string' || !rawTargetId.trim()) {
    return { valid: false, error: 'Parameter "targetId" must be a non-empty string.' };
  }

  const targetId = rawTargetId.trim().toLowerCase();
  if (!Object.hasOwn(ACTION_CONTRACTS.open_app_or_web.allowedTargets, targetId)) {
    return {
      valid: false,
      error: `Target "${rawTargetId}" is not in the allowlisted app-or-web targets.`,
    };
  }

  return { valid: true, params: { targetId } };
}

function validateOpenUrl(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.open_url.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for open_url.' };
  }

  const rawUrl = params.url;
  if (typeof rawUrl !== 'string') {
    return { valid: false, error: 'Parameter "url" must be a string.' };
  }

  if (hasControlChars(rawUrl)) {
    return { valid: false, error: 'URL must not contain control characters.' };
  }

  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > ACTION_CONTRACTS.open_url.maxUrlLength) {
    return { valid: false, error: 'URL must be non-empty and within length limits.' };
  }

  if (hasControlOrWhitespace(trimmed)) {
    return { valid: false, error: 'URL must not contain whitespace or control characters.' };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Invalid URL format.' };
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return {
      valid: false,
      error: `Unsupported URL protocol "${parsed.protocol}". Only http and https are allowed.`,
    };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, error: 'URLs containing embedded credentials are not allowed.' };
  }

  if (!parsed.hostname) {
    return { valid: false, error: 'URL must specify a valid hostname.' };
  }

  return { valid: true, params: { url: parsed.toString() } };
}

function validateOpenKnownFolder(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.open_known_folder.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for open_known_folder.' };
  }

  const rawFolderId = params.folderId;
  if (typeof rawFolderId !== 'string' || !rawFolderId.trim()) {
    return { valid: false, error: 'Parameter "folderId" must be a non-empty string.' };
  }

  const folderId = rawFolderId.trim().toLowerCase();
  if (!Object.hasOwn(ACTION_CONTRACTS.open_known_folder.allowedFolders, folderId)) {
    return {
      valid: false,
      error: `Folder "${rawFolderId}" is not in the allowlisted known folders.`,
    };
  }

  return { valid: true, params: { folderId } };
}

function validateListKnownFolder(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.list_known_folder.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for list_known_folder.' };
  }

  const rawFolderId = params.folderId;
  if (typeof rawFolderId !== 'string' || !rawFolderId.trim()) {
    return { valid: false, error: 'Parameter "folderId" must be a non-empty string.' };
  }

  const folderId = rawFolderId.trim().toLowerCase();
  if (!Object.hasOwn(ACTION_CONTRACTS.list_known_folder.allowedFolders, folderId)) {
    return {
      valid: false,
      error: `Folder "${rawFolderId}" is not in the allowlisted known folders.`,
    };
  }

  let extension = '';
  if (params.extension !== undefined && params.extension !== null && params.extension !== '') {
    if (typeof params.extension !== 'string') {
      return { valid: false, error: 'Parameter "extension" must be a string.' };
    }
    const cleaned = params.extension.trim().toLowerCase();
    const normalizedExt = cleaned.startsWith('.') ? cleaned : `.${cleaned}`;
    if (!/^\.[a-z0-9]{1,12}$/.test(normalizedExt)) {
      return { valid: false, error: `Invalid file extension filter "${params.extension}".` };
    }
    extension = normalizedExt;
  }

  return { valid: true, params: extension ? { folderId, extension } : { folderId } };
}

function validateCreateFolder(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.create_folder.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for create_folder.' };
  }
  const rootCheck = validateWorkspaceRootId(params.rootId);
  if (!rootCheck.valid) {
    return rootCheck;
  }
  const pathCheck = validateWorkspaceRelativePath(params.relativePath);
  if (!pathCheck.valid) {
    return pathCheck;
  }
  return {
    valid: true,
    params: { rootId: rootCheck.rootId, relativePath: pathCheck.relativePath },
  };
}

function validateWriteFile(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.write_file.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for write_file.' };
  }
  const rootCheck = validateWorkspaceRootId(params.rootId);
  if (!rootCheck.valid) {
    return rootCheck;
  }
  const pathCheck = validateWorkspaceRelativePath(params.relativePath);
  if (!pathCheck.valid) {
    return pathCheck;
  }
  if (typeof params.content !== 'string') {
    return { valid: false, error: 'Parameter "content" must be a string.' };
  }
  const byteLength = Buffer.byteLength(params.content, 'utf8');
  if (byteLength > ACTION_CONTRACTS.write_file.maxContentBytes) {
    return { valid: false, error: 'File content exceeds maximum allowed size (512 KB).' };
  }
  const overwrite = params.overwrite === true;
  return {
    valid: true,
    params: {
      rootId: rootCheck.rootId,
      relativePath: pathCheck.relativePath,
      content: params.content,
      overwrite,
    },
  };
}

function validateReadFile(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.read_file.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for read_file.' };
  }
  const rootCheck = validateWorkspaceRootId(params.rootId);
  if (!rootCheck.valid) {
    return rootCheck;
  }
  const pathCheck = validateWorkspaceRelativePath(params.relativePath);
  if (!pathCheck.valid) {
    return pathCheck;
  }
  return {
    valid: true,
    params: { rootId: rootCheck.rootId, relativePath: pathCheck.relativePath },
  };
}

function validateVerifyFile(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.verify_file.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for verify_file.' };
  }
  const rootCheck = validateWorkspaceRootId(params.rootId);
  if (!rootCheck.valid) {
    return rootCheck;
  }
  const pathCheck = validateWorkspaceRelativePath(params.relativePath);
  if (!pathCheck.valid) {
    return pathCheck;
  }
  let expectedSnippet;
  if (params.expectedSnippet !== undefined) {
    if (typeof params.expectedSnippet !== 'string' || params.expectedSnippet.length > 4096) {
      return { valid: false, error: 'Parameter "expectedSnippet" must be a string <= 4096 chars.' };
    }
    expectedSnippet = params.expectedSnippet;
  }
  return {
    valid: true,
    params:
      expectedSnippet !== undefined
        ? { rootId: rootCheck.rootId, relativePath: pathCheck.relativePath, expectedSnippet }
        : { rootId: rootCheck.rootId, relativePath: pathCheck.relativePath },
  };
}

function validateOpenInVscode(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.open_in_vscode.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for open_in_vscode.' };
  }
  const rootCheck = validateWorkspaceRootId(params.rootId);
  if (!rootCheck.valid) {
    return rootCheck;
  }

  let workspaceRelativePath = '';
  if (params.workspaceRelativePath !== undefined) {
    const wsCheck = validateWorkspaceRelativePath(params.workspaceRelativePath, {
      allowEmpty: true,
    });
    if (!wsCheck.valid) {
      return wsCheck;
    }
    workspaceRelativePath = wsCheck.relativePath;
  }

  let fileRelativePath = '';
  if (params.fileRelativePath !== undefined) {
    const fileCheck = validateWorkspaceRelativePath(params.fileRelativePath, {
      allowEmpty: true,
    });
    if (!fileCheck.valid) {
      return fileCheck;
    }
    fileRelativePath = fileCheck.relativePath;
  }

  if (!workspaceRelativePath && !fileRelativePath) {
    return {
      valid: false,
      error: 'open_in_vscode requires workspaceRelativePath or fileRelativePath.',
    };
  }

  const normalizedParams = { rootId: rootCheck.rootId };
  if (workspaceRelativePath) {
    normalizedParams.workspaceRelativePath = workspaceRelativePath;
  }
  if (fileRelativePath) {
    normalizedParams.fileRelativePath = fileRelativePath;
  }

  return { valid: true, params: normalizedParams };
}

function validateOpenFinancialApp(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.open_financial_app.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for open_financial_app.' };
  }
  const rawId = params.serviceId;
  if (typeof rawId !== 'string' || !rawId.trim()) {
    return { valid: false, error: 'Parameter "serviceId" must be a non-empty string.' };
  }
  const serviceId = rawId.trim().toLowerCase();
  if (!Object.hasOwn(FINANCIAL_APPS, serviceId)) {
    return {
      valid: false,
      error: `Financial service "${rawId}" is not in the allowlisted financial applications.`,
    };
  }
  return { valid: true, params: { serviceId } };
}

function validateAuthAction(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.auth_action.allowedParams)) {
    return {
      valid: false,
      error: 'Unexpected or sensitive parameters (passwords/PINs/OTPs are never accepted) for auth_action.',
    };
  }

  const rawTargetId = params.targetId;
  if (typeof rawTargetId !== 'string' || !rawTargetId.trim()) {
    return { valid: false, error: 'Parameter "targetId" must be a non-empty string.' };
  }
  const targetId = rawTargetId.trim().toLowerCase();

  const rawIntent = typeof params.authIntent === 'string' ? params.authIntent.trim().toLowerCase() : 'sign_in';
  const allowedIntents = new Set(['sign_in', 'security_settings', 'account_review']);
  if (!allowedIntents.has(rawIntent)) {
    return { valid: false, error: `Unsupported authIntent "${rawIntent}".` };
  }

  let validatedUrl = '';
  if (Object.hasOwn(AUTH_TARGETS, targetId)) {
    const targetInfo = AUTH_TARGETS[targetId];
    validatedUrl =
      rawIntent === 'security_settings' ? targetInfo.securityUrl : targetInfo.loginUrl;
  } else if (targetId === 'custom' && typeof params.targetUrl === 'string') {
    const urlCheck = validateOpenUrl({ url: params.targetUrl });
    if (!urlCheck.valid) {
      return urlCheck;
    }
    validatedUrl = urlCheck.params.url;
  } else {
    return { valid: false, error: `Unknown authentication target "${rawTargetId}".` };
  }

  return {
    valid: true,
    params: {
      targetId,
      authIntent: rawIntent,
      targetUrl: validatedUrl,
    },
  };
}

function validateInitiatePayment(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.initiate_payment.allowedParams)) {
    return {
      valid: false,
      error: 'Unexpected parameters (PINs/CVVs/OTPs are never accepted) for initiate_payment.',
    };
  }

  const rawServiceId = params.serviceId;
  if (typeof rawServiceId !== 'string' || !rawServiceId.trim()) {
    return { valid: false, error: 'Parameter "serviceId" must be a non-empty string.' };
  }
  const serviceId = rawServiceId.trim().toLowerCase();
  if (!Object.hasOwn(FINANCIAL_APPS, serviceId)) {
    return { valid: false, error: `Unsupported financial service "${rawServiceId}".` };
  }

  if (typeof params.recipient !== 'string' || !params.recipient.trim()) {
    return { valid: false, error: 'Parameter "recipient" must be a non-empty string.' };
  }
  const recipient = params.recipient.trim();
  if (recipient.length > 80 || hasControlChars(recipient) || containsSensitiveSecret(recipient)) {
    return { valid: false, error: 'Invalid recipient value.' };
  }

  const amount = Number(params.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > ACTION_CONTRACTS.initiate_payment.maxAmount) {
    return { valid: false, error: 'Payment amount must be a positive number within safe bounds.' };
  }

  const rawCurrency = typeof params.currency === 'string' ? params.currency.trim().toUpperCase() : 'INR';
  if (!ACTION_CONTRACTS.initiate_payment.allowedCurrencies.includes(rawCurrency)) {
    return { valid: false, error: `Unsupported currency "${rawCurrency}".` };
  }

  let purpose = '';
  if (params.purpose !== undefined) {
    if (typeof params.purpose !== 'string' || params.purpose.length > 120 || hasControlChars(params.purpose)) {
      return { valid: false, error: 'Invalid payment purpose.' };
    }
    if (containsSensitiveSecret(params.purpose)) {
      return { valid: false, error: 'Sensitive secrets must not be placed in payment purpose.' };
    }
    purpose = params.purpose.trim();
  }

  return {
    valid: true,
    params: purpose
      ? { serviceId, recipient, amount, currency: rawCurrency, purpose }
      : { serviceId, recipient, amount, currency: rawCurrency },
  };
}

function validateDeleteFile(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.delete_file.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for delete_file.' };
  }
  const rootCheck = validateWorkspaceRootId(params.rootId);
  if (!rootCheck.valid) {
    return rootCheck;
  }
  const pathCheck = validateWorkspaceRelativePath(params.relativePath);
  if (!pathCheck.valid) {
    return pathCheck;
  }
  return {
    valid: true,
    params: { rootId: rootCheck.rootId, relativePath: pathCheck.relativePath },
  };
}

function validateSafeFilterString(value, fieldName, maxLen = 100) {
  if (value === undefined) {
    return { valid: true, value: '' };
  }
  if (typeof value !== 'string' || hasControlChars(value) || containsSensitiveSecret(value)) {
    return { valid: false, error: `Invalid or unsafe "${fieldName}" string.` };
  }
  const clean = value.trim();
  if (clean.length > maxLen) {
    return { valid: false, error: `"${fieldName}" exceeds ${maxLen} character limit.` };
  }
  return { valid: true, value: clean };
}

function validateDetectAppWindow(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.detect_app_window.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for detect_app_window.' };
  }
  const appIdCheck = validateSafeFilterString(params.appId, 'appId', 40);
  if (!appIdCheck.valid) return appIdCheck;
  const procCheck = validateSafeFilterString(params.processName, 'processName', 80);
  if (!procCheck.valid) return procCheck;
  const titleCheck = validateSafeFilterString(params.titleContains, 'titleContains', 100);
  if (!titleCheck.valid) return titleCheck;

  if (!appIdCheck.value && !procCheck.value && !titleCheck.value) {
    return { valid: false, error: 'detect_app_window requires appId, processName, or titleContains.' };
  }

  const normalized = {};
  if (appIdCheck.value) normalized.appId = appIdCheck.value.toLowerCase();
  if (procCheck.value) normalized.processName = procCheck.value;
  if (titleCheck.value) normalized.titleContains = titleCheck.value;
  return { valid: true, params: normalized };
}

function validateReadWindowUi(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.read_window_ui.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for read_window_ui.' };
  }
  const procCheck = validateSafeFilterString(params.processName, 'processName', 80);
  if (!procCheck.valid) return procCheck;
  const titleCheck = validateSafeFilterString(params.titleContains, 'titleContains', 100);
  if (!titleCheck.valid) return titleCheck;
  if (!procCheck.value && !titleCheck.value) {
    return { valid: false, error: 'read_window_ui requires processName or titleContains.' };
  }
  let maxElements = 60;
  if (params.maxElements !== undefined) {
    const num = Number(params.maxElements);
    if (!Number.isInteger(num) || num < 1 || num > 120) {
      return { valid: false, error: 'maxElements must be an integer between 1 and 120.' };
    }
    maxElements = num;
  }
  const normalized = { maxElements };
  if (procCheck.value) normalized.processName = procCheck.value;
  if (titleCheck.value) normalized.titleContains = titleCheck.value;
  return { valid: true, params: normalized };
}

function validateCaptureWindowScreenshot(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.capture_window_screenshot.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for capture_window_screenshot.' };
  }
  const procCheck = validateSafeFilterString(params.processName, 'processName', 80);
  if (!procCheck.valid) return procCheck;
  const titleCheck = validateSafeFilterString(params.titleContains, 'titleContains', 100);
  if (!titleCheck.valid) return titleCheck;
  const labelCheck = validateSafeFilterString(params.label || 'window-check', 'label', 48);
  if (!labelCheck.valid) return labelCheck;
  const cleanLabel = (labelCheck.value || 'window-check').replace(/[^A-Za-z0-9_-]/g, '-');

  const normalized = { label: cleanLabel };
  if (procCheck.value) normalized.processName = procCheck.value;
  if (titleCheck.value) normalized.titleContains = titleCheck.value;
  return { valid: true, params: normalized };
}

function validateClickUiControl(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.click_ui_control.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for click_ui_control.' };
  }
  const procCheck = validateSafeFilterString(params.processName, 'processName', 80);
  if (!procCheck.valid) return procCheck;
  const titleCheck = validateSafeFilterString(params.titleContains, 'titleContains', 100);
  if (!titleCheck.valid) return titleCheck;
  if (!procCheck.value && !titleCheck.value) {
    return { valid: false, error: 'click_ui_control requires target processName or titleContains.' };
  }
  const controlNameCheck = validateSafeFilterString(params.controlName, 'controlName', 100);
  if (!controlNameCheck.valid) return controlNameCheck;
  const autoIdCheck = validateSafeFilterString(params.automationId, 'automationId', 100);
  if (!autoIdCheck.valid) return autoIdCheck;
  if (!controlNameCheck.value && !autoIdCheck.value) {
    return { valid: false, error: 'click_ui_control requires explicit controlName or automationId.' };
  }
  const controlTypeCheck = validateSafeFilterString(params.controlType || 'Button', 'controlType', 40);
  if (!controlTypeCheck.valid) return controlTypeCheck;
  const dialogTitleCheck = validateSafeFilterString(params.dialogTitle, 'dialogTitle', 120);
  if (!dialogTitleCheck.valid) return dialogTitleCheck;
  const dialogTextCheck = validateSafeFilterString(params.dialogText, 'dialogText', 240);
  if (!dialogTextCheck.valid) return dialogTextCheck;

  return {
    valid: true,
    params: {
      ...(procCheck.value ? { processName: procCheck.value } : {}),
      ...(titleCheck.value ? { titleContains: titleCheck.value } : {}),
      ...(controlNameCheck.value ? { controlName: controlNameCheck.value } : {}),
      ...(autoIdCheck.value ? { automationId: autoIdCheck.value } : {}),
      controlType: controlTypeCheck.value || 'Button',
      ...(dialogTitleCheck.value ? { dialogTitle: dialogTitleCheck.value } : {}),
      ...(dialogTextCheck.value ? { dialogText: dialogTextCheck.value } : {}),
      taskAuthorizedForContinuation: Boolean(params.taskAuthorizedForContinuation),
    },
  };
}

function validateTypeUiText(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.type_ui_text.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for type_ui_text.' };
  }
  const procCheck = validateSafeFilterString(params.processName, 'processName', 80);
  if (!procCheck.valid) return procCheck;
  const titleCheck = validateSafeFilterString(params.titleContains, 'titleContains', 100);
  if (!titleCheck.valid) return titleCheck;
  if (!procCheck.value && !titleCheck.value) {
    return { valid: false, error: 'type_ui_text requires target processName or titleContains.' };
  }
  const controlNameCheck = validateSafeFilterString(params.controlName, 'controlName', 100);
  if (!controlNameCheck.valid) return controlNameCheck;
  const autoIdCheck = validateSafeFilterString(params.automationId, 'automationId', 100);
  if (!autoIdCheck.valid) return autoIdCheck;
  if (!controlNameCheck.value && !autoIdCheck.value) {
    return { valid: false, error: 'type_ui_text requires controlName or automationId.' };
  }
  if (typeof params.text !== 'string' || !params.text.length || params.text.length > 4000) {
    return { valid: false, error: 'type_ui_text text must be a non-empty string up to 4000 characters.' };
  }
  if (hasControlChars(params.text) || containsSensitiveSecret(params.text)) {
    return { valid: false, error: 'Secrets and control characters are rejected by type_ui_text.' };
  }

  return {
    valid: true,
    params: {
      ...(procCheck.value ? { processName: procCheck.value } : {}),
      ...(titleCheck.value ? { titleContains: titleCheck.value } : {}),
      ...(controlNameCheck.value ? { controlName: controlNameCheck.value } : {}),
      ...(autoIdCheck.value ? { automationId: autoIdCheck.value } : {}),
      text: params.text,
      submit: Boolean(params.submit),
    },
  };
}

function validateHandleAppPopup(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.handle_app_popup.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for handle_app_popup.' };
  }
  const appNameCheck = validateSafeFilterString(params.appName, 'appName', 60);
  if (!appNameCheck.valid) return appNameCheck;
  const procCheck = validateSafeFilterString(params.processName, 'processName', 80);
  if (!procCheck.valid) return procCheck;
  const titleCheck = validateSafeFilterString(params.titleContains, 'titleContains', 100);
  if (!titleCheck.valid) return titleCheck;
  if (!appNameCheck.value && !procCheck.value && !titleCheck.value) {
    return { valid: false, error: 'handle_app_popup requires appName, processName, or titleContains.' };
  }

  let preferredButtons = [];
  if (params.preferredButtons !== undefined) {
    if (!Array.isArray(params.preferredButtons) || params.preferredButtons.length > 10) {
      return { valid: false, error: 'preferredButtons must be an array of up to 10 strings.' };
    }
    for (const btn of params.preferredButtons) {
      const btnCheck = validateSafeFilterString(btn, 'preferredButton', 40);
      if (!btnCheck.valid || !btnCheck.value) {
        return { valid: false, error: 'Invalid entry in preferredButtons.' };
      }
      preferredButtons.push(btnCheck.value);
    }
  }

  return {
    valid: true,
    params: {
      ...(appNameCheck.value ? { appName: appNameCheck.value } : {}),
      ...(procCheck.value ? { processName: procCheck.value } : {}),
      ...(titleCheck.value ? { titleContains: titleCheck.value } : {}),
      allowRoutineContinuation: Boolean(params.allowRoutineContinuation),
      preferredButtons,
    },
  };
}

function validateWaitForAppState(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.wait_for_app_state.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for wait_for_app_state.' };
  }
  const procCheck = validateSafeFilterString(params.processName, 'processName', 80);
  if (!procCheck.valid) return procCheck;
  const titleCheck = validateSafeFilterString(params.titleContains, 'titleContains', 100);
  if (!titleCheck.valid) return titleCheck;
  if (!procCheck.value && !titleCheck.value) {
    return { valid: false, error: 'wait_for_app_state requires processName or titleContains.' };
  }
  const allowedStates = new Set(['running', 'completed', 'popup_free', 'dialog_or_complete']);
  const expectedState =
    typeof params.expectedState === 'string' && params.expectedState.trim()
      ? params.expectedState.trim().toLowerCase()
      : 'dialog_or_complete';
  if (!allowedStates.has(expectedState)) {
    return { valid: false, error: `Unsupported expectedState "${expectedState}".` };
  }
  return {
    valid: true,
    params: {
      ...(procCheck.value ? { processName: procCheck.value } : {}),
      ...(titleCheck.value ? { titleContains: titleCheck.value } : {}),
      expectedState,
    },
  };
}

function validateInspectWorkspaceProject(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.inspect_workspace_project.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for inspect_workspace_project.' };
  }
  const rootCheck = validateWorkspaceRootId(params.rootId);
  if (!rootCheck.valid) return rootCheck;
  const pathCheck = validateWorkspaceRelativePath(params.workspaceRelativePath || '', { allowEmpty: true });
  if (!pathCheck.valid) return pathCheck;
  return {
    valid: true,
    params: {
      rootId: rootCheck.rootId,
      workspaceRelativePath: pathCheck.relativePath,
    },
  };
}

function validateRunWorkspaceProgram(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.run_workspace_program.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for run_workspace_program.' };
  }
  const rootCheck = validateWorkspaceRootId(params.rootId);
  if (!rootCheck.valid) return rootCheck;
  const wsCheck = validateWorkspaceRelativePath(params.workspaceRelativePath || '', { allowEmpty: true });
  if (!wsCheck.valid) return wsCheck;

  const allowedRunners = ACTION_CONTRACTS.run_workspace_program.allowedRunners;
  const runner = typeof params.runner === 'string' ? params.runner.trim() : '';
  if (!allowedRunners.includes(runner)) {
    return { valid: false, error: `Unsupported or unallowlisted workspace runner "${runner}".` };
  }

  let entryFile = '';
  if (params.entryFile !== undefined && params.entryFile !== '') {
    const fileCheck = validateWorkspaceRelativePath(params.entryFile);
    if (!fileCheck.valid) return fileCheck;
    entryFile = fileCheck.relativePath;
  }
  if ((runner === 'java_run' || runner === 'node_run' || runner === 'python_run') && !entryFile) {
    return { valid: false, error: `Runner "${runner}" requires entryFile.` };
  }

  return {
    valid: true,
    params: {
      rootId: rootCheck.rootId,
      workspaceRelativePath: wsCheck.relativePath,
      runner,
      ...(entryFile ? { entryFile } : {}),
    },
  };
}

function validateExplicitWindowsAbsolutePath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    return { valid: false, error: 'Absolute targetPath must be a non-empty string.' };
  }
  if (hasControlChars(rawPath) || containsSensitiveSecret(rawPath)) {
    return { valid: false, error: 'Target path contains unsafe control characters or secrets.' };
  }
  const trimmed = rawPath.trim().replace(/^["']|["']$/g, '').trim();
  if (trimmed.length > 260) {
    return { valid: false, error: 'Target path exceeds 260 character limit.' };
  }
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) {
    return { valid: false, error: 'UNC network and device namespace paths are not allowed.' };
  }
  const normalizedSlash = trimmed.replace(/\//g, '\\');
  const driveMatch = normalizedSlash.match(/^([A-Za-z]):\\(.*)$/);
  if (!driveMatch || !driveMatch[2]) {
    return {
      valid: false,
      error: 'Absolute path must specify a full target below a drive root (drive roots cannot be deleted).',
    };
  }
  const driveLetter = driveMatch[1].toUpperCase();
  const rest = driveMatch[2].replace(/\\+$/, '');
  if (!rest) {
    return { valid: false, error: 'Drive roots cannot be deleted.' };
  }
  const segments = rest.split('\\');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      return { valid: false, error: 'Path traversal or empty path segments are not allowed.' };
    }
    if (INVALID_WINDOWS_CHARS.test(seg) || seg.includes(':')) {
      return { valid: false, error: `Invalid Windows character in path segment "${seg}".` };
    }
    if (seg.endsWith('.') || seg.endsWith(' ')) {
      return { valid: false, error: `Invalid trailing dot or space in "${seg}".` };
    }
    const baseName = seg.split('.')[0].toUpperCase();
    if (RESERVED_WINDOWS_NAMES.has(baseName)) {
      return { valid: false, error: `Reserved Windows device name "${seg}" is not allowed.` };
    }
  }
  return { valid: true, targetPath: `${driveLetter}:\\${segments.join('\\')}` };
}

function validateDeleteTargetSpec(params, allowedExtraKeys = []) {
  const allowedMethod = ACTION_CONTRACTS.delete_path.allowedMethods;
  const allowedTypes = ACTION_CONTRACTS.delete_path.allowedTargetTypes;
  const method =
    typeof params.method === 'string' && params.method.trim()
      ? params.method.trim().toLowerCase()
      : 'recycle_bin';
  if (!allowedMethod.includes(method)) {
    return { valid: false, error: `Unsupported deletion method "${method}".` };
  }

  const expectedType =
    typeof params.expectedType === 'string' && params.expectedType.trim()
      ? params.expectedType.trim().toLowerCase()
      : 'auto';
  if (!allowedTypes.includes(expectedType)) {
    return { valid: false, error: `Unsupported expectedType "${expectedType}".` };
  }

  const hasAbs = params.targetPath !== undefined && params.targetPath !== '';
  const hasRoot = params.rootId !== undefined || params.relativePath !== undefined;

  if (!hasAbs && !hasRoot) {
    return { valid: false, error: 'Deletion action requires targetPath or rootId + relativePath.' };
  }
  if (hasAbs && hasRoot && (params.rootId || params.relativePath)) {
    return { valid: false, error: 'Specify either targetPath or rootId + relativePath, not both.' };
  }

  const normalized = { expectedType, method };
  if (hasAbs) {
    const absCheck = validateExplicitWindowsAbsolutePath(params.targetPath);
    if (!absCheck.valid) return absCheck;
    normalized.targetPath = absCheck.targetPath;
  } else {
    const rootCheck = validateWorkspaceRootId(params.rootId);
    if (!rootCheck.valid) return rootCheck;
    const relCheck = validateWorkspaceRelativePath(params.relativePath);
    if (!relCheck.valid) return relCheck;
    normalized.rootId = rootCheck.rootId;
    normalized.relativePath = relCheck.relativePath;
  }

  for (const key of allowedExtraKeys) {
    if (params[key] !== undefined && params[key] !== '') {
      if (typeof params[key] !== 'string' || hasControlChars(params[key]) || params[key].length > 300) {
        return { valid: false, error: `Invalid "${key}" confirmation binding field.` };
      }
      normalized[key] = params[key].trim();
    }
  }
  return { valid: true, params: normalized };
}

function validateInspectDeleteTarget(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.inspect_delete_target.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for inspect_delete_target.' };
  }
  return validateDeleteTargetSpec(params);
}

function validateDeletePath(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.delete_path.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for delete_path.' };
  }
  return validateDeleteTargetSpec(params, [
    'confirmedTargetPath',
    'confirmedTargetType',
    'confirmedMethod',
    'approvalToken',
  ]);
}

function validateDiscoverApplications(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.discover_applications.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for discover_applications.' };
  }
  const query = typeof params.query === 'string' ? params.query.trim() : '';
  if (query.length > 120 || hasControlChars(query) || containsSensitiveSecret(query)) {
    return { valid: false, error: 'Invalid application discovery query.' };
  }
  const source =
    typeof params.source === 'string' && params.source.trim()
      ? params.source.trim().toLowerCase()
      : 'all';
  if (!ACTION_CONTRACTS.discover_applications.allowedSources.includes(source)) {
    return { valid: false, error: `Unsupported discovery source "${source}".` };
  }
  let maxResults = 12;
  if (params.maxResults !== undefined) {
    if (!Number.isInteger(params.maxResults) || params.maxResults < 1 || params.maxResults > 50) {
      return { valid: false, error: 'maxResults must be an integer between 1 and 50.' };
    }
    maxResults = params.maxResults;
  }
  return {
    valid: true,
    params: {
      ...(query ? { query } : {}),
      source,
      maxResults,
    },
  };
}

const DISALLOWED_LAUNCH_PATTERNS =
  /(?:^|[\\/])(?:powershell|pwsh|cmd|wscript|cscript|mshta|regedit|msiexec|runas|schtasks|bcdedit|diskpart)(?:\.exe)?$/i;

function validateLaunchApplication(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.launch_application.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for launch_application.' };
  }
  const appQuery = typeof params.appQuery === 'string' ? params.appQuery.trim() : '';
  const shortcutPath = typeof params.shortcutPath === 'string' ? params.shortcutPath.trim() : '';
  const executablePath = typeof params.executablePath === 'string' ? params.executablePath.trim() : '';
  const appUserModelId = typeof params.appUserModelId === 'string' ? params.appUserModelId.trim() : '';
  const source =
    typeof params.source === 'string' && params.source.trim()
      ? params.source.trim().toLowerCase()
      : 'all';

  if (!ACTION_CONTRACTS.launch_application.allowedSources.includes(source)) {
    return { valid: false, error: `Unsupported launch source "${source}".` };
  }
  if (!appQuery && !shortcutPath && !executablePath && !appUserModelId) {
    return {
      valid: false,
      error: 'launch_application requires appQuery, shortcutPath, executablePath, or appUserModelId.',
    };
  }
  for (const val of [appQuery, shortcutPath, executablePath, appUserModelId]) {
    if (hasControlChars(val) || containsSensitiveSecret(val) || val.length > 260) {
      return { valid: false, error: 'Invalid launch target parameter.' };
    }
  }
  if (shortcutPath) {
    const absCheck = validateExplicitWindowsAbsolutePath(shortcutPath);
    if (!absCheck.valid) return absCheck;
    if (!/\.(?:lnk|url)$/i.test(absCheck.targetPath)) {
      return { valid: false, error: 'shortcutPath must point to a .lnk or .url shortcut.' };
    }
  }
  if (executablePath) {
    const absCheck = validateExplicitWindowsAbsolutePath(executablePath);
    if (!absCheck.valid) return absCheck;
    if (DISALLOWED_LAUNCH_PATTERNS.test(absCheck.targetPath)) {
      return { valid: false, error: 'Direct launch of unrestricted command shells or system admin tools is blocked.' };
    }
  }
  if (appQuery && /^(?:powershell|pwsh|cmd|cmd\.exe|command prompt|regedit|msiexec)$/i.test(appQuery)) {
    return { valid: false, error: 'Launching unrestricted shells or system installers is blocked by policy.' };
  }

  return {
    valid: true,
    params: {
      ...(appQuery ? { appQuery } : {}),
      ...(shortcutPath ? { shortcutPath } : {}),
      ...(executablePath ? { executablePath } : {}),
      ...(appUserModelId ? { appUserModelId } : {}),
      source,
    },
  };
}

function validateManageWindow(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.manage_window.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for manage_window.' };
  }
  const operation = typeof params.operation === 'string' ? params.operation.trim().toLowerCase() : '';
  if (!ACTION_CONTRACTS.manage_window.allowedOperations.includes(operation)) {
    return { valid: false, error: `Unsupported window operation "${operation}".` };
  }
  const clean = { operation };
  if (params.appId !== undefined && params.appId !== '') {
    if (typeof params.appId !== 'string' || !params.appId.trim()) {
      return { valid: false, error: 'appId must be a non-empty string.' };
    }
    clean.appId = params.appId.trim();
  }
  if (params.processName !== undefined && params.processName !== '') {
    if (typeof params.processName !== 'string' || hasControlChars(params.processName) || params.processName.length > 80) {
      return { valid: false, error: 'Invalid processName.' };
    }
    clean.processName = params.processName.trim();
  }
  if (params.titleContains !== undefined && params.titleContains !== '') {
    if (typeof params.titleContains !== 'string' || hasControlChars(params.titleContains) || params.titleContains.length > 120) {
      return { valid: false, error: 'Invalid titleContains filter.' };
    }
    clean.titleContains = params.titleContains.trim();
  }
  if (!clean.appId && !clean.processName && !clean.titleContains) {
    return { valid: false, error: 'manage_window requires appId, processName, or titleContains.' };
  }
  for (const coordKey of ['x', 'y', 'width', 'height']) {
    if (params[coordKey] !== undefined) {
      if (!Number.isFinite(params[coordKey]) || !Number.isInteger(params[coordKey])) {
        return { valid: false, error: `Window "${coordKey}" must be a finite integer.` };
      }
      if ((coordKey === 'width' || coordKey === 'height') && (params[coordKey] < 100 || params[coordKey] > 7680)) {
        return { valid: false, error: `Window "${coordKey}" must be between 100 and 7680 pixels.` };
      }
      if ((coordKey === 'x' || coordKey === 'y') && (params[coordKey] < -3840 || params[coordKey] > 7680)) {
        return { valid: false, error: `Window "${coordKey}" coordinate is out of valid display range.` };
      }
      clean[coordKey] = params[coordKey];
    }
  }
  if ((operation === 'move' && (clean.x === undefined || clean.y === undefined)) ||
      (operation === 'resize' && (clean.width === undefined || clean.height === undefined))) {
    return { valid: false, error: `Window operation "${operation}" requires coordinates or dimensions.` };
  }
  return { valid: true, params: clean };
}

function validateDesktopMouseAction(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.desktop_mouse_action.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for desktop_mouse_action.' };
  }
  const action = typeof params.action === 'string' ? params.action.trim().toLowerCase() : '';
  if (!ACTION_CONTRACTS.desktop_mouse_action.allowedMouseActions.includes(action)) {
    return { valid: false, error: `Unsupported mouse action "${action}".` };
  }
  const clean = { action };
  for (const key of ['processName', 'titleContains', 'controlName', 'automationId', 'dialogTitle', 'dialogText']) {
    if (params[key] !== undefined && params[key] !== '') {
      if (typeof params[key] !== 'string' || hasControlChars(params[key]) || containsSensitiveSecret(params[key]) || params[key].length > 200) {
        return { valid: false, error: `Invalid "${key}" mouse target parameter.` };
      }
      clean[key] = params[key].trim();
    }
  }
  if (params.x !== undefined || params.y !== undefined) {
    if (!Number.isInteger(params.x) || !Number.isInteger(params.y) || params.x < 0 || params.y < 0 || params.x > 7680 || params.y > 4320) {
      return { valid: false, error: 'Mouse x/y coordinates must be valid non-negative screen integers.' };
    }
    clean.x = params.x;
    clean.y = params.y;
  }
  if (params.scrollDelta !== undefined) {
    if (!Number.isInteger(params.scrollDelta) || params.scrollDelta < -2400 || params.scrollDelta > 2400 || params.scrollDelta === 0) {
      return { valid: false, error: 'scrollDelta must be a non-zero integer between -2400 and 2400.' };
    }
    clean.scrollDelta = params.scrollDelta;
  }
  if (action === 'scroll' && clean.scrollDelta === undefined) {
    clean.scrollDelta = -360;
  }
  if (action !== 'scroll' && !clean.controlName && !clean.automationId && clean.x === undefined) {
    return { valid: false, error: 'Mouse click actions require controlName, automationId, or x/y coordinates.' };
  }
  if (params.taskAuthorizedForContinuation === true) {
    clean.taskAuthorizedForContinuation = true;
  }
  return { valid: true, params: clean };
}

const BLOCKED_HOTKEYS = new Set(['WIN+R', 'CTRL+ALT+DEL', 'CTRL+ALT+DELETE', 'WIN+X', 'CTRL+SHIFT+ESC']);

function validateDesktopKeyboardAction(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.desktop_keyboard_action.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for desktop_keyboard_action.' };
  }
  const mode = typeof params.mode === 'string' ? params.mode.trim().toLowerCase() : '';
  if (!ACTION_CONTRACTS.desktop_keyboard_action.allowedModes.includes(mode)) {
    return { valid: false, error: `Unsupported keyboard mode "${mode}".` };
  }
  const clean = { mode };
  for (const key of ['processName', 'titleContains']) {
    if (params[key] !== undefined && params[key] !== '') {
      if (typeof params[key] !== 'string' || hasControlChars(params[key]) || params[key].length > 120) {
        return { valid: false, error: `Invalid "${key}" window filter.` };
      }
      clean[key] = params[key].trim();
    }
  }
  if (mode === 'type_text') {
    if (typeof params.text !== 'string' || !params.text || params.text.length > 4000) {
      return { valid: false, error: 'text must be 1 to 4000 characters.' };
    }
    if (containsSensitiveSecret(params.text)) {
      return { valid: false, error: 'Typing passwords, PINs, OTPs, or secrets via assistant keyboard automation is forbidden.' };
    }
    clean.text = params.text;
  } else {
    if (typeof params.keys !== 'string' || !params.keys.trim() || params.keys.length > 40) {
      return { valid: false, error: 'keys shortcut must be 1 to 40 characters.' };
    }
    const normalizedKeys = params.keys.trim().toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z0-9+_-]+$/.test(normalizedKeys)) {
      return { valid: false, error: 'Invalid keyboard shortcut format.' };
    }
    if (BLOCKED_HOTKEYS.has(normalizedKeys)) {
      return { valid: false, error: `Shortcut "${params.keys}" is blocked by security policy.` };
    }
    clean.keys = normalizedKeys;
  }
  return { valid: true, params: clean };
}

function validateSearchFiles(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.search_files.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for search_files.' };
  }
  const query = typeof params.query === 'string' ? params.query.trim() : '';
  const extension = typeof params.extension === 'string' ? params.extension.trim().toLowerCase() : '';
  if (!query && !extension) {
    return { valid: false, error: 'search_files requires a query or extension.' };
  }
  if (query.length > 120 || hasControlChars(query) || containsSensitiveSecret(query)) {
    return { valid: false, error: 'Invalid search query.' };
  }
  if (extension && !/^\.[a-z0-9]{1,10}$/.test(extension)) {
    return { valid: false, error: 'extension must be like ".pdf" or ".java".' };
  }
  let rootId = '';
  if (params.rootId !== undefined && params.rootId !== '') {
    const r = validateWorkspaceRootId(params.rootId);
    if (!r.valid) return r;
    rootId = r.rootId;
  }
  let relativePath = '';
  if (params.relativePath !== undefined && params.relativePath !== '') {
    const rel = validateWorkspaceRelativePath(params.relativePath);
    if (!rel.valid) return rel;
    relativePath = rel.relativePath;
  }
  const targetType =
    typeof params.targetType === 'string' && params.targetType.trim()
      ? params.targetType.trim().toLowerCase()
      : 'all';
  if (!ACTION_CONTRACTS.search_files.allowedTargetTypes.includes(targetType)) {
    return { valid: false, error: `Invalid targetType "${targetType}".` };
  }
  const maxDepth = Number.isInteger(params.maxDepth) && params.maxDepth >= 1 && params.maxDepth <= 6 ? params.maxDepth : 4;
  const maxResults = Number.isInteger(params.maxResults) && params.maxResults >= 1 && params.maxResults <= 50 ? params.maxResults : 20;
  return {
    valid: true,
    params: {
      ...(query ? { query } : {}),
      ...(extension ? { extension } : {}),
      ...(rootId ? { rootId } : {}),
      ...(relativePath ? { relativePath } : {}),
      targetType,
      maxDepth,
      maxResults,
    },
  };
}

function validateSafeLeafName(rawName) {
  if (typeof rawName !== 'string' || !rawName.trim()) {
    return { valid: false, error: 'newName must be a non-empty filename or folder name.' };
  }
  const trimmed = rawName.trim();
  if (trimmed.includes('/') || trimmed.includes('\\') || trimmed === '.' || trimmed === '..') {
    return { valid: false, error: 'newName must be a base name without path separators.' };
  }
  const check = validateWorkspaceRelativePath(trimmed);
  if (!check.valid) return check;
  return { valid: true, name: check.relativePath };
}

function validateRenamePath(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.rename_path.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for rename_path.' };
  }
  const nameCheck = validateSafeLeafName(params.newName);
  if (!nameCheck.valid) return nameCheck;
  const overwrite = params.overwrite === true;

  if (params.targetPath) {
    const abs = validateExplicitWindowsAbsolutePath(params.targetPath);
    if (!abs.valid) return abs;
    return { valid: true, params: { targetPath: abs.targetPath, newName: nameCheck.name, overwrite } };
  }
  const rootCheck = validateWorkspaceRootId(params.rootId);
  if (!rootCheck.valid) return rootCheck;
  const relCheck = validateWorkspaceRelativePath(params.relativePath);
  if (!relCheck.valid) return relCheck;
  return {
    valid: true,
    params: {
      rootId: rootCheck.rootId,
      relativePath: relCheck.relativePath,
      newName: nameCheck.name,
      overwrite,
    },
  };
}

function validateSourceDestTransfer(params, actionName) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS[actionName].allowedParams)) {
    return { valid: false, error: `Unexpected parameters for ${actionName}.` };
  }
  const clean = { overwrite: params.overwrite === true };

  if (params.sourcePath) {
    const sAbs = validateExplicitWindowsAbsolutePath(params.sourcePath);
    if (!sAbs.valid) return sAbs;
    clean.sourcePath = sAbs.targetPath;
  } else {
    const sRoot = validateWorkspaceRootId(params.sourceRootId);
    if (!sRoot.valid) return sRoot;
    const sRel = validateWorkspaceRelativePath(params.sourceRelativePath);
    if (!sRel.valid) return sRel;
    clean.sourceRootId = sRoot.rootId;
    clean.sourceRelativePath = sRel.relativePath;
  }

  if (params.destPath) {
    const dAbs = validateExplicitWindowsAbsolutePath(params.destPath);
    if (!dAbs.valid) return dAbs;
    clean.destPath = dAbs.targetPath;
  } else {
    const dRoot = validateWorkspaceRootId(params.destRootId);
    if (!dRoot.valid) return dRoot;
    const dRel = validateWorkspaceRelativePath(params.destRelativePath);
    if (!dRel.valid) return dRel;
    clean.destRootId = dRoot.rootId;
    clean.destRelativePath = dRel.relativePath;
  }
  return { valid: true, params: clean };
}

const BLOCKED_OPEN_FILE_EXTENSIONS = new Set([
  '.exe', '.msi', '.bat', '.cmd', '.ps1', '.vbs', '.vbe', '.jse', '.wsf', '.reg', '.scr', '.com', '.dll',
]);

function validateOpenFile(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.open_file.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for open_file.' };
  }
  const clean = {};
  if (params.targetPath) {
    const abs = validateExplicitWindowsAbsolutePath(params.targetPath);
    if (!abs.valid) return abs;
    clean.targetPath = abs.targetPath;
  } else {
    const rootCheck = validateWorkspaceRootId(params.rootId);
    if (!rootCheck.valid) return rootCheck;
    const relCheck = validateWorkspaceRelativePath(params.relativePath);
    if (!relCheck.valid) return relCheck;
    clean.rootId = rootCheck.rootId;
    clean.relativePath = relCheck.relativePath;
  }
  const checkTarget = clean.targetPath || clean.relativePath;
  const extMatch = checkTarget.match(/\.[a-z0-9]+$/i);
  if (extMatch && BLOCKED_OPEN_FILE_EXTENSIONS.has(extMatch[0].toLowerCase())) {
    return { valid: false, error: `Directly opening executable or script file type "${extMatch[0]}" is blocked by policy.` };
  }
  if (params.appId !== undefined && params.appId !== '') {
    if (!['vscode', 'notepad'].includes(String(params.appId).trim())) {
      return { valid: false, error: 'open_file appId only supports "vscode" or "notepad" when specified.' };
    }
    clean.appId = String(params.appId).trim();
  }
  return { valid: true, params: clean };
}

function validateEditWorkspaceFile(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.edit_workspace_file.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for edit_workspace_file.' };
  }
  const rootCheck = validateWorkspaceRootId(params.rootId);
  if (!rootCheck.valid) return rootCheck;
  const relCheck = validateWorkspaceRelativePath(params.relativePath);
  if (!relCheck.valid) return relCheck;

  if (typeof params.content === 'string') {
    if (Buffer.byteLength(params.content, 'utf8') > MAX_FILE_WRITE_BYTES) {
      return { valid: false, error: 'File content exceeds 512 KB limit.' };
    }
    if (containsSensitiveSecret(params.content)) {
      return { valid: false, error: 'Refusing to store secrets inside workspace files.' };
    }
    return {
      valid: true,
      params: {
        rootId: rootCheck.rootId,
        relativePath: relCheck.relativePath,
        content: params.content,
        createIfMissing: params.createIfMissing === true,
      },
    };
  }

  if (typeof params.findText !== 'string' || !params.findText || typeof params.replaceText !== 'string') {
    return { valid: false, error: 'edit_workspace_file requires content or findText + replaceText.' };
  }
  if (containsSensitiveSecret(params.replaceText)) {
    return { valid: false, error: 'Refusing to write secrets into workspace files.' };
  }
  return {
    valid: true,
    params: {
      rootId: rootCheck.rootId,
      relativePath: relCheck.relativePath,
      findText: params.findText,
      replaceText: params.replaceText,
      replaceAll: params.replaceAll === true,
    },
  };
}

function isPrivateOrLocalHostname(hostname) {
  const lower = String(hostname || '').toLowerCase();
  if (!lower) return true;
  if (lower === 'localhost' || lower === '::1' || lower.endsWith('.local') || lower.endsWith('.internal')) {
    return true;
  }
  if (/^127\.|^10\.|^192\.168\.|^169\.254\.|^0\./.test(lower)) {
    return true;
  }
  const match172 = lower.match(/^172\.(\d+)\./);
  if (match172 && Number(match172[1]) >= 16 && Number(match172[1]) <= 31) {
    return true;
  }
  return false;
}

function validateFetchWebPage(params) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS.fetch_web_page.allowedParams)) {
    return { valid: false, error: 'Unexpected parameters for fetch_web_page.' };
  }
  const urlCheck = validateOpenUrl({ url: params.url });
  if (!urlCheck.valid) return urlCheck;
  const parsed = new URL(urlCheck.params.url);
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    return { valid: false, error: 'Fetching private, loopback, or internal network addresses is blocked by SSRF policy.' };
  }
  const maxChars =
    Number.isInteger(params.maxChars) && params.maxChars >= 200 && params.maxChars <= 8000
      ? params.maxChars
      : 2500;
  return { valid: true, params: { url: urlCheck.params.url, maxChars } };
}

function validateMessagingParams(params, actionName) {
  if (!hasOnlyAllowedKeys(params, ACTION_CONTRACTS[actionName].allowedParams)) {
    return { valid: false, error: `Unexpected parameters for ${actionName}.` };
  }
  const allowedApps = ACTION_CONTRACTS[actionName].allowedMessagingApps;
  const appId = typeof params.appId === 'string' ? params.appId.trim().toLowerCase() : '';
  if (!allowedApps.includes(appId)) {
    return { valid: false, error: `Unsupported messaging app "${appId}".` };
  }
  const recipient = typeof params.recipient === 'string' ? params.recipient.trim() : '';
  if (!recipient || recipient.length > 140 || hasControlChars(recipient)) {
    return { valid: false, error: 'recipient must be 1 to 140 safe characters.' };
  }
  const messageText = typeof params.messageText === 'string' ? params.messageText.trim() : '';
  if (actionName === 'send_external_message' && !messageText) {
    return { valid: false, error: 'send_external_message requires non-empty messageText.' };
  }
  if (messageText.length > 2000 || containsSensitiveSecret(messageText)) {
    return { valid: false, error: 'Message text exceeds 2000 chars or contains sensitive secrets.' };
  }
  const subject = typeof params.subject === 'string' ? params.subject.trim().slice(0, 200) : '';
  return {
    valid: true,
    params: {
      appId,
      recipient,
      ...(subject ? { subject } : {}),
      ...(messageText ? { messageText } : {}),
    },
  };
}

const VALIDATORS = {
  open_app: validateOpenApp,
  open_app_or_web: validateOpenAppOrWeb,
  open_url: validateOpenUrl,
  open_known_folder: validateOpenKnownFolder,
  list_known_folder: validateListKnownFolder,
  create_folder: validateCreateFolder,
  write_file: validateWriteFile,
  read_file: validateReadFile,
  verify_file: validateVerifyFile,
  open_in_vscode: validateOpenInVscode,
  open_financial_app: validateOpenFinancialApp,
  auth_action: validateAuthAction,
  initiate_payment: validateInitiatePayment,
  delete_file: validateDeleteFile,
  detect_app_window: validateDetectAppWindow,
  read_window_ui: validateReadWindowUi,
  capture_window_screenshot: validateCaptureWindowScreenshot,
  click_ui_control: validateClickUiControl,
  type_ui_text: validateTypeUiText,
  handle_app_popup: validateHandleAppPopup,
  wait_for_app_state: validateWaitForAppState,
  inspect_workspace_project: validateInspectWorkspaceProject,
  run_workspace_program: validateRunWorkspaceProgram,
  inspect_delete_target: validateInspectDeleteTarget,
  delete_path: validateDeletePath,
  discover_applications: validateDiscoverApplications,
  launch_application: validateLaunchApplication,
  manage_window: validateManageWindow,
  desktop_mouse_action: validateDesktopMouseAction,
  desktop_keyboard_action: validateDesktopKeyboardAction,
  search_files: validateSearchFiles,
  rename_path: validateRenamePath,
  move_path: (p) => validateSourceDestTransfer(p, 'move_path'),
  copy_path: (p) => validateSourceDestTransfer(p, 'copy_path'),
  open_file: validateOpenFile,
  edit_workspace_file: validateEditWorkspaceFile,
  fetch_web_page: validateFetchWebPage,
  prepare_message: (p) => validateMessagingParams(p, 'prepare_message'),
  send_external_message: (p) => validateMessagingParams(p, 'send_external_message'),
};

/**
 * Authoritative centralized risk & purpose classifier.
 * Never trusts planner-supplied category/risk flags; inspects actionId + target purpose.
 */
function classifyActionRisk(validatedRequest) {
  const { actionId, params } = validatedRequest;
  const contract = ACTION_CONTRACTS[actionId];

  const base = {
    permissionCategory: contract.permissionCategory,
    settingsGroup: contract.settingsGroup,
    riskLevel: contract.riskLevel,
    requiresConfirmation: Boolean(contract.requiresConfirmation),
    involvesMoney: Boolean(contract.involvesMoney),
    involvesSensitiveAuth: Boolean(contract.involvesSensitiveAuth),
    targetSummary: actionId,
    classificationReason: contract.description,
  };

  if (actionId === 'open_financial_app') {
    const appMeta = FINANCIAL_APPS[params.serviceId];
    return {
      ...base,
      permissionCategory: 'financial',
      settingsGroup: 'sensitive',
      riskLevel: 'high',
      requiresConfirmation: true,
      involvesMoney: true,
      targetSummary: `${appMeta.label} (${appMeta.url})`,
      classificationReason: 'Recognized financial/UPI/banking application.',
    };
  }

  if (actionId === 'initiate_payment') {
    const appMeta = FINANCIAL_APPS[params.serviceId];
    return {
      ...base,
      permissionCategory: 'high_impact',
      settingsGroup: 'sensitive',
      riskLevel: 'high',
      requiresConfirmation: true,
      involvesMoney: true,
      targetSummary: `${appMeta.label} payment of ${params.currency} ${params.amount} to ${params.recipient}`,
      classificationReason: 'Financial payment/transfer always requires separate explicit approval.',
    };
  }

  if (actionId === 'auth_action') {
    const targetLabel = AUTH_TARGETS[params.targetId]?.label || params.targetUrl;
    return {
      ...base,
      permissionCategory: 'authentication',
      settingsGroup: 'sensitive',
      riskLevel: 'high',
      requiresConfirmation: true,
      involvesSensitiveAuth: true,
      targetSummary: `${targetLabel} (${params.authIntent})`,
      classificationReason: 'Account sign-in or security change requires explicit approval.',
    };
  }

  if (actionId === 'delete_file') {
    return {
      ...base,
      permissionCategory: 'high_impact',
      settingsGroup: 'sensitive',
      riskLevel: 'high',
      requiresConfirmation: true,
      targetSummary: `${params.rootId}/${params.relativePath}`,
      classificationReason: 'Deleting files is destructive and always requires explicit approval.',
    };
  }

  if (actionId === 'write_file' && params.overwrite === true) {
    return {
      ...base,
      permissionCategory: 'high_impact',
      settingsGroup: 'sensitive',
      riskLevel: 'high',
      requiresConfirmation: true,
      targetSummary: `${params.rootId}/${params.relativePath}`,
      classificationReason: 'Overwriting an existing file requires explicit approval.',
    };
  }

  // Inspect open_url purpose by hostname + path (prevents downgrading financial/payment/auth URLs to normal)
  if (actionId === 'open_url') {
    const parsed = new URL(params.url);
    const hostAndPath = `${parsed.hostname}${parsed.pathname}`.toLowerCase();
    const pathLower = parsed.pathname.toLowerCase();

    if (FINANCIAL_HOST_INDICATORS.some((ind) => hostAndPath.includes(ind))) {
      const isCheckoutOrPay = PAYMENT_PATH_INDICATORS.some((p) => pathLower.includes(p));
      return {
        ...base,
        permissionCategory: isCheckoutOrPay ? 'high_impact' : 'financial',
        settingsGroup: 'sensitive',
        riskLevel: 'high',
        requiresConfirmation: true,
        involvesMoney: true,
        targetSummary: parsed.hostname,
        classificationReason: isCheckoutOrPay
          ? 'URL targets a financial payment/checkout endpoint.'
          : 'URL targets a recognized financial or banking service.',
      };
    }

    if (PAYMENT_PATH_INDICATORS.some((p) => pathLower.includes(p))) {
      return {
        ...base,
        permissionCategory: 'high_impact',
        settingsGroup: 'sensitive',
        riskLevel: 'high',
        requiresConfirmation: true,
        involvesMoney: true,
        targetSummary: `${parsed.hostname}${parsed.pathname}`,
        classificationReason: 'URL path indicates a payment, billing, or checkout operation.',
      };
    }

    if (
      AUTH_HOST_INDICATORS.some((h) => parsed.hostname.toLowerCase().includes(h)) ||
      AUTH_PATH_INDICATORS.some((p) => pathLower.includes(p))
    ) {
      return {
        ...base,
        permissionCategory: 'authentication',
        settingsGroup: 'sensitive',
        riskLevel: 'high',
        requiresConfirmation: true,
        involvesSensitiveAuth: true,
        targetSummary: `${parsed.hostname}${parsed.pathname}`,
        classificationReason: 'URL targets an authentication, login, or account security page.',
      };
    }
  }

  if (actionId === 'launch_application') {
    const queryLower = `${params.appQuery || ''} ${params.shortcutPath || ''} ${params.executablePath || ''}`.toLowerCase();
    const matchedFinancial = Object.entries(FINANCIAL_APPS).find(
      ([id, meta]) => queryLower.includes(id) || queryLower.includes(meta.label.toLowerCase()),
    );
    if (matchedFinancial) {
      return {
        ...base,
        permissionCategory: 'financial',
        settingsGroup: 'sensitive',
        riskLevel: 'high',
        requiresConfirmation: true,
        involvesMoney: true,
        targetSummary: matchedFinancial[1].label,
        classificationReason: 'Discovered application targets a recognized financial or banking service.',
      };
    }
  }

  if ((actionId === 'rename_path' || actionId === 'move_path' || actionId === 'copy_path') && params.overwrite === true) {
    return {
      ...base,
      permissionCategory: 'high_impact',
      settingsGroup: 'sensitive',
      riskLevel: 'high',
      requiresConfirmation: true,
      targetSummary: params.destPath || params.targetPath || params.newName || actionId,
      classificationReason: 'Overwriting an existing file or folder requires explicit user confirmation.',
    };
  }

  if (actionId === 'send_external_message') {
    return {
      ...base,
      permissionCategory: 'high_impact',
      settingsGroup: 'sensitive',
      riskLevel: 'high',
      requiresConfirmation: true,
      targetSummary: `${params.appId} -> ${params.recipient}`,
      classificationReason: 'Sending external messages or emails always requires explicit user confirmation.',
    };
  }

  if (actionId === 'desktop_mouse_action' && (params.controlName || params.automationId)) {
    const popupDecision = classifyDialogOrControl({
      ownerApp: params.processName || params.titleContains || '',
      dialogTitle: params.dialogTitle || '',
      dialogText: params.dialogText || '',
      controlName: params.controlName || params.automationId || '',
      taskAuthorizedForContinuation: Boolean(params.taskAuthorizedForContinuation),
    });
    return {
      ...base,
      permissionCategory: popupDecision.permissionCategory,
      settingsGroup: popupDecision.requiresConfirmation ? 'sensitive' : 'safeActions',
      riskLevel: popupDecision.riskLevel,
      requiresConfirmation: popupDecision.requiresConfirmation,
      targetSummary: `${params.processName || params.titleContains || 'Desktop'} -> ${params.controlName || params.automationId}`,
      classificationReason: popupDecision.reason,
    };
  }

  if (actionId === 'click_ui_control') {
    const popupDecision = classifyDialogOrControl({
      ownerApp: params.processName || params.titleContains || '',
      dialogTitle: params.dialogTitle || '',
      dialogText: params.dialogText || '',
      controlName: params.controlName || params.automationId || '',
      taskAuthorizedForContinuation: Boolean(params.taskAuthorizedForContinuation),
    });
    return {
      ...base,
      permissionCategory: popupDecision.permissionCategory,
      settingsGroup: popupDecision.requiresConfirmation ? 'sensitive' : 'safeActions',
      riskLevel: popupDecision.riskLevel,
      requiresConfirmation: popupDecision.requiresConfirmation,
      targetSummary: `${params.processName || params.titleContains} -> ${params.controlName || params.automationId}`,
      classificationReason: popupDecision.reason,
    };
  }

  if (actionId === 'run_workspace_program') {
    return {
      ...base,
      permissionCategory: 'high_impact',
      settingsGroup: 'sensitive',
      riskLevel: 'high',
      requiresConfirmation: true,
      targetSummary: `${params.runner} in ${params.rootId}/${params.workspaceRelativePath || '.'}`,
      classificationReason: 'Executing workspace programs or build scripts always requires explicit user confirmation.',
    };
  }

  if (actionId === 'delete_path') {
    const targetDisplay = params.targetPath || `${params.rootId}/${params.relativePath}`;
    const methodLabel =
      params.method === 'permanent' ? 'Permanent deletion' : 'Move to Recycle Bin';
    return {
      ...base,
      permissionCategory: 'high_impact',
      settingsGroup: 'sensitive',
      riskLevel: 'high',
      requiresConfirmation: true,
      targetSummary: `${methodLabel}: ${targetDisplay}`,
      classificationReason:
        params.method === 'permanent'
          ? 'Permanent deletion skips the Recycle Bin and cannot normally be restored. Explicit approval is mandatory.'
          : 'Deleting files or folders always requires explicit target-bound confirmation before execution.',
    };
  }

  return base;
}

function validateActionRequest(request) {
  if (!isPlainObject(request)) {
    return { valid: false, error: 'Action request must be a plain object.' };
  }

  const { actionId, params, requestId } = request;
  if (requestId !== undefined && (typeof requestId !== 'string' || requestId.length > 128)) {
    return { valid: false, error: 'Invalid requestId.' };
  }

  if (typeof actionId !== 'string' || !Object.hasOwn(ACTION_CONTRACTS, actionId)) {
    return {
      valid: false,
      error: `Unsupported or unknown action type "${String(actionId)}".`,
    };
  }

  if (!isPlainObject(params)) {
    return { valid: false, error: 'Action "params" must be a plain object.' };
  }

  const validator = VALIDATORS[actionId];
  const validation = validator(params);
  if (!validation.valid) {
    return validation;
  }

  const contract = ACTION_CONTRACTS[actionId];
  const cleanRequest = {
    requestId: requestId || '',
    actionId,
    params: validation.params,
  };
  const classification = classifyActionRisk(cleanRequest);

  return {
    valid: true,
    contract,
    classification,
    request: cleanRequest,
  };
}

module.exports = {
  ACTION_CONTRACTS,
  AUTHORIZED_WORKSPACE_ROOTS,
  AUTH_TARGETS,
  FINANCIAL_APPS,
  PERMISSION_CATEGORIES,
  SUPPORTED_ACTION_IDS,
  classifyActionRisk,
  containsSensitiveSecret,
  createActionResult,
  isPlaceholderUrl,
  redactSensitiveSecrets,
  validateActionRequest,
  validateExplicitWindowsAbsolutePath,
  validateWorkspaceRelativePath,
};
