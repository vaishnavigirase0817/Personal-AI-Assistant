import actionContractsData from '../../../../shared/actionContracts.json' with { type: 'json' };
import { extractExplicitFileName, generateCodeSpec } from './codeGenerator.js';
import {
  buildDeletionGoalPlan,
  buildGoalAwarePlan,
  buildGoalMetadata,
  diagnoseCapabilityGap,
  inferRunnerForCodeSpec,
} from './goalEngine.js';

const ACTION_CONTRACTS = actionContractsData.actions;
const FINANCIAL_APPS = actionContractsData.financialApps;
const AUTH_TARGETS = actionContractsData.authTargets;
const WORKSPACE_ROOTS = Object.keys(actionContractsData.authorizedWorkspaceRoots);
const KNOWN_FOLDERS = Object.keys(ACTION_CONTRACTS.open_known_folder.allowedFolders);

const DEFAULT_WORKSPACE_FOLDER = 'PersonalAI-Workspace';

const KNOWN_SITE_URLS = {
  instagram: 'https://www.instagram.com',
  chatgpt: 'https://chatgpt.com',
  youtube: 'https://www.youtube.com',
  github: 'https://github.com',
  google: 'https://www.google.com',
  gmail: 'https://mail.google.com',
};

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

function isPlaceholderUrlClient(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    return (
      PLACEHOLDER_URL_HOSTS.has(host) ||
      host === 'example' ||
      host.endsWith('.example') ||
      host.endsWith('.example.com')
    );
  } catch {
    return false;
  }
}

const APP_KEYWORDS = {
  vscode: ['vs code', 'vscode', 'visual studio code'],
  antigravity: ['antigravity', 'antigravity ide'],
  camera: ['camera', 'windows camera', 'webcam'],
  chrome: ['google chrome', 'chrome'],
  edge: ['microsoft edge', 'edge'],
  notepad: ['notepad'],
  calculator: ['calculator', 'calc'],
  explorer: ['file explorer', 'explorer'],
  paint: ['mspaint', 'paint'],
};

const FINANCIAL_KEYWORDS = {
  phonepe: ['phonepe', 'phone pe'],
  googlepay: ['google pay', 'googlepay', 'gpay', 'g pay'],
  paytm: ['paytm'],
  bhim: ['bhim', 'bhim upi'],
  paypal: ['paypal'],
  zerodha: ['zerodha', 'kite'],
  groww: ['groww'],
  hdfc: ['hdfc'],
  icici: ['icici'],
  sbi: ['sbi'],
  kotak: ['kotak'],
};

const EXTENSION_KEYWORDS = {
  pdf: '.pdf',
  text: '.txt',
  txt: '.txt',
  java: '.java',
  python: '.py',
  javascript: '.js',
  image: '.png',
  png: '.png',
  jpg: '.jpg',
  jpeg: '.jpg',
  zip: '.zip',
  word: '.docx',
  docx: '.docx',
  csv: '.csv',
};

const CLIENT_SECRET_PATTERN =
  /\b(password|passcode|pin|cvv|cvc|otp|one[- ]time[- ]password|secret|api[-_ ]?key)\b\s*[:=]?\s*([^\s,;]{2,})/gi;

export function sanitizeUserMessageForDisplay(text) {
  if (typeof text !== 'string') {
    return '';
  }
  return text.replace(CLIENT_SECRET_PATTERN, (_match, label) => `${label}: [REDACTED_SECRET]`);
}

export function stripWakePhrase(text) {
  if (typeof text !== 'string') {
    return '';
  }
  return text.replace(/^(?:hey\s+)?astrix[\s,:-]+/i, '').trim();
}

function createStep({
  stepId,
  actionId,
  label,
  params,
  dependsOn = [],
  bindFromStep = null,
  summary = '',
  targetDisplay = '',
  involvesMoneyOverride = null,
  involvesAuthOverride = null,
  requiresConfirmationOverride = null,
  categoryOverride = null,
}) {
  const contract = ACTION_CONTRACTS[actionId];
  return {
    stepId,
    requestId: `req-${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${stepId}`,
    actionId: contract.actionId,
    actionType: contract.label,
    label,
    summary: summary || contract.description,
    targetDisplay: targetDisplay || label,
    params,
    dependsOn,
    ...(bindFromStep ? { bindFromStep } : {}),
    riskLevel: requiresConfirmationOverride ? 'high' : contract.riskLevel,
    permissionLevel: contract.permissionLevel,
    permissionCategory: categoryOverride || contract.permissionCategory,
    settingsGroup: contract.settingsGroup,
    involvesMoney:
      involvesMoneyOverride !== null ? involvesMoneyOverride : Boolean(contract.involvesMoney),
    involvesSensitiveAuth:
      involvesAuthOverride !== null
        ? involvesAuthOverride
        : Boolean(contract.involvesSensitiveAuth),
    requiresConfirmation:
      requiresConfirmationOverride !== null
        ? requiresConfirmationOverride
        : Boolean(contract.requiresConfirmation),
    status: 'pending',
    result: null,
  };
}

function detectWorkspaceRoot(text) {
  const lower = text.toLowerCase();
  for (const rootId of WORKSPACE_ROOTS) {
    if (lower.includes(rootId)) {
      return rootId;
    }
  }
  return 'documents';
}

function detectKnownFolder(text) {
  const lower = text.toLowerCase();
  for (const folderId of KNOWN_FOLDERS) {
    if (lower.includes(folderId)) {
      return folderId;
    }
  }
  return null;
}

function detectAppId(text) {
  const lower = text.toLowerCase();
  for (const [appId, keywords] of Object.entries(APP_KEYWORDS)) {
    if (keywords.some((kw) => lower.includes(kw))) {
      return appId;
    }
  }
  return null;
}

function detectFinancialServiceId(text) {
  const lower = text.toLowerCase();
  for (const [serviceId, keywords] of Object.entries(FINANCIAL_KEYWORDS)) {
    if (keywords.some((kw) => lower.includes(kw))) {
      return serviceId;
    }
  }
  return null;
}

function detectAuthTargetId(text) {
  const lower = text.toLowerCase();
  for (const targetId of Object.keys(AUTH_TARGETS)) {
    if (new RegExp(`\\b${targetId}\\b`, 'i').test(lower)) {
      return targetId;
    }
  }
  return null;
}

