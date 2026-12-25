export const TASK_LIFECYCLE_STATES = {
  CREATED: 'created',
  PLANNING: 'planning',
  AWAITING_PERMISSION: 'awaiting_permission',
  RUNNING: 'running',
  WAITING_FOR_APPLICATION: 'waiting_for_application',
  WAITING_FOR_USER_INPUT: 'waiting_for_user_input',
  RETRYING: 'retrying',
  PAUSED: 'paused',
  RESUMING: 'resuming',
  COMPLETED: 'completed',
  PARTIALLY_COMPLETED: 'partially_completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
};

export function summarizeOrchestratedPlan(plan, lifecycleState = TASK_LIFECYCLE_STATES.RUNNING) {
  const steps = Array.isArray(plan?.steps) ? plan.steps : [];
  const executed = steps.filter((s) => s.status === 'executed');
  const failed = steps.find(
    (s) => s.status === 'error' || s.status === 'rejected' || s.status === 'denied',
  );
  const awaiting = steps.find((s) => s.status === 'awaiting_approval');

  if (lifecycleState === TASK_LIFECYCLE_STATES.CANCELLED) {
    return `Task cancelled by user (${executed.length}/${steps.length} step${steps.length === 1 ? '' : 's'} finished before cancel).`;
  }
  if (lifecycleState === TASK_LIFECYCLE_STATES.PAUSED) {
    return `Task paused (${executed.length}/${steps.length} step${steps.length === 1 ? '' : 's'} completed). Press Resume to continue without duplicating finished work.`;
  }
  if (awaiting) {
    return `Paused at step "${awaiting.label}" for your explicit confirmation.`;
  }
  if (lifecycleState === TASK_LIFECYCLE_STATES.PARTIALLY_COMPLETED && failed) {
    return `Partially completed (${executed.length}/${steps.length} steps succeeded). "${failed.label}" stopped at: ${
      failed.result?.message || failed.status
    }`;
  }
  if (failed) {
    return `Task stopped (${executed.length}/${steps.length} steps succeeded). "${failed.label}" reported: ${
      failed.result?.message || failed.status
    }`;
  }
  if (executed.length === steps.length && steps.length > 0) {
    const details = executed
      .map((step) => step.result?.message)
      .filter(Boolean)
      .join(' ');
    return `Completed all ${steps.length} step${steps.length === 1 ? '' : 's'}. ${details}`.trim();
  }
  return plan?.summary || 'Task ready.';
}

function shouldRequireStepApproval(step, permissions) {
  if (step.requiresConfirmation) {
    return true;
  }
  if (step.permissionCategory !== 'normal') {
    return true;
  }
  if (step.settingsGroup === 'safeActions' && !permissions?.allowSafeActions) {
    return true;
  }
  if (step.settingsGroup === 'workspaceFiles' && !permissions?.allowWorkspaceFiles) {
    return true;
  }
  return false;
}

function isRecoverableStepFailure(step, result) {
  if (!result || result.ok) {
    return false;
  }
  if (
    result.status === 'confirmation_required' ||
    result.status === 'rejected' ||
    result.status === 'denied'
  ) {
    return false;
  }
  return (
    step.actionId === 'detect_app_window' ||
    step.actionId === 'read_window_ui' ||
    step.actionId === 'wait_for_app_state' ||
    step.actionId === 'capture_window_screenshot'
  );
}

function delayWithControl(ms, getControl) {
  return new Promise((resolve) => {
    const started = Date.now();
    const tick = () => {
      const ctrl = getControl();
      if (ctrl.cancelled || ctrl.paused || Date.now() - started >= ms) {
        resolve();
        return;
      }
      setTimeout(tick, Math.min(200, ms));
    };
    setTimeout(tick, Math.min(200, ms));
  });
}

