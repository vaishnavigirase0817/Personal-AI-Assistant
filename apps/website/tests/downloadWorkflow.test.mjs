import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  detectVisitorPlatform,
  getDetectedArchKey,
  isMobilePlatform,
  isOfficialIosDistributionVariant,
  isSafeDownloadableVariant,
  normalizeArchitectureHint,
} from '../src/utils/platformDetect.js';
import {
  deriveInstallerFilename,
  resolveMobileDownloadAction,
  selectPublishedModalOptions,
  startVerifiedReleaseDownload,
  validateReleaseManifest,
  verifyBufferSha256,
} from '../src/utils/downloadHandler.js';
import { getStaticReleaseManifest } from '../src/services/releaseService.js';
import { computeFileChecksumAndSize } from '../../desktop/scripts/compute-release-checksum.mjs';

const VALID_SHA256 = 'a'.repeat(64);

test('normalizeArchitectureHint and getDetectedArchKey resolve Windows x64 estimates accurately', async () => {
  assert.equal(normalizeArchitectureHint('x86', '64', ''), 'x64 (estimate)');
  assert.equal(normalizeArchitectureHint('x86', '32', ''), 'x86 32-bit (estimate)');
  assert.equal(normalizeArchitectureHint('arm', '64', ''), 'arm64 (estimate)');
  assert.equal(normalizeArchitectureHint('arm', '32', ''), 'armv7 (estimate)');
  assert.equal(
    normalizeArchitectureHint('', '', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'),
    'x64 (estimate)',
  );
  assert.equal(normalizeArchitectureHint('', '', 'Mozilla/5.0 Unknown'), null);

  const win11Nav = {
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
  };
  const win11Detected = await detectVisitorPlatform(win11Nav);
  assert.equal(win11Detected.os, 'windows');
  assert.equal(isMobilePlatform(win11Detected.os), false);
  assert.equal(win11Detected.isEstimated, true);
  assert.equal(win11Detected.windowsEditionHint, 'Windows 11 (estimated)');
  assert.equal(win11Detected.architectureHint, 'x64 (estimate)');
  assert.equal(getDetectedArchKey(win11Detected), 'x64');

  const fallbackWinNav = {
    platform: 'Win32',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0)',
  };
  const fallbackDetected = await detectVisitorPlatform(fallbackWinNav);
  assert.equal(fallbackDetected.os, 'windows');
  assert.equal(fallbackDetected.isEstimated, true);
  assert.equal(fallbackDetected.label, 'Windows (version estimated)');
  assert.equal(fallbackDetected.windowsEditionHint, null);
});

test('current shared release manifest keeps all desktop and mobile builds unavailable without fake URLs', () => {
  const manifest = getStaticReleaseManifest();
  assert.equal(validateReleaseManifest(manifest).valid, true);
  assert.equal(manifest.latestPublishedVersion, null);
  assert.equal(manifest.latestReleaseDate, null);

  for (const [platformKey, entry] of Object.entries(manifest.platforms)) {
    for (const variant of entry.variants) {
      assert.equal(isSafeDownloadableVariant(variant), false, `${platformKey} must be unavailable`);
      assert.equal(variant.installerUrl, null);
    }
  }
});

test('selectPublishedModalOptions auto-selects Windows x64, hides unpublished architectures, and allows manual switching', () => {
  const mixedVariants = [
    {
      id: 'win-x64',
      architecture: 'x64',
      status: 'available',
      installerUrl: 'https://github.com/example/ASTRIX-Setup-0.1.0-x64.exe',
      sha256: VALID_SHA256,
    },
    {
      id: 'win-arm64',
      architecture: 'arm64',
      status: 'not_yet_available',
      installerUrl: null,
      sha256: null,
    },
  ];
  const winDetected = { os: 'windows', architectureHint: 'x64 (estimate)' };

  const onlyX64Published = selectPublishedModalOptions(mixedVariants, {
    platformKey: 'windows',
    detectedPlatform: winDetected,
  });
  assert.deepEqual(onlyX64Published.publishedArchitectures, ['x64']);
  assert.equal(onlyX64Published.selectedArch, 'x64');
  assert.equal(onlyX64Published.visibleVariants.length, 1);

  const bothPublished = selectPublishedModalOptions(
    [
      mixedVariants[0],
      {
        id: 'win-arm64',
        architecture: 'arm64',
        status: 'available',
        installerUrl: 'https://github.com/example/ASTRIX-Setup-0.1.0-arm64.exe',
        sha256: VALID_SHA256,
      },
    ],
    {
      platformKey: 'windows',
      detectedPlatform: winDetected,
    },
  );
  assert.deepEqual(bothPublished.publishedArchitectures, ['x64', 'arm64']);
  assert.equal(bothPublished.selectedArch, 'x64');

  const manualSwitch = selectPublishedModalOptions(
    [
      mixedVariants[0],
      {
        id: 'win-arm64',
        architecture: 'arm64',
        status: 'available',
        installerUrl: 'https://github.com/example/ASTRIX-Setup-0.1.0-arm64.exe',
        sha256: VALID_SHA256,
      },
    ],
    {
      platformKey: 'windows',
      detectedPlatform: winDetected,
      manualArch: 'arm64',
    },
  );
  assert.equal(manualSwitch.selectedArch, 'arm64');
  assert.equal(manualSwitch.visibleVariants[0].id, 'win-arm64');
});

