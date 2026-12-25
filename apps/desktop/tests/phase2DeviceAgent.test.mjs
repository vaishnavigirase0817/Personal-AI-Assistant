import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { buildExecutionPlan } from '../src/data/taskPlanner.js';

const require = createRequire(import.meta.url);
const sharedActions = require('../../../shared/actions.cjs');
const contractsJson = require('../../../shared/actionContracts.json');
const { executeDeviceAction, resolveAppExecutable } = require('../electron/deviceAgent.cjs');

describe('Phase 2 Shared Action Contracts & Validation', () => {
  it('validates all registered contracts and rejects unknown actions or unexpected fields', () => {
    assert.equal(Object.keys(contractsJson.actions).length, 39);
    assert.equal(sharedActions.SUPPORTED_ACTION_IDS.length, 39);

    const unknownAction = sharedActions.validateActionRequest({
      requestId: 'req-1',
      actionId: 'run_powershell',
      params: { command: 'whoami' },
    });
    assert.equal(unknownAction.valid, false);

    const extraParam = sharedActions.validateActionRequest({
      requestId: 'req-2',
      actionId: 'open_app',
      params: { appId: 'notepad', shellCommand: 'calc' },
    });
    assert.equal(extraParam.valid, false);

    const unallowedApp = sharedActions.validateActionRequest({
      requestId: 'req-3',
      actionId: 'open_app',
      params: { appId: 'powershell' },
    });
    assert.equal(unallowedApp.valid, false);
  });

  it('rejects javascript:, file:, malformed URLs, credentials in URLs, and classifies sensitive URLs', () => {
    assert.equal(
      sharedActions.validateActionRequest({
        requestId: 'u1',
        actionId: 'open_url',
        params: { url: 'javascript:alert(1)' },
      }).valid,
      false,
    );
    assert.equal(
      sharedActions.validateActionRequest({
        requestId: 'u2',
        actionId: 'open_url',
        params: { url: 'file:///C:/Windows/win.ini' },
      }).valid,
      false,
    );
    assert.equal(
      sharedActions.validateActionRequest({
        requestId: 'u3',
        actionId: 'open_url',
        params: { url: 'not a valid url' },
      }).valid,
      false,
    );
    assert.equal(
      sharedActions.validateActionRequest({
        requestId: 'u4',
        actionId: 'open_url',
        params: { url: 'https://user:pass@example.com' },
      }).valid,
      false,
    );

    const finUrl = sharedActions.validateActionRequest({
      requestId: 'u5',
      actionId: 'open_url',
      params: { url: 'https://www.phonepe.com' },
    });
    assert.equal(finUrl.valid, true);
    assert.equal(finUrl.classification.permissionCategory, 'financial');
    assert.equal(finUrl.classification.requiresConfirmation, true);

    const payUrl = sharedActions.validateActionRequest({
      requestId: 'u6',
      actionId: 'open_url',
      params: { url: 'https://example.com/checkout' },
    });
    assert.equal(payUrl.valid, true);
    assert.equal(payUrl.classification.permissionCategory, 'high_impact');
    assert.equal(payUrl.classification.requiresConfirmation, true);

    const authUrl = sharedActions.validateActionRequest({
      requestId: 'u7',
      actionId: 'open_url',
      params: { url: 'https://accounts.google.com/signin' },
    });
    assert.equal(authUrl.valid, true);
    assert.equal(authUrl.classification.permissionCategory, 'authentication');
    assert.equal(authUrl.classification.requiresConfirmation, true);
  });

  it('rejects path traversal, absolute paths, Windows reserved names, trailing dots, and oversized writes', () => {
    const badPaths = [
      '../secret.txt',
      '..\\secret.txt',
      'C:\\Windows\\System32\\drivers\\etc\\hosts',
      '/etc/passwd',
      'folder/CON.txt',
      'NUL',
      'LPT1.java',
      'trailingdot.',
      'bad /file.txt',
    ];

    for (const rel of badPaths) {
      const check = sharedActions.validateWorkspaceRelativePath(rel);
      assert.equal(check.valid, false, `Expected invalid path for: ${rel}`);
    }

    const hugeContent = 'a'.repeat(524289);
    const sizeCheck = sharedActions.validateActionRequest({
      requestId: 'w-size',
      actionId: 'write_file',
      params: {
        rootId: 'documents',
        relativePath: 'Workspace/large.txt',
        content: hugeContent,
        overwrite: false,
      },
    });
    assert.equal(sizeCheck.valid, false);
  });
});

