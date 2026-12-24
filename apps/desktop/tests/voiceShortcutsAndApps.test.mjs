import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildExecutionPlan } from '../src/data/taskPlanner.js';
import { mapSpeechError, parseSpokenTranscript } from '../src/services/voiceEngine.js';
import { createTabChordTracker } from '../src/utils/shortcuts.js';

const require = createRequire(import.meta.url);
const {
  createShortcutManager,
  validateGlobalAccelerator,
} = require('../electron/shortcutManager.cjs');
const { executeDeviceAction } = require('../electron/deviceAgent.cjs');

describe('ASTRIX Keyboard Shortcuts & Tab Chord Navigation', () => {
  it('switches modes cleanly on Tab+V and Tab+C without interfering with normal Tab or text typing', () => {
    const events = [];
    let fakeNow = 1000;
    const tracker = createTabChordTracker({
      nowFn: () => fakeNow,
      onSwitchMode: (mode, source) => events.push({ mode, source }),
    });

    // Normal typing 'v' and 'c' without Tab held must NEVER trigger mode switch
    assert.equal(tracker.handleKeyDown({ key: 'v' }).matched, false);
    assert.equal(tracker.handleKeyDown({ key: 'c' }).matched, false);
    assert.equal(events.length, 0);

    // Normal Tab press + release without V/C must NOT interfere with focus navigation
    assert.equal(tracker.handleKeyDown({ key: 'Tab' }).matched, false);
    tracker.handleKeyUp({ key: 'Tab' });
    assert.equal(events.length, 0);

    // Tab + V chord activates voice mode and prevents default 'v' insertion
    let prevented = false;
    tracker.handleKeyDown({ key: 'Tab' });
    const vRes = tracker.handleKeyDown({
      key: 'v',
      preventDefault: () => {
        prevented = true;
      },
    });
    assert.equal(vRes.matched, true);
    assert.equal(vRes.mode, 'voice');
    assert.equal(prevented, true);

    // Tab + C chord activates command mode
    tracker.handleKeyDown({ key: 'Tab' });
    const cRes = tracker.handleKeyDown({ key: 'C', preventDefault: () => {} });
    assert.equal(cRes.matched, true);
    assert.equal(cRes.mode, 'chat');
    assert.equal(events.length, 2);

    // Expired Tab hold (>800ms) does not hijack later 'v' typing
    tracker.handleKeyDown({ key: 'Tab' });
    fakeNow += 1200;
    assert.equal(tracker.handleKeyDown({ key: 'v' }).matched, false);
  });

  it('rejects Tab global hotkeys cleanly, prevents duplicates, and releases on unregisterAll', () => {
    const tabReject = validateGlobalAccelerator('Tab+V');
    assert.equal(tabReject.valid, false);
    assert.match(tabReject.error, /Tab/i);

    const registeredSet = new Set();
    let triggerCount = 0;
    const manager = createShortcutManager({
      onTriggerMode: () => {
        triggerCount += 1;
      },
      globalShortcutApi: {
        isRegistered: (acc) => registeredSet.has(acc),
        register: (acc, cb) => {
          registeredSet.add(acc);
          assert.equal(typeof cb, 'function');
          return true;
        },
        unregister: (acc) => registeredSet.delete(acc),
        unregisterAll: () => registeredSet.clear(),
      },
    });

    // Reject identical Voice and Command shortcuts
    const dupRes = manager.applyShortcuts({
      globalVoice: 'Ctrl+Shift+V',
      globalChat: 'CommandOrControl+Shift+V',
    });
    assert.equal(dupRes.ok, false);

    // Register normalized defaults cleanly
    const okRes = manager.applyShortcuts({
      globalVoice: 'Ctrl+Shift+V',
      globalChat: 'Alt+Shift+C',
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.shortcuts.globalVoice, 'CommandOrControl+Shift+V');
    assert.equal(okRes.shortcuts.globalChat, 'Alt+Shift+C');
    assert.equal(registeredSet.size, 2);

    // Unregister cleanly on quit
    manager.unregisterAll();
    assert.equal(registeredSet.size, 0);
    assert.equal(triggerCount, 0);
  });
});

describe('ASTRIX Voice Parser & App-or-Web Discovery', () => {
  it('enforces opt-in ASTRIX wake-word parsing and maps speech errors honestly', () => {
    const ignored = parseSpokenTranscript('open Instagram', { wakeWordRequired: true });
    assert.equal(ignored.ignored, true);

    const onlyWake = parseSpokenTranscript('ASTRIX', { wakeWordRequired: true });
    assert.equal(onlyWake.ignored, true);

    const validWake = parseSpokenTranscript('ASTRIX, open Instagram', {
      wakeWordRequired: true,
    });
    assert.equal(validWake.ignored, false);
    assert.equal(validWake.commandText, 'open Instagram');
    assert.equal(validWake.wakeDetected, true);

    const directNoWake = parseSpokenTranscript('open WhatsApp', { wakeWordRequired: false });
    assert.equal(directNoWake.ignored, false);
    assert.equal(directNoWake.commandText, 'open WhatsApp');

    assert.match(mapSpeechError('network'), /Speech-to-text service is unavailable/i);
    assert.match(mapSpeechError('not-allowed'), /Microphone permission was denied/i);
  });

  it('plans ASTRIX voice/text commands for Instagram, WhatsApp, Desktop folders, and AI search', () => {
    const igPlan = buildExecutionPlan('ASTRIX, open Instagram.');
    assert.equal(igPlan.kind, 'plan');
    assert.equal(igPlan.steps[0].actionId, 'open_app_or_web');
    assert.equal(igPlan.steps[0].params.targetId, 'instagram');

    const waPlan = buildExecutionPlan('ASTRIX, open WhatsApp.');
    assert.equal(waPlan.kind, 'plan');
    assert.equal(waPlan.steps[0].actionId, 'open_app_or_web');
    assert.equal(waPlan.steps[0].params.targetId, 'whatsapp');

    const folderPlan = buildExecutionPlan(
      'ASTRIX, create a folder named College Projects on my Desktop.',
    );
    assert.equal(folderPlan.kind, 'plan');
    assert.equal(folderPlan.steps[0].actionId, 'create_folder');
    assert.equal(folderPlan.steps[0].params.rootId, 'desktop');
    assert.equal(folderPlan.steps[0].params.relativePath, 'College Projects');

    const searchPlan = buildExecutionPlan(
      'ASTRIX, search for information about artificial intelligence.',
    );
    assert.equal(searchPlan.kind, 'plan');
    assert.equal(searchPlan.steps[0].actionId, 'open_url');
    assert.match(searchPlan.steps[0].params.url, /google\.com\/search\?q=artificial%20intelligence/);
  });

  it('launches native desktop app if found or falls back honestly to official web URL', async () => {
    let openedExternalUrl = null;
    const webFallbackRes = await executeDeviceAction(
      { requestId: 'aow-1', actionId: 'open_app_or_web', params: { targetId: 'whatsapp' } },
      {
        platform: 'win32',
        resolveAppOrWebTarget: () => null,
        shell: {
          openExternal: async (url) => {
            openedExternalUrl = url;
          },
        },
        permissionPolicy: { allowSafeActions: true, allowWorkspaceFiles: true },
      },
    );
    assert.equal(webFallbackRes.ok, true);
    assert.equal(webFallbackRes.details.launchMethod, 'browser_fallback');
    assert.equal(openedExternalUrl, 'https://web.whatsapp.com');
    assert.match(webFallbackRes.message, /opened WhatsApp Web/i);

    let spawnedPath = null;
    const nativeRes = await executeDeviceAction(
      { requestId: 'aow-2', actionId: 'open_app_or_web', params: { targetId: 'instagram' } },
      {
        platform: 'win32',
        resolveAppOrWebTarget: () => 'C:\\Apps\\Instagram.exe',
        spawnApp: async (exePath) => {
          spawnedPath = exePath;
          return { pid: 4321 };
        },
        shell: {
          openExternal: async () => {
            throw new Error('Should not use web fallback when native app launches');
          },
        },
        permissionPolicy: { allowSafeActions: true, allowWorkspaceFiles: true },
      },
    );
    assert.equal(nativeRes.ok, true);
    assert.equal(nativeRes.details.launchMethod, 'native_app');
    assert.equal(spawnedPath, 'C:\\Apps\\Instagram.exe');
    assert.match(nativeRes.message, /Instagram desktop application is opening/i);
  });

  it('confirms scoped media permissions and will-quit shortcut cleanup in Electron main.cjs', () => {
    const mainSource = fs.readFileSync(path.resolve('electron', 'main.cjs'), 'utf8');
    assert.match(mainSource, /permission === 'media'/);
    assert.match(mainSource, /app\.on\('will-quit'/);
    assert.match(mainSource, /shortcutManager\.unregisterAll/);
  });
});
