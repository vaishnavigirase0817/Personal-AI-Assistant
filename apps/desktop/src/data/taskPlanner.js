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
    /(?:create|make|new)\s+(?:a\s+)?folder\s+(?:named|called)\s*["']?([A-Za-z0-9 _-]+?)["']?(?=\s+(?:in|inside|on|and|then|$)|$)/i,
  );
  if (namedAfterFolder && namedAfterFolder[1]) {
    return namedAfterFolder[1].trim();
  }

  const namedAfterRoot = text.match(
    /(?:create|make|new)\s+(?:a\s+)?folder\s+(?:in|inside|on)\s+(?:my\s+)?(?:documents|desktop|downloads)\s+(?:named|called)\s*["']?([A-Za-z0-9 _-]+?)["']?(?=\s+(?:and|then|$)|$)/i,
  );
  if (namedAfterRoot && namedAfterRoot[1]) {
    return namedAfterRoot[1].trim();
  }

  const unnamedMatch = text.match(
    /(?:create|make|new)\s+(?:a\s+)?folder\s+(?!in\b|inside\b|on\b)["']?([A-Za-z0-9 _-]+?)["']?(?=\s+(?:in|inside|on|and|then|$)|$)/i,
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
  if (/\b(powershell|cmd\.exe|command prompt|bash|terminal command|shell command)\b/.test(lower)) {
    return 'Arbitrary PowerShell or shell command execution is blocked by the security policy.';
  }
  if (/\b(send\s+(?:an?\s+)?email|send\s+(?:a\s+)?message)\b/.test(lower)) {
    return 'Email and messaging require explicit confirmation and external integrations that are not connected yet.';
  }
  if (/\binstall\b/.test(lower)) {
    return 'Software installation is a high-impact action and is not enabled in this local Windows agent.';
  }
  if (/\b(dark mode|light mode|registry|system settings|wifi|bluetooth|shutdown|restart)\b/.test(lower)) {
    return 'Modifying sensitive Windows system settings is not enabled as an allowlisted action.';
  }
  if (/[a-zA-Z]:\\windows|system32|\.\.[\\/]/.test(lower)) {
    return 'System directories and path traversal outside authorized user roots (Documents, Desktop, Downloads) are strictly blocked.';
  }
  return null;
}

function buildSingleExecutionPlan(rawInput) {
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
  });
  if (goalPlan) {
    return goalPlan;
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

  return null;
}

export function buildExecutionPlan(rawInput) {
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

  // Preserve single cohesive multi-step workflows (coding, search, payments, folder+filter)
  const lowerWithoutAppCode = lower.replace(/\b(?:visual\s+studio\s+code|vs\s*code)\b/g, ' ');
  const isCohesiveSingleWorkflow =
    /\b(?:program|code|script|file|class|function|pay|send\s+money|transfer|search|list|show|filter|files?|pdfs?|write|generate|antigravity|popup|pop-up|dialog|continue|finished|complete|running|crashes?|crashing|build\s+errors?|inspect\s+.*project|run\s+it|delete|remove|trash|recycle\s*bin|permanently)\b/i.test(
      lowerWithoutAppCode,
    );

  if (!isCohesiveSingleWorkflow && /\s+(?:and\s+then|then|and)\s+/i.test(text)) {
    const clauses = text
      .split(/\s+(?:and\s+then|then|and)\s+/i)
      .map((part) => part.trim())
      .filter(Boolean);

    if (clauses.length >= 2) {
      const subPlans = [];
      for (const clause of clauses) {
        const subPlan = buildSingleExecutionPlan(clause);
        if (!subPlan) {
          return buildSingleExecutionPlan(text);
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
            combinedSteps.push({
              ...step,
              stepId: nextStepId,
              requestId: `req-${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${nextStepId}`,
              dependsOn: mappedDeps,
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

  return buildSingleExecutionPlan(text) || diagnoseCapabilityGap(text);
}