describe('Phase 2 Real Windows Temp-Directory Device Agent Tests', () => {
  let tempRoot;
  let mockApp;

  before(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'astrix-phase2-test-'));
    for (const sub of ['Documents', 'Desktop', 'Downloads']) {
      fs.mkdirSync(path.join(tempRoot, sub), { recursive: true });
    }
    mockApp = {
      getPath(name) {
        const map = {
          documents: path.join(tempRoot, 'Documents'),
          desktop: path.join(tempRoot, 'Desktop'),
          downloads: path.join(tempRoot, 'Downloads'),
        };
        if (!map[name]) {
          throw new Error(`Unsupported mock path: ${name}`);
        }
        return map[name];
      },
    };
  });

  after(() => {
    if (tempRoot && fs.existsSync(tempRoot)) {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it('executes create_folder, write_file, overwrite confirmation, read_file, verify_file, list_known_folder, and delete_file on real disk', async () => {
    const policy = { allowSafeActions: true, allowWorkspaceFiles: true };
    const noopShell = {
      openExternal: async () => {},
      openPath: async () => '',
    };

    // Real folder creation on isolated temp Desktop root
    const desktopPlan = buildExecutionPlan('Create a folder named ASTRIX-Test on my Desktop.');
    assert.equal(desktopPlan.kind, 'plan');
    assert.equal(desktopPlan.steps[0].actionId, 'create_folder');
    assert.equal(desktopPlan.steps[0].params.rootId, 'desktop');
    assert.equal(desktopPlan.steps[0].params.relativePath, 'ASTRIX-Test');

    const folderRes = await executeDeviceAction(desktopPlan.steps[0], {
      app: mockApp,
      shell: noopShell,
      permissionPolicy: policy,
    });
    assert.equal(folderRes.ok, true);
    assert.equal(fs.existsSync(path.join(tempRoot, 'Desktop', 'ASTRIX-Test')), true);

    // Java file workflow plan in Documents
    const javaPlan = buildExecutionPlan('Create a Java file in my Documents folder and open it in VS Code.');
    assert.equal(javaPlan.kind, 'plan');
    assert.equal(javaPlan.steps.length, 4);
    assert.equal(javaPlan.steps[1].params.relativePath, 'PersonalAI-Workspace/Program.java');

    const mkDocsWs = await executeDeviceAction(javaPlan.steps[0], {
      app: mockApp,
      shell: noopShell,
      permissionPolicy: policy,
    });
    assert.equal(mkDocsWs.ok, true);

    const writeRes = await executeDeviceAction(javaPlan.steps[1], {
      app: mockApp,
      shell: noopShell,
      permissionPolicy: policy,
    });
    assert.equal(writeRes.ok, true);

    const verifyRes = await executeDeviceAction(javaPlan.steps[2], {
      app: mockApp,
      shell: noopShell,
      permissionPolicy: policy,
    });
    assert.equal(verifyRes.ok, true);
    assert.equal(verifyRes.details.verified, true);

    const readRes = await executeDeviceAction(
      {
        requestId: 'read-1',
        actionId: 'read_file',
        params: {
          rootId: 'documents',
          relativePath: 'PersonalAI-Workspace/Program.java',
        },
      },
      { app: mockApp, shell: noopShell, permissionPolicy: policy },
    );
    assert.equal(readRes.ok, true);
    assert.match(readRes.details.content, /public class Program/);

    // Overwrite without approval requires confirmation
    const overwriteBlocked = await executeDeviceAction(
      {
        requestId: 'ow-1',
        actionId: 'write_file',
        params: {
          rootId: 'documents',
          relativePath: 'PersonalAI-Workspace/Program.java',
          content: '// updated',
          overwrite: false,
        },
        userApproved: false,
      },
      { app: mockApp, shell: noopShell, permissionPolicy: policy },
    );
    assert.equal(overwriteBlocked.ok, false);
    assert.equal(overwriteBlocked.status, 'confirmation_required');

    // Extension filter in Downloads on real disk
    fs.writeFileSync(path.join(tempRoot, 'Downloads', 'guide.pdf'), 'pdf-bytes', 'utf8');
    fs.writeFileSync(path.join(tempRoot, 'Downloads', 'notes.txt'), 'txt-bytes', 'utf8');
    const listPdf = await executeDeviceAction(
      {
        requestId: 'list-1',
        actionId: 'list_known_folder',
        params: { folderId: 'downloads', extension: '.pdf' },
      },
      { app: mockApp, shell: noopShell, permissionPolicy: policy },
    );
    assert.equal(listPdf.ok, true);
    assert.equal(listPdf.details.items.length, 1);
    assert.equal(listPdf.details.items[0].name, 'guide.pdf');

    // Delete requires explicit approval
    const delBlocked = await executeDeviceAction(
      {
        requestId: 'del-1',
        actionId: 'delete_file',
        params: { rootId: 'documents', relativePath: 'PersonalAI-Workspace/Program.java' },
        userApproved: false,
      },
      { app: mockApp, shell: noopShell, permissionPolicy: policy },
    );
    assert.equal(delBlocked.ok, false);
    assert.equal(delBlocked.status, 'confirmation_required');

    const delOk = await executeDeviceAction(
      {
        requestId: 'del-2',
        actionId: 'delete_file',
        params: { rootId: 'documents', relativePath: 'PersonalAI-Workspace/Program.java' },
        userApproved: true,
      },
      { app: mockApp, shell: noopShell, permissionPolicy: policy },
    );
    assert.equal(delOk.ok, true);
    assert.equal(
      fs.existsSync(path.join(tempRoot, 'Documents', 'PersonalAI-Workspace', 'Program.java')),
      false,
    );
  });

  it('prevents symlink / junction escapes outside authorized roots and blocks unapproved sensitive actions', async () => {
    const escapedPath = path.join(os.tmpdir(), 'outside-root');
    const symlinkRes = await executeDeviceAction(
      {
        requestId: 'sym-1',
        actionId: 'read_file',
        params: { rootId: 'documents', relativePath: 'link/secret.txt' },
      },
      {
        app: mockApp,
        existsSync: () => true,
        realpathSync: (p) => (p.toLowerCase().includes('link') ? escapedPath : p),
        permissionPolicy: { allowSafeActions: true, allowWorkspaceFiles: true },
      },
    );
    assert.equal(symlinkRes.ok, false);
    assert.equal(symlinkRes.status, 'rejected');
    assert.match(symlinkRes.message, /escape/i);

    for (const [actionId, params] of [
      ['open_financial_app', { serviceId: 'phonepe' }],
      ['auth_action', { targetId: 'google', authIntent: 'sign_in', targetUrl: 'https://accounts.google.com' }],
      ['initiate_payment', { serviceId: 'phonepe', recipient: 'Rahul', amount: 150, currency: 'INR' }],
    ]) {
      const gated = await executeDeviceAction(
        { requestId: `gate-${actionId}`, actionId, params, userApproved: false },
        {
          app: mockApp,
          shell: { openExternal: async () => { throw new Error('Should not open without approval'); } },
          permissionPolicy: { allowSafeActions: true, allowWorkspaceFiles: true },
        },
      );
      assert.equal(gated.ok, false);
      assert.equal(gated.status, 'confirmation_required');
    }
  });

  it('discovers real Windows allowlisted executables and handles missing/failing launchers cleanly', async () => {
    if (process.platform !== 'win32') {
      return;
    }

    const expectedFound = ['notepad', 'calculator', 'explorer', 'paint', 'chrome', 'edge', 'vscode'];
    const pathExistsOrAlias = (p) => {
      if (fs.existsSync(p)) return true;
      try {
        fs.lstatSync(p);
        return true;
      } catch {
        return false;
      }
    };
    for (const appId of expectedFound) {
      const exe = resolveAppExecutable(appId);
      assert.ok(exe && pathExistsOrAlias(exe), `Expected Windows executable to exist for ${appId}: ${exe}`);
    }

    // Missing executable handling
    const missingResult = await executeDeviceAction(
      { requestId: 'app-missing', actionId: 'open_app', params: { appId: 'chrome' } },
      {
        app: mockApp,
        resolveAppExecutable: () => null,
        permissionPolicy: { allowSafeActions: true, allowWorkspaceFiles: true },
      },
    );
    assert.equal(missingResult.ok, false);
    assert.equal(missingResult.status, 'error');

    // Real harmless Windows launch test using notepad.exe (then terminated immediately)
    const notepadRes = await executeDeviceAction(
      { requestId: 'app-real-notepad', actionId: 'open_app', params: { appId: 'notepad' } },
      {
        app: mockApp,
        permissionPolicy: { allowSafeActions: true, allowWorkspaceFiles: true },
      },
    );
    assert.equal(notepadRes.ok, true);
    assert.equal(notepadRes.status, 'executed');
    assert.ok(typeof notepadRes.details.pid === 'number' && notepadRes.details.pid > 0);
    try {
      execFileSync('taskkill', ['/PID', String(notepadRes.details.pid), '/T', '/F'], {
        stdio: 'ignore',
      });
    } catch {
      // Notepad UWP wrapper may exit/delegate PID cleanly
    }
  });
});

describe('Phase 1 Electron Security Configuration Verification', () => {
  it('enforces contextIsolation, nodeIntegration:false, sandbox:true, and static preload APIs', () => {
    const mainSource = fs.readFileSync(path.resolve('electron', 'main.cjs'), 'utf8');
    const preloadSource = fs.readFileSync(path.resolve('electron', 'preload.cjs'), 'utf8');

    assert.match(mainSource, /contextIsolation:\s*true/);
    assert.match(mainSource, /nodeIntegration:\s*false/);
    assert.match(mainSource, /sandbox:\s*true/);
    assert.match(mainSource, /setWindowOpenHandler/);
    assert.match(mainSource, /will-navigate/);
    assert.match(mainSource, /requestSingleInstanceLock/);
    assert.match(mainSource, /"script-src 'self'"/);
    assert.match(mainSource, /https:\/\/apis\.google\.com/);

    assert.equal(preloadSource.includes('require(\'fs\')'), false);
    assert.equal(preloadSource.includes('require(\'child_process\')'), false);
    assert.match(preloadSource, /contextBridge\.exposeInMainWorld/);
    assert.equal(
      preloadSource.includes('ipcRenderer,') || preloadSource.includes('ipcRenderer:'),
      false,
    );
  });
});
