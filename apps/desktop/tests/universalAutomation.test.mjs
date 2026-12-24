import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { buildExecutionPlan } from '../src/data/taskPlanner.js';
import { TASK_LIFECYCLE_STATES, runOrchestratedPlan } from '../src/services/taskOrchestrator.js';

const require = createRequire(import.meta.url);
const sharedActions = require('../../../shared/actions.cjs');
const { classifyDialogOrControl } = require('../../../shared/popupPolicy.cjs');
const { executeDeviceAction } = require('../electron/deviceAgent.cjs');
const { summarizeWindowObservation } = require('../electron/adapters/antigravityAdapter.cjs');

describe('ASTRIX Universal Automation Core, UIA, Popup Governance & Orchestrator', () => {
  let tempRoot;
  let mockElectronApp;

  before(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'astrix-universal-test-'));
    fs.mkdirSync(path.join(tempRoot, 'Documents'), { recursive: true });
    fs.mkdirSync(path.join(tempRoot, 'Desktop'), { recursive: true });
    fs.mkdirSync(path.join(tempRoot, 'Downloads'), { recursive: true });
    mockElectronApp = {
      getPath(key) {
        if (key === 'documents') return path.join(tempRoot, 'Documents');
        if (key === 'desktop') return path.join(tempRoot, 'Desktop');
        if (key === 'downloads') return path.join(tempRoot, 'Downloads');
        return tempRoot;
      },
    };
  });

  after(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('plans complex Antigravity popup & monitor goal without falling back to "Could not build an executable device plan"', () => {
    const plan = buildExecutionPlan(
      'In Antigravity, the task is running. If a popup appears, submit it when appropriate. Continue the process until the task is complete.',
    );
    assert.ok(plan);
    assert.equal(plan.kind, 'plan');
    assert.equal(plan.goalAnalysis?.executionMode, 'long_running_monitor');
    assert.equal(plan.goalAnalysis?.targetApp, 'Antigravity IDE');
    assert.ok(plan.steps.some((s) => s.actionId === 'detect_app_window'));
    assert.ok(plan.steps.some((s) => s.actionId === 'read_window_ui'));
    assert.ok(plan.steps.some((s) => s.actionId === 'handle_app_popup'));
    assert.ok(plan.steps.some((s) => s.actionId === 'capture_window_screenshot'));
    assert.ok(plan.steps.some((s) => s.actionId === 'wait_for_app_state'));
    assert.equal(plan.goalAnalysis?.monitorConfig?.enabled, true);

    for (const step of plan.steps) {
      const check = sharedActions.validateActionRequest({
        requestId: step.requestId,
        actionId: step.actionId,
        params: step.params,
      });
      assert.equal(check.valid, true, `Contract failed for ${step.actionId}: ${check.error}`);
    }
  });

  it('plans multi-step coding workflow with confirmed program execution and project diagnostics', () => {
    const javaPlan = buildExecutionPlan(
      'Open VS Code, create a folder named MyProject on Desktop, create Main.java, write a factorial program, and run it.',
    );
    assert.equal(javaPlan.kind, 'plan');
    const actionIds = javaPlan.steps.map((s) => s.actionId);
    assert.deepEqual(actionIds, [
      'create_folder',
      'write_file',
      'verify_file',
      'open_in_vscode',
      'run_workspace_program',
    ]);
    const runStep = javaPlan.steps[4];
    assert.equal(runStep.requiresConfirmation, true);
    assert.equal(runStep.params.runner, 'java_run');
    assert.equal(runStep.params.rootId, 'desktop');

    const diagPlan = buildExecutionPlan('Open a project and inspect its build errors.');
    assert.equal(diagPlan.kind, 'plan');
    assert.ok(diagPlan.steps.some((s) => s.actionId === 'inspect_workspace_project'));
    assert.ok(diagPlan.steps.some((s) => s.actionId === 'run_workspace_program'));

    const missingCap = buildExecutionPlan('Install Adobe Photoshop on my computer.');
    assert.ok(
      missingCap.kind === 'blocked' || missingCap.kind === 'unsupported_capability',
    );
    assert.match(missingCap.summary, /install/i);
  });

  it('enforces Smart Popup Governance: allows authorized routine continuation, forces confirmation on sensitive or ambiguous dialogs', async () => {
    const routineAllowed = classifyDialogOrControl({
      ownerApp: 'Antigravity IDE',
      dialogTitle: 'Task Continuation',
      dialogText: 'Step completed. Continue running next verification check?',
      controlName: 'Continue',
      taskAuthorizedForContinuation: true,
    });
    assert.equal(routineAllowed.decision, 'allow_routine_continuation');
    assert.equal(routineAllowed.requiresConfirmation, false);

    const sensitiveBlocked = classifyDialogOrControl({
      ownerApp: 'Antigravity IDE',
      dialogTitle: 'Confirm Package Install',
      dialogText: 'Install system driver package and overwrite config?',
      controlName: 'Continue',
      taskAuthorizedForContinuation: true,
    });
    assert.equal(sensitiveBlocked.decision, 'require_confirmation');
    assert.equal(sensitiveBlocked.requiresConfirmation, true);

    const authBlocked = classifyDialogOrControl({
      ownerApp: 'Antigravity IDE',
      dialogTitle: 'Sign In Required',
      dialogText: 'Enter password or OTP to authorize deployment',
      controlName: 'Submit',
      taskAuthorizedForContinuation: true,
    });
    assert.equal(authBlocked.requiresConfirmation, true);

    // Device Agent handle_app_popup end-to-end with controlled mock UIA
    let popupOpen = true;
    const mockUiaRoutine = {
      async readWindowUi() {
        return {
          ok: true,
          window: { pid: 99, processName: 'Antigravity IDE', title: 'Antigravity IDE' },
          rendererAccessibilityExposed: true,
          texts: ['Working on task'],
          buttons: [{ name: 'Continue', controlType: 'Button' }],
          dialogs: popupOpen
            ? [
                {
                  handle: 123,
                  title: 'Continue Task',
                  texts: ['Ready to proceed with test run'],
                  buttons: [{ name: 'Continue', controlType: 'Button' }],
                },
              ]
            : [],
        };
      },
      async clickUiControl({ controlName }) {
        assert.equal(controlName, 'Continue');
        popupOpen = false;
        return { ok: true, controlName: 'Continue', method: 'InvokePattern', window: { title: 'Antigravity IDE' } };
      },
    };

    const routineExec = await executeDeviceAction(
      {
        requestId: 'pop-routine-1',
        actionId: 'handle_app_popup',
        params: {
          appName: 'Antigravity IDE',
          processName: 'Antigravity',
          allowRoutineContinuation: true,
          preferredButtons: ['Continue', 'Submit'],
        },
      },
      { app: mockElectronApp, uiAutomation: mockUiaRoutine },
    );
    assert.equal(routineExec.ok, true);
    assert.equal(routineExec.details.popupHandled, true);
    assert.equal(routineExec.details.verifiedClosed, true);

    const mockUiaSensitive = {
      async readWindowUi() {
        return {
          ok: true,
          window: { pid: 99, processName: 'Antigravity IDE', title: 'Antigravity IDE' },
          rendererAccessibilityExposed: true,
          dialogs: [
            {
              handle: 456,
              title: 'Delete Workspace Files?',
              texts: ['This will permanently delete 12 source files and publish release.'],
              buttons: [{ name: 'Continue', controlType: 'Button' }],
            },
          ],
        };
      },
      async clickUiControl() {
        throw new Error('Must NOT auto-click sensitive dialog');
      },
    };

    const sensitiveExec = await executeDeviceAction(
      {
        requestId: 'pop-sens-1',
        actionId: 'handle_app_popup',
        params: {
          appName: 'Antigravity IDE',
          processName: 'Antigravity',
          allowRoutineContinuation: true,
        },
      },
      { app: mockElectronApp, uiAutomation: mockUiaSensitive },
    );
    assert.equal(sensitiveExec.ok, false);
    assert.equal(sensitiveExec.status, 'confirmation_required');
  });

  it('requires explicit confirmation for run_workspace_program and safely executes node_run inside temp workspace when approved', async () => {
    const folderRes = await executeDeviceAction(
      {
        requestId: 'prog-1',
        actionId: 'create_folder',
        params: { rootId: 'desktop', relativePath: 'FactTest' },
      },
      { app: mockElectronApp },
    );
    assert.equal(folderRes.ok, true);

    const writeRes = await executeDeviceAction(
      {
        requestId: 'prog-2',
        actionId: 'write_file',
        params: {
          rootId: 'desktop',
          relativePath: 'FactTest/fact.js',
          content: 'function fact(n){return n<=1?1:n*fact(n-1);} console.log("FACT_5=" + fact(5));',
          overwrite: false,
        },
      },
      { app: mockElectronApp },
    );
    assert.equal(writeRes.ok, true);

    const inspectRes = await executeDeviceAction(
      {
        requestId: 'prog-2b',
        actionId: 'inspect_workspace_project',
        params: { rootId: 'desktop', workspaceRelativePath: 'FactTest' },
      },
      { app: mockElectronApp },
    );
    assert.equal(inspectRes.ok, true);
    assert.ok(inspectRes.details.jsFiles.includes('fact.js'));

    // Unapproved execution MUST require confirmation
    const gatedRes = await executeDeviceAction(
      {
        requestId: 'prog-3',
        actionId: 'run_workspace_program',
        params: {
          rootId: 'desktop',
          workspaceRelativePath: 'FactTest',
          runner: 'node_run',
          entryFile: 'FactTest/fact.js',
        },
        userApproved: false,
      },
      { app: mockElectronApp },
    );
    assert.equal(gatedRes.ok, false);
    assert.equal(gatedRes.status, 'confirmation_required');

    // Approved real execution verifies actual stdout
    const runRes = await executeDeviceAction(
      {
        requestId: 'prog-4',
        actionId: 'run_workspace_program',
        params: {
          rootId: 'desktop',
          workspaceRelativePath: 'FactTest',
          runner: 'node_run',
          entryFile: 'FactTest/fact.js',
        },
        userApproved: true,
      },
      { app: mockElectronApp },
    );
    assert.equal(runRes.ok, true);
    assert.match(runRes.details.stdout, /FACT_5=120/);
  });

  it('orchestrates long-running lifecycle transitions: retries, pause, resume without duplicates, monitoring, and cancel', async () => {
    const lifecycleHistory = [];
    const executionCalls = [];
    const control = { paused: false, cancelled: false };

    const plan = {
      title: 'Long-Running Orchestrator Test',
      goalAnalysis: {
        monitorConfig: {
          enabled: true,
          processName: 'Antigravity',
          titleContains: 'Antigravity',
          allowRoutineContinuation: true,
          maxPollCycles: 2,
          pollIntervalMs: 10,
        },
      },
      steps: [
        {
          stepId: 'step-1',
          requestId: 'orc-1',
          actionId: 'detect_app_window',
          label: 'Detect window',
          params: { appId: 'antigravity' },
          dependsOn: [],
          permissionCategory: 'normal',
          settingsGroup: 'safeActions',
          requiresConfirmation: false,
          status: 'pending',
        },
        {
          stepId: 'step-2',
          requestId: 'orc-2',
          actionId: 'wait_for_app_state',
          label: 'Check status',
          params: { processName: 'Antigravity', expectedState: 'completed' },
          dependsOn: ['step-1'],
          permissionCategory: 'normal',
          settingsGroup: 'safeActions',
          requiresConfirmation: false,
          status: 'pending',
        },
      ],
    };

    let step1Attempts = 0;
    const pausedResult = await runOrchestratedPlan({
      taskId: 'task-orch-1',
      initialPlan: plan,
      permissions: { allowSafeActions: true, allowWorkspaceFiles: true },
      controlRef: { current: control },
      retryDelayMs: 5,
      monitorIntervalMs: 5,
      onLifecycleChange: (state) => lifecycleHistory.push(state),
      executeStep: async (req) => {
        executionCalls.push(req.actionId);
        if (req.actionId === 'detect_app_window') {
          step1Attempts += 1;
          if (step1Attempts === 1) {
            return { ok: false, status: 'error', message: 'Transient UIA miss' };
          }
          // Trigger user pause immediately after step-1 succeeds
          control.paused = true;
          return { ok: true, status: 'executed', message: 'Found window' };
        }
        return {
          ok: true,
          status: 'executed',
          message: 'Completed',
          details: { state: 'completed' },
        };
      },
    });

    assert.equal(pausedResult.lifecycleState, TASK_LIFECYCLE_STATES.PAUSED);
    assert.equal(pausedResult.steps[0].status, 'executed');
    assert.equal(pausedResult.steps[1].status, 'pending');
    assert.ok(lifecycleHistory.includes(TASK_LIFECYCLE_STATES.RETRYING));

    // Resume: must NOT re-execute already completed step-1!
    control.paused = false;
    const resumeCalls = [];
    const resumedResult = await runOrchestratedPlan({
      taskId: 'task-orch-1',
      initialPlan: pausedResult,
      permissions: { allowSafeActions: true, allowWorkspaceFiles: true },
      controlRef: { current: control },
      retryDelayMs: 5,
      monitorIntervalMs: 5,
      executeStep: async (req) => {
        resumeCalls.push(req.actionId);
        return {
          ok: true,
          status: 'executed',
          message: 'Task finished',
          details: { state: 'completed' },
        };
      },
    });

    assert.deepEqual(resumeCalls, ['wait_for_app_state']);
    assert.equal(resumedResult.lifecycleState, TASK_LIFECYCLE_STATES.COMPLETED);
    assert.equal(
      summarizeWindowObservation({ ok: true, rendererAccessibilityExposed: false, window: { processName: 'Antigravity IDE', title: 'Antigravity IDE' }, dialogs: [] }).state,
      'opaque_renderer',
    );
  });
});
