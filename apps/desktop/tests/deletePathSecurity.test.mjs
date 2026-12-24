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
const { executeDeviceAction } = require('../electron/deviceAgent.cjs');

describe('ASTRIX Safe Deletion, Recycle Bin, Protected Paths & Approval Binding', () => {
  let tempRoot;
  let mockElectronApp;

  before(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'astrix-safe-delete-'));
    fs.mkdirSync(path.join(tempRoot, 'Desktop'), { recursive: true });
    fs.mkdirSync(path.join(tempRoot, 'Documents'), { recursive: true });
    fs.mkdirSync(path.join(tempRoot, 'Downloads'), { recursive: true });
    fs.mkdirSync(path.join(tempRoot, 'OneDrive', 'Desktop'), { recursive: true });

    mockElectronApp = {
      getPath(key) {
        if (key === 'desktop') return path.join(tempRoot, 'Desktop');
        if (key === 'documents') return path.join(tempRoot, 'Documents');
        if (key === 'downloads') return path.join(tempRoot, 'Downloads');
        throw new Error(`Unsupported test key: ${key}`);
      },
    };
  });

  after(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('parses natural-language deletion requests including spaces, Recycle Bin default, permanent flag, and vague clarifications', () => {
    const absPlan = buildExecutionPlan(
      'Now delete the folder on disk: C:\\Users\\ban mata\\OneDrive\\Desktop\\College Projects',
    );
    assert.equal(absPlan.kind, 'plan');
    assert.deepEqual(
      absPlan.steps.map((s) => s.actionId),
      ['inspect_delete_target', 'delete_path'],
    );
    assert.equal(
      absPlan.steps[0].params.targetPath,
      'C:\\Users\\ban mata\\OneDrive\\Desktop\\College Projects',
    );
    assert.equal(absPlan.steps[0].params.expectedType, 'folder');
    assert.equal(absPlan.steps[0].params.method, 'recycle_bin');
    assert.equal(absPlan.steps[1].requiresConfirmation, true);

    const namedFolder = buildExecutionPlan('Delete the folder named College Projects.');
    assert.equal(namedFolder.kind, 'plan');
    assert.equal(namedFolder.steps[0].params.rootId, 'desktop');
    assert.equal(namedFolder.steps[0].params.relativePath, 'College Projects');
    assert.equal(namedFolder.steps[0].params.method, 'recycle_bin');

    const namedFile = buildExecutionPlan('Delete the file named test.txt.');
    assert.equal(namedFile.kind, 'plan');
    assert.equal(namedFile.steps[0].params.expectedType, 'file');
    assert.equal(namedFile.steps[0].params.relativePath, 'test.txt');

    const permAbs = buildExecutionPlan(
      'Permanently delete the folder at C:\\Temp\\Space Folder Name',
    );
    assert.equal(permAbs.kind, 'plan');
    assert.equal(permAbs.steps[0].params.targetPath, 'C:\\Temp\\Space Folder Name');
    assert.equal(permAbs.steps[0].params.method, 'permanent');

    const ambiguous1 = buildExecutionPlan('Delete this folder from my Desktop.');
    assert.equal(ambiguous1.kind, 'clarification');

    const ambiguous2 = buildExecutionPlan('Remove the selected folder.');
    assert.equal(ambiguous2.kind, 'clarification');

    const ambiguous3 = buildExecutionPlan('Permanently delete this folder.');
    assert.equal(ambiguous3.kind, 'clarification');
  });

  it('moves a temporary empty folder and a nested temporary folder to Recycle Bin without touching siblings', async () => {
    const emptyFolder = path.join(tempRoot, 'Desktop', 'Empty Temp Folder');
    const nestedFolder = path.join(tempRoot, 'Desktop', 'Nested Space Folder');
    const siblingKeep = path.join(tempRoot, 'Desktop', 'Keep Me Intact.txt');
    fs.mkdirSync(emptyFolder, { recursive: true });
    fs.mkdirSync(path.join(nestedFolder, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(nestedFolder, 'a.txt'), 'alpha');
    fs.writeFileSync(path.join(nestedFolder, 'sub', 'b.txt'), 'beta');
    fs.writeFileSync(siblingKeep, 'stay');

    // 1. Real Windows Recycle Bin move on temporary empty folder
    const inspectEmpty = await executeDeviceAction(
      {
        requestId: 'del-empty-insp',
        actionId: 'inspect_delete_target',
        params: { targetPath: emptyFolder, expectedType: 'folder', method: 'recycle_bin' },
      },
      { app: mockElectronApp },
    );
    assert.equal(inspectEmpty.ok, true);
    assert.equal(inspectEmpty.details.empty, true);

    const trashEmpty = await executeDeviceAction(
      {
        requestId: 'del-empty-exec',
        actionId: 'delete_path',
        params: {
          targetPath: emptyFolder,
          expectedType: 'folder',
          method: 'recycle_bin',
          ...inspectEmpty.details.binding,
        },
        userApproved: true,
      },
      { app: mockElectronApp },
    );
    assert.equal(trashEmpty.ok, true);
    assert.equal(trashEmpty.details.verified, true);
    assert.equal(trashEmpty.details.recoverable, true);
    assert.equal(fs.existsSync(emptyFolder), false);
    assert.equal(fs.existsSync(siblingKeep), true);

    // 2. Real Windows Recycle Bin move on temporary folder containing files & nested subfolders
    const inspectNested = await executeDeviceAction(
      {
        requestId: 'del-nested-insp',
        actionId: 'inspect_delete_target',
        params: { targetPath: nestedFolder, expectedType: 'folder', method: 'recycle_bin' },
      },
      { app: mockElectronApp },
    );
    assert.equal(inspectNested.ok, true);
    assert.equal(inspectNested.details.empty, false);
    assert.equal(inspectNested.details.fileCount, 2);
    assert.equal(inspectNested.details.folderCount, 1);

    const trashNested = await executeDeviceAction(
      {
        requestId: 'del-nested-exec',
        actionId: 'delete_path',
        params: {
          targetPath: nestedFolder,
          expectedType: 'folder',
          method: 'recycle_bin',
          ...inspectNested.details.binding,
        },
        userApproved: true,
      },
      { app: mockElectronApp },
    );
    assert.equal(trashNested.ok, true);
    assert.equal(trashNested.details.verified, true);
    assert.equal(fs.existsSync(nestedFolder), false);
    assert.equal(fs.existsSync(siblingKeep), true);
  });

  it('cancels deletion cleanly, blocks unapproved permanent delete, and executes approved permanent delete + OneDrive detection', async () => {
    const cancelTarget = path.join(tempRoot, 'OneDrive', 'Desktop', 'College Projects Test');
    fs.mkdirSync(cancelTarget, { recursive: true });
    fs.writeFileSync(path.join(cancelTarget, 'notes.txt'), 'important');

    const plan = buildExecutionPlan(`Permanently delete the folder on disk: ${cancelTarget}`);
    assert.equal(plan.kind, 'plan');

    // Orchestrate -> stops cleanly at awaiting_permission with bound deletionPreview & OneDrive note
    const pausedPlan = await runOrchestratedPlan({
      taskId: 'task-del-confirm-1',
      initialPlan: plan,
      permissions: { allowSafeActions: true, allowWorkspaceFiles: true },
      executeStep: (payload) => executeDeviceAction(payload, { app: mockElectronApp }),
    });
    assert.equal(pausedPlan.lifecycleState, TASK_LIFECYCLE_STATES.AWAITING_PERMISSION);
    const step2 = pausedPlan.steps[1];
    assert.equal(step2.status, 'awaiting_approval');
    assert.equal(step2.deletionPreview.operation, 'Delete folder');
    assert.equal(step2.deletionPreview.isOneDrive, true);
    assert.equal(step2.deletionPreview.isPermanent, true);
    assert.equal(step2.deletionPreview.hasNestedContents, true);
    // Cancel / deny -> folder remains untouched!
    assert.equal(fs.existsSync(cancelTarget), true);

    // Direct permanent delete attempt WITHOUT approval MUST fail
    const unapprovedPerm = await executeDeviceAction(
      {
        requestId: 'del-perm-unapproved',
        actionId: 'delete_path',
        params: {
          targetPath: cancelTarget,
          expectedType: 'folder',
          method: 'permanent',
          confirmedTargetPath: cancelTarget,
          confirmedTargetType: 'folder',
          confirmedMethod: 'permanent',
        },
        userApproved: false,
      },
      { app: mockElectronApp },
    );
    assert.equal(unapprovedPerm.ok, false);
    assert.equal(unapprovedPerm.status, 'confirmation_required');
    assert.equal(fs.existsSync(cancelTarget), true);

    // Approve permanent deletion via orchestrator
    const approvedDone = await runOrchestratedPlan({
      taskId: 'task-del-confirm-1',
      initialPlan: pausedPlan,
      approvedStepId: step2.stepId,
      permissions: { allowSafeActions: true, allowWorkspaceFiles: true },
      executeStep: (payload) => executeDeviceAction(payload, { app: mockElectronApp }),
    });
    assert.equal(approvedDone.lifecycleState, TASK_LIFECYCLE_STATES.COMPLETED);
    assert.equal(fs.existsSync(cancelTarget), false);
  });

  it('strictly blocks protected system directories, ASTRIX directories, path traversal, symlinks, and approval-binding mismatches', async () => {
    // Protected system dir
    const winSys = await executeDeviceAction(
      {
        requestId: 'prot-win',
        actionId: 'delete_path',
        params: {
          targetPath: 'C:\\Windows\\System32',
          expectedType: 'folder',
          method: 'recycle_bin',
          confirmedTargetPath: 'C:\\Windows\\System32',
          confirmedMethod: 'recycle_bin',
        },
        userApproved: true,
      },
      { app: mockElectronApp },
    );
    assert.equal(winSys.ok, false);
    assert.equal(winSys.status, 'rejected');

    // ASTRIX own repository
    const repoRoot = path.resolve(process.cwd(), '..', '..');
    const astrixSelf = await executeDeviceAction(
      {
        requestId: 'prot-astrix',
        actionId: 'inspect_delete_target',
        params: { targetPath: repoRoot, expectedType: 'folder', method: 'recycle_bin' },
      },
      { app: mockElectronApp },
    );
    assert.equal(astrixSelf.ok, false);
    assert.equal(astrixSelf.status, 'rejected');

    // Path traversal rejected by contract
    const traversal = sharedActions.validateActionRequest({
      requestId: 'trav-1',
      actionId: 'delete_path',
      params: {
        targetPath: 'C:\\Users\\ban mata\\Desktop\\..\\Windows\\System32',
        expectedType: 'folder',
        method: 'recycle_bin',
      },
    });
    assert.equal(traversal.valid, false);

    // Symbolic link / junction safety verification (simulated real-like lstat + realpathSync so sandboxed runs verify identically)
    const outsideTarget = path.join(tempRoot, 'Documents', 'Outside Protected');
    const fakeJunction = path.join(tempRoot, 'Desktop', 'JunctionEscape');
    fs.mkdirSync(outsideTarget, { recursive: true });
    fs.mkdirSync(fakeJunction, { recursive: true });
    const symlinkLstatMock = {
      ...fs,
      lstatSync(p) {
        const st = fs.lstatSync(p);
        if (path.resolve(p).toLowerCase() === path.resolve(fakeJunction).toLowerCase()) {
          return {
            isSymbolicLink: () => true,
            isDirectory: () => false,
            isFile: () => false,
            size: 0,
          };
        }
        return st;
      },
    };
    const junctionInspect = await executeDeviceAction(
      {
        requestId: 'junc-1',
        actionId: 'inspect_delete_target',
        params: { targetPath: fakeJunction, expectedType: 'folder', method: 'recycle_bin' },
      },
      { app: mockElectronApp, fs: symlinkLstatMock },
    );
    assert.equal(junctionInspect.ok, false);
    assert.equal(junctionInspect.status, 'rejected');
    assert.match(junctionInspect.message, /symbolic link|junction/i);
    assert.equal(fs.existsSync(outsideTarget), true);

    // Ancestor symlink pointing to protected C:\Windows is also blocked by canonical realpath check
    const winSysRealpathInspect = await executeDeviceAction(
      {
        requestId: 'junc-ancestor-1',
        actionId: 'inspect_delete_target',
        params: { targetPath: fakeJunction, expectedType: 'folder', method: 'recycle_bin' },
      },
      {
        app: mockElectronApp,
        realpathSync: () => 'C:\\Windows',
      },
    );
    assert.equal(winSysRealpathInspect.ok, false);
    assert.equal(winSysRealpathInspect.status, 'rejected');

    // Cross-target approval binding rejection: approval for Folder A cannot delete Folder B
    const folderA = path.join(tempRoot, 'Desktop', 'Folder A');
    const folderB = path.join(tempRoot, 'Desktop', 'Folder B');
    fs.mkdirSync(folderA, { recursive: true });
    fs.mkdirSync(folderB, { recursive: true });

    const inspectA = await executeDeviceAction(
      {
        requestId: 'bind-a',
        actionId: 'inspect_delete_target',
        params: { targetPath: folderA, expectedType: 'folder', method: 'recycle_bin' },
      },
      { app: mockElectronApp },
    );
    assert.equal(inspectA.ok, true);

    const swappedTarget = await executeDeviceAction(
      {
        requestId: 'bind-swap',
        actionId: 'delete_path',
        params: {
          targetPath: folderB,
          expectedType: 'folder',
          method: 'recycle_bin',
          confirmedTargetPath: inspectA.details.binding.confirmedTargetPath,
          confirmedTargetType: 'folder',
          confirmedMethod: 'recycle_bin',
          approvalToken: inspectA.details.binding.approvalToken,
        },
        userApproved: true,
      },
      { app: mockElectronApp },
    );
    assert.equal(swappedTarget.ok, false);
    assert.equal(swappedTarget.status, 'rejected');
    assert.equal(fs.existsSync(folderB), true);

    // Changed deletion method after inspection (recycle_bin -> permanent) must also be rejected
    const swappedMethod = await executeDeviceAction(
      {
        requestId: 'bind-method-swap',
        actionId: 'delete_path',
        params: {
          targetPath: folderA,
          expectedType: 'folder',
          method: 'permanent',
          confirmedTargetPath: inspectA.details.binding.confirmedTargetPath,
          confirmedTargetType: 'folder',
          confirmedMethod: 'recycle_bin',
          approvalToken: inspectA.details.binding.approvalToken,
        },
        userApproved: true,
      },
      { app: mockElectronApp },
    );
    assert.equal(swappedMethod.ok, false);
    assert.equal(swappedMethod.status, 'rejected');
    assert.equal(fs.existsSync(folderA), true);
  });
});
