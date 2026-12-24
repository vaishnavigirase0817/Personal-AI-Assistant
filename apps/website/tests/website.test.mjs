import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  detectVisitorPlatform,
  getPlatformDisplayStatus,
  isSafeDownloadableVariant,
} from '../src/utils/platformDetect.js';

describe('ASTRIX Website OS Detection & Release Security', () => {
  it('detects Windows 11 64-bit via userAgentData', async () => {
    const detected = await detectVisitorPlatform({
      platform: 'Win32',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      userAgentData: {
        platform: 'Windows',
        getHighEntropyValues: async () => ({
          architecture: 'x86',
          bitness: '64',
          platformVersion: '15.0.0',
        }),
      },
    });
    assert.equal(detected.os, 'windows');
    assert.equal(detected.label, 'Windows 11 (estimated)');
    assert.equal(detected.architectureHint, 'x64 (estimate)');
    assert.equal(detected.isEstimated, true);
  });

  it('detects Android, iOS, macOS, Linux, and Unknown cleanly', async () => {
    assert.equal(
      (await detectVisitorPlatform({ platform: 'Linux armv8l', userAgent: 'Mozilla/5.0 (Linux; Android 14)' })).os,
      'android',
    );
    assert.equal(
      (await detectVisitorPlatform({ platform: 'MacIntel', maxTouchPoints: 5, userAgent: 'Macintosh' })).os,
      'ios',
    );
    assert.equal(
      (await detectVisitorPlatform({ platform: 'MacIntel', maxTouchPoints: 0, userAgent: 'Macintosh' })).os,
      'macos',
    );
    assert.equal(
      (await detectVisitorPlatform({ platform: 'Linux x86_64', userAgent: 'X11; Linux x86_64' })).os,
      'linux',
    );
    assert.equal(
      (await detectVisitorPlatform({ platform: '', userAgent: 'CustomEmbeddedDevice' })).os,
      'unknown',
    );
  });

  it('blocks unavailable, non-HTTPS, and unverified-checksum downloads', () => {
    assert.equal(
      isSafeDownloadableVariant({
        status: 'not_yet_available',
        installerUrl: null,
        sha256: null,
      }),
      false,
    );
    assert.equal(
      isSafeDownloadableVariant({
        status: 'available',
        installerUrl: 'http://insecure.example.com/astrix.exe',
        sha256: 'a'.repeat(64),
      }),
      false,
    );
    assert.equal(
      isSafeDownloadableVariant({
        status: 'available',
        installerUrl: 'https://github.com/vaishnavigirase0817/Personal-AI-Assistant/releases/download/v1.0.0/astrix.exe',
        sha256: 'bad-checksum',
      }),
      false,
    );
    assert.equal(
      isSafeDownloadableVariant({
        status: 'available',
        installerUrl: 'https://github.com/vaishnavigirase0817/Personal-AI-Assistant/releases/download/v1.0.0/astrix.exe',
        sha256: 'a'.repeat(64),
      }),
      true,
    );
  });

  it('verifies shared/releases.json has no fabricated download URLs', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.resolve('..', '..', 'shared', 'releases.json'), 'utf8'),
    );
    assert.equal(manifest.latestPublishedVersion, null);
    for (const platform of Object.values(manifest.platforms)) {
      for (const variant of platform.variants) {
        assert.equal(isSafeDownloadableVariant(variant), false);
      }
    }
    assert.equal(manifest.platforms.windows.overallStatus, 'not_yet_available');
    assert.equal(manifest.platforms.android.overallStatus, 'coming_soon');
    assert.equal(manifest.platforms.macos.overallStatus, 'coming_soon');
    assert.equal(manifest.platforms.ios.overallStatus, 'coming_soon');
    assert.equal(manifest.platforms.linux.overallStatus, 'not_yet_available');

    assert.equal(getPlatformDisplayStatus('windows', manifest.platforms.windows).text, 'In Development');
    assert.equal(getPlatformDisplayStatus('android', manifest.platforms.android).text, 'Coming Soon');
    assert.equal(getPlatformDisplayStatus('linux', manifest.platforms.linux).text, 'Not Yet Supported');
    assert.equal(getPlatformDisplayStatus('windows', { overallStatus: 'available' }).text, 'Available');
  });
});