test('mobile detection resolves coming-soon messages on unpublished releases and genuine routes only when published', async () => {
  const manifest = getStaticReleaseManifest();

  const androidNav = {
    platform: 'Linux armv8l',
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8)',
  };
  const detectedAndroid = await detectVisitorPlatform(androidNav);
  assert.equal(detectedAndroid.os, 'android');
  assert.equal(isMobilePlatform(detectedAndroid.os), true);

  const iosNav = {
    platform: 'iPhone',
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X)',
  };
  const detectedIos = await detectVisitorPlatform(iosNav);
  assert.equal(detectedIos.os, 'ios');
  assert.equal(isMobilePlatform(detectedIos.os), true);

  const androidUnavailable = resolveMobileDownloadAction({
    platformKey: 'android',
    manifest,
    detectedPlatform: detectedAndroid,
  });
  assert.equal(androidUnavailable.action, 'unavailable');
  assert.match(androidUnavailable.title, /ASTRIX for Android is coming soon/i);

  const iosUnavailable = resolveMobileDownloadAction({
    platformKey: 'ios',
    manifest,
    detectedPlatform: detectedIos,
  });
  assert.equal(iosUnavailable.action, 'unavailable');
  assert.match(iosUnavailable.title, /ASTRIX for iOS is coming soon/i);

  // iOS must never accept an APK download URL even if marked available
  assert.equal(
    isOfficialIosDistributionVariant({
      id: 'ios-fake-apk',
      status: 'available',
      installerUrl: 'https://example.com/astrix.apk',
    }),
    false,
  );
  assert.equal(
    isOfficialIosDistributionVariant({
      id: 'ios-appstore',
      status: 'available',
      installerUrl: 'https://apps.apple.com/app/astrix-device-automation/id0000000000',
    }),
    true,
  );

  // Mocked genuine published Android APK & iOS App Store release
  const publishedManifest = {
    ...manifest,
    platforms: {
      ...manifest.platforms,
      android: {
        ...manifest.platforms.android,
        variants: [
          {
            id: 'android-arm64',
            architecture: 'arm64-v8a',
            version: '0.1.0',
            status: 'available',
            fileName: 'astrix-0.1.0-arm64-v8a.apk',
            installerUrl: 'https://github.com/example/releases/download/v0.1.0/astrix-0.1.0-arm64-v8a.apk',
            sha256: VALID_SHA256,
          },
        ],
      },
      ios: {
        ...manifest.platforms.ios,
        variants: [
          {
            id: 'ios-appstore',
            architecture: 'universal',
            version: '0.1.0',
            status: 'available',
            installerUrl: 'https://apps.apple.com/app/astrix/id1234567890',
          },
        ],
      },
    },
  };

  const androidReady = resolveMobileDownloadAction({
    platformKey: 'android',
    manifest: publishedManifest,
    detectedPlatform: detectedAndroid,
  });
  assert.equal(androidReady.action, 'download_apk');
  assert.equal(androidReady.variant.fileName, 'astrix-0.1.0-arm64-v8a.apk');

  const iosReady = resolveMobileDownloadAction({
    platformKey: 'ios',
    manifest: publishedManifest,
    detectedPlatform: detectedIos,
  });
  assert.equal(iosReady.action, 'open_app_store');
  assert.equal(iosReady.url, 'https://apps.apple.com/app/astrix/id1234567890');
});

test('startVerifiedReleaseDownload validates manifest, HTTPS URL, SHA-256 format, architecture, and iOS rules', async () => {
  const staticManifest = getStaticReleaseManifest();
  const invalidManifestRes = await startVerifiedReleaseDownload(
    {
      id: 'win-x64',
      status: 'available',
      architecture: 'x64',
      installerUrl: 'https://github.com/example/ASTRIX.exe',
      sha256: VALID_SHA256,
    },
    { manifest: { platforms: {} }, platformKey: 'windows', selectedArch: 'x64' },
  );
  assert.equal(invalidManifestRes.ok, false);
  assert.match(invalidManifestRes.message, /HTTPS-only/i);

  const unpublished = await startVerifiedReleaseDownload({
    id: 'win-x64',
    status: 'not_yet_available',
    installerUrl: null,
    sha256: null,
  });
  assert.equal(unpublished.ok, false);
  assert.equal(unpublished.status, 'rejected');

  const insecureHttp = await startVerifiedReleaseDownload({
    id: 'win-x64',
    status: 'available',
    architecture: 'x64',
    installerUrl: 'http://example.com/astrix.exe',
    sha256: VALID_SHA256,
  });
  assert.equal(insecureHttp.ok, false);

  const iosRejected = await startVerifiedReleaseDownload(
    {
      id: 'ios-1',
      status: 'available',
      architecture: 'universal',
      installerUrl: 'https://example.com/astrix.apk',
      sha256: VALID_SHA256,
    },
    { manifest: staticManifest, platformKey: 'ios' },
  );
  assert.equal(iosRejected.ok, false);
  assert.match(iosRejected.message, /iOS applications cannot be downloaded/i);

  const archMismatch = await startVerifiedReleaseDownload(
    {
      id: 'win-x64',
      status: 'available',
      architecture: 'x64',
      installerUrl: 'https://github.com/example/releases/download/v1.0.0/ASTRIX-Setup-1.0.0-x64.exe',
      sha256: VALID_SHA256,
    },
    { manifest: staticManifest, platformKey: 'windows', selectedArch: 'arm64' },
  );
  assert.equal(archMismatch.ok, false);
  assert.match(archMismatch.message, /does not match selected architecture/i);
});

