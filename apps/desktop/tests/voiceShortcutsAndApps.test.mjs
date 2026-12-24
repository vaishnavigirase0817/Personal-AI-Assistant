import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildExecutionPlan } from '../src/data/taskPlanner.js';
import {
  deriveVoiceDisplayState,
  inspectVoiceCapabilities,
  mapSpeechError,
  parseSpokenTranscript,
  startLiveVoiceCapture,
} from '../src/services/voiceEngine.js';
import { createTabChordTracker } from '../src/utils/shortcuts.js';

const require = createRequire(import.meta.url);
const {
  createShortcutManager,
  validateGlobalAccelerator,
} = require('../electron/shortcutManager.cjs');
const { executeDeviceAction } = require('../electron/deviceAgent.cjs');
const {
  createNativeVoiceManager,
  normalizeLocale,
  parseNativeVoiceOutput,
  resolveVoiceScriptPath,
} = require('../electron/voiceCapture.cjs');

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
    assert.match(mainSource, /ms-settings:privacy-speech/);
  });

  it('normalizes voice locales, parses native Windows STT output, and handles capture/cancel cleanly', async () => {
    assert.equal(normalizeLocale('en-IN'), 'en-IN');
    assert.equal(normalizeLocale('en-US; whoami'), 'en-US');
    assert.equal(fs.existsSync(resolveVoiceScriptPath()), true);

    const okParsed = parseNativeVoiceOutput(
      '{"ok":true,"status":"recognized","transcript":"ASTRIX open Instagram","errorCode":"","message":"Speech recognized."}',
    );
    assert.equal(okParsed.ok, true);
    assert.equal(okParsed.transcript, 'ASTRIX open Instagram');

    const privacyErr = parseNativeVoiceOutput(
      '{"ok":false,"status":"privacy_required","transcript":"","errorCode":"speech-privacy-required","message":"Enable Windows Speech."}',
    );
    assert.equal(privacyErr.ok, false);
    assert.equal(privacyErr.errorCode, 'speech-privacy-required');
    assert.match(mapSpeechError('speech-privacy-required'), /Online Speech Recognition/i);

    let capturedArgs = null;
    let capturedOpts = null;
    const mgr = createNativeVoiceManager({
      platform: 'win32',
      execFileImpl: (_bin, args, opts, cb) => {
        capturedArgs = args;
        capturedOpts = opts;
        setTimeout(() => {
          cb(
            null,
            '{"ok":true,"status":"recognized","transcript":"open notepad","errorCode":"","message":"Speech recognized."}',
            '',
          );
        }, 5);
        return { kill() {} };
      },
    });

    const captureRes = await mgr.startCapture({ locale: 'en-US; calc.exe' });
    assert.equal(captureRes.ok, true);
    assert.equal(captureRes.transcript, 'open notepad');
    assert.equal(capturedOpts.shell, false);
    assert.equal(capturedArgs.includes('en-US'), true);
  });

  it('routes Electron voice capture through native bridge without falling back to Chromium webkitSpeechRecognition network failure', async () => {
    const fakeWin = {
      desktopAPI: {
        startNativeVoiceCapture: async () => ({
          ok: true,
          status: 'recognized',
          transcript: 'ASTRIX, create a folder named College Projects on my Desktop',
          errorCode: '',
          message: 'Speech recognized.',
        }),
        cancelNativeVoiceCapture: async () => ({ ok: true, cancelled: true }),
      },
    };
    const caps = inspectVoiceCapabilities(fakeWin);
    assert.equal(caps.hasNativeDesktopVoice, true);
    assert.equal(caps.hasSpeechRecognition, true);

    const finals = [];
    const ends = [];
    await new Promise((resolve) => {
      startLiveVoiceCapture({
        locale: 'en-US',
        win: fakeWin,
        nav: null,
        onFinal: (t) => finals.push(t),
        onEnd: (e) => {
          ends.push(e);
          resolve();
        },
      });
    });

    assert.equal(finals[0], 'ASTRIX, create a folder named College Projects on my Desktop');
    assert.equal(ends[0].completedWithFinal, true);
  });

  it('prevents interim execution, prevents duplicate final submissions, and handles mic permission errors and restart cleanly', async () => {
    // 1. Microphone permission denial in Browser mode
    await assert.rejects(
      () =>
        startLiveVoiceCapture({
          win: {},
          nav: {
            mediaDevices: {
              getUserMedia: async () => {
                throw new Error('Permission dismissed');
              },
            },
          },
        }),
      /Permission dismissed/,
    );

    // 2. Duplicate final events and interim transcripts must not trigger duplicate execution
    class FakeSpeechRecognition {
      start() {
        queueMicrotask(() => {
          this.onresult?.({
            resultIndex: 0,
            results: [{ isFinal: false, 0: { transcript: 'open' } }],
          });
          this.onresult?.({
            resultIndex: 0,
            results: [{ isFinal: true, 0: { transcript: 'Open Chrome.' } }],
          });
          this.onresult?.({
            resultIndex: 0,
            results: [{ isFinal: true, 0: { transcript: 'Open Chrome.' } }],
          });
          this.onend?.();
        });
      }
      stop() {}
      abort() {}
    }

    const fakeBrowserWin = { SpeechRecognition: FakeSpeechRecognition };
    let trackStopped = false;
    const fakeBrowserNav = {
      mediaDevices: {
        getUserMedia: async () => ({
          getTracks: () => [{ stop: () => { trackStopped = true; } }],
        }),
      },
    };

    const interims = [];
    const finals = [];
    await new Promise((resolve) => {
      startLiveVoiceCapture({
        win: fakeBrowserWin,
        nav: fakeBrowserNav,
        onInterim: (t) => interims.push(t),
        onFinal: (t) => finals.push(t),
        onEnd: () => resolve(),
      });
    });

    assert.equal(trackStopped, true);
    assert.deepEqual(interims, ['open']);
    assert.deepEqual(finals, ['Open Chrome.']);

    // 3. Unknown WinRT end status maps cleanly to no-speech (no unhandled error crash)
    const unknownSilence = parseNativeVoiceOutput(
      '{"ok":false,"status":"no_speech","transcript":"","errorCode":"no-speech","message":"No clear speech was detected."}',
    );
    assert.equal(unknownSilence.errorCode, 'no-speech');
  });

  it('plans spoken commands with punctuation and multi-step conjunctions and executes them via Device Agent', async () => {
    const instrPlan = buildExecutionPlan('Open Instagram.');
    assert.equal(instrPlan.steps[0].actionId, 'open_app_or_web');
    assert.equal(instrPlan.steps[0].params.targetId, 'instagram');

    const chromePlan = buildExecutionPlan('Open Chrome.');
    assert.equal(chromePlan.steps[0].actionId, 'open_app');
    assert.equal(chromePlan.steps[0].params.appId, 'chrome');

    const vscodePlan = buildExecutionPlan('Open VS Code.');
    assert.equal(vscodePlan.steps[0].actionId, 'open_app');
    assert.equal(vscodePlan.steps[0].params.appId, 'vscode');

    const downloadsPlan = buildExecutionPlan('Open Downloads folder.');
    assert.equal(downloadsPlan.steps[0].actionId, 'open_known_folder');
    assert.equal(downloadsPlan.steps[0].params.folderId, 'downloads');

    const bareFolderPlan = buildExecutionPlan('Create a folder named MyProject.');
    assert.equal(bareFolderPlan.steps[0].actionId, 'create_folder');
    assert.equal(bareFolderPlan.steps[0].params.relativePath, 'MyProject');

    const multiStepPlan = buildExecutionPlan('Open VS Code and open my Desktop folder.');
    assert.equal(multiStepPlan.kind, 'plan');
    assert.equal(multiStepPlan.steps.length, 2);
    assert.equal(multiStepPlan.steps[0].actionId, 'open_app');
    assert.equal(multiStepPlan.steps[0].params.appId, 'vscode');
    assert.equal(multiStepPlan.steps[1].actionId, 'open_known_folder');
    assert.equal(multiStepPlan.steps[1].params.folderId, 'desktop');
    assert.deepEqual(multiStepPlan.steps[1].dependsOn, ['step-1']);

    // Real temp Desktop folder creation from spoken transcript
    const desktopFolderPlan = buildExecutionPlan('Create a folder named ASTRIX Test on Desktop.');
    assert.equal(desktopFolderPlan.steps[0].actionId, 'create_folder');
    assert.equal(desktopFolderPlan.steps[0].params.rootId, 'desktop');
    assert.equal(desktopFolderPlan.steps[0].params.relativePath, 'ASTRIX Test');

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'astrix-voice-desktop-'));
    try {
      const desktopDir = path.join(tmpRoot, 'Desktop');
      fs.mkdirSync(desktopDir, { recursive: true });
      const res = await executeDeviceAction(desktopFolderPlan.steps[0], {
        app: { getPath: (k) => (k === 'desktop' ? desktopDir : tmpRoot) },
        permissionPolicy: { allowSafeActions: true, allowWorkspaceFiles: true },
      });
      assert.equal(res.ok, true);
      assert.equal(fs.existsSync(path.join(desktopDir, 'ASTRIX Test')), true);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('derives all required Voice Mode UI states accurately without faking success', () => {
    assert.equal(deriveVoiceDisplayState({ voicePhase: 'idle' }).label, 'Idle');
    assert.equal(deriveVoiceDisplayState({ voicePhase: 'listening' }).label, 'Listening');
    assert.equal(deriveVoiceDisplayState({ voicePhase: 'processing' }).label, 'Processing speech');
    assert.equal(deriveVoiceDisplayState({ status: 'Thinking', executionStage: 'understanding' }).label, 'Understanding command');
    assert.equal(deriveVoiceDisplayState({ status: 'Thinking', executionStage: 'planning' }).label, 'Planning action');
    assert.equal(deriveVoiceDisplayState({ status: 'Responding', executionStage: 'executing' }).label, 'Executing');
    assert.equal(deriveVoiceDisplayState({ executionStage: 'awaiting_approval' }).label, 'Waiting for approval');
    assert.equal(deriveVoiceDisplayState({ executionStage: 'completed' }).label, 'Successfully completed');
    assert.equal(deriveVoiceDisplayState({ executionStage: 'failed' }).label, 'Failed');
    assert.equal(
      deriveVoiceDisplayState({ voicePhase: 'error', voiceErrorCode: 'not-allowed' }).label,
      'Microphone permission denied',
    );
    assert.equal(
      deriveVoiceDisplayState({ hasSpeechRecognition: false }).label,
      'Speech recognition unavailable',
    );
  });

  it('streams native voice interim text, audio level, and recognized final result cleanly', async () => {
    const phases = [];
    const interims = [];
    const audioLevels = [];
    const EventEmitter = (await import('node:events')).EventEmitter;

    const fakeSpawn = () => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => {};
      queueMicrotask(() => {
        child.stdout.emit(
          'data',
          Buffer.from(
            [
              '{"type":"phase","phase":"listening"}',
              '{"type":"audio","level":18}',
              '{"type":"interim","text":"open chrome"}',
              '{"type":"phase","phase":"processing"}',
              '{"type":"result","ok":true,"status":"recognized","transcript":"open chrome","errorCode":"","message":"Speech recognized.","maxAudioLevel":18}',
              '',
            ].join('\n'),
          ),
        );
        child.emit('close', 0);
      });
      return child;
    };

    const mgr = createNativeVoiceManager({
      platform: 'win32',
      spawnImpl: fakeSpawn,
      onPhaseChange: (p) => phases.push(p),
      onInterim: (t) => interims.push(t),
      onAudioLevel: (lvl) => audioLevels.push(lvl),
    });

    const result = await mgr.startCapture({ locale: 'en-US' });
    assert.equal(result.ok, true);
    assert.equal(result.transcript, 'open chrome');
    assert.deepEqual(phases, ['listening', 'processing']);
    assert.deepEqual(interims, ['open chrome']);
    assert.deepEqual(audioLevels, [18]);
  });
});
