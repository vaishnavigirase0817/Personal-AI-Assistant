const ACTIVE_INTERRUPTED_STATES = new Set([
  'created',
  'planning',
  'awaiting_permission',
  'running',
  'waiting_for_application',
  'waiting_for_user_input',
  'retrying',
  'paused',
  'resuming',
]);

const TERMINAL_STATE_LABELS = {
  completed: 'Completed',
  partially_completed: 'Partially Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
  interrupted: 'Interrupted',
};

function sanitizeStepSummary(rawStep, index) {
  if (!rawStep || typeof rawStep !== 'object') {
    return null;
  }
  return {
    stepId: typeof rawStep.stepId === 'string' ? rawStep.stepId.slice(0, 64) : `step-${index + 1}`,
    actionId: typeof rawStep.actionId === 'string' ? rawStep.actionId.slice(0, 64) : 'unknown',
    label: typeof rawStep.label === 'string' ? rawStep.label.slice(0, 200) : 'Step',
    status: typeof rawStep.status === 'string' ? rawStep.status.slice(0, 40) : 'pending',
    attempts: Number.isInteger(rawStep.attempts) && rawStep.attempts >= 0 ? rawStep.attempts : 0,
    resultMessage:
      typeof rawStep.resultMessage === 'string' ? rawStep.resultMessage.slice(0, 500) : '',
  };
}

export function normalizeRestoredTask(rawTask, { fromPreviousSession = true } = {}) {
  if (!rawTask || typeof rawTask !== 'object') {
    return null;
  }
  const taskId =
    typeof rawTask.taskId === 'string' && rawTask.taskId.trim()
      ? rawTask.taskId.trim()
      : typeof rawTask.id === 'string' && rawTask.id.trim()
        ? rawTask.id.trim()
        : '';
  const instruction = typeof rawTask.instruction === 'string' ? rawTask.instruction.trim() : '';
  if (!taskId || !instruction) {
    return null;
  }

  const persistedState =
    typeof rawTask.lifecycleState === 'string' ? rawTask.lifecycleState : 'created';
  const wasInterrupted = Boolean(fromPreviousSession && ACTIVE_INTERRUPTED_STATES.has(persistedState));
  const displayState = wasInterrupted ? 'interrupted' : persistedState;
  const displayStatusLabel = TERMINAL_STATE_LABELS[displayState] || displayState;

  const totalSteps = Number.isInteger(rawTask.totalSteps) && rawTask.totalSteps >= 0 ? rawTask.totalSteps : 0;
  const completedSteps =
    Number.isInteger(rawTask.completedSteps) && rawTask.completedSteps >= 0
      ? rawTask.completedSteps
      : 0;

  const defaultInterruptedMsg = `Interrupted during a previous session (${completedSteps}/${totalSteps} steps completed). Previous actions were not re-executed automatically.`;
  const displayMessage = wasInterrupted
    ? defaultInterruptedMsg
    : typeof rawTask.statusMessage === 'string' && rawTask.statusMessage.trim()
      ? rawTask.statusMessage.trim()
      : `${displayStatusLabel} (${completedSteps}/${totalSteps} steps).`;

  const steps = Array.isArray(rawTask.steps)
    ? rawTask.steps.map((s, idx) => sanitizeStepSummary(s, idx)).filter(Boolean)
    : [];

  return {
    taskId,
    instruction,
    goalSummary: typeof rawTask.goalSummary === 'string' ? rawTask.goalSummary.trim() : '',
    sourceMode: rawTask.sourceMode === 'voice' ? 'voice' : 'chat',
    targetApp: typeof rawTask.targetApp === 'string' ? rawTask.targetApp.trim() : '',
    lifecycleState: persistedState,
    displayState,
    displayStatusLabel,
    wasInterrupted,
    currentStepLabel:
      typeof rawTask.currentStepLabel === 'string' ? rawTask.currentStepLabel.trim() : '',
    totalSteps,
    completedSteps,
    retryCount: Number.isInteger(rawTask.retryCount) && rawTask.retryCount >= 0 ? rawTask.retryCount : 0,
    statusMessage: displayMessage,
    steps,
    createdAt: typeof rawTask.createdAt === 'string' ? rawTask.createdAt : null,
    updatedAt: typeof rawTask.updatedAt === 'string' ? rawTask.updatedAt : null,
  };
}

export function normalizeRestoredTaskList(rawTasks) {
  if (!Array.isArray(rawTasks)) {
    return [];
  }
  return rawTasks
    .map((task) => normalizeRestoredTask(task, { fromPreviousSession: true }))
    .filter(Boolean);
}

export function mergeLiveTaskIntoHistory(prevTasks, rawTaskRecord) {
  const normalized = normalizeRestoredTask(rawTaskRecord, { fromPreviousSession: false });
  if (!normalized) {
    return prevTasks;
  }
  const existing = Array.isArray(prevTasks) ? prevTasks : [];
  const filtered = existing.filter((item) => item.taskId !== normalized.taskId);
  return [normalized, ...filtered].slice(0, 30);
}