test('startVerifiedReleaseDownload checks HEAD status/size, optional WebCrypto SHA-256, and succeeds on mocked genuine release', async () => {
  const manifest = getStaticReleaseManifest();
  const payload = Buffer.from('MOCK-WINDOWS-INSTALLER-PAYLOAD');
  const expectedSha = crypto.createHash('sha256').update(payload).digest('hex');

  const variant = {
    id: 'win-x64',
    status: 'available',
    architecture: 'x64',
    fileName: 'ASTRIX-Setup-0.1.0-x64.exe',
    fileSizeBytes: payload.length,
    installerUrl: 'https://github.com/example/releases/download/v0.1.0/ASTRIX-Setup-0.1.0-x64.exe',
    sha256: expectedSha,
  };

  const notFound = await startVerifiedReleaseDownload(variant, {
    manifest,
    platformKey: 'windows',
    selectedArch: 'x64',
    fetchFn: async () => ({ status: 404, headers: new Map() }),
    anchorTriggerFn: () => {
      throw new Error('Should not trigger download on HTTP 404');
    },
  });
  assert.equal(notFound.ok, false);
  assert.match(notFound.message, /HTTP 404/);

  const badShaBuffer = await verifyBufferSha256(Buffer.from('TAMPERED'), expectedSha);
  assert.equal(badShaBuffer.supported, true);
  assert.equal(badShaBuffer.verified, false);
  assert.match(badShaBuffer.reason, /mismatch/i);

  const triggered = [];
  const phases = [];
  const success = await startVerifiedReleaseDownload(variant, {
    manifest,
    platformKey: 'windows',
    selectedArch: 'x64',
    verifyChecksumInBrowser: true,
    fetchFn: async (_url, opts) => {
      if (opts?.method === 'HEAD') {
        return {
          status: 200,
          headers: new Map([['content-length', String(payload.length)]]),
        };
      }
      return {
        status: 200,
        arrayBuffer: async () => payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength),
      };
    },
    anchorTriggerFn: (info) => triggered.push(info),
    onProgress: (p) => phases.push(p.phase),
  });
  assert.equal(success.ok, true);
  assert.equal(
    success.message,
    'ASTRIX installer downloaded. Open the installer to continue installation.',
  );
  assert.deepEqual(phases, ['checking', 'downloading', 'downloaded']);
  assert.equal(triggered.length, 1);
  assert.equal(triggered[0].fileName, 'ASTRIX-Setup-0.1.0-x64.exe');
});

test('startVerifiedReleaseDownload falls back cleanly when cross-origin CDN blocks HEAD preflight', async () => {
  const variant = {
    id: 'win-x64',
    status: 'available',
    architecture: 'x64',
    installerUrl: 'https://objects.githubusercontent.com/astrix/ASTRIX-Setup-0.1.0.exe',
    sha256: VALID_SHA256,
  };
  assert.equal(deriveInstallerFilename(variant), 'ASTRIX-Setup-0.1.0.exe');

  let clicked = false;
  const result = await startVerifiedReleaseDownload(variant, {
    platformKey: 'windows',
    fetchFn: async () => {
      throw new TypeError('CORS preflight blocked');
    },
    anchorTriggerFn: () => {
      clicked = true;
    },
  });
  assert.equal(result.ok, true);
  assert.equal(clicked, true);
});

test('computeFileChecksumAndSize streams file and outputs exact byte size and SHA-256', async () => {
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'astrix-checksum-'));
  const samplePath = path.join(tmpDir, 'ASTRIX-Test-Installer.exe');
  const content = Buffer.from('ASTRIX-RELEASE-PAYLOAD-TEST');
  await fs.promises.writeFile(samplePath, content);

  try {
    const info = await computeFileChecksumAndSize(samplePath);
    const expectedSha = crypto.createHash('sha256').update(content).digest('hex');
    assert.equal(info.fileName, 'ASTRIX-Test-Installer.exe');
    assert.equal(info.fileSizeBytes, content.length);
    assert.equal(info.sha256, expectedSha);
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  }
});
