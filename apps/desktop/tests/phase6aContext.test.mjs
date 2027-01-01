import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const { normalizeWindowContext } = require('../electron/context/windowContext.cjs');
const { createContextHistory } = require('../electron/context/contextHistory.cjs');

describe('Phase 6A Active Application & Window Context Detection', () => {
  it('normalizes Chrome, ChatGPT, Instagram, Antigravity, VS Code, File Explorer, and ignores ASTRIX self windows', () => {
    assert.equal(
      normalizeWindowContext({
        ok: true,
        processName: 'chrome',
        windowTitle: 'ChatGPT - Google Chrome',
        handle: 101,
      }).activeApplication,
      'ChatGPT',
    );
    assert.equal(
      normalizeWindowContext({
        ok: true,
        processName: 'chrome',
        windowTitle: 'Instagram - Google Chrome',
        handle: 102,
      }).activeApplication,
      'Instagram',
    );
    assert.equal(
      normalizeWindowContext({
        ok: true,
        processName: 'Antigravity IDE',
        windowTitle: 'Personal-AI-Assistant - Antigravity IDE',
        handle: 103,
      }).activeApplication,
      'Antigravity',
    );
    assert.equal(
      normalizeWindowContext({
        ok: true,
        processName: 'explorer',
        windowTitle: 'Downloads',
        handle: 104,
      }).activeApplication,
      'File Explorer',
    );
    assert.equal(
      normalizeWindowContext({
        ok: true,
        processName: 'electron',
        windowTitle: 'ASTRIX Mini Assistant',
        handle: 105,
      }).ignoredSelf,
      true,
    );
  });

  it('maintains bounded deduplicated context history', () => {
    const history = createContextHistory({ maxEntries: 3 });
    history.push({ activeApplication: 'Chrome', processName: 'chrome', windowTitle: 'New Tab' });
    history.push({ activeApplication: 'Chrome', processName: 'chrome', windowTitle: 'New Tab' });
    history.push({ activeApplication: 'VS Code', processName: 'Code', windowTitle: 'App.jsx' });
    history.push({ activeApplication: 'File Explorer', processName: 'explorer', windowTitle: 'Desktop' });
    history.push({ activeApplication: 'Notepad', processName: 'notepad', windowTitle: 'notes.txt' });

    const list = history.list();
    assert.equal(list.length, 3);
    assert.equal(list[0].activeApplication, 'VS Code');
    assert.equal(list[2].activeApplication, 'Notepad');
  });
});
