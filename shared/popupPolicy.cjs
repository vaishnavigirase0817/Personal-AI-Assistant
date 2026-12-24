const SENSITIVE_POPUP_PATTERNS = [
  /\b(install|uninstall|setup|wizard|update\s+driver)\b/i,
  /\b(delete|erase|remove\s+permanently|format|wipe|overwrite|replace\s+existing)\b/i,
  /\b(password|passcode|pin|cvv|cvc|otp|one[- ]time|two[- ]factor|2fa|sign\s*in|log\s*in|credential|authenticate|oauth)\b/i,
  /\b(pay|payment|upi|transfer|send\s+money|purchase|buy|checkout|billing|subscribe|credit\s*card|bank)\b/i,
  /\b(admin|administrator|elevation|user\s+account\s+control|uac|privilege|permission\s+grant|allow\s+access|security\s+settings|firewall)\b/i,
  /\b(publish|deploy|push\s+to|merge|release|send\s+email|send\s+message|post\s+publicly)\b/i,
  /\b(run\s+unknown|execute\s+untrusted|powershell|command\s+prompt|cmd\.exe|terminal\s+access)\b/i,
];

const ROUTINE_CONTINUATION_BUTTON_LABELS = [
  'continue',
  'submit',
  'resume',
  'proceed',
  'next',
  'retry',
  'ok',
  'acknowledge',
  'dismiss',
  'got it',
  'done',
];

const RISKY_BUTTON_LABELS = [
  'install',
  'uninstall',
  'delete',
  'erase',
  'overwrite',
  'replace',
  'pay',
  'purchase',
  'buy',
  'send',
  'publish',
  'deploy',
  'grant',
  'allow all',
  'elevate',
  'sign in',
  'login',
  'authorize',
];

function normalizeText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function classifyDialogOrControl({
  ownerApp = '',
  dialogTitle = '',
  dialogText = '',
  controlName = '',
  preferredButtons = [],
  taskAuthorizedForContinuation = false,
} = {}) {
  const combined = `${ownerApp} ${dialogTitle} ${dialogText} ${controlName}`.trim();
  const normalizedButton = normalizeText(controlName).toLowerCase();

  for (const pattern of SENSITIVE_POPUP_PATTERNS) {
    if (pattern.test(combined)) {
      return {
        decision: 'require_confirmation',
        isRoutineContinuation: false,
        requiresConfirmation: true,
        riskLevel: 'high',
        permissionCategory: 'high_impact',
        reason: `Dialog or control references sensitive/high-impact operation (${pattern.source}). Explicit user confirmation is required.`,
      };
    }
  }

  if (RISKY_BUTTON_LABELS.some((label) => normalizedButton.includes(label))) {
    return {
      decision: 'require_confirmation',
      isRoutineContinuation: false,
      requiresConfirmation: true,
      riskLevel: 'high',
      permissionCategory: 'high_impact',
      reason: `Control "${controlName}" carries consequential or irreversible semantics. Explicit user confirmation is required.`,
    };
  }

  const candidateList = Array.isArray(preferredButtons) && preferredButtons.length > 0
    ? preferredButtons.map((b) => normalizeText(b).toLowerCase()).filter(Boolean)
    : ROUTINE_CONTINUATION_BUTTON_LABELS;

  const isKnownRoutineButton =
    Boolean(normalizedButton) &&
    (ROUTINE_CONTINUATION_BUTTON_LABELS.some((label) => normalizedButton === label || normalizedButton.startsWith(`${label} `)) ||
      candidateList.some((label) => normalizedButton === label));

  if (!isKnownRoutineButton) {
    return {
      decision: 'require_confirmation',
      isRoutineContinuation: false,
      requiresConfirmation: true,
      riskLevel: 'high',
      permissionCategory: 'high_impact',
      reason: 'Popup control is ambiguous or not recognized as a routine non-sensitive continuation action. Explicit confirmation is required.',
    };
  }

  if (!taskAuthorizedForContinuation) {
    return {
      decision: 'require_confirmation',
      isRoutineContinuation: true,
      requiresConfirmation: true,
      riskLevel: 'medium',
      permissionCategory: 'high_impact',
      reason: 'Task has not been explicitly authorized for automatic routine popup continuation. Ask user to confirm.',
    };
  }

  return {
    decision: 'allow_routine_continuation',
    isRoutineContinuation: true,
    requiresConfirmation: false,
    riskLevel: 'low',
    permissionCategory: 'normal',
    reason: `Routine continuation control "${controlName}" is clear, non-sensitive, and explicitly authorized for this task.`,
  };
}

module.exports = {
  ROUTINE_CONTINUATION_BUTTON_LABELS,
  classifyDialogOrControl,
};