export async function runOrchestratedPlan({
  taskId,
  initialPlan,
  permissions,
  executeStep,
  onPlanUpdate,
  onLifecycleChange,
  approvedStepId = null,
  controlRef = { current: { paused: false, cancelled: false } },
  retryDelayMs = 450,
  monitorIntervalMs = 3000,
  maxStepRetries = 1,
}) {
  let workingPlan = {
    ...initialPlan,
    taskId: taskId || initialPlan.taskId || `task-${Date.now()}`,
    lifecycleState: TASK_LIFECYCLE_STATES.RUNNING,
    retryCount: Number(initialPlan.retryCount || 0),
    steps: (initialPlan.steps || []).map((step) => ({
      ...step,
      attempts: Number(step.attempts || 0),
    })),
  };

  const emitUpdate = (lifecycleState, extra = {}) => {
    workingPlan = {
      ...workingPlan,
      lifecycleState,
      ...extra,
    };
    onLifecycleChange?.(lifecycleState, workingPlan);
    onPlanUpdate?.(workingPlan, lifecycleState);
  };

  emitUpdate(
    approvedStepId ? TASK_LIFECYCLE_STATES.RESUMING : TASK_LIFECYCLE_STATES.RUNNING,
    { currentStepLabel: workingPlan.steps.find((s) => s.status === 'pending')?.label || '' },
  );

  for (let i = 0; i < workingPlan.steps.length; i += 1) {
    if (controlRef.current?.cancelled) {
      workingPlan.steps = workingPlan.steps.map((s) =>
        s.status === 'pending' || s.status === 'running' || s.status === 'awaiting_approval' || s.status === 'paused'
          ? { ...s, status: 'cancelled', result: { ok: false, status: 'cancelled', message: 'Cancelled by user.' } }
          : s,
      );
      emitUpdate(TASK_LIFECYCLE_STATES.CANCELLED, { currentStepLabel: 'Cancelled' });
      return workingPlan;
    }

    if (controlRef.current?.paused) {
      emitUpdate(TASK_LIFECYCLE_STATES.PAUSED, {
        currentStepLabel: workingPlan.steps[i]?.label || 'Paused',
      });
      return workingPlan;
    }

    const step = workingPlan.steps[i];
    if (
      step.status === 'executed' ||
      step.status === 'denied' ||
      step.status === 'blocked' ||
      step.status === 'cancelled'
    ) {
      continue;
    }

    const failedDep = (step.dependsOn || []).find((depId) => {
      const depStep = workingPlan.steps.find((s) => s.stepId === depId);
      return !depStep || depStep.status !== 'executed';
    });

    if (failedDep) {
      workingPlan.steps[i] = {
        ...step,
        status: 'blocked',
        result: {
          ok: false,
          status: 'blocked',
          message: `Skipped because prerequisite "${failedDep}" did not complete.`,
        },
      };
      emitUpdate(TASK_LIFECYCLE_STATES.RUNNING);
      continue;
    }

    const isExplicitlyApproved = approvedStepId === step.stepId;
    if (!isExplicitlyApproved && shouldRequireStepApproval(step, permissions)) {
      workingPlan.steps[i] = {
        ...step,
        status: 'awaiting_approval',
        result: {
          ok: false,
          status: 'awaiting_approval',
          message: step.requiresConfirmation
            ? 'Explicit user confirmation required before executing this action.'
            : 'Permission for this action category is disabled in Settings; approve to run once.',
        },
      };
      emitUpdate(TASK_LIFECYCLE_STATES.AWAITING_PERMISSION, { currentStepLabel: step.label });
      return workingPlan;
    }

    let attempt = 0;
    let finalResult = null;
    while (attempt <= maxStepRetries) {
      attempt += 1;
      const isRetry = attempt > 1;
      workingPlan.steps[i] = {
        ...workingPlan.steps[i],
        attempts: (workingPlan.steps[i].attempts || 0) + 1,
        status: 'running',
        result: {
          ok: false,
          status: 'running',
          message: isRetry
            ? `Retrying (attempt ${attempt}/${maxStepRetries + 1})...`
            : 'Executing via verified Electron device bridge...',
        },
      };
      emitUpdate(
        isRetry ? TASK_LIFECYCLE_STATES.RETRYING : TASK_LIFECYCLE_STATES.RUNNING,
        {
          currentStepLabel: step.label,
          retryCount: isRetry ? workingPlan.retryCount + 1 : workingPlan.retryCount,
        },
      );

      const requestParams =
        isExplicitlyApproved && step.actionId === 'write_file'
          ? { ...step.params, overwrite: true }
          : step.params;

      finalResult = await executeStep({
        requestId: step.requestId,
        actionId: step.actionId,
        params: requestParams,
        userApproved: isExplicitlyApproved,
      });

      if (finalResult?.ok || !isRecoverableStepFailure(step, finalResult) || attempt > maxStepRetries) {
        break;
      }

      await delayWithControl(retryDelayMs, () => controlRef.current || {});
    }

    if (finalResult?.status === 'confirmation_required') {
      workingPlan.steps[i] = {
        ...workingPlan.steps[i],
        params:
          step.actionId === 'write_file'
            ? { ...step.params, overwrite: true }
            : step.params,
        status: 'awaiting_approval',
        result: finalResult,
      };
      emitUpdate(TASK_LIFECYCLE_STATES.AWAITING_PERMISSION, { currentStepLabel: step.label });
      return workingPlan;
    }

    const nextStatus = finalResult?.ok
      ? 'executed'
      : finalResult?.status === 'denied' || finalResult?.status === 'rejected'
        ? finalResult.status
        : 'error';

    workingPlan.steps[i] = {
      ...workingPlan.steps[i],
      status: nextStatus,
      result: finalResult,
    };

    // Bind verified target details from inspect_delete_target directly into dependent delete_path step
    if (
      step.actionId === 'inspect_delete_target' &&
      finalResult?.ok &&
      finalResult?.details?.binding
    ) {
      const d = finalResult.details;
      const binding = d.binding;
      workingPlan.steps = workingPlan.steps.map((candidate) => {
        if (
          candidate.actionId === 'delete_path' &&
          candidate.status === 'pending' &&
          (candidate.dependsOn || []).includes(step.stepId)
        ) {
          return {
            ...candidate,
            targetDisplay: d.targetPath,
            params: {
              ...candidate.params,
              targetPath: binding.targetPath,
              confirmedTargetPath: binding.confirmedTargetPath,
              confirmedTargetType: binding.confirmedTargetType,
              confirmedMethod: binding.confirmedMethod,
              approvalToken: binding.approvalToken,
            },
            deletionPreview: {
              operation: d.targetType === 'folder' ? 'Delete folder' : 'Delete file',
              exactTarget: d.targetPath,
              targetType: d.targetType === 'folder' ? 'Folder' : 'File',
              deletionMethod:
                d.method === 'permanent'
                  ? 'Permanent deletion (cannot normally be restored)'
                  : 'Move to Recycle Bin',
              impact: d.impactSummary,
              hasNestedContents: d.targetType === 'folder' && !d.empty,
              isOneDrive: Boolean(d.isOneDrive),
              oneDriveNote: d.oneDriveNote || '',
              isPermanent: d.method === 'permanent',
            },
          };
        }
        return candidate;
      });
    }

    // Dynamic runtime bindings for discovery, file search, and workspace inspection steps
    if (step.actionId === 'discover_applications' && finalResult?.ok) {
      const apps = Array.isArray(finalResult.details?.apps) ? finalResult.details.apps : [];
      workingPlan.steps = workingPlan.steps.map((candidate) => {
        if (
          candidate.status === 'pending' &&
          candidate.bindFromStep?.sourceStepId === step.stepId &&
          candidate.bindFromStep?.kind === 'discovered_app'
        ) {
          if (apps.length === 0) {
            return candidate;
          }
          const top = apps[0];
          return {
            ...candidate,
            targetDisplay: `${top.name} (${top.source})`,
            params: {
              ...candidate.params,
              appQuery: top.name,
              source: top.source || candidate.params.source || 'all',
              ...(top.shortcutPath ? { shortcutPath: top.shortcutPath } : {}),
              ...(!top.shortcutPath && top.executablePath ? { executablePath: top.executablePath } : {}),
              ...(!top.shortcutPath && !top.executablePath && top.appUserModelId ? { appUserModelId: top.appUserModelId } : {}),
            },
          };
        }
        return candidate;
      });
    }

    if (step.actionId === 'search_files' && finalResult?.ok) {
      const matches = Array.isArray(finalResult.details?.matches) ? finalResult.details.matches : [];
      workingPlan.steps = workingPlan.steps.map((candidate) => {
        if (candidate.status === 'pending' && candidate.bindFromStep?.sourceStepId === step.stepId) {
          if (matches.length === 0) {
            return {
              ...candidate,
              status: 'blocked',
              result: {
                ok: false,
                status: 'blocked',
                message: `No matching ${candidate.bindFromStep.expectedType || 'file or folder'} was found to continue "${candidate.label}".`,
              },
            };
          }
          const top = matches[0];
          if (candidate.actionId === 'rename_path' || candidate.actionId === 'open_file') {
            return {
              ...candidate,
              targetDisplay: top.fullPath,
              params: {
                ...(candidate.params.newName ? { newName: candidate.params.newName } : {}),
                ...(candidate.params.overwrite !== undefined ? { overwrite: candidate.params.overwrite } : {}),
                ...(candidate.params.appId ? { appId: candidate.params.appId } : {}),
                targetPath: top.fullPath,
              },
            };
          }
          if (candidate.actionId === 'move_path' || candidate.actionId === 'copy_path') {
            const { sourceRootId: _sr, sourceRelativePath: _srel, ...rest } = candidate.params;
            return {
              ...candidate,
              targetDisplay: `${top.name} -> ${candidate.params.destRootId}/${candidate.params.destRelativePath}`,
              params: {
                ...rest,
                sourcePath: top.fullPath,
                destRelativePath: candidate.params.destRelativePath || top.name,
              },
            };
          }
          if (candidate.actionId === 'inspect_delete_target' || candidate.actionId === 'delete_path') {
            return {
              ...candidate,
              targetDisplay: top.fullPath,
              params: {
                ...candidate.params,
                targetPath: top.fullPath,
                expectedType: top.type === 'folder' ? 'folder' : 'file',
              },
            };
          }
          if (candidate.actionId === 'inspect_workspace_project' || candidate.actionId === 'open_in_vscode' || candidate.actionId === 'run_workspace_program') {
            return {
              ...candidate,
              targetDisplay: `${top.rootId}/${top.relativePath}`,
              params: {
                ...candidate.params,
                rootId: top.rootId,
                workspaceRelativePath: top.relativePath,
              },
            };
          }
        }
        return candidate;
      });
    }

    if (step.actionId === 'inspect_workspace_project' && finalResult?.ok) {
      const files = Array.isArray(finalResult.details?.files) ? finalResult.details.files : [];
      const scripts = finalResult.details?.scripts || {};
      workingPlan.steps = workingPlan.steps.map((candidate) => {
        if (
          candidate.status === 'pending' &&
          candidate.actionId === 'run_workspace_program' &&
          candidate.bindFromStep?.sourceStepId === step.stepId
        ) {
          let chosenRunner = candidate.params.runner;
          let entryFile = candidate.params.entryFile || '';
          if (scripts.test && (!candidate.params.runner || candidate.params.runner === 'auto')) {
            chosenRunner = 'npm_test';
            entryFile = '';
          } else if (scripts.build && candidate.params.runner === 'npm_build') {
            chosenRunner = 'npm_build';
          } else if (!scripts.test && !entryFile) {
            const javaFile = files.find((f) => f.endsWith('.java'));
            const pyFile = files.find((f) => f.endsWith('.py'));
            const jsFile = files.find((f) => f.endsWith('.js') || f.endsWith('.mjs'));
            if (javaFile) {
              chosenRunner = 'java_run';
              entryFile = javaFile;
            } else if (pyFile) {
              chosenRunner = 'python_run';
              entryFile = pyFile;
            } else if (jsFile) {
              chosenRunner = 'node_run';
              entryFile = jsFile;
            }
          }
          if (!chosenRunner || chosenRunner === 'auto') {
            return {
              ...candidate,
              status: 'blocked',
              result: {
                ok: false,
                status: 'blocked',
                message: 'No runnable npm test script, Java, Python, or Node entry file was found in this project.',
              },
            };
          }
          return {
            ...candidate,
            label: `Run ${chosenRunner}${entryFile ? ` (${entryFile})` : ''}`,
            params: {
              ...candidate.params,
              runner: chosenRunner,
              ...(entryFile ? { entryFile } : {}),
            },
          };
        }
        return candidate;
      });
    }

    emitUpdate(TASK_LIFECYCLE_STATES.RUNNING, { currentStepLabel: step.label });
  }

  // Bounded long-running monitor loop when monitoring an ongoing application task (e.g., Antigravity)
  const monitorConfig = workingPlan.goalAnalysis?.monitorConfig;
  const allBaseExecuted =
    workingPlan.steps.length > 0 && workingPlan.steps.every((s) => s.status === 'executed');
  if (monitorConfig?.enabled && allBaseExecuted) {
    const lastResult = workingPlan.steps[workingPlan.steps.length - 1]?.result;
    let obsState = lastResult?.details?.state || '';
    const maxCycles = Math.min(Number(monitorConfig.maxPollCycles || 4), 8);
    let cycle = Number(workingPlan.monitorCycle || 0);

    while (
      cycle < maxCycles &&
      obsState !== 'completed' &&
      obsState !== 'error' &&
      obsState !== 'not_running'
    ) {
      if (controlRef.current?.cancelled) {
        emitUpdate(TASK_LIFECYCLE_STATES.CANCELLED, { currentStepLabel: 'Cancelled during monitoring' });
        return workingPlan;
      }
      if (controlRef.current?.paused) {
        emitUpdate(TASK_LIFECYCLE_STATES.PAUSED, {
          monitorCycle: cycle,
          currentStepLabel: `Paused during watch cycle ${cycle}/${maxCycles}`,
        });
        return workingPlan;
      }

      cycle += 1;
      emitUpdate(TASK_LIFECYCLE_STATES.WAITING_FOR_APPLICATION, {
        monitorCycle: cycle,
        currentStepLabel: `Waiting for ${monitorConfig.processName} (watch ${cycle}/${maxCycles})`,
      });

      await delayWithControl(
        Number(monitorConfig.pollIntervalMs || monitorIntervalMs),
        () => controlRef.current || {},
      );
      if (controlRef.current?.cancelled || controlRef.current?.paused) {
        continue;
      }

      const pollResult = await executeStep({
        requestId: `${workingPlan.taskId}-watch-${cycle}`,
        actionId: 'wait_for_app_state',
        params: {
          processName: monitorConfig.processName,
          titleContains: monitorConfig.titleContains || monitorConfig.processName,
          expectedState: 'completed',
        },
        userApproved: false,
      });

      obsState = pollResult?.details?.state || 'error';
      if (pollResult?.details?.hasPopup && monitorConfig.allowRoutineContinuation) {
        const popupResult = await executeStep({
          requestId: `${workingPlan.taskId}-watch-popup-${cycle}`,
          actionId: 'handle_app_popup',
          params: {
            appName: monitorConfig.processName,
            processName: monitorConfig.processName,
            titleContains: monitorConfig.titleContains || monitorConfig.processName,
            allowRoutineContinuation: true,
            preferredButtons: ['Submit', 'Continue', 'Resume', 'Proceed'],
          },
          userApproved: false,
        });
        if (popupResult?.status === 'confirmation_required') {
          const dynamicStep = {
            stepId: `step-popup-${cycle}`,
            requestId: `${workingPlan.taskId}-watch-popup-confirm-${cycle}`,
            actionId: 'handle_app_popup',
            label: `Confirm popup in ${monitorConfig.processName}`,
            summary: popupResult.message,
            params: {
              appName: monitorConfig.processName,
              processName: monitorConfig.processName,
              titleContains: monitorConfig.titleContains || monitorConfig.processName,
              allowRoutineContinuation: true,
              preferredButtons: ['Submit', 'Continue', 'Resume', 'Proceed'],
            },
            dependsOn: [],
            riskLevel: 'high',
            permissionLevel: 'device.ui.popup_governed',
            permissionCategory: popupResult.details?.permissionCategory || 'high_impact',
            requiresConfirmation: true,
            status: 'awaiting_approval',
            result: popupResult,
          };
          workingPlan.steps.push(dynamicStep);
          emitUpdate(TASK_LIFECYCLE_STATES.AWAITING_PERMISSION, {
            monitorCycle: cycle,
            currentStepLabel: dynamicStep.label,
          });
          return workingPlan;
        }
      }

      const lastIdx = workingPlan.steps.length - 1;
      workingPlan.steps[lastIdx] = {
        ...workingPlan.steps[lastIdx],
        result: {
          ...workingPlan.steps[lastIdx].result,
          message: `Watch cycle ${cycle}/${maxCycles}: ${pollResult.message}`,
          details: pollResult.details,
        },
      };
      workingPlan.monitorCycle = cycle;
    }
  }

  const executedTotal = workingPlan.steps.filter((s) => s.status === 'executed').length;
  const failedAny = workingPlan.steps.some(
    (s) =>
      s.status === 'error' ||
      s.status === 'rejected' ||
      s.status === 'denied' ||
      s.status === 'blocked',
  );
  const finalState = failedAny
    ? executedTotal > 0
      ? TASK_LIFECYCLE_STATES.PARTIALLY_COMPLETED
      : TASK_LIFECYCLE_STATES.FAILED
    : TASK_LIFECYCLE_STATES.COMPLETED;
  emitUpdate(finalState, {
    currentStepLabel: failedAny
      ? executedTotal > 0
        ? 'Partially Completed'
        : 'Failed'
      : 'Completed',
  });
  return workingPlan;
}
