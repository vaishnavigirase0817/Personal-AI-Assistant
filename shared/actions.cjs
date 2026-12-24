const contracts = require('./actionContracts.json');

const ACTION_CONTRACTS = Object.freeze(contracts.actions);
const AUTHORIZED_WORKSPACE_ROOTS = Object.freeze(contracts.authorizedWorkspaceRoots);
const PERMISSION_CATEGORIES = Object.freeze(contracts.permissionCategories);
const FINANCIAL_APPS = Object.freeze(contracts.financialApps);
const AUTH_TARGETS = Object.freeze(contracts.authTargets);
const SUPPORTED_ACTION_IDS = Object.freeze(Object.keys(ACTION_CONTRACTS));
const ALLOWED_PROTOCOLS = new Set(ACTION_CONTRACTS.open_url.allowedProtocols);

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
  redactSensitiveSecrets,
  validateActionRequest,
  validateWorkspaceRelativePath,
};
