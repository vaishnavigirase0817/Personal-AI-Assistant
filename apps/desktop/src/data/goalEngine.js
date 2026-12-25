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
  const unquotedProject = text.match(
    /(?:project|workspace)\s+(?:named|called\s+)?([A-Za-z0-9_-]{2,60})(?=\s*(?:,|;|and\b|then\b|$))/i,
  );
  if (unquotedProject && unquotedProject[1] && !/^(?:is|with|for|to|and)$/i.test(unquotedProject[1])) {
    return unquotedProject[1].trim();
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

export function extractConversationContext(messages = []) {
  const ctx = {
    lastApp: '',
    lastProcessName: '',
    lastRootId: '',
    lastFolder: '',
    lastFile: '',
    lastTargetPath: '',
    lastWorkspace: '',
    lastUrl: '',
  };
  if (!Array.isArray(messages)) {
    return ctx;
  }
  const recent = messages.slice(-8);
  for (const msg of recent) {
    const plan = msg?.plan;
    if (plan?.goalAnalysis?.targetApp) {
      ctx.lastApp = plan.goalAnalysis.targetApp;
    }
    const steps = Array.isArray(plan?.steps) ? plan.steps : [];
    for (const step of steps) {
      const p = step?.params || {};
      const d = step?.result?.details || {};
      if (p.appId) ctx.lastApp = p.appId;
      if (p.appQuery) ctx.lastApp = p.appQuery;
      if (p.processName) ctx.lastProcessName = p.processName;
      if (p.rootId) ctx.lastRootId = p.rootId;
      if (p.workspaceRelativePath) ctx.lastWorkspace = p.workspaceRelativePath;
      if (p.url) ctx.lastUrl = p.url;
      if (d.newPath) ctx.lastTargetPath = d.newPath;
      else if (d.destPath) ctx.lastTargetPath = d.destPath;
      else if (d.targetPath) ctx.lastTargetPath = d.targetPath;
      else if (d.matches?.[0]?.fullPath) {
        ctx.lastTargetPath = d.matches[0].fullPath;
        ctx.lastRootId = d.matches[0].rootId || ctx.lastRootId;
        if (d.matches[0].type === 'folder') ctx.lastFolder = d.matches[0].relativePath;
        else ctx.lastFile = d.matches[0].relativePath;
      }
      if (step.actionId === 'create_folder' && p.relativePath) {
        ctx.lastFolder = p.relativePath;
        ctx.lastWorkspace = p.relativePath;
      }
      if ((step.actionId === 'write_file' || step.actionId === 'edit_workspace_file' || step.actionId === 'read_file') && p.relativePath) {
        ctx.lastFile = p.relativePath;
      }
    }
  }
  return ctx;
}

function extractDeletionSpec(text, detectWorkspaceRoot) {
  const lower = text.toLowerCase();
  const hasDeleteVerb =
    /\b(?:delete|remove|trash|erase)\b/i.test(lower) ||
    (/\bmove\b/i.test(lower) && /\brecycle\s*bin\b/i.test(lower));
  if (!hasDeleteVerb || /\b(?:conversation|chat|history|popup|notification)\b/i.test(lower)) {
    return null;
  }

  const method =
    /\b(?:permanently|permanent\s+delet|erase\s+forever|skip\s+(?:the\s+)?recycle\s*bin|without\s+recycle\s*bin)\b/i.test(
      lower,
    )
      ? 'permanent'
      : 'recycle_bin';

  const expectedType = /\b(?:folder|directory|dir)\b/i.test(lower)
    ? 'folder'
    : /\bfile\b/i.test(lower)
      ? 'file'
      : 'auto';

  // 1. Explicit absolute Windows path (supports spaces, e.g., C:\Users\ban mata\OneDrive\Desktop\College Projects)
  const quotedAbsMatch = text.match(/["']([A-Za-z]:[\\/][^"'\n]+?)["']/);
  const unquotedAbsMatch = text.match(
    /\b([A-Za-z]:[\\/][^\n"<>|*?;]+?)(?=\s+(?:to\s+(?:the\s+)?recycle\s*bin|permanently|permanent)\b|\s*$)/i,
  );
  const rawAbsPath = (quotedAbsMatch?.[1] || unquotedAbsMatch?.[1] || '')
    .trim()
    .replace(/[.!?]+$/, '')
    .trim();

  if (rawAbsPath) {
    if (/[\\/](?:\.\.)(?:[\\/]|$)/.test(rawAbsPath)) {
      return {
        kind: 'blocked',
        summary: 'Path traversal ("..") is strictly blocked for file and folder deletion.',
      };
    }
    if (/^[A-Za-z]:[\\/]*$/.test(rawAbsPath)) {
      return {
        kind: 'blocked',
        summary: 'Drive roots cannot be deleted.',
      };
    }
    return {
      kind: 'target',
      targetPath: rawAbsPath.replace(/\//g, '\\'),
      expectedType,
      method,
    };
  }

  // 2. Named relative item inside authorized root
  const explicitRootMatch = lower.match(/\b(desktop|documents|downloads)\b/);
  const explicitRoot = explicitRootMatch ? explicitRootMatch[1] : null;

  let relativeName = '';
  const namedMatch = text.match(
    /(?:folder|directory|file)\s+(?:named|called)\s+["']?([A-Za-z0-9 _./\\-]+?)["']?(?=\s+(?:from|in|on|inside|at|to\s+(?:the\s+)?recycle|permanently)\b|$)/i,
  );
  const fileExtMatch = text.match(
    /(?:delete|remove|trash|erase|move)\s+(?:the\s+)?(?:file\s+)?["']?([A-Za-z0-9 _./\\-]+\.[A-Za-z0-9]{1,8})["']?(?=\s+(?:from|in|on|inside|to\s+(?:the\s+)?recycle|permanently)\b|$)/i,
  );
  const folderAfterVerbMatch = text.match(
    /(?:delete|remove|trash|erase)\s+(?:the\s+)?(?:folder|directory)\s+(?!named\b|called\b|from\b|on\b|in\b|at\b|to\b)["']?([A-Za-z0-9 _-]+?)["']?(?=\s+(?:from|in|on|inside|to\s+(?:the\s+)?recycle|permanently)\b|$)/i,
  );

  relativeName = (namedMatch?.[1] || fileExtMatch?.[1] || folderAfterVerbMatch?.[1] || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/[.!?]+$/, '')
    .trim();

  if (
    !relativeName ||
    /^(?:it|this|that|selected|the\s+selected|this\s+folder|selected\s+folder|my\s+folder|folder|file)$/i.test(
      relativeName,
    )
  ) {
    return {
      kind: 'clarification',
      title: 'Exact Target Path Needed Before Deletion',
      summary:
        'Please specify the exact folder/file name and location (e.g., "Delete the folder named College Projects on Desktop" or "Delete C:\\Users\\...\\College Projects"). ASTRIX never guesses which file or folder to delete.',
    };
  }

  const rootId =
    explicitRoot || (expectedType === 'folder' ? 'desktop' : detectWorkspaceRoot(text));

  return {
    kind: 'target',
    rootId,
    relativePath: relativeName,
    expectedType,
    method,
  };
}

export function buildDeletionGoalPlan(text, { createStep, detectWorkspaceRoot }) {
  const spec = extractDeletionSpec(text, detectWorkspaceRoot);
  if (!spec) {
    return null;
  }
  if (spec.kind === 'blocked' || spec.kind === 'clarification') {
    return {
      kind: spec.kind,
      title: spec.title || 'Deletion Blocked by Safety Policy',
      summary: spec.summary,
      goalAnalysis: buildGoalMetadata({
        originalInstruction: text,
        goalSummary: spec.summary,
        requiredCapabilities: ['file_management'],
        executionMode: spec.kind === 'clarification' ? 'clarification' : 'unsupported_capability',
      }),
      steps: [],
    };
  }

  const targetParams = spec.targetPath
    ? { targetPath: spec.targetPath, expectedType: spec.expectedType, method: spec.method }
    : {
        rootId: spec.rootId,
        relativePath: spec.relativePath,
        expectedType: spec.expectedType,
        method: spec.method,
      };
  const targetDisplay = spec.targetPath || `${spec.rootId}/${spec.relativePath}`;
  const methodDisplay =
    spec.method === 'permanent' ? 'Permanent deletion (non-recoverable)' : 'Move to Recycle Bin';
  const typeLabel =
    spec.expectedType === 'folder' ? 'folder' : spec.expectedType === 'file' ? 'file' : 'item';

  const step1 = createStep({
    stepId: 'step-1',
    actionId: 'inspect_delete_target',
    label: `Inspect target ${typeLabel} before confirmation`,
    params: targetParams,
    targetDisplay,
    summary: `Verify ${targetDisplay} exists, check nested contents, and validate protection rules without altering disk.`,
  });

  const step2 = createStep({
    stepId: 'step-2',
    actionId: 'delete_path',
    label:
      spec.method === 'permanent'
        ? `Permanently delete ${targetDisplay}`
        : `Move ${targetDisplay} to Recycle Bin`,
    params: targetParams,
    dependsOn: ['step-1'],
    targetDisplay,
    summary: `${methodDisplay}: ${targetDisplay}`,
  });

  const goalSummary = `Inspect ${targetDisplay}, enforce protected-path validation, and await explicit confirmation to ${
    spec.method === 'permanent' ? 'permanently delete' : 'move it to the Windows Recycle Bin'
  }.`;

  return {
    kind: 'plan',
    title: `${spec.method === 'permanent' ? 'Permanent Delete' : 'Recycle Bin'}: ${
      spec.targetPath ? spec.targetPath.split(/[\\/]/).pop() : spec.relativePath
    }`,
    summary: goalSummary,
    goalAnalysis: buildGoalMetadata({
      originalInstruction: text,
      goalSummary,
      requiredCapabilities: ['file_management', 'task_orchestration'],
      executionMode: 'multi_step_workflow',
      targetApp: 'Windows Filesystem',
    }),
    steps: [step1, step2],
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

  // 2. Project Build / Crash Investigation / Test Pass Workflows (generalized with runtime runner binding)
  const mentionsBuildOrCrash =
    /\b(?:build\s+errors?|tests?\s+pass|failing\s+tests?|run\s+(?:its|the|all)?\s*tests?|run\s+lint|inspect\s+(?:the\s+)?(?:code|project)|why\s+(?:the\s+)?(?:app|application|build)\s+is\s+crashing|investigate.*crash|debug\s+and\s+fix|fix\s+(?:the\s+)?errors?)\b/i.test(
      lower,
    );
  if (mentionsBuildOrCrash) {
    const rootId = detectWorkspaceRoot(text);
    const explicitProject = extractTargetProjectPath(text);
    const hasExplicitName =
      explicitProject !== 'PersonalAI-Workspace' ||
      /\b(?:personalai-workspace)\b/i.test(lower);
    const workspaceRelativePath = hasExplicitName
      ? explicitProject
      : helpers.context?.lastWorkspace || 'PersonalAI-Workspace';
    const wantsLint = /\blint\b/i.test(lower);
    const wantsBuild = /\bbuild\b/i.test(lower);
    const runner = wantsLint ? 'npm_lint' : wantsBuild ? 'npm_build' : 'auto';

    const steps = [];
    let searchProjectStepId = null;

    if (!hasExplicitName && !helpers.context?.lastWorkspace) {
      const genericFolderMatch = text.match(/\bproject\s+(?:named|called)\s+["']?([A-Za-z0-9 _-]+?)["']?(?=\s+(?:and|in|on|$))/i);
      if (genericFolderMatch?.[1]) {
        searchProjectStepId = `step-${steps.length + 1}`;
        steps.push(
          createStep({
            stepId: searchProjectStepId,
            actionId: 'search_files',
            label: `Locate project folder "${genericFolderMatch[1].trim()}"`,
            params: { query: genericFolderMatch[1].trim(), targetType: 'folder', maxResults: 5 },
            targetDisplay: genericFolderMatch[1].trim(),
          }),
        );
      }
    }

    if (wantsOpenExplicitly && detectedAppId === 'vscode') {
      steps.push(
        createStep({
          stepId: `step-${steps.length + 1}`,
          actionId: 'open_in_vscode',
          label: `Open workspace "${workspaceRelativePath}" in VS Code`,
          params: { rootId, workspaceRelativePath },
          dependsOn: searchProjectStepId ? [searchProjectStepId] : [],
          ...(searchProjectStepId
            ? { bindFromStep: { sourceStepId: searchProjectStepId, kind: 'open_workspace_target' } }
            : {}),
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
        dependsOn: steps.length > 0 ? [steps[steps.length - 1].stepId] : [],
        ...(searchProjectStepId
          ? { bindFromStep: { sourceStepId: searchProjectStepId, kind: 'open_workspace_target' } }
          : {}),
        targetDisplay: `${rootId}/${workspaceRelativePath}`,
        summary: `List files, manifests, and available scripts in ${rootId}/${workspaceRelativePath}.`,
      }),
    );

    steps.push(
      createStep({
        stepId: `step-${steps.length + 1}`,
        actionId: 'run_workspace_program',
        label: `Run ${runner === 'auto' ? 'project tests/program' : runner} (requires confirmation)`,
        params: {
          rootId,
          workspaceRelativePath,
          runner: runner === 'auto' ? 'npm_test' : runner,
        },
        dependsOn: [inspectId],
        bindFromStep: { sourceStepId: inspectId, kind: 'project_runner' },
        targetDisplay: `${runner} in ${rootId}/${workspaceRelativePath}`,
        summary: `Inspect project runners and execute tests/program diagnostics after your explicit confirmation.`,
      }),
    );

    const goalSummary = `Inspect project "${workspaceRelativePath}" inside ${rootId}${wantsOpenExplicitly && detectedAppId === 'vscode' ? ', open in VS Code,' : ''} and run tests/checks to verify results.`;
    return {
      kind: 'plan',
      title: `Project Workflow: ${workspaceRelativePath}`,
      summary: goalSummary,
      goalAnalysis: buildGoalMetadata({
        originalInstruction: text,
        goalSummary,
        requiredCapabilities: ['code_and_ide', 'program_execution', 'task_orchestration'],
        executionMode: 'multi_step_workflow',
        targetApp: wantsOpenExplicitly && detectedAppId === 'vscode' ? 'Visual Studio Code' : 'Workspace Project',
      }),
      steps,
    };
  }

  return null;
}

export function diagnoseCapabilityGap(text) {
  const lower = (text || '').toLowerCase();
  const missing = [];

  if (/\b(?:install|setup|msi|winget|apt|download\s+and\s+install|elevate|administrator|uac)\b/i.test(lower)) {
    missing.push(CAPABILITIES.software_installation);
  }
  if (/\b(?:registry|dark\s+mode|light\s+mode|uac|firewall|wifi|bluetooth|restart\s+pc|shutdown|security\s+policy)\b/i.test(lower)) {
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
      'ASTRIX understood your instruction as a general desktop goal, but needs a clearer target app, file/folder name, or action (for example: an app name to launch or manage, a file to search/rename/move/open, a URL to visit or summarize, or a workspace project to test).',
    goalAnalysis: buildGoalMetadata({
      originalInstruction: text,
      goalSummary: `Needs clearer target app, file/folder, or supported UI capability for: "${text.slice(0, 120)}"`,
      requiredCapabilities: ['task_orchestration'],
      executionMode: 'clarification',
    }),
    missingCapabilities: [],
    steps: [],
  };
}
