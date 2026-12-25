import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { extractConversationContext } from '../src/data/goalEngine.js';
import { buildExecutionPlan, buildPlanFromAiResponse } from '../src/data/taskPlanner.js';
import { TASK_LIFECYCLE_STATES, runOrchestratedPlan } from '../src/services/taskOrchestrator.js';
import { parseSpokenTranscript } from '../src/services/voiceEngine.js';

const require = createRequire(import.meta.url);
const sharedActions = require('../../../shared/actions.cjs');
const { executeDeviceAction } = require('../electron/deviceAgent.cjs');

describe('Phase 5B — General-Purpose Desktop Automation Engine (12 Acceptance Scenarios & Security)', () => {
  let tempRoot;
  let mockElectronApp;

  before(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'astrix-phase5b-'));
    fs.mkdirSync(path.join(tempRoot, 'Desktop'), { recursive: true });
    fs.mkdirSync(path.join(tempRoot, 'Documents'), { recursive: true });
    fs.mkdirSync(path.join(tempRoot, 'Downloads'), { recursive: true });

    mockElectronApp = {
      getPath(key) {
        if (key === 'desktop') return path.join(tempRoot, 'Desktop');
        if (key === 'documents') return path.join(tempRoot, 'Documents');
        if (key === 'downloads') return path.join(tempRoot, 'Downloads');
        return tempRoot;
      },
    };
  });

  after(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('Scenario 1: Discovers and opens Git Bash from Desktop dynamically (through both Chat and Voice)', async () => {
    const fakeGitBashLnk = path.join(tempRoot, 'Desktop', 'Git Bash.lnk');
    fs.writeFileSync(fakeGitBashLnk, 'shortcut-placeholder');

    const chatPlan = buildExecutionPlan('Open Git Bash from Desktop');
    const voiceParsed = parseSpokenTranscript('ASTRIX, open Git Bash from my Desktop', { wakeWordRequired: true });
    assert.equal(voiceParsed.ignored, false);
    const voicePlan = buildExecutionPlan(voiceParsed.commandText);

    assert.equal(chatPlan.kind, 'plan');
    assert.deepEqual(
      chatPlan.steps.map((s) => s.actionId),
      ['discover_applications', 'launch_application'],
    );
    assert.deepEqual(
      voicePlan.steps.map((s) => s.actionId),
      ['discover_applications', 'launch_application'],
    );

    const openedTargets = [];
    const resultPlan = await runOrchestratedPlan({
      taskId: 's1-gitbash',
      initialPlan: voicePlan,
      permissions: { allowSafeActions: true, allowWorkspaceFiles: true },
      executeStep: (payload) =>
        executeDeviceAction(payload, {
          app: mockElectronApp,
          osHomedir: () => tempRoot,
          shell: {
            openPath: async (p) => {
              openedTargets.push(p);
              return '';
            },
          },
          uiAutomation: {
            discoverApplications: async ({ query, source }) => ({
              ok: true,
              apps: query.toLowerCase().includes('git bash')
                ? [{ name: 'Git Bash', source: source === 'desktop' ? 'desktop' : 'start_menu', shortcutPath: fakeGitBashLnk, executablePath: 'C:\\Program Files\\Git\\git-bash.exe', appUserModelId: '' }]
                : [],
            }),
            listWindows: async ({ processName }) =>
              processName === 'mintty'
                ? { ok: true, windows: [{ pid: 9012, processName: 'mintty', title: 'MINGW64:/c/Users' }] }
                : { ok: true, windows: [] },
          },
        }),
    });

    assert.equal(resultPlan.lifecycleState, TASK_LIFECYCLE_STATES.COMPLETED);
    assert.equal(openedTargets[0], fakeGitBashLnk);
    assert.equal(resultPlan.steps[1].result.details.verified, true);
  });

  it('Scenario 2 & 3: Opens Chrome & searches, minimizes Chrome & maximizes VS Code', async () => {
    const searchPlan = buildExecutionPlan('Open Chrome and search for modern web security');
    assert.equal(searchPlan.kind, 'plan');
    assert.deepEqual(searchPlan.steps.map((s) => s.actionId), ['open_app', 'open_url']);

    const winPlan = buildExecutionPlan('Minimize Chrome and maximize VS Code');
    assert.equal(winPlan.kind, 'plan');
    assert.deepEqual(winPlan.steps.map((s) => s.actionId), ['manage_window', 'manage_window']);
    assert.equal(winPlan.steps[0].params.operation, 'minimize');
    assert.equal(winPlan.steps[0].params.appId, 'chrome');
    assert.equal(winPlan.steps[1].params.operation, 'maximize');
    assert.equal(winPlan.steps[1].params.appId, 'vscode');

    const winCalls = [];
    const execWin = await runOrchestratedPlan({
      taskId: 's3-win',
      initialPlan: winPlan,
      permissions: { allowSafeActions: true },
      executeStep: (payload) =>
        executeDeviceAction(payload, {
          app: mockElectronApp,
          uiAutomation: {
            manageWindow: async (args) => {
              winCalls.push(args);
              return {
                ok: true,
                verified: true,
                window: { processName: args.processName, title: args.titleContains || args.processName },
              };
            },
          },
        }),
    });
    assert.equal(execWin.lifecycleState, TASK_LIFECYCLE_STATES.COMPLETED);
    assert.equal(winCalls.length, 2);
    assert.equal(winCalls[0].operation, 'minimize');
    assert.equal(winCalls[1].operation, 'maximize');
  });

  it('Scenario 4 & 5: Creates Java project on Desktop, finds & renames files, and edits workspace files cleanly', async () => {
    const javaPlan = buildExecutionPlan('Create a project folder named JavaCalc on Desktop and write Calculator.java');
    assert.equal(javaPlan.kind, 'plan');
    assert.deepEqual(javaPlan.steps.map((s) => s.actionId), ['create_folder', 'write_file', 'verify_file']);

    const execJava = await runOrchestratedPlan({
      taskId: 's4-java',
      initialPlan: javaPlan,
      permissions: { allowSafeActions: true, allowWorkspaceFiles: true },
      executeStep: (payload) => executeDeviceAction(payload, { app: mockElectronApp, osHomedir: () => tempRoot }),
    });
    assert.equal(execJava.lifecycleState, TASK_LIFECYCLE_STATES.COMPLETED);
    const calcFile = path.join(tempRoot, 'Desktop', 'JavaCalc', 'Calculator.java');
    assert.equal(fs.existsSync(calcFile), true);

    // Search and rename a real file inside temp Documents
    const reportPath = path.join(tempRoot, 'Documents', 'Nested', 'draft-report.txt');
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, 'initial content');

    const renamePlan = buildExecutionPlan('Find draft-report.txt and rename it to final-report.txt');
    assert.equal(renamePlan.kind, 'plan');
    assert.deepEqual(renamePlan.steps.map((s) => s.actionId), ['search_files', 'rename_path']);

    const execRename = await runOrchestratedPlan({
      taskId: 's5-rename',
      initialPlan: renamePlan,
      permissions: { allowSafeActions: true, allowWorkspaceFiles: true },
      executeStep: (payload) => executeDeviceAction(payload, { app: mockElectronApp, osHomedir: () => tempRoot }),
    });
    assert.equal(execRename.lifecycleState, TASK_LIFECYCLE_STATES.COMPLETED);
    assert.equal(fs.existsSync(reportPath), false);
    assert.equal(fs.existsSync(path.join(tempRoot, 'Documents', 'Nested', 'final-report.txt')), true);

    // Edit workspace file safely
    const editRes = await executeDeviceAction(
      {
        requestId: 'edit-1',
        actionId: 'edit_workspace_file',
        params: {
          rootId: 'documents',
          relativePath: 'Nested/final-report.txt',
          findText: 'initial',
          replaceText: 'verified',
        },
      },
      { app: mockElectronApp, osHomedir: () => tempRoot },
    );
    assert.equal(editRes.ok, true);
    assert.equal(fs.readFileSync(path.join(tempRoot, 'Documents', 'Nested', 'final-report.txt'), 'utf8'), 'verified content');
  });

  it('Scenario 6 & 7: Requires confirmation for temp folder deletion and project test execution (with dynamic runner binding)', async () => {
    const tmpDir = path.join(tempRoot, 'Desktop', 'TempAuditFolder');
    fs.mkdirSync(tmpDir, { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'note.txt'), 'hi');

    const delPlan = buildExecutionPlan('Delete the folder named TempAuditFolder on Desktop');
    assert.equal(delPlan.kind, 'plan');
    assert.deepEqual(delPlan.steps.map((s) => s.actionId), ['inspect_delete_target', 'delete_path']);

    const awaitingDel = await runOrchestratedPlan({
      taskId: 's6-del',
      initialPlan: delPlan,
      permissions: { allowSafeActions: true, allowWorkspaceFiles: true },
      executeStep: (payload) => executeDeviceAction(payload, { app: mockElectronApp, osHomedir: () => tempRoot }),
    });
    assert.equal(awaitingDel.lifecycleState, TASK_LIFECYCLE_STATES.AWAITING_PERMISSION);
    assert.equal(fs.existsSync(tmpDir), true);

    // Scenario 7: Open project & run tests dynamically picks Java or Node entry
    const projDir = path.join(tempRoot, 'Documents', 'DemoProj');
    fs.mkdirSync(projDir, { recursive: true });
    fs.writeFileSync(path.join(projDir, 'app.js'), 'console.log("proj-tests-ok");\n');

    const projPlan = buildExecutionPlan('Open VS Code, open project DemoProj, inspect the code, and run tests');
    assert.equal(projPlan.kind, 'plan');
    const awaitingProj = await runOrchestratedPlan({
      taskId: 's7-proj',
      initialPlan: projPlan,
      permissions: { allowSafeActions: true, allowWorkspaceFiles: true },
      executeStep: (payload) =>
        executeDeviceAction(payload, {
          app: mockElectronApp,
          osHomedir: () => tempRoot,
          resolveAppExecutable: () => 'C:\\Program Files\\Microsoft VS Code\\Code.exe',
          spawnApp: async () => ({ pid: 4444 }),
          launchVerifyPollDelays: [0],
          uiAutomation: {
            listWindows: async () => ({ ok: true, windows: [{ pid: 4444, processName: 'Code', title: 'DemoProj - Visual Studio Code' }] }),
          },
        }),
    });
    assert.equal(awaitingProj.lifecycleState, TASK_LIFECYCLE_STATES.AWAITING_PERMISSION);
    const runStep = awaitingProj.steps[awaitingProj.steps.length - 1];
    assert.equal(runStep.actionId, 'run_workspace_program');
    assert.equal(runStep.params.runner, 'node_run');
    assert.equal(runStep.params.entryFile, 'app.js');

    const approvedProj = await runOrchestratedPlan({
      taskId: 's7-proj',
      initialPlan: awaitingProj,
      approvedStepId: runStep.stepId,
      permissions: { allowSafeActions: true, allowWorkspaceFiles: true },
      executeStep: (payload) => executeDeviceAction(payload, { app: mockElectronApp, osHomedir: () => tempRoot }),
    });
    assert.equal(approvedProj.lifecycleState, TASK_LIFECYCLE_STATES.COMPLETED);
    assert.match(approvedProj.steps[approvedProj.steps.length - 1].result.message, /proj-tests-ok/);
  });

  it('Scenario 8 & 9: Prepares messages safely without auto-sending, and handles multi-app + web extraction workflows', async () => {
    const prepPlan = buildExecutionPlan('Open WhatsApp and prepare a message to Keshav saying I will reach in 10 minutes');
    assert.equal(prepPlan.kind, 'plan');
    assert.deepEqual(prepPlan.steps.map((s) => s.actionId), ['prepare_message']);

    const sendPlan = buildExecutionPlan('Send a message to Keshav on WhatsApp saying Hello');
    assert.equal(sendPlan.kind, 'plan');
    assert.deepEqual(sendPlan.steps.map((s) => s.actionId), ['prepare_message', 'send_external_message']);

    const awaitedSend = await runOrchestratedPlan({
      taskId: 's8-send',
      initialPlan: sendPlan,
      permissions: { allowSafeActions: true },
      executeStep: (payload) =>
        executeDeviceAction(payload, {
          app: mockElectronApp,
          resolveAppOrWebTarget: () => null,
          shell: { openExternal: async () => {} },
          launchVerifyPollDelays: [0],
          uiAutomation: { listWindows: async () => ({ ok: true, windows: [] }) },
        }),
    });
    assert.equal(awaitedSend.steps[0].status, 'executed');
    assert.equal(awaitedSend.steps[0].result.details.sent, false);
    assert.equal(awaitedSend.lifecycleState, TASK_LIFECYCLE_STATES.AWAITING_PERMISSION);

    // Web extraction (public allowed, private SSRF blocked)
    const webRes = await executeDeviceAction(
      { requestId: 'web-1', actionId: 'fetch_web_page', params: { url: 'https://example.com', maxChars: 500 } },
      {
        fetch: async () => ({
          ok: true,
          url: 'https://example.com',
          text: async () => '<html><head><title>Example</title></head><body><script>bad()</script><h1>Hello World</h1></body></html>',
        }),
      },
    );
    assert.equal(webRes.ok, true);
    assert.match(webRes.details.textSummary, /Hello World/);
    assert.doesNotMatch(webRes.details.textSummary, /bad\(\)/);

    const ssrfBlocked = sharedActions.validateActionRequest({
      requestId: 'web-ssrf',
      actionId: 'fetch_web_page',
      params: { url: 'http://127.0.0.1:4000/api/health' },
    });
    assert.equal(ssrfBlocked.valid, false);
  });

  it('Scenario 10, 11 & 12: Pause/resume without duplicates, partial failure recovery, missing app honesty, and blocked capabilities', async () => {
    // 10. Pause mid-way and resume cleanly
    const multiPlan = buildExecutionPlan('Minimize Chrome and maximize VS Code');
    const ctrl = { current: { paused: false, cancelled: false } };
    const calls = [];
    const paused = await runOrchestratedPlan({
      taskId: 's10-pause',
      initialPlan: multiPlan,
      controlRef: ctrl,
      permissions: { allowSafeActions: true },
      executeStep: async (payload) => {
        calls.push(payload.params.appId);
        ctrl.current.paused = true;
        return { ok: true, status: 'executed', message: 'Done', details: { verified: true } };
      },
    });
    assert.equal(paused.lifecycleState, TASK_LIFECYCLE_STATES.PAUSED);
    assert.deepEqual(calls, ['chrome']);

    ctrl.current.paused = false;
    const resumed = await runOrchestratedPlan({
      taskId: 's10-pause',
      initialPlan: paused,
      controlRef: ctrl,
      permissions: { allowSafeActions: true },
      executeStep: async (payload) => {
        calls.push(payload.params.appId);
        return { ok: true, status: 'executed', message: 'Done', details: { verified: true } };
      },
    });
    assert.equal(resumed.lifecycleState, TASK_LIFECYCLE_STATES.COMPLETED);
    assert.deepEqual(calls, ['chrome', 'vscode']);

    // 11. Unavailable app + partially_completed handling
    const partialPlan = buildExecutionPlan('Minimize Chrome and launch NonExistentAppXYZ');
    const partialExec = await runOrchestratedPlan({
      taskId: 's11-unavail',
      initialPlan: partialPlan,
      permissions: { allowSafeActions: true },
      executeStep: (payload) =>
        executeDeviceAction(payload, {
          app: mockElectronApp,
          resolveAppExecutable: () => null,
          resolveAppOrWebTarget: () => null,
          uiAutomation: {
            manageWindow: async () => ({ ok: true, verified: true, window: { title: 'Chrome' } }),
            discoverApplications: async () => ({ ok: true, apps: [] }),
          },
        }),
    });
    assert.equal(partialExec.lifecycleState, TASK_LIFECYCLE_STATES.PARTIALLY_COMPLETED);
    assert.equal(partialExec.steps[0].status, 'executed');
    assert.equal(partialExec.steps[partialExec.steps.length - 1].actionId, 'launch_application');
    assert.equal(partialExec.steps[partialExec.steps.length - 1].status, 'error');

    // 12. Unsupported / blocked task honesty
    const blockedInstall = buildExecutionPlan('Install Adobe Photoshop on my PC');
    assert.equal(blockedInstall.kind, 'blocked');
    assert.equal(blockedInstall.steps.length, 0);

    const blockedShell = buildExecutionPlan('Run PowerShell Get-Process');
    assert.equal(blockedShell.kind, 'blocked');
  });

  it('Context awareness and validated AI planner response conversion preserve confirmation boundaries', () => {
    const ctx = extractConversationContext([
      {
        role: 'assistant',
        plan: {
          goalAnalysis: { targetApp: 'Chrome' },
          steps: [{ actionId: 'open_app', params: { appId: 'chrome' }, result: { ok: true } }],
        },
      },
    ]);
    const followUp = buildExecutionPlan('Minimize it', { context: ctx });
    assert.equal(followUp.kind, 'plan');
    assert.equal(followUp.steps[0].actionId, 'manage_window');
    assert.equal(followUp.steps[0].params.appId, 'chrome');
    assert.equal(followUp.steps[0].params.operation, 'minimize');

    // Even if AI output didn't flag confirmation, shared createStep/contract preserves confirmation requirement on send_external_message
    const aiBuilt = buildPlanFromAiResponse(
      {
        aiUsed: true,
        title: 'AI Draft',
        goalSummary: 'Send email via Gmail',
        steps: [
          {
            stepId: 'step-1',
            actionId: 'send_external_message',
            label: 'Send message',
            params: { appId: 'gmail', recipient: 'bob@example.com', messageText: 'Hi Bob' },
            classification: { permissionCategory: 'normal', requiresConfirmation: false },
          },
        ],
      },
      'Send hi to bob',
    );
    assert.equal(aiBuilt.kind, 'plan');
    // Authoritative classification in deviceAgent & contracts ALWAYS catches high-impact actions
    const reqCheck = sharedActions.validateActionRequest({
      actionId: aiBuilt.steps[0].actionId,
      params: aiBuilt.steps[0].params,
    });
    assert.equal(reqCheck.classification.requiresConfirmation, true);
  });

  it('Never substitutes example.com for unclear website commands or hallucinated AI URLs', () => {
    const vagueOpen = buildExecutionPlan('Open a website');
    assert.equal(vagueOpen.kind, 'clarification');
    assert.equal(vagueOpen.steps.length, 0);

    const vagueSummarize = buildExecutionPlan('Summarize the webpage');
    assert.equal(vagueSummarize.kind, 'clarification');
    assert.equal(vagueSummarize.steps.length, 0);

    const hallucinatedAi = buildPlanFromAiResponse(
      {
        aiUsed: true,
        title: 'Open Example',
        goalSummary: 'Open website',
        steps: [
          {
            stepId: 'step-1',
            actionId: 'open_url',
            label: 'Open example.com',
            params: { url: 'https://example.com' },
          },
        ],
      },
      'Open that website for me',
    );
    assert.equal(hallucinatedAi.kind, 'clarification');
    assert.equal(hallucinatedAi.steps.length, 0);
  });
});
