import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const desktopRoot = path.resolve(import.meta.dirname, '..');
const unpackedResourcesDir = path.join(desktopRoot, 'release', 'win-unpacked', 'resources');

test('packaged win-unpacked resources include shared contracts, production bundle, and exclude .env', () => {
  assert.equal(fs.existsSync(path.join(unpackedResourcesDir, 'app.asar')), true);
  assert.equal(fs.existsSync(path.join(unpackedResourcesDir, 'shared', 'actions.cjs')), true);
  assert.equal(fs.existsSync(path.join(unpackedResourcesDir, 'shared', 'actionContracts.json')), true);

  const asarBuf = fs.readFileSync(path.join(unpackedResourcesDir, 'app.asar'));
  const headerSize = asarBuf.readUInt32LE(12);
  const headerJson = JSON.parse(asarBuf.subarray(16, 16 + headerSize).toString('utf8'));
  const rootFiles = headerJson.files || {};

  assert.ok(rootFiles.dist?.files?.['index.html'], 'dist/index.html must be packed inside app.asar');
  assert.ok(rootFiles.electron?.files?.['main.cjs'], 'electron/main.cjs must be packed inside app.asar');
  assert.ok(rootFiles.electron?.files?.['preload.cjs'], 'electron/preload.cjs must be packed inside app.asar');
  assert.ok(rootFiles.electron?.files?.['sharedLoader.cjs'], 'electron/sharedLoader.cjs must be packed inside app.asar');
  assert.equal(Boolean(rootFiles['.env']), false, '.env must never be bundled inside app.asar');

  const assetsDir = path.join(desktopRoot, 'dist', 'assets');
  const jsFiles = fs.readdirSync(assetsDir).filter((name) => name.endsWith('.js'));
  assert.ok(jsFiles.length >= 1, 'Expected production JS bundle in dist/assets');
  const bundleContent = fs.readFileSync(path.join(assetsDir, jsFiles[0]), 'utf8');
  assert.equal(bundleContent.includes('firebaseapp.com'), true, 'Expected compiled Firebase config domain');
});

test('sharedLoader resolves packaged shared/actions.cjs and deviceAgent executes create_folder and app discovery cleanly', async () => {
  const { resolveSharedFile } = require('../electron/sharedLoader.cjs');
  const { executeDeviceAction, resolveAppExecutable } = require('../electron/deviceAgent.cjs');
  const originalResourcesPath = process.resourcesPath;
  process.resourcesPath = unpackedResourcesDir;

  try {
    const resolvedActions = resolveSharedFile('actions.cjs');
    assert.equal(fs.existsSync(resolvedActions), true);
    const sharedMod = require(path.join(unpackedResourcesDir, 'shared', 'actions.cjs'));
    assert.ok(sharedMod.ACTION_CONTRACTS.create_folder);

    const notepadExec = resolveAppExecutable('notepad');
    assert.equal(typeof notepadExec, 'string', 'Expected real Windows notepad.exe executable path');
    assert.equal(fs.existsSync(notepadExec) || Boolean(fs.lstatSync(notepadExec)), true);

    const tmpRoot = fs.mkdtempSync(path.join(desktopRoot, 'release', 'packaged-agent-test-'));
    const docsDir = path.join(tmpRoot, 'Documents');
    fs.mkdirSync(docsDir, { recursive: true });
    try {
      const result = await executeDeviceAction(
        {
          requestId: 'pkg-verify-1',
          actionId: 'create_folder',
          params: { rootId: 'documents', relativePath: 'ASTRIXPackagedCheck' },
          userApproved: false,
        },
        {
          app: {
            getPath: (name) => (name === 'documents' ? docsDir : tmpRoot),
          },
          permissionPolicy: { allowSafeActions: true, allowWorkspaceFiles: true },
        },
      );
      assert.equal(result.ok, true);
      assert.equal(fs.existsSync(path.join(docsDir, 'ASTRIXPackagedCheck')), true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  } finally {
    process.resourcesPath = originalResourcesPath;
  }
});
