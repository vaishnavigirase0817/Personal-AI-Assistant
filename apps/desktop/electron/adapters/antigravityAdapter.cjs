const { resolveSharedFile } = require('../sharedLoader.cjs');
const { classifyDialogOrControl } = require(resolveSharedFile('popupPolicy.cjs'));

const RUNNING_INDICATORS = [
  /\b(?:running|in progress|executing|working|building|compiling|waiting|generating)\b/i,
];
const COMPLETE_INDICATORS = [
  /\b(?:completed|finished|all checks passed|succeeded|ready)\b/i,
];
const ERROR_INDICATORS = [
  /\b(?:failed|error|exception|crashed|stopped unexpectedly)\b/i,
];

function summarizeWindowObservation(uiResult, targetName = 'Antigravity') {
  if (!uiResult || !uiResult.ok) {
    return {
      appFound: false,
      state: 'not_running',
      hasPopup: false,
      popup: null,
      visibleTexts: [],
      buttons: [],
      rendererAccessibilityExposed: false,
      message: uiResult?.message || `${targetName} window is not running or could not be detected.`,
    };
  }

  const visibleTexts = Array.isArray(uiResult.texts) ? uiResult.texts : [];
  const buttons = Array.isArray(uiResult.buttons) ? uiResult.buttons : [];
  const dialogs = Array.isArray(uiResult.dialogs) ? uiResult.dialogs : [];
  const combinedText = `${uiResult.window?.title || ''} ${visibleTexts.join(' ')}`.trim();

  // Check owned modal/child dialogs first, then inline buttons if exposed
  if (dialogs.length > 0) {
    const firstDialog = dialogs[0];
    const dialogButtons = (firstDialog.buttons || []).map((b) => b.name).filter(Boolean);
    const dialogText = (firstDialog.texts || []).join(' ').trim();
    return {
      appFound: true,
      state: 'popup_detected',
      hasPopup: true,
      popup: {
        ownerApp: uiResult.window?.processName || targetName,
        title: firstDialog.title || `${targetName} Dialog`,
        bodyText: dialogText,
        buttons: dialogButtons,
      },
      window: uiResult.window,
      visibleTexts,
      buttons,
      rendererAccessibilityExposed: Boolean(uiResult.rendererAccessibilityExposed),
      message: `Detected popup dialog "${firstDialog.title || 'Untitled'}" in ${uiResult.window?.processName || targetName}.`,
    };
  }

  let state = 'active';
  if (ERROR_INDICATORS.some((rx) => rx.test(combinedText))) {
    state = 'error';
  } else if (COMPLETE_INDICATORS.some((rx) => rx.test(combinedText))) {
    state = 'completed';
  } else if (RUNNING_INDICATORS.some((rx) => rx.test(combinedText))) {
    state = 'running';
  } else if (!uiResult.rendererAccessibilityExposed) {
    state = 'opaque_renderer';
  }

  return {
    appFound: true,
    state,
    hasPopup: false,
    popup: null,
    window: uiResult.window,
    visibleTexts,
    buttons,
    rendererAccessibilityExposed: Boolean(uiResult.rendererAccessibilityExposed),
    message:
      state === 'opaque_renderer'
        ? `Detected ${uiResult.window?.processName || targetName} ("${uiResult.window?.title || ''}"), though its Chromium renderer does not expose internal DOM controls over Windows UIA; top-level popup detection and window screenshots remain active.`
        : `Observed ${uiResult.window?.processName || targetName} window state "${state}".`,
  };
}

function evaluatePopupAction(popup, { preferredButtons = [], allowRoutineContinuation = false } = {}) {
  if (!popup) {
    return { action: 'none', decision: 'no_popup', reason: 'No open popup dialog detected.' };
  }

  const availableButtons = Array.isArray(popup.buttons) ? popup.buttons : [];
  const preferredOrder =
    Array.isArray(preferredButtons) && preferredButtons.length > 0
      ? preferredButtons
      : ['Continue', 'Submit', 'Resume', 'Proceed', 'Retry', 'OK'];

  let chosenButton = '';
  for (const preferred of preferredOrder) {
    const found = availableButtons.find(
      (btn) => btn.toLowerCase() === preferred.toLowerCase(),
    );
    if (found) {
      chosenButton = found;
      break;
    }
  }
  if (!chosenButton && availableButtons.length === 1) {
    chosenButton = availableButtons[0];
  }

  const classification = classifyDialogOrControl({
    ownerApp: popup.ownerApp,
    dialogTitle: popup.title,
    dialogText: popup.bodyText,
    controlName: chosenButton,
    preferredButtons,
    taskAuthorizedForContinuation: Boolean(allowRoutineContinuation),
  });

  return {
    chosenButton,
    classification,
  };
}

module.exports = {
  evaluatePopupAction,
  summarizeWindowObservation,
};