function extractFolderCreationName(text) {
  const namedAfterFolder = text.match(
    /(?:create|make|new)\s+(?:a\s+)?(?:project\s+)?folder\s+(?:named|called)\s*["']?([A-Za-z0-9 _-]+?)["']?(?=\s+(?:in|inside|on|and|then|$)|$)/i,
  );
  if (namedAfterFolder && namedAfterFolder[1]) {
    return namedAfterFolder[1].trim();
  }

  const namedAfterRoot = text.match(
    /(?:create|make|new)\s+(?:a\s+)?(?:project\s+)?folder\s+(?:in|inside|on)\s+(?:my\s+)?(?:documents|desktop|downloads)\s+(?:named|called)\s*["']?([A-Za-z0-9 _-]+?)["']?(?=\s+(?:and|then|$)|$)/i,
  );
  if (namedAfterRoot && namedAfterRoot[1]) {
    return namedAfterRoot[1].trim();
  }

  const unnamedMatch = text.match(
    /(?:create|make|new)\s+(?:a\s+)?(?:project\s+)?folder\s+(?!in\b|inside\b|on\b)["']?([A-Za-z0-9 _-]+?)["']?(?=\s+(?:in|inside|on|and|then|$)|$)/i,
  );
  if (unnamedMatch && unnamedMatch[1]) {
    return unnamedMatch[1].trim();
  }
  return null;
}

function detectExtensionFilter(text) {
  const lower = text.toLowerCase();
  const explicitExt = lower.match(/\.([a-z0-9]{1,8})\s*files?/i);
  if (explicitExt) {
    return `.${explicitExt[1].toLowerCase()}`;
  }
  for (const [keyword, ext] of Object.entries(EXTENSION_KEYWORDS)) {
    const regex = new RegExp(`\\b${keyword}\\b`, 'i');
    if (regex.test(lower)) {
      return ext;
    }
  }
  return '';
}

function classifyUrlForUiPreview(urlString) {
  const lower = urlString.toLowerCase();
  if (/phonepe|pay\.google|paytm|paypal|razorpay|stripe|zerodha|groww|hdfcbank|icicibank|onlinesbi/.test(lower)) {
    const isPayPath = /\/(pay|payment|checkout|upi|transfer|billing|wallet)/.test(lower);
    return {
      permissionCategory: isPayPath ? 'high_impact' : 'financial',
      requiresConfirmation: true,
      involvesMoney: true,
      involvesSensitiveAuth: false,
    };
  }
  if (/\/(login|signin|sign-in|auth|oauth|sso|account\/security|password)|accounts\.google|login\.microsoftonline/.test(lower)) {
    return {
      permissionCategory: 'authentication',
      requiresConfirmation: true,
      involvesMoney: false,
      involvesSensitiveAuth: true,
    };
  }
  return {
    permissionCategory: 'normal',
    requiresConfirmation: false,
    involvesMoney: false,
    involvesSensitiveAuth: false,
  };
}

function detectUnsupportedIntent(text) {
  const lower = text.toLowerCase();
  const withoutGitBash = lower.replace(/\bgit\s+bash\b/gi, 'gitbash');
  if (/\b(powershell|cmd\.exe|command prompt|terminal command|shell command)\b/.test(withoutGitBash)) {
    return 'Arbitrary PowerShell or shell command execution is blocked by the security policy.';
  }
  if (/\binstall\b|\bmsiexec\b|\bwinget\b|\buac\b|\badministrator privileges?\b/.test(lower)) {
    return 'Software installation and Windows privilege elevation are blocked by security policy.';
  }
  if (/\b(dark mode|light mode|registry|system settings|wifi|bluetooth|firewall|shutdown|restart pc)\b/.test(lower)) {
    return 'Modifying sensitive Windows OS settings, firewall, or registry is not enabled by security policy.';
  }
  if (/[a-zA-Z]:\\windows|system32|\.\.[\\/]/.test(lower)) {
    return 'System directories and path traversal outside authorized user roots (Documents, Desktop, Downloads) are strictly blocked.';
  }
  return null;
}

const MESSAGING_APPS_KEYWORDS = {
  whatsapp: ['whatsapp', 'whats app'],
  telegram: ['telegram'],
  teams: ['microsoft teams', 'ms teams', 'teams'],
  slack: ['slack'],
  gmail: ['gmail'],
  outlook: ['outlook'],
  discord: ['discord'],
};

function detectMessagingAppId(text) {
  const lower = text.toLowerCase();
  for (const [id, kws] of Object.entries(MESSAGING_APPS_KEYWORDS)) {
    if (kws.some((kw) => new RegExp(`\\b${kw.replace(/\s+/g, '\\s+')}\\b`, 'i').test(lower))) {
      return id;
    }
  }
  return null;
}

function buildWindowManagementPlan(text, context) {
  const lower = text.toLowerCase();
  const opMatch = lower.match(
    /\b(minimize|minimise|maximize|maximise|restore|focus|switch\s+to|bring\s+up|close|move|resize)\b/i,
  );
  if (!opMatch || /\b(?:delete|remove|file|folder|tab)\b/i.test(lower)) {
    return null;
  }
  const rawOp = opMatch[1].toLowerCase();
  const operation =
    rawOp === 'minimise'
      ? 'minimize'
      : rawOp === 'maximise'
        ? 'maximize'
        : rawOp === 'switch to' || rawOp === 'bring up'
          ? 'focus'
          : rawOp;

  let appId = detectAppId(text) || detectMessagingAppId(text);
  let targetTitle = '';
  if (!appId) {
    if (/\b(?:it|this\s+window|that\s+window|the\s+app|that\s+app)\b/i.test(lower) && context?.lastApp) {
      appId = detectAppId(context.lastApp) || null;
      if (!appId) targetTitle = context.lastApp;
    } else {
      const afterOp = text.replace(
        /^.*?\b(?:minimize|minimise|maximize|maximise|restore|focus|switch\s+to|bring\s+up|close|move|resize)\s+(?:the\s+)?(?:window\s+(?:for|of)\s+)?/i,
        '',
      );
      const cleanedTarget = afterOp
        .replace(/\b(?:window|app|application|please|to\s+\d+.*)$/i, '')
        .trim();
      if (cleanedTarget && !/^(?:it|this|that)$/i.test(cleanedTarget)) {
        targetTitle = cleanedTarget;
      }
    }
  }

  if (!appId && !targetTitle) {
    return null;
  }

  const params = {
    operation,
    ...(appId ? { appId } : { titleContains: targetTitle }),
  };

  if (operation === 'move') {
    const coordMatch = text.match(/(\d{1,4})\s*,\s*(\d{1,4})/);
    if (!coordMatch) {
      return {
        kind: 'clarification',
        title: 'Window Coordinates Needed',
        summary: 'Please provide target X, Y coordinates (e.g., "Move Notepad to 100, 120").',
        steps: [],
      };
    }
    params.x = Number(coordMatch[1]);
    params.y = Number(coordMatch[2]);
  } else if (operation === 'resize') {
    const sizeMatch = text.match(/(\d{3,4})\s*[x×,]\s*(\d{3,4})/i);
    if (!sizeMatch) {
      return {
        kind: 'clarification',
        title: 'Window Dimensions Needed',
        summary: 'Please provide target Width x Height (e.g., "Resize Notepad to 1000x700").',
        steps: [],
      };
    }
    params.width = Number(sizeMatch[1]);
    params.height = Number(sizeMatch[2]);
  }

  const labelTarget = appId
    ? ACTION_CONTRACTS.open_app.allowedApps[appId]?.label || appId
    : targetTitle;

  return {
    kind: 'plan',
    title: `${operation.charAt(0).toUpperCase() + operation.slice(1)} ${labelTarget}`,
    summary: `Managing "${labelTarget}" window (${operation}) and verifying updated state.`,
    goalAnalysis: buildGoalMetadata({
      originalInstruction: text,
      goalSummary: `${operation} ${labelTarget} window and verify state.`,
      requiredCapabilities: ['application_control'],
      executionMode: 'single_action',
      targetApp: labelTarget,
    }),
    steps: [
      createStep({
        stepId: 'step-1',
        actionId: 'manage_window',
        label: `${operation.charAt(0).toUpperCase() + operation.slice(1)} ${labelTarget} window`,
        params,
        targetDisplay: labelTarget,
      }),
    ],
  };
}

function buildMessagingWorkflowPlan(text) {
  const lower = text.toLowerCase();
  const hasMessageIntent =
    /\b(?:prepare|draft|compose|write|send)\s+(?:a\s+|an\s+|this\s+)?(?:message|text|dm|email|mail)\b/i.test(
      lower,
    ) || /\b(?:message|text|dm)\s+[A-Za-z0-9._@-]+\s+(?:on|via|using|saying)\b/i.test(lower);
  if (!hasMessageIntent) {
    return null;
  }

  const detectedApp = detectMessagingAppId(text);
  const emailMention = /\b(?:email|mail|gmail|outlook)\b/i.test(lower);
  const appId = detectedApp || (emailMention ? 'gmail' : 'whatsapp');
  const wantsSend =
    /\bsend\b/i.test(lower) &&
    !/\b(?:prepare|draft|do\s+not\s+send|don't\s+send|only\s+prepare)\b/i.test(lower);

  const recipientMatch =
    text.match(/\bto\s+["']?([A-Za-z0-9_.@+-]{2,60})["']?(?=\s+(?:on|via|using|saying|about|with|that|$))/i) ||
    text.match(/\b(?:message|text|dm)\s+["']?([A-Za-z0-9_.@+-]{2,60})["']?(?=\s+(?:on|via|using|saying|with|$))/i);
  const recipient = recipientMatch?.[1]?.trim() || '';

  if (!recipient) {
    return {
      kind: 'clarification',
      title: 'Recipient Needed for Message',
      summary: `Please specify who you want to message on ${appId} (e.g., "Open WhatsApp and prepare a message to Keshav saying I am on my way").`,
      steps: [],
    };
  }

  const msgContentMatch =
    text.match(/\b(?:saying|message\s+is|text\s+is|body)\s*[:,-]?\s*["']?(.+?)["']?$/i) ||
    text.match(/\babout\s+["']?(.+?)["']?$/i);
  const messageText = msgContentMatch?.[1]?.trim() || '';
  if (wantsSend && !messageText) {
    return {
      kind: 'clarification',
      title: 'Message Content Needed Before Sending',
      summary: `Please specify the message you want to prepare for ${recipient} via ${appId}.`,
      steps: [],
    };
  }

  const steps = [
    createStep({
      stepId: 'step-1',
      actionId: 'prepare_message',
      label: `Open ${appId} & prepare draft for ${recipient}`,
      params: {
        appId,
        recipient,
        ...(messageText ? { messageText } : {}),
      },
      targetDisplay: `${appId} -> ${recipient}`,
      summary: `Open ${appId} and stage message draft for ${recipient} without sending.`,
    }),
  ];

  if (wantsSend) {
    steps.push(
      createStep({
        stepId: 'step-2',
        actionId: 'send_external_message',
        label: `Send message to ${recipient} via ${appId}`,
        params: {
          appId,
          recipient,
          messageText,
        },
        dependsOn: ['step-1'],
        targetDisplay: `${appId} -> ${recipient}: "${messageText.slice(0, 60)}"`,
        summary: `Explicit approval required before sending message to ${recipient} via ${appId}.`,
      }),
    );
  }

  return {
    kind: 'plan',
    title: wantsSend ? `Message ${recipient} (${appId})` : `Prepare Message (${appId})`,
    summary: wantsSend
      ? `Prepared draft for ${recipient} in ${appId}; explicit confirmation required before sending.`
      : `Opening ${appId} and staging a message draft for ${recipient} without sending.`,
    goalAnalysis: buildGoalMetadata({
      originalInstruction: text,
      goalSummary: `Open ${appId}, stage draft for ${recipient}${wantsSend ? ', and request confirmation to send' : ''}.`,
      requiredCapabilities: ['external_messaging'],
      executionMode: wantsSend ? 'multi_step_workflow' : 'single_action',
      targetApp: appId,
    }),
    steps,
  };
}

function buildInputControlPlan(text, context) {
  const lower = text.toLowerCase();

  // Keyboard type or shortcut
  const pressMatch = text.match(/\bpress\s+(?:keys?\s+|shortcut\s+)?["']?([A-Za-z0-9_+ -]{2,32})["']?$/i);
  if (pressMatch?.[1]) {
    const keys = pressMatch[1].trim().replace(/\s+/g, '+');
    const targetApp = detectAppId(text);
    const procFilter = targetApp ? { processName: targetApp === 'vscode' ? 'Code' : targetApp } : context?.lastApp ? { titleContains: context.lastApp } : {};
    return {
      kind: 'plan',
      title: `Press ${keys.toUpperCase()}`,
      summary: `Sending keyboard shortcut ${keys.toUpperCase()} to active window.`,
      steps: [
        createStep({
          stepId: 'step-1',
          actionId: 'desktop_keyboard_action',
          label: `Press ${keys.toUpperCase()}`,
          params: { mode: 'press_keys', keys: keys.toUpperCase(), ...procFilter },
          targetDisplay: keys.toUpperCase(),
        }),
      ],
    };
  }

  const typeMatch = text.match(
    /^type\s+["']?(.+?)["']?(?:\s+(?:into|in)\s+([A-Za-z0-9 _.-]+))?$/i,
  );
  if (typeMatch?.[1]) {
    const targetName = typeMatch[2]?.trim() || '';
    const appId = targetName ? detectAppId(targetName) : detectAppId(context?.lastApp || '');
    const filter = appId
      ? { processName: appId === 'vscode' ? 'Code' : appId }
      : targetName
        ? { titleContains: targetName }
        : {};
    return {
      kind: 'plan',
      title: 'Type Text',
      summary: 'Typing text into focused desktop control.',
      steps: [
        createStep({
          stepId: 'step-1',
          actionId: 'desktop_keyboard_action',
          label: `Type into ${targetName || context?.lastApp || 'focused window'}`,
          params: { mode: 'type_text', text: typeMatch[1].trim(), ...filter },
          targetDisplay: targetName || 'Focused Window',
        }),
      ],
    };
  }

  // Mouse click / double-click / right-click / scroll
  const scrollMatch = lower.match(/\bscroll\s+(up|down)\b/i);
  if (scrollMatch) {
    const delta = scrollMatch[1] === 'up' ? 360 : -360;
    const appId = detectAppId(text);
    const filter = appId
      ? { processName: appId === 'vscode' ? 'Code' : appId }
      : context?.lastApp
        ? { titleContains: context.lastApp }
        : {};
    return {
      kind: 'plan',
      title: `Scroll ${scrollMatch[1]}`,
      summary: `Scrolling ${scrollMatch[1]} inside active window.`,
      steps: [
        createStep({
          stepId: 'step-1',
          actionId: 'desktop_mouse_action',
          label: `Scroll ${scrollMatch[1]}`,
          params: { action: 'scroll', scrollDelta: delta, ...filter },
          targetDisplay: appId || context?.lastApp || 'Active Window',
        }),
      ],
    };
  }

  const clickMatch = text.match(
    /\b(double[- ]?click|right[- ]?click|click)\s+(?:on\s+)?(?:the\s+)?["']?([A-Za-z0-9 _.-]{2,60}?)["']?(?:\s+(?:button|control|link))?(?:\s+in\s+([A-Za-z0-9 _.-]+))?$/i,
  );
  if (clickMatch?.[2]) {
    const rawVerb = clickMatch[1].toLowerCase().replace(/[\s-]+/g, '_');
    const action = rawVerb === 'double_click' || rawVerb === 'right_click' ? rawVerb : 'click';
    const controlName = clickMatch[2].trim();
    const targetAppName = clickMatch[3]?.trim() || context?.lastApp || '';
    const appId = targetAppName ? detectAppId(targetAppName) : null;
    const filter = appId
      ? { processName: appId === 'vscode' ? 'Code' : appId }
      : targetAppName
        ? { titleContains: targetAppName }
        : {};
    return {
      kind: 'plan',
      title: `${action}: ${controlName}`,
      summary: `Locating accessible control "${controlName}" and executing ${action}.`,
      steps: [
        createStep({
          stepId: 'step-1',
          actionId: 'desktop_mouse_action',
          label: `${action} "${controlName}"`,
          params: { action, controlName, ...filter },
          targetDisplay: controlName,
        }),
      ],
    };
  }

  return null;
}

function buildGeneralFileWorkflowPlan(text, context) {
  const lower = text.toLowerCase();

  // 1. Find + Rename / Rename path
  const findAndRenameMatch = text.match(
    /\b(?:find|search(?:\s+for)?|locate)\s+(?:the\s+)?(?:file|folder)?\s*["']?([A-Za-z0-9_.* -]+?)["']?(?:\s+(?:in|on)\s+(documents|desktop|downloads))?\s+and\s+rename\s+(?:it|that|this)?\s*(?:to|as)\s+["']?([A-Za-z0-9_.-]+)["']?/i,
  );
  const directRenameMatch = text.match(
    /\brename\s+(?:the\s+)?(?:file|folder)?\s*["']?([A-Za-z0-9_./\\ -]+?)["']?(?:\s+(?:in|on)\s+(documents|desktop|downloads))?\s+(?:to|as)\s+["']?([A-Za-z0-9_.-]+)["']?/i,
  );
  if (findAndRenameMatch || directRenameMatch) {
    const queryRaw = (findAndRenameMatch?.[1] || directRenameMatch?.[1] || '').trim();
    const rootHint = (findAndRenameMatch?.[2] || directRenameMatch?.[2] || '').toLowerCase();
    const newName = (findAndRenameMatch?.[3] || directRenameMatch?.[3] || '').trim();
    const resolvedQuery = /^(?:it|that|this)$/i.test(queryRaw) && context?.lastFile
      ? context.lastFile.split('/').pop()
      : queryRaw;

    return {
      kind: 'plan',
      title: `Find & Rename to ${newName}`,
      summary: `Searching for "${resolvedQuery}" and renaming it to "${newName}" with disk verification.`,
      goalAnalysis: buildGoalMetadata({
        originalInstruction: text,
        goalSummary: `Locate "${resolvedQuery}", rename to "${newName}", and verify on disk.`,
        requiredCapabilities: ['file_management'],
        executionMode: 'multi_step_workflow',
      }),
      steps: [
        createStep({
          stepId: 'step-1',
          actionId: 'search_files',
          label: `Search for "${resolvedQuery}"`,
          params: {
            query: resolvedQuery,
            ...(rootHint ? { rootId: rootHint } : {}),
            maxResults: 10,
          },
          targetDisplay: resolvedQuery,
        }),
        createStep({
          stepId: 'step-2',
          actionId: 'rename_path',
          label: `Rename to "${newName}"`,
          params: {
            rootId: rootHint || 'documents',
            relativePath: resolvedQuery,
            newName,
            overwrite: false,
          },
          dependsOn: ['step-1'],
          bindFromStep: { sourceStepId: 'step-1', kind: 'search_files_target' },
          targetDisplay: newName,
        }),
      ],
    };
  }

  // 2. Find + Move / Move file/folder
  const findAndMoveMatch = text.match(
    /\b(?:find|search(?:\s+for)?|locate)\s+(?:my\s+|the\s+)?(?:file|folder)?\s*["']?([A-Za-z0-9_.* -]+?)["']?(?:\s+(?:in|on|from)\s+(documents|desktop|downloads))?\s+and\s+move\s+(?:it|that|this)?\s*to\s+(?:my\s+)?(documents|desktop|downloads)(?:[\\/]([A-Za-z0-9 _.-]+))?/i,
  );
  const directMoveMatch = text.match(
    /\bmove\s+(?:the\s+)?(?:file|folder)?\s*["']?([A-Za-z0-9_./\\ -]+?)["']?(?:\s+(?:from|in|on)\s+(documents|desktop|downloads))?\s+to\s+(?:my\s+)?(documents|desktop|downloads)(?:[\\/]([A-Za-z0-9 _.-]+))?/i,
  );
  if (findAndMoveMatch || directMoveMatch) {
    const rawTarget = (findAndMoveMatch?.[1] || directMoveMatch?.[1] || '').trim();
    const srcRoot = (findAndMoveMatch?.[2] || directMoveMatch?.[2] || '').toLowerCase();
    const destRoot = (findAndMoveMatch?.[3] || directMoveMatch?.[3] || 'documents').toLowerCase();
    const destSub = (findAndMoveMatch?.[4] || directMoveMatch?.[4] || '').trim();
    const ext = detectExtensionFilter(rawTarget);
    const query = ext && /^(?:my\s+)?pdf|word|text|image/i.test(rawTarget) ? '' : rawTarget;

    return {
      kind: 'plan',
      title: `Find & Move to ${destRoot}`,
      summary: `Locating "${rawTarget}" and moving it to ${destRoot}.`,
      goalAnalysis: buildGoalMetadata({
        originalInstruction: text,
        goalSummary: `Search for "${rawTarget}" and move it to ${destRoot}.`,
        requiredCapabilities: ['file_management'],
        executionMode: 'multi_step_workflow',
      }),
      steps: [
        createStep({
          stepId: 'step-1',
          actionId: 'search_files',
          label: ext && !query ? `Find ${ext} files` : `Search for "${rawTarget}"`,
          params: {
            ...(query ? { query } : {}),
            ...(ext && !query ? { extension: ext } : {}),
            ...(srcRoot ? { rootId: srcRoot } : {}),
            maxResults: 10,
          },
          targetDisplay: rawTarget,
        }),
        createStep({
          stepId: 'step-2',
          actionId: 'move_path',
          label: `Move to ${destRoot}${destSub ? `/${destSub}` : ''}`,
          params: {
            sourceRootId: srcRoot || 'downloads',
            sourceRelativePath: rawTarget,
            destRootId: destRoot,
            destRelativePath: destSub || rawTarget.split(/[\\/]/).pop() || 'moved-item',
            overwrite: false,
          },
          dependsOn: ['step-1'],
          bindFromStep: { sourceStepId: 'step-1', kind: 'search_files_target' },
          targetDisplay: `${destRoot}${destSub ? `/${destSub}` : ''}`,
        }),
      ],
    };
  }

  // 3. Copy file/folder
  const copyMatch = text.match(
    /\bcopy\s+(?:the\s+)?(?:file|folder)?\s*["']?([A-Za-z0-9_./\\ -]+?)["']?(?:\s+(?:from|in|on)\s+(documents|desktop|downloads))?\s+to\s+(?:my\s+)?(documents|desktop|downloads)(?:[\\/]([A-Za-z0-9 _.-]+))?/i,
  );
  if (copyMatch) {
    const rawTarget = copyMatch[1].trim();
    const srcRoot = (copyMatch[2] || '').toLowerCase();
    const destRoot = copyMatch[3].toLowerCase();
    const destSub = (copyMatch[4] || '').trim();
    return {
      kind: 'plan',
      title: `Copy to ${destRoot}`,
      summary: `Locating "${rawTarget}" and copying it to ${destRoot}.`,
      steps: [
        createStep({
          stepId: 'step-1',
          actionId: 'search_files',
          label: `Locate "${rawTarget}"`,
          params: {
            query: rawTarget,
            ...(srcRoot ? { rootId: srcRoot } : {}),
            maxResults: 10,
          },
          targetDisplay: rawTarget,
        }),
        createStep({
          stepId: 'step-2',
          actionId: 'copy_path',
          label: `Copy to ${destRoot}`,
          params: {
            sourceRootId: srcRoot || 'documents',
            sourceRelativePath: rawTarget,
            destRootId: destRoot,
            destRelativePath: destSub || rawTarget.split(/[\\/]/).pop(),
            overwrite: false,
          },
          dependsOn: ['step-1'],
          bindFromStep: { sourceStepId: 'step-1', kind: 'search_files_target' },
          targetDisplay: destRoot,
        }),
      ],
    };
  }

  // 4. General Search Files ("Find my PDF", "Search for invoice in Downloads")
  const searchFilesMatch = text.match(
    /\b(?:find|locate|search(?:\s+for)?)\s+(?:my\s+|all\s+|the\s+)?(?:files?|folders?)?\s*["']?([A-Za-z0-9_.* -]+?)["']?(?:\s+(?:in|inside|on)\s+(?:my\s+)?(documents|desktop|downloads))?$/i,
  );
  if (
    searchFilesMatch?.[1] &&
    !/\b(?:information|about|online|google|chrome|edge|web|internet)\b/i.test(lower) &&
    (/\b(?:file|folder|pdf|docx|txt|java|py|js|png|jpg)\b/i.test(lower) ||
      /\.[a-z0-9]{1,6}\b/i.test(lower) ||
      Boolean(detectKnownFolder(text)))
  ) {
    const rawQ = searchFilesMatch[1].trim();
    const rootHint = searchFilesMatch[2]?.toLowerCase() || '';
    const ext = detectExtensionFilter(rawQ);
    const cleanQuery = ext && /^(?:my\s+)?(?:pdfs?|files?|documents?|images?)$/i.test(rawQ) ? '' : rawQ;
    return {
      kind: 'plan',
      title: `Search Files: ${rawQ}`,
      summary: `Searching ${rootHint || 'Desktop, Documents, and Downloads'} for "${rawQ}".`,
      steps: [
        createStep({
          stepId: 'step-1',
          actionId: 'search_files',
          label: `Search for "${rawQ}"`,
          params: {
            ...(cleanQuery ? { query: cleanQuery } : {}),
            ...(ext ? { extension: ext } : {}),
            ...(rootHint ? { rootId: rootHint } : {}),
            maxResults: 20,
          },
          targetDisplay: `${rootHint || 'All folders'}: ${rawQ}`,
        }),
      ],
    };
  }

  // 5. Open a specific file ("Open notes.txt", "Open report.pdf in Downloads")
  const openFileMatch = text.match(
    /\bopen\s+(?:the\s+)?(?:file\s+)?["']?([A-Za-z0-9_./\\ -]+\.[A-Za-z0-9]{1,8})["']?(?:\s+(?:in|from)\s+(?:my\s+)?(documents|desktop|downloads))?$/i,
  );
  if (openFileMatch?.[1] && !/\bhttps?:|\.(?:com|org|net|io|dev)\b/i.test(openFileMatch[1])) {
    const rawFile = openFileMatch[1].trim();
    const rootHint = openFileMatch[2]?.toLowerCase() || '';
    return {
      kind: 'plan',
      title: `Open ${rawFile}`,
      summary: `Searching for "${rawFile}" and opening it safely.`,
      steps: [
        createStep({
          stepId: 'step-1',
          actionId: 'search_files',
          label: `Find "${rawFile}"`,
          params: {
            query: rawFile,
            targetType: 'file',
            ...(rootHint ? { rootId: rootHint } : {}),
            maxResults: 5,
          },
          targetDisplay: rawFile,
        }),
        createStep({
          stepId: 'step-2',
          actionId: 'open_file',
          label: `Open "${rawFile}"`,
          params: {
            rootId: rootHint || 'documents',
            relativePath: rawFile,
          },
          dependsOn: ['step-1'],
          bindFromStep: { sourceStepId: 'step-1', kind: 'search_files_target', expectedType: 'file' },
          targetDisplay: rawFile,
        }),
      ],
    };
  }

  return null;
}

function buildDynamicAppLaunchPlan(text) {
  const match = text.match(
    /^(?:open|launch|start|run)\s+(?:the\s+)?["']?([A-Za-z0-9 ._+&-]{2,60}?)["']?(?:\s+(?:app|application))?(?:\s+from\s+(?:my\s+)?(desktop|start\s*menu))?$/i,
  );
  if (!match?.[1]) {
    return null;
  }
  const query = match[1].trim();
  const sourceRaw = (match[2] || '').toLowerCase();
  if (
    /^(?:(?:my|the)\s+)?(?:desktop|documents|downloads|pictures|music|videos|it|this|that|folder|file|browser|website|url|link|project)(?:\s+folder)?$/i.test(
      query,
    )
  ) {
    return null;
  }
  const source = sourceRaw.includes('desktop')
    ? 'desktop'
    : sourceRaw.includes('start')
      ? 'start_menu'
      : 'all';

  return {
    kind: 'plan',
    title: `Open ${query}`,
    summary: `Discovering "${query}" (${source === 'all' ? 'Desktop, Start Menu & Windows apps' : source}) and launching with window verification.`,
    goalAnalysis: buildGoalMetadata({
      originalInstruction: text,
      goalSummary: `Discover "${query}" on Windows and verify its window opens.`,
      requiredCapabilities: ['application_control'],
      executionMode: 'multi_step_workflow',
      targetApp: query,
    }),
    steps: [
      createStep({
        stepId: 'step-1',
        actionId: 'discover_applications',
        label: `Discover "${query}"`,
        params: { query, source, maxResults: 5 },
        targetDisplay: query,
      }),
      createStep({
        stepId: 'step-2',
        actionId: 'launch_application',
        label: `Launch ${query}`,
        params: { appQuery: query, source },
        dependsOn: ['step-1'],
        bindFromStep: { sourceStepId: 'step-1', kind: 'discovered_app' },
        targetDisplay: query,
      }),
    ],
  };
}

function buildSingleExecutionPlan(rawInput, context = null) {
  const sanitized = sanitizeUserMessageForDisplay(rawInput).trim();
  const strippedWake = stripWakePhrase(sanitized) || sanitized;
  const text = strippedWake.replace(/[.!?]+$/, '').trim();
  if (!text) {
    return null;
  }
  const lower = text.toLowerCase();

  const unsupportedReason = detectUnsupportedIntent(text);
  if (unsupportedReason) {
    return {
      kind: 'blocked',
      summary: unsupportedReason,
      goalAnalysis: buildGoalMetadata({
        originalInstruction: text,
        goalSummary: unsupportedReason,
        executionMode: 'unsupported_capability',
      }),
      steps: [],
    };
  }

  // Goal-based planner for Antigravity control, UI inspection, popup governance, monitoring, and project diagnostics
  const goalPlan = buildGoalAwarePlan(text, {
    createStep,
    detectWorkspaceRoot,
    detectAppId,
    contracts: ACTION_CONTRACTS,
    context,
  });
  if (goalPlan) {
    return goalPlan;
  }

  // Messaging / external communication drafts & confirmed sending
  const messagingPlan = buildMessagingWorkflowPlan(text);
  if (messagingPlan) {
    return messagingPlan;
  }

  // Window management (minimize, maximize, restore, focus, move, resize, close)
  const windowPlan = buildWindowManagementPlan(text, context);
  if (windowPlan) {
    return windowPlan;
  }

  // Controlled mouse & keyboard desktop interaction
  const inputPlan = buildInputControlPlan(text, context);
  if (inputPlan) {
    return inputPlan;
  }

  // Category D / B: Payment / money transfer requests (never invent missing payment details)
  const lowerWithoutAppPayName = lower.replace(/\b(?:google|g)\s+pay\b/g, ' ');
  const paymentKeyword = /\b(pay|send\s+money|transfer|make\s+(?:a\s+)?payment|purchase|buy)\b/i.test(
    lowerWithoutAppPayName,
  );
  const financialServiceId = detectFinancialServiceId(text);
  if (paymentKeyword) {
    const amountMatch = text.match(
      /(?:(?:rs\.?|inr|usd|\$|₹)\s*([0-9]+(?:\.[0-9]{1,2})?)|(?:^|\s)([0-9]+(?:\.[0-9]{1,2})?)(?=\s*(?:rs\.?|inr|usd|rupees?|dollars?)\b|\s|$|[.,]))/i,
    );
    const parsedAmount = amountMatch ? Number(amountMatch[1] || amountMatch[2]) : null;
    const recipientMatch = text.match(
      /\bto\s+([A-Za-z][A-Za-z0-9 ._-]{0,40}?)(?=\s+(?:via|using|on|through|for)\b|$)/i,
    );
    const recipient = recipientMatch ? recipientMatch[1].trim() : '';
    const currency = /\$|usd/i.test(text) ? 'USD' : 'INR';

    const missingPaymentFields = [];
    if (!financialServiceId) {
      missingPaymentFields.push('payment app (e.g., PhonePe, Google Pay, Paytm, BHIM, or PayPal)');
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      missingPaymentFields.push('exact amount');
    }
    if (!recipient) {
      missingPaymentFields.push('recipient');
    }

    if (missingPaymentFields.length > 0) {
      return {
        kind: 'clarification',
        title: 'Payment Clarification Needed',
        summary: `Please clarify the ${missingPaymentFields.join(', ')} before preparing a payment action. Separate explicit confirmation will still be required, and you must never enter PINs, CVVs, or OTPs in chat.`,
        steps: [],
      };
    }

    const serviceId = financialServiceId;
    const serviceMeta = FINANCIAL_APPS[serviceId];
    const amount = parsedAmount;

    const steps = [];
    const wantsOpenAppFirst = /\bopen\b/i.test(lower);
    if (wantsOpenAppFirst) {
      steps.push(
        createStep({
          stepId: 'step-1',
          actionId: 'open_financial_app',
          label: `Open ${serviceMeta.label}`,
          params: { serviceId },
          targetDisplay: `${serviceMeta.label} (${serviceMeta.url})`,
          summary: `Open ${serviceMeta.label} financial application`,
        }),
      );
    }

    const payStepId = `step-${steps.length + 1}`;
    steps.push(
      createStep({
        stepId: payStepId,
        actionId: 'initiate_payment',
        label: `Confirm payment of ${currency} ${amount} to ${recipient}`,
        params: {
          serviceId,
          recipient,
          amount,
          currency,
        },
        dependsOn: wantsOpenAppFirst ? ['step-1'] : [],
        targetDisplay: `${serviceMeta.label} — ${currency} ${amount} to ${recipient}`,
        summary: `Prepare ${currency} ${amount} payment to ${recipient} via ${serviceMeta.label}. You will enter PIN/OTP directly inside ${serviceMeta.label}.`,
      }),
    );

    return {
      kind: 'plan',
      title: `Financial Payment (${serviceMeta.label})`,
      summary:
        'Financial and payment actions always require explicit per-step confirmation. Passwords, PINs, and OTPs are never collected by the assistant.',
      steps,
    };
  }

  // Category B: Opening a recognized financial application (never guess an unspecified financial app)
  if (financialServiceId || /\b(upi|banking\s+app|bank\s+app|financial\s+app)\b/i.test(lower)) {
    if (!financialServiceId) {
      const supportedApps = Object.values(FINANCIAL_APPS)
        .map((item) => item.label)
        .join(', ');
      return {
        kind: 'clarification',
        title: 'Financial App Clarification Needed',
        summary: `Please specify which financial application you want to open (${supportedApps}). Opening any financial app requires explicit confirmation.`,
        steps: [],
      };
    }

    const serviceId = financialServiceId;
    const serviceMeta = FINANCIAL_APPS[serviceId];
    return {
      kind: 'plan',
      title: `Open ${serviceMeta.label}`,
      summary: `Opening ${serviceMeta.label} involves a financial application and requires your explicit confirmation.`,
      steps: [
        createStep({
          stepId: 'step-1',
          actionId: 'open_financial_app',
          label: `Open ${serviceMeta.label}`,
          params: { serviceId },
          targetDisplay: `${serviceMeta.label} (${serviceMeta.url})`,
          summary: `Open ${serviceMeta.label} (${serviceMeta.kind.toUpperCase()} / Financial service)`,
        }),
      ],
    };
  }

  // Category C: Authentication, login, or account security actions (never guess an unspecified account)
  const authKeyword =
    /\b(log\s*in|login|sign\s*in|signin|authenticate|authentication|account\s+security|2fa|two[- ]factor|change\s+password)\b/i.test(
      lower,
    );
  if (authKeyword) {
    const targetId = detectAuthTargetId(text);
    const explicitUrlMatch = text.match(/https?:\/\/[^\s]+/i);
    const authIntent = /\b(security|password|2fa|two[- ]factor)\b/i.test(lower)
      ? 'security_settings'
      : 'sign_in';

    let params;
    let targetDisplay;
    if (targetId) {
      const targetMeta = AUTH_TARGETS[targetId];
      params = {
        targetId,
        authIntent,
        targetUrl: authIntent === 'security_settings' ? targetMeta.securityUrl : targetMeta.loginUrl,
      };
      targetDisplay = `${targetMeta.label} (${params.targetUrl})`;
    } else if (explicitUrlMatch) {
      params = {
        targetId: 'custom',
        authIntent,
        targetUrl: explicitUrlMatch[0],
      };
      targetDisplay = explicitUrlMatch[0];
    } else {
      const supportedTargets = Object.values(AUTH_TARGETS)
        .map((item) => item.label)
        .join(', ');
      return {
        kind: 'clarification',
        title: 'Account Target Clarification Needed',
        summary: `Please specify which account or HTTPS website you want to ${
          authIntent === 'security_settings' ? 'review security settings for' : 'sign in to'
        } (${supportedTargets}, or an https:// URL). Confirmation will be required, and you should never enter passwords, PINs, or OTPs into chat.`,
        steps: [],
      };
    }

    return {
      kind: 'plan',
      title: `Authentication (${targetDisplay.split(' ')[0]})`,
      summary:
        'Authentication actions require explicit confirmation. Never type passwords, PINs, or OTPs into assistant chat; enter them directly in the trusted app.',
      steps: [
        createStep({
          stepId: 'step-1',
          actionId: 'auth_action',
          label:
            authIntent === 'security_settings'
              ? `Open account security settings (${targetId || 'account'})`
              : `Start trusted sign-in workflow (${targetId || 'account'})`,
          params,
          targetDisplay,
          summary: `Open trusted authentication portal (${params.targetUrl}) so you can sign in directly`,
        }),
      ],
    };
  }

  // Category D: Safe folder & file deletion (inspect -> target-bound confirmation -> Recycle Bin / confirmed permanent)
  const deletionPlan = buildDeletionGoalPlan(text, {
    createStep,
    detectWorkspaceRoot,
  });
  if (deletionPlan) {
    return deletionPlan;
  }

  // Category D fallback: Legacy relative file deletion
  const deleteMatch = text.match(
    /(?:delete|remove)\s+(?:the\s+)?(?:file\s+)?["']?([A-Za-z0-9_./\\ -]+\.[A-Za-z0-9]{1,8})["']?(?:\s+(?:from|in)\s+(documents|desktop|downloads))?/i,
  );
  if (deleteMatch) {
    const rawRelPath = deleteMatch[1].trim().replace(/\\/g, '/');
    const rootId = (deleteMatch[2] || detectWorkspaceRoot(text)).toLowerCase();
    const relativePath = rawRelPath.includes('/')
      ? rawRelPath
      : `${DEFAULT_WORKSPACE_FOLDER}/${rawRelPath}`;

    return {
      kind: 'plan',
      title: `Delete ${rawRelPath}`,
      summary: `Prepared a high-impact file deletion step inside ${rootId}. Explicit approval is required before deleting.`,
      steps: [
        createStep({
          stepId: 'step-1',
          actionId: 'delete_file',
          label: `Delete ${relativePath}`,
          params: { rootId, relativePath },
          targetDisplay: `${rootId}/${relativePath}`,
          summary: `Permanently delete ${relativePath} from ${rootId}`,
        }),
      ],
    };
  }

  // Category A: Read file inside authorized workspace
  const readMatch = text.match(
    /(?:read|show|inspect|view)\s+(?:the\s+)?(?:file\s+)?["']?([A-Za-z0-9_./\\ -]+\.[A-Za-z0-9]{1,8})["']?(?:\s+(?:from|in)\s+(documents|desktop|downloads))?/i,
  );
  if (readMatch && !/\bopen\s+(?:my\s+)?(?:downloads|documents|desktop)\b/i.test(text)) {
    const rawRelPath = readMatch[1].trim().replace(/\\/g, '/');
    const rootId = (readMatch[2] || detectWorkspaceRoot(text)).toLowerCase();
    const relativePath = rawRelPath.includes('/')
      ? rawRelPath
      : `${DEFAULT_WORKSPACE_FOLDER}/${rawRelPath}`;

    return {
      kind: 'plan',
      title: `Read ${rawRelPath}`,
      summary: `Reading ${relativePath} from authorized ${rootId} workspace.`,
      steps: [
        createStep({
          stepId: 'step-1',
          actionId: 'read_file',
          label: `Read ${relativePath}`,
          params: { rootId, relativePath },
          targetDisplay: `${rootId}/${relativePath}`,
          summary: `Read file contents from ${rootId}/${relativePath}`,
        }),
      ],
    };
  }

  // Category A: General File Search, Rename, Move, Copy, Open
  const fileWorkflowPlan = buildGeneralFileWorkflowPlan(text, context);
  if (fileWorkflowPlan) {
    return fileWorkflowPlan;
  }

  // Category A: Multi-step workspace / coding / VS Code workflow
  const explicitFileName = extractExplicitFileName(text);
  const folderNameToCreate = extractFolderCreationName(text);
  const wantsVscode = APP_KEYWORDS.vscode.some((kw) => lower.includes(kw));
  const wantsCodeOrFile =
    Boolean(explicitFileName) ||
    Boolean(folderNameToCreate) ||
    /\b(write|create|generate|make)\b.*\b(program|code|script|file|class|function|folder)\b/i.test(
      lower,
    );

  if (wantsCodeOrFile) {
    const rootId = detectWorkspaceRoot(text);
    const targetFolder = folderNameToCreate || DEFAULT_WORKSPACE_FOLDER;
    const steps = [];
    let stepIndex = 1;

    const folderStepId = `step-${stepIndex}`;
    stepIndex += 1;
    steps.push(
      createStep({
        stepId: folderStepId,
        actionId: 'create_folder',
        label: `Ensure workspace folder "${targetFolder}"`,
        params: { rootId, relativePath: targetFolder },
        targetDisplay: `${rootId}/${targetFolder}`,
        summary: `Create or verify ${rootId}/${targetFolder}`,
      }),
    );

    const onlyFolderRequested =
      Boolean(folderNameToCreate) &&
      !explicitFileName &&
      !/\b(program|code|script|file|hello)\b/i.test(
        lower.replace(/create\s+(?:a\s+)?folder[^,]*/i, ''),
      );

    let fileStepId = null;
    let verifyStepId = null;
    let fileRelativePath = null;
    let codeSpec = null;

    if (!onlyFolderRequested) {
      codeSpec = generateCodeSpec(text, explicitFileName);
      fileRelativePath = `${targetFolder}/${codeSpec.fileName}`;

      fileStepId = `step-${stepIndex}`;
      stepIndex += 1;
      steps.push(
        createStep({
          stepId: fileStepId,
          actionId: 'write_file',
          label: `Create and write ${codeSpec.fileName}`,
          params: {
            rootId,
            relativePath: fileRelativePath,
            content: codeSpec.content,
            overwrite: false,
          },
          dependsOn: [folderStepId],
          targetDisplay: `${rootId}/${fileRelativePath}`,
          summary: `Write generated ${codeSpec.language} code to ${rootId}/${fileRelativePath}`,
        }),
      );

      verifyStepId = `step-${stepIndex}`;
      stepIndex += 1;
      steps.push(
        createStep({
          stepId: verifyStepId,
          actionId: 'verify_file',
          label: `Verify ${codeSpec.fileName} is saved`,
          params: {
            rootId,
            relativePath: fileRelativePath,
            expectedSnippet: codeSpec.expectedSnippet,
          },
          dependsOn: [fileStepId],
          targetDisplay: `${rootId}/${fileRelativePath}`,
          summary: `Confirm ${codeSpec.fileName} exists on disk and contains valid code`,
        }),
      );
    }

    if (wantsVscode) {
      const vscodeStepId = `step-${stepIndex}`;
      stepIndex += 1;
      steps.push(
        createStep({
          stepId: vscodeStepId,
          actionId: 'open_in_vscode',
          label: fileRelativePath
            ? `Open workspace & ${codeSpec.fileName} in VS Code`
            : `Open "${targetFolder}" in VS Code`,
          params: fileRelativePath
            ? {
                rootId,
                workspaceRelativePath: targetFolder,
                fileRelativePath,
              }
            : {
                rootId,
                workspaceRelativePath: targetFolder,
              },
          dependsOn: verifyStepId ? [verifyStepId] : [folderStepId],
          targetDisplay: fileRelativePath ? `${targetFolder}/${codeSpec.fileName}` : targetFolder,
          summary: fileRelativePath
            ? `Launch Visual Studio Code with ${targetFolder} and open ${codeSpec.fileName}`
            : `Launch Visual Studio Code with ${targetFolder}`,
        }),
      );
    }

    const wantsRunProgram =
      Boolean(fileRelativePath) &&
      /\b(?:run|execute|compile\s+and\s+run)\b/i.test(lower);
    const runnerSpec = wantsRunProgram ? inferRunnerForCodeSpec(codeSpec, text) : null;
    if (runnerSpec && fileRelativePath) {
      const lastPrevId = steps[steps.length - 1]?.stepId || verifyStepId || folderStepId;
      steps.push(
        createStep({
          stepId: `step-${stepIndex}`,
          actionId: 'run_workspace_program',
          label: `${runnerSpec.label} (${codeSpec.fileName})`,
          params: {
            rootId,
            workspaceRelativePath: targetFolder,
            runner: runnerSpec.runner,
            entryFile: fileRelativePath,
          },
          dependsOn: [lastPrevId],
          targetDisplay: `${rootId}/${fileRelativePath} (${runnerSpec.runner})`,
          summary: `Compile/execute ${codeSpec.fileName} after your explicit confirmation and capture stdout/stderr output.`,
        }),
      );
    }

    return {
      kind: 'plan',
      title: codeSpec
        ? `${wantsVscode ? 'VS Code + ' : ''}${codeSpec.fileName}${runnerSpec ? ' + Run' : ''}`
        : `Workspace ${targetFolder}`,
      summary: `Planned ${steps.length} normal dependent step${steps.length === 1 ? '' : 's'} in ${rootId}/${targetFolder}${runnerSpec ? ' (program execution requires confirmation)' : ''}.`,
      generatedCodePreview: codeSpec ? { fileName: codeSpec.fileName, content: codeSpec.content } : null,
      goalAnalysis: buildGoalMetadata({
        originalInstruction: text,
        goalSummary: codeSpec
          ? `Create ${rootId}/${fileRelativePath}, verify contents${wantsVscode ? ', open in VS Code' : ''}${runnerSpec ? ', and run with confirmation' : ''}.`
          : `Create folder ${rootId}/${targetFolder}.`,
        requiredCapabilities: [
          'file_management',
          ...(codeSpec ? ['code_and_ide'] : []),
          ...(runnerSpec ? ['program_execution'] : []),
        ],
        executionMode: 'multi_step_workflow',
        targetApp: wantsVscode ? 'Visual Studio Code' : 'Workspace',
      }),
      steps,
    };
  }

  // Category A: Browser + Search / URL / App-or-Web workflows (with URL risk inspection)
  const explicitUrlMatch = text.match(/https?:\/\/[^\s]+/i);
  const searchMatch = text.match(
    /search(?:\s+for)?(?:\s+information\s+about|\s+about)?\s+(.+)$/i,
  );
  const appId = detectAppId(text);

  const appOrWebTargets = ACTION_CONTRACTS.open_app_or_web?.allowedTargets || {};
  for (const [targetId, targetMeta] of Object.entries(appOrWebTargets)) {
    if (new RegExp(`\\b${targetId}\\b`, 'i').test(lower)) {
      return {
        kind: 'plan',
        title: `Open ${targetMeta.label}`,
        summary: `Checking local ${targetMeta.label} app availability, or opening ${targetMeta.fallbackUrl} in browser.`,
        steps: [
          createStep({
            stepId: 'step-1',
            actionId: 'open_app_or_web',
            label: `Open ${targetMeta.label} (app or web)`,
            params: { targetId },
            targetDisplay: `${targetMeta.label} (${targetMeta.fallbackUrl})`,
            summary: `Launch installed ${targetMeta.label} app on Windows or fall back to ${targetMeta.fallbackUrl}`,
          }),
        ],
      };
    }
  }

  if (searchMatch && searchMatch[1].trim()) {
    const query = searchMatch[1].trim();
    const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
    const steps = [];

    if (appId === 'chrome' || appId === 'edge') {
      steps.push(
        createStep({
          stepId: 'step-1',
          actionId: 'open_app',
          label: `Launch ${ACTION_CONTRACTS.open_app.allowedApps[appId].label}`,
          params: { appId },
          targetDisplay: ACTION_CONTRACTS.open_app.allowedApps[appId].label,
        }),
      );
      steps.push(
        createStep({
          stepId: 'step-2',
          actionId: 'open_url',
          label: `Search for "${query}"`,
          params: { url: searchUrl },
          dependsOn: ['step-1'],
          targetDisplay: searchUrl,
        }),
      );
    } else {
      steps.push(
        createStep({
          stepId: 'step-1',
          actionId: 'open_url',
          label: `Search for "${query}"`,
          params: { url: searchUrl },
          targetDisplay: searchUrl,
        }),
      );
    }

    return {
      kind: 'plan',
      title: `Search: ${query}`,
      summary: `Planned ${steps.length}-step browser search workflow.`,
      steps,
    };
  }

  if (explicitUrlMatch) {
    const targetUrl = explicitUrlMatch[0];
    const urlRisk = classifyUrlForUiPreview(targetUrl);
    const wantsExtract = /\b(?:extract|summarize|summary|read|scrape|get\s+text|what\s+does.*say)\b/i.test(lower);
    if (wantsExtract && !urlRisk.requiresConfirmation) {
      return {
        kind: 'plan',
        title: 'Extract Webpage Info',
        summary: `Fetching readable summary from ${targetUrl}.`,
        goalAnalysis: buildGoalMetadata({
          originalInstruction: text,
          goalSummary: `Fetch and summarize readable content from ${targetUrl}.`,
          requiredCapabilities: ['browser_navigation'],
          executionMode: 'single_action',
        }),
        steps: [
          createStep({
            stepId: 'step-1',
            actionId: 'fetch_web_page',
            label: `Extract info from ${targetUrl}`,
            params: { url: targetUrl, maxChars: 2500 },
            targetDisplay: targetUrl,
          }),
        ],
      };
    }
    return {
      kind: 'plan',
      title: 'Open URL',
      summary: urlRisk.requiresConfirmation
        ? `Target URL involves ${urlRisk.permissionCategory} access and requires your confirmation.`
        : `Opening ${targetUrl} in your default browser.`,
      steps: [
        createStep({
          stepId: 'step-1',
          actionId: 'open_url',
          label: `Open ${targetUrl}`,
          params: { url: targetUrl },
          targetDisplay: targetUrl,
          categoryOverride: urlRisk.permissionCategory,
          requiresConfirmationOverride: urlRisk.requiresConfirmation,
          involvesMoneyOverride: urlRisk.involvesMoney,
          involvesAuthOverride: urlRisk.involvesSensitiveAuth,
        }),
      ],
    };
  }

  for (const [siteName, siteUrl] of Object.entries(KNOWN_SITE_URLS)) {
    if (new RegExp(`\\b${siteName}\\b`, 'i').test(lower)) {
      return {
        kind: 'plan',
        title: `Open ${siteName}`,
        summary: `Opening ${siteUrl} in your default browser.`,
        steps: [
          createStep({
            stepId: 'step-1',
            actionId: 'open_url',
            label: `Open ${siteName} (${siteUrl})`,
            params: { url: siteUrl },
            targetDisplay: `${siteName} (${siteUrl})`,
          }),
        ],
      };
    }
  }

  // Ask clarification when user asks to open/summarize an unspecified website instead of substituting example.com
  if (
    /^(?:open|visit|go\s+to|launch|load|browse|summarize|extract|read|fetch)\s+(?:a\s+|the\s+|an\s+|this\s+|that\s+)?(?:website|webpage|web\s*page|web\s*site|site|url|link)$/i.test(
      text,
    )
  ) {
    return {
      kind: 'clarification',
      title: 'Website URL Needed',
      summary:
        'Please specify the exact website or URL you want ASTRIX to open (for example, "Open github.com" or "Search Google for JavaScript tutorials").',
      steps: [],
    };
  }

  // Category A: Explicit "from Desktop" / "from Start Menu" dynamic app launch takes priority over folder detection
  if (/\bfrom\s+(?:my\s+)?(?:desktop|start\s*menu)\b/i.test(lower)) {
    const sourcedDynamicAppPlan = buildDynamicAppLaunchPlan(text);
    if (sourcedDynamicAppPlan) {
      return sourcedDynamicAppPlan;
    }
  }

  // Category A: Known folder opening & optional file filtering
  const knownFolder = detectKnownFolder(text);
  if (knownFolder) {
    const wantsListing = /\b(show|list|find|filter|files?|pdfs?|documents?|items?)\b/i.test(lower);
    const extension = detectExtensionFilter(text);
    const steps = [];

    if (/\bopen\b/i.test(lower) || !wantsListing) {
      steps.push(
        createStep({
          stepId: 'step-1',
          actionId: 'open_known_folder',
          label: `Open ${ACTION_CONTRACTS.open_known_folder.allowedFolders[knownFolder].label} folder`,
          params: { folderId: knownFolder },
          targetDisplay: `${knownFolder} folder`,
        }),
      );
    }

    if (wantsListing) {
      const stepId = `step-${steps.length + 1}`;
      steps.push(
        createStep({
          stepId,
          actionId: 'list_known_folder',
          label: extension
            ? `List ${extension} files in ${knownFolder}`
            : `List files in ${knownFolder}`,
          params: extension ? { folderId: knownFolder, extension } : { folderId: knownFolder },
          dependsOn: steps.length > 0 ? ['step-1'] : [],
          targetDisplay: `${knownFolder}${extension ? ` (*${extension})` : ''}`,
        }),
      );
    }

    return {
      kind: 'plan',
      title: `Folder: ${knownFolder}`,
      summary: `Planned ${steps.length} normal step${steps.length === 1 ? '' : 's'} for ${knownFolder}.`,
      steps,
    };
  }

  // Category A: Ordinary allowlisted application launch
  if (appId) {
    const appLabel = ACTION_CONTRACTS.open_app.allowedApps[appId].label;
    return {
      kind: 'plan',
      title: `Open ${appLabel}`,
      summary: `Launching ${appLabel}.`,
      steps: [
        createStep({
          stepId: 'step-1',
          actionId: 'open_app',
          label: `Open ${appLabel}`,
          params: { appId },
          targetDisplay: appLabel,
        }),
      ],
    };
  }

  // Category A: Dynamic Windows Application Discovery & Launch (e.g., Git Bash from Desktop, Slack, Obsidian)
  const dynamicAppPlan = buildDynamicAppLaunchPlan(text);
  if (dynamicAppPlan) {
    return dynamicAppPlan;
  }

  return null;
}

export function buildPlanFromAiResponse(aiResponse, rawInstruction) {
  if (!aiResponse?.aiUsed || !Array.isArray(aiResponse.steps) || aiResponse.steps.length === 0) {
    return null;
  }
  const lowerInstruction = String(rawInstruction || '').toLowerCase();
  const steps = [];
  for (let i = 0; i < aiResponse.steps.length; i += 1) {
    const s = aiResponse.steps[i];
    if (!s?.actionId || !ACTION_CONTRACTS[s.actionId]) {
      return null;
    }
    if ((s.actionId === 'open_url' || s.actionId === 'fetch_web_page') && s.params?.url) {
      if (isPlaceholderUrlClient(s.params.url)) {
        try {
          const proposedHost = new URL(s.params.url).hostname.toLowerCase();
          if (!lowerInstruction.includes(proposedHost)) {
            return {
              kind: 'clarification',
              title: 'Website Destination Needed',
              summary:
                'ASTRIX blocked a placeholder URL (example.com) because no destination website was specified. Please state the exact site or URL to open.',
              steps: [],
            };
          }
        } catch {
          return null;
        }
      }
    }
    const cls = s.classification || {};
    steps.push(
      createStep({
        stepId: s.stepId || `step-${i + 1}`,
        actionId: s.actionId,
        label: s.label || ACTION_CONTRACTS[s.actionId].label,
        params: s.params || {},
        dependsOn: Array.isArray(s.dependsOn) ? s.dependsOn : [],
        categoryOverride: cls.permissionCategory || null,
        requiresConfirmationOverride:
          typeof cls.requiresConfirmation === 'boolean' ? cls.requiresConfirmation : null,
        involvesMoneyOverride:
          typeof cls.involvesMoney === 'boolean' ? cls.involvesMoney : null,
        involvesAuthOverride:
          typeof cls.involvesSensitiveAuth === 'boolean' ? cls.involvesSensitiveAuth : null,
      }),
    );
  }
  return {
    kind: 'plan',
    title: aiResponse.title || 'AI Planned Workflow',
    summary: aiResponse.goalSummary || `Planned ${steps.length} validated workflow step(s).`,
    goalAnalysis: buildGoalMetadata({
      originalInstruction: rawInstruction,
      goalSummary: aiResponse.goalSummary || rawInstruction,
      executionMode: steps.length > 1 ? 'multi_step_workflow' : 'single_action',
    }),
    steps,
  };
}

export function buildExecutionPlan(rawInput, { context = null } = {}) {
  const sanitized = sanitizeUserMessageForDisplay(rawInput).trim();
  const strippedWake = stripWakePhrase(sanitized) || sanitized;
  let text = strippedWake.replace(/[.!?]+$/, '').trim();
  const dupMatch = text.match(/^(.{3,80}?)(?:[\s,;.?]+)\1(?:[\s,;.?]+\1)*$/i);
  if (dupMatch && dupMatch[1]) {
    text = dupMatch[1].trim();
  }
  if (!text) {
    return null;
  }
  const lower = text.toLowerCase();

  // Preserve single cohesive multi-step workflows (coding, find+rename/move, messaging prep, search, payments)
  const lowerWithoutAppCode = lower.replace(/\b(?:visual\s+studio\s+code|vs\s*code)\b/g, ' ');
  const isCohesiveSingleWorkflow =
    /\b(?:program|code|script|file|class|function|pay|send\s+money|transfer|search|list|show|filter|files?|pdfs?|write|generate|antigravity|popup|pop-up|dialog|continue|finished|complete|running|crashes?|crashing|build\s+errors?|inspect\s+.*project|run\s+(?:it|.*tests?)|delete|remove|trash|recycle\s*bin|permanently|rename|move\s+(?:it|that)|prepare\s+(?:a\s+|an\s+|this\s+)?(?:message|email)|draft\s+(?:a\s+|an\s+)?(?:message|email))\b/i.test(
      lowerWithoutAppCode,
    );

  if (!isCohesiveSingleWorkflow && /\s*(?:;\s*|,\s*(?:and\s+)?(?:then\s+)?|\s+and\s+then\s+|\s+then\s+|\s+after\s+that\s+|\s+and\s+)/i.test(text)) {
    const clauses = text
      .split(/\s*(?:;\s*|,\s*(?:and\s+)?(?:then\s+)?|\s+and\s+then\s+|\s+then\s+|\s+after\s+that\s+|\s+and\s+)\s*/i)
      .map((part) => part.trim())
      .filter(Boolean);

    if (clauses.length >= 2) {
      const subPlans = [];
      for (const clause of clauses) {
        const subPlan = buildSingleExecutionPlan(clause, context);
        if (!subPlan) {
          return buildSingleExecutionPlan(text, context) || diagnoseCapabilityGap(text);
        }
        if (subPlan.kind === 'blocked' || subPlan.kind === 'clarification') {
          return subPlan;
        }
        if (subPlan.kind === 'plan' && Array.isArray(subPlan.steps) && subPlan.steps.length > 0) {
          subPlans.push(subPlan);
        }
      }

      if (subPlans.length >= 2) {
        const combinedSteps = [];
        let previousStepId = null;
        for (const subPlan of subPlans) {
          const idMap = new Map();
          for (const step of subPlan.steps) {
            const nextStepId = `step-${combinedSteps.length + 1}`;
            idMap.set(step.stepId, nextStepId);
            const mappedDeps = (step.dependsOn || [])
              .map((dep) => idMap.get(dep))
              .filter(Boolean);
            if (mappedDeps.length === 0 && previousStepId) {
              mappedDeps.push(previousStepId);
            }
            const nextBind = step.bindFromStep
              ? { ...step.bindFromStep, sourceStepId: idMap.get(step.bindFromStep.sourceStepId) || step.bindFromStep.sourceStepId }
              : null;
            combinedSteps.push({
              ...step,
              stepId: nextStepId,
              requestId: `req-${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${nextStepId}`,
              dependsOn: mappedDeps,
              ...(nextBind ? { bindFromStep: nextBind } : {}),
            });
            previousStepId = nextStepId;
          }
        }

        return {
          kind: 'plan',
          title: subPlans.map((p) => p.title).join(' + '),
          summary: `Planned ${combinedSteps.length} sequential steps across ${subPlans.length} instructions.`,
          steps: combinedSteps,
        };
      }
    }
  }

  return buildSingleExecutionPlan(text, context) || diagnoseCapabilityGap(text);
}
