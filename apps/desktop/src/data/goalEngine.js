import capabilityRegistryData from '../../../../shared/capabilityRegistry.json' with { type: 'json' };

const CAPABILITIES = capabilityRegistryData.capabilities || {};

const RUNNER_TARGET_MAP = [
  { ext: '.java', runner: 'java_run', label: 'Compile & run Java program' },
  { ext: '.py', runner: 'python_run', label: 'Run Python script' },
  { ext: '.js', runner: 'node_run', label: 'Run Node.js script' },
  { ext: '.mjs', runner: 'node_run', label: 'Run Node.js module' },
];

export function extractTargetProjectPath(text) {
  const explicitQuoted = text.match(
    /(?:project|workspace|folder|directory)\s+(?:named|called)?\s*["']([A-Za-z0-9_./ -]{1,80})["']/i,
  );
  if (explicitQuoted && explicitQuoted[1]) {
    return explicitQuoted[1].trim();
  }
  const namedFolder = text.match(
    /\b(?:in|inside|on|for)\s+(?:my\s+)?([A-Za-z0-9_-]{2,40})\s+(?:project|repo|repository|folder)\b/i,
  );
  if (namedFolder && namedFolder[1] && !/^(?:this|the|my|a)$/i.test(namedFolder[1])) {
    return namedFolder[1].trim();
  }
  return 'PersonalAI-Workspace';
}

export function inferRunnerForCodeSpec(codeSpec, text) {
  const lower = (text || '').toLowerCase();
  if (codeSpec?.fileName) {
    const matched = RUNNER_TARGET_MAP.find((item) =>
      codeSpec.fileName.toLowerCase().endsWith(item.ext),
    );
    if (matched) return matched;
  }
  if (/\bjava\b/i.test(lower)) return RUNNER_TARGET_MAP[0];
  if (/\bpython\b/i.test(lower)) return RUNNER_TARGET_MAP[1];
  if (/\b(?:javascript|node)\b/i.test(lower)) return RUNNER_TARGET_MAP[2];
  return null;
}

export function buildGoalMetadata({
  originalInstruction,
  goalSummary,
  requiredCapabilities = [],
  executionMode = 'single_action',
  targetApp = '',
  monitorConfig = null,
}) {
  return {
    originalInstruction,
    goalSummary,
    executionMode,
    targetApp,
    requiredCapabilities: requiredCapabilities.map((capId) => ({
      id: capId,
      label: CAPABILITIES[capId]?.label || capId,
      available: CAPABILITIES[capId]?.available !== false,
    })),
    monitorConfig,
  };
}

export function buildGoalAwarePlan(text, helpers) {
  const { createStep, detectWorkspaceRoot, detectAppId, contracts } = helpers;
  const lower = text.toLowerCase();

  const mentionsAntigravity = /\bantigravity\b/i.test(lower);
  const mentionsPopup =
    /\b(?:popup|pop-up|dialog|modal|prompt|continuation|banner)\b/i.test(lower);
  const mentionsContinueRunning =
    /\b(?:continue|resume|keep\s+going|until\s+(?:it\s+is\s+)?complete|until\s+finished|until\s+done|task\s+is\s+running|already\s+running|check\s+whether.*finished|task\s+status)\b/i.test(
      lower,
    );
  const mentionsScreenshot = /\b(?:screenshot|capture|snapshot|screen)\b/i.test(lower);
  const mentionsUiInspect =
    /\b(?:inspect|read|check|detect|watch|monitor)\b.*\b(?:window|ui|screen|status|finished|progress|popup|dialog)\b/i.test(
      lower,
    );

  const detectedAppId = detectAppId(text) || (mentionsAntigravity ? 'antigravity' : '');
  const wantsOpenExplicitly = /\b(?:open|launch|start)\b/i.test(lower);

  // 1. Antigravity & Controlled Application Automation / Long-Running Continuation Goals
  if (
    mentionsAntigravity ||
    ((mentionsPopup || mentionsContinueRunning || mentionsUiInspect) &&
      !/\b(?:file|folder|program|code|tests?\s+pass|build\s+errors?)\b/i.test(lower))
  ) {
    const targetAppLabel = mentionsAntigravity
      ? 'Antigravity IDE'
      : detectedAppId && contracts.open_app.allowedApps[detectedAppId]
        ? contracts.open_app.allowedApps[detectedAppId].label
        : 'Antigravity IDE';
    const processFilter =
      detectedAppId === 'vscode'
        ? 'Code'
        : detectedAppId === 'chrome'
          ? 'chrome'
          : detectedAppId === 'edge'
            ? 'msedge'
            : detectedAppId === 'notepad'
              ? 'notepad'
              : 'Antigravity';
    const titleFilter =
      detectedAppId === 'vscode'
        ? 'Visual Studio Code'
        : detectedAppId === 'chrome'
          ? 'Chrome'
          : detectedAppId === 'edge'
            ? 'Edge'
            : detectedAppId === 'notepad'
              ? 'Notepad'
              : 'Antigravity';

    const allowRoutineContinuation =
      mentionsPopup ||
      /\b(?:submit|continue|resume|handle|proceed|safe\s+continuation)\b/i.test(lower);
    const wantsUntilComplete =
      /\b(?:until|complete|finished|done|keep\s+checking|monitor|continue\s+the\s+process)\b/i.test(
        lower,
      );

    const steps = [];
    let prevStepId = null;

    if (wantsOpenExplicitly && (mentionsAntigravity || detectedAppId)) {
      const appIdToOpen = mentionsAntigravity ? 'antigravity' : detectedAppId;
      steps.push(
        createStep({
          stepId: `step-${steps.length + 1}`,
          actionId: 'open_app',
          label: `Ensure ${targetAppLabel} is open`,
          params: { appId: appIdToOpen },
          targetDisplay: targetAppLabel,
          summary: `Launch or ensure ${targetAppLabel} is available on Windows.`,
        }),
      );
      prevStepId = steps[steps.length - 1].stepId;
    }

    const detectId = `step-${steps.length + 1}`;
    steps.push(
      createStep({
        stepId: detectId,
        actionId: 'detect_app_window',
        label: `Detect running ${targetAppLabel} window`,
        params:
          detectedAppId && contracts.open_app.allowedApps[detectedAppId]
            ? { appId: detectedAppId }
            : { processName: processFilter, titleContains: titleFilter },
        dependsOn: prevStepId ? [prevStepId] : [],
        targetDisplay: targetAppLabel,
        summary: `Verify ${targetAppLabel} is running and obtain its active window details.`,
      }),
    );

    const readUiId = `step-${steps.length + 1}`;
    steps.push(
      createStep({
        stepId: readUiId,
        actionId: 'read_window_ui',
        label: `Inspect ${targetAppLabel} state & controls`,
        params: { processName: processFilter, titleContains: titleFilter, maxElements: 60 },
        dependsOn: [detectId],
        targetDisplay: targetAppLabel,
        summary: `Read accessible UI controls, visible task text, and owned dialogs for ${targetAppLabel}.`,
      }),
    );

    let lastStepId = readUiId;
    if (allowRoutineContinuation) {
      const popupId = `step-${steps.length + 1}`;
      steps.push(
        createStep({
          stepId: popupId,
          actionId: 'handle_app_popup',
          label: `Evaluate & handle ${targetAppLabel} popup dialogs`,
          params: {
            appName: targetAppLabel,
            processName: processFilter,
            titleContains: titleFilter,
            allowRoutineContinuation: true,
            preferredButtons: ['Submit', 'Continue', 'Resume', 'Proceed', 'Retry'],
          },
          dependsOn: [readUiId],
          targetDisplay: `${targetAppLabel} popups`,
          summary:
            'Inspect any open popup dialog, enforce safety policy (requiring confirmation for sensitive dialogs), and submit authorized routine continuations.',
        }),
      );
      lastStepId = popupId;
    }

    if (mentionsScreenshot || wantsUntilComplete || mentionsUiInspect) {
      const shotId = `step-${steps.length + 1}`;
      steps.push(
        createStep({
          stepId: shotId,
          actionId: 'capture_window_screenshot',
          label: `Capture ${targetAppLabel} verification screenshot`,
          params: {
            processName: processFilter,
            titleContains: titleFilter,
            label: `${processFilter.toLowerCase()}-state`,
          },
          dependsOn: [lastStepId],
          targetDisplay: `${targetAppLabel} window snapshot`,
          summary: `Save a PNG verification snapshot of ${targetAppLabel} into PersonalAI-Workspace/.astrix-screenshots.`,
        }),
      );
      lastStepId = shotId;
    }

    if (wantsUntilComplete) {
      const waitStepId = `step-${steps.length + 1}`;
      steps.push(
        createStep({
          stepId: waitStepId,
          actionId: 'wait_for_app_state',
          label: `Monitor ${targetAppLabel} task progress`,
          params: {
            processName: processFilter,
            titleContains: titleFilter,
            expectedState: 'completed',
          },
          dependsOn: [lastStepId],
          targetDisplay: `${targetAppLabel} completion monitor`,
          summary: `Check whether ${targetAppLabel} has completed, surfaced an error, or opened a continuation popup.`,
        }),
      );
    }

    const monitorConfig = wantsUntilComplete
      ? {
          enabled: true,
          processName: processFilter,
          titleContains: titleFilter,
          allowRoutineContinuation,
          maxPollCycles: 6,
          pollIntervalMs: 3000,
        }
      : null;

    const goalSummary = wantsUntilComplete
      ? `Detect ${targetAppLabel}, inspect active status & popups safely, and monitor progress until completion (bounded cycles with Pause/Resume/Cancel).`
      : `Detect ${targetAppLabel}, read accessible UI & dialogs, and verify application state.`;

    return {
      kind: 'plan',
      title: `${targetAppLabel}: ${wantsUntilComplete ? 'Monitor & Continue Task' : 'Inspect State'}`,
      summary: goalSummary,
      goalAnalysis: buildGoalMetadata({
        originalInstruction: text,
        goalSummary,
        requiredCapabilities: [
          'application_control',
          'ui_automation',
          ...(allowRoutineContinuation ? ['popup_management'] : []),
          ...(mentionsAntigravity ? ['antigravity_adapter'] : []),
          ...(wantsUntilComplete ? ['task_orchestration'] : []),
        ],
        executionMode: wantsUntilComplete ? 'long_running_monitor' : 'multi_step_workflow',
        targetApp: targetAppLabel,
        monitorConfig,
      }),
      steps,
    };
  }

  // 2. Project Build / Crash Investigation / Test Pass Workflows
  const mentionsBuildOrCrash =
    /\b(?:build\s+errors?|tests?\s+pass|failing\s+tests?|why\s+(?:the\s+)?(?:app|application|build)\s+is\s+crashing|investigate.*crash|inspect\s+.*project)\b/i.test(
      lower,
    );
  if (mentionsBuildOrCrash) {
    const rootId = detectWorkspaceRoot(text);
    const workspaceRelativePath = extractTargetProjectPath(text);
    const wantsLint = /\blint\b/i.test(lower);
    const wantsBuild = /\bbuild\b/i.test(lower);
    const runner = wantsLint ? 'npm_lint' : wantsBuild ? 'npm_build' : 'npm_test';

    const steps = [];
    if (wantsOpenExplicitly && detectedAppId === 'vscode') {
      steps.push(
        createStep({
          stepId: 'step-1',
          actionId: 'open_in_vscode',
          label: `Open workspace "${workspaceRelativePath}" in VS Code`,
          params: { rootId, workspaceRelativePath },
          targetDisplay: `${rootId}/${workspaceRelativePath}`,
        }),
      );
    }

    const inspectId = `step-${steps.length + 1}`;
    steps.push(
      createStep({
        stepId: inspectId,
        actionId: 'inspect_workspace_project',
        label: `Inspect workspace project "${workspaceRelativePath}"`,
        params: { rootId, workspaceRelativePath },
        dependsOn: steps.length > 0 ? ['step-1'] : [],
        targetDisplay: `${rootId}/${workspaceRelativePath}`,
        summary: `List files, manifests, and available scripts in ${rootId}/${workspaceRelativePath}.`,
      }),
    );

    steps.push(
      createStep({
        stepId: `step-${steps.length + 1}`,
        actionId: 'run_workspace_program',
        label: `Run ${runner} diagnostics (requires confirmation)`,
        params: {
          rootId,
          workspaceRelativePath,
          runner,
        },
        dependsOn: [inspectId],
        targetDisplay: `${runner} in ${rootId}/${workspaceRelativePath}`,
        summary: `Execute allowlisted ${runner} script to collect real build/test diagnostics after your explicit confirmation.`,
      }),
    );

    const goalSummary = `Inspect project "${workspaceRelativePath}" inside ${rootId} and run ${runner} checks to diagnose errors.`;
    return {
      kind: 'plan',
      title: `Project Diagnostics: ${workspaceRelativePath}`,
      summary: goalSummary,
      goalAnalysis: buildGoalMetadata({
        originalInstruction: text,
        goalSummary,
        requiredCapabilities: ['code_and_ide', 'program_execution', 'task_orchestration'],
        executionMode: 'multi_step_workflow',
        targetApp: 'Workspace Project',
      }),
      steps,
    };
  }

  return null;
}

export function diagnoseCapabilityGap(text) {
  const lower = (text || '').toLowerCase();
  const missing = [];

  if (/\b(?:send|email|gmail|outlook|whatsapp\s+message|dm\s+to|text\s+message)\b/i.test(lower)) {
    missing.push(CAPABILITIES.external_messaging);
  }
  if (/\b(?:install|setup|msi|winget|apt|download\s+and\s+install)\b/i.test(lower)) {
    missing.push(CAPABILITIES.software_installation);
  }
  if (/\b(?:registry|dark\s+mode|light\s+mode|uac|firewall|wifi|bluetooth|restart\s+pc|shutdown)\b/i.test(lower)) {
    missing.push(CAPABILITIES.os_settings_mutation);
  }

  const validMissing = missing.filter(Boolean);
  if (validMissing.length > 0) {
    const reasons = validMissing.map((cap) => `${cap.label}: ${cap.missingReason}`).join(' ');
    return {
      kind: 'unsupported_capability',
      title: 'Capability Unavailable or Restricted',
      summary: `${reasons} ASTRIX will not pretend this action completed.`,
      goalAnalysis: buildGoalMetadata({
        originalInstruction: text,
        goalSummary: `Requested capability is blocked or unavailable: ${validMissing.map((c) => c.label).join(', ')}`,
        requiredCapabilities: validMissing.map((c) => c.id),
        executionMode: 'unsupported_capability',
      }),
      missingCapabilities: validMissing,
      steps: [],
    };
  }

  return {
    kind: 'unsupported_capability',
    title: 'Clarification or Integration Needed',
    summary:
      'ASTRIX understood your request as a freeform goal, but could not map it to an unambiguous target application, workspace file, or registered Windows capability. Specify the target app (e.g., Antigravity, VS Code, Chrome), workspace folder (Documents, Desktop, Downloads), or specific control action you want ASTRIX to automate.',
    goalAnalysis: buildGoalMetadata({
      originalInstruction: text,
      goalSummary: `Needs clearer target app, workspace root, or supported UI/file capability for: "${text.slice(0, 120)}"`,
      requiredCapabilities: ['task_orchestration'],
      executionMode: 'clarification',
    }),
    missingCapabilities: [],
    steps: [],
  };
}
