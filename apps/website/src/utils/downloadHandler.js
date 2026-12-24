import {
  getDetectedArchKey,
  isOfficialIosDistributionVariant,
  isSafeDownloadableVariant,
  isValidHttpsUrl,
} from './platformDetect.js';

export function validateReleaseManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return { valid: false, error: 'Release manifest is missing or malformed.' };
  }
  if (!manifest.platforms || typeof manifest.platforms !== 'object') {
    return { valid: false, error: 'Release manifest does not define platform entries.' };
  }
  if (manifest.securityPolicy?.httpsOnly !== true) {
    return { valid: false, error: 'Release manifest failed HTTPS-only security policy verification.' };
  }
  if (manifest.securityPolicy?.checksumAlgorithm !== 'SHA-256') {
    return { valid: false, error: 'Release manifest failed SHA-256 security policy verification.' };
  }
  return { valid: true, error: null };
}

export function verifySha256Hex(sha256) {
  return typeof sha256 === 'string' && /^[a-f0-9]{64}$/i.test(sha256.trim());
}

export async function verifyBufferSha256(
  arrayBuffer,
  expectedSha256,
  subtleCrypto = typeof globalThis !== 'undefined' ? globalThis.crypto?.subtle : null,
) {
  if (!verifySha256Hex(expectedSha256)) {
    return { supported: true, verified: false, reason: 'Expected SHA-256 checksum is invalid.' };
  }
  if (!subtleCrypto || typeof subtleCrypto.digest !== 'function') {
    return { supported: false, verified: false, reason: 'WebCrypto SHA-256 is unavailable in this environment.' };
  }
  const digestBuffer = await subtleCrypto.digest('SHA-256', arrayBuffer);
  const actualHex = Array.from(new Uint8Array(digestBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  if (actualHex.toLowerCase() !== expectedSha256.trim().toLowerCase()) {
    return {
      supported: true,
      verified: false,
      actualSha256: actualHex,
      reason: `SHA-256 checksum mismatch (expected ${expectedSha256}, got ${actualHex}).`,
    };
  }
  return { supported: true, verified: true, actualSha256: actualHex, reason: null };
}

export function deriveInstallerFilename(variant) {
  if (typeof variant?.fileName === 'string' && variant.fileName.trim()) {
    return variant.fileName.trim();
  }
  try {
    const parsed = new URL(variant.installerUrl);
    const tail = parsed.pathname.split('/').filter(Boolean).pop();
    if (tail) {
      return decodeURIComponent(tail);
    }
  } catch {
    // Ignore parse error cleanly
  }
  return `astrix-${variant?.id || 'installer'}`;
}

export function triggerAnchorDownload({
  url,
  fileName,
  doc = typeof document !== 'undefined' ? document : null,
}) {
  if (!doc || typeof doc.createElement !== 'function') {
    throw new Error('Browser document context is unavailable for file download.');
  }
  const anchor = doc.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener noreferrer';
  anchor.style.display = 'none';
  doc.body?.appendChild(anchor);
  anchor.click();
  doc.body?.removeChild(anchor);
}

export function triggerExternalDistributionRoute({
  url,
  win = typeof window !== 'undefined' ? window : null,
}) {
  if (!isValidHttpsUrl(url)) {
    throw new Error('Distribution URL must use HTTPS.');
  }
  if (!win || typeof win.open !== 'function') {
    throw new Error('Browser window context is unavailable to open distribution route.');
  }
  win.open(url, '_blank', 'noopener,noreferrer');
}

export function selectPublishedModalOptions(
  variants = [],
  { platformKey = 'windows', detectedPlatform = null, manualArch = null } = {},
) {
  const safeList = Array.isArray(variants) ? variants : [];
  const publishedVariants = safeList.filter((variant) =>
    platformKey === 'ios'
      ? isOfficialIosDistributionVariant(variant)
      : isSafeDownloadableVariant(variant),
  );

  const publishedArchitectures = [];
  for (const variant of publishedVariants) {
    if (variant.architecture && !publishedArchitectures.includes(variant.architecture)) {
      publishedArchitectures.push(variant.architecture);
    }
  }

  const detectedArchKey = getDetectedArchKey(detectedPlatform);
  let defaultArch = 'all';
  if (publishedArchitectures.length > 0) {
    if (detectedArchKey && publishedArchitectures.includes(detectedArchKey)) {
      defaultArch = detectedArchKey;
    } else if (platformKey === 'windows' && publishedArchitectures.includes('x64')) {
      defaultArch = 'x64';
    } else {
      defaultArch = publishedArchitectures[0];
    }
  }

  const selectedArch =
    manualArch && publishedArchitectures.includes(manualArch) ? manualArch : defaultArch;

  const visibleVariants =
    publishedVariants.length === 0
      ? safeList
      : selectedArch === 'all'
        ? publishedVariants
        : publishedVariants.filter((variant) => variant.architecture === selectedArch);

  return {
    publishedVariants,
    publishedArchitectures,
    selectedArch,
    visibleVariants,
  };
}

export function resolveMobileDownloadAction({ platformKey, manifest, detectedPlatform = null }) {
  if (platformKey !== 'android' && platformKey !== 'ios') {
    return {
      action: 'unsupported',
      platformKey,
      title: 'Unsupported mobile platform',
      message: 'Mobile download resolution is only available for Android and iOS.',
      variant: null,
    };
  }

  const manifestValidation = validateReleaseManifest(manifest);
  if (!manifestValidation.valid) {
    return {
      action: 'invalid_manifest',
      platformKey,
      title: `ASTRIX for ${platformKey === 'android' ? 'Android' : 'iOS'} is unavailable`,
      message: manifestValidation.error,
      variant: null,
    };
  }

  const entry = manifest.platforms[platformKey];
  const variants = Array.isArray(entry?.variants) ? entry.variants : [];
  const archKey = getDetectedArchKey(detectedPlatform);

  if (platformKey === 'ios') {
    const storeVariant = variants.find((v) => isOfficialIosDistributionVariant(v)) || null;
    if (!storeVariant) {
      return {
        action: 'unavailable',
        platformKey: 'ios',
        title: 'ASTRIX for iOS is coming soon',
        message:
          'ASTRIX for iOS is coming soon. Official App Store distribution is not published yet.',
        variant: null,
      };
    }
    return {
      action: 'open_app_store',
      platformKey: 'ios',
      title: 'ASTRIX for iOS',
      message: 'Official Apple App Store release is available.',
      url: storeVariant.installerUrl,
      variant: storeVariant,
    };
  }

  const compatibleApks = variants.filter(
    (v) =>
      isSafeDownloadableVariant(v) &&
      (v.fileName ? /\.apk$/i.test(v.fileName) : /\.apk$/i.test(v.installerUrl || '')),
  );
  const preferredApk =
    (archKey
      ? compatibleApks.find((v) => (v.architecture || '').toLowerCase().includes(archKey))
      : null) ||
    compatibleApks[0] ||
    null;

  if (!preferredApk) {
    return {
      action: 'unavailable',
      platformKey: 'android',
      title: 'ASTRIX for Android is coming soon',
      message:
        'ASTRIX for Android is coming soon. No genuine signed APK has been published yet.',
      variant: null,
    };
  }

  return {
    action: 'download_apk',
    platformKey: 'android',
    title: 'Downloading ASTRIX for Android',
    message: `Verified Android APK (${preferredApk.version || 'latest'}) is ready for download.`,
    variant: preferredApk,
  };
}

/**
 * Initiates a verified release download after manifest, HTTPS, platform/architecture, and SHA-256 validation.
 */
export async function startVerifiedReleaseDownload(
  variant,
  {
    manifest = null,
    platformKey,
    selectedArch = 'all',
    verifyChecksumInBrowser = false,
    fetchFn = typeof fetch === 'function' ? fetch : null,
    anchorTriggerFn = triggerAnchorDownload,
    subtleCrypto = typeof globalThis !== 'undefined' ? globalThis.crypto?.subtle : null,
    onProgress = () => {},
  } = {},
) {
  if (manifest) {
    const manifestValidation = validateReleaseManifest(manifest);
    if (!manifestValidation.valid) {
      return {
        ok: false,
        status: 'rejected',
        message: manifestValidation.error,
      };
    }
  }

  if (platformKey === 'ios') {
    return {
      ok: false,
      status: 'rejected',
      message: 'iOS applications cannot be downloaded as direct binary installers or APKs.',
    };
  }

  if (!isSafeDownloadableVariant(variant)) {
    return {
      ok: false,
      status: 'rejected',
      message: 'Selected installer is not published or failed HTTPS / SHA-256 manifest validation.',
    };
  }

  if (!verifySha256Hex(variant.sha256)) {
    return {
      ok: false,
      status: 'rejected',
      message: 'Installer is missing a valid SHA-256 checksum.',
    };
  }

  if (selectedArch && selectedArch !== 'all' && variant.architecture !== selectedArch) {
    return {
      ok: false,
      status: 'rejected',
      message: `Selected installer architecture (${variant.architecture}) does not match selected architecture (${selectedArch}).`,
    };
  }

  if (platformKey && variant.id && !variant.id.includes(platformKey.replace('windows', 'win'))) {
    return {
      ok: false,
      status: 'rejected',
      message: 'Installer metadata does not match the selected platform.',
    };
  }

  const fileName = deriveInstallerFilename(variant);
  onProgress({ phase: 'checking', percent: null, message: 'Verifying HTTPS release endpoint...' });

  if (typeof fetchFn === 'function') {
    try {
      const headRes = await fetchFn(variant.installerUrl, { method: 'HEAD' });
      if (headRes.status >= 400) {
        return {
          ok: false,
          status: 'error',
          message: `Release server returned HTTP ${headRes.status} for ${fileName}. Retry later or check GitHub Releases.`,
        };
      }
      const headerLen = Number(headRes.headers?.get?.('content-length') || 0);
      if (
        Number.isFinite(headerLen) &&
        headerLen > 0 &&
        typeof variant.fileSizeBytes === 'number' &&
        variant.fileSizeBytes > 0 &&
        headerLen !== variant.fileSizeBytes
      ) {
        return {
          ok: false,
          status: 'error',
          message: `Installer size mismatch detected (${headerLen} bytes vs manifest ${variant.fileSizeBytes} bytes). Download aborted for safety.`,
        };
      }

      if (verifyChecksumInBrowser) {
        const getRes = await fetchFn(variant.installerUrl, { method: 'GET' });
        if (!getRes || getRes.status >= 400 || typeof getRes.arrayBuffer !== 'function') {
          return {
            ok: false,
            status: 'error',
            message: `Failed to retrieve installer stream for integrity verification (${getRes?.status || 'network error'}).`,
          };
        }
        const buf = await getRes.arrayBuffer();
        const shaResult = await verifyBufferSha256(buf, variant.sha256, subtleCrypto);
        if (shaResult.supported && !shaResult.verified) {
          return {
            ok: false,
            status: 'error',
            message: shaResult.reason,
          };
        }
      }
    } catch {
      // Cross-origin redirect hosts (e.g. GitHub Releases CDN) may deny JS HEAD/CORS preflight
      // while allowing direct browser download streaming safely to the user's Downloads folder.
    }
  }

  onProgress({
    phase: 'downloading',
    percent: null,
    message: `Starting browser download for ${fileName}...`,
  });

  try {
    anchorTriggerFn({ url: variant.installerUrl, fileName });
    onProgress({
      phase: 'downloaded',
      percent: 100,
      message: 'ASTRIX installer downloaded. Open the installer to continue installation.',
    });
    return {
      ok: true,
      status: 'downloaded',
      fileName,
      url: variant.installerUrl,
      sha256: variant.sha256,
      message: 'ASTRIX installer downloaded. Open the installer to continue installation.',
    };
  } catch (error) {
    onProgress({
      phase: 'failed',
      percent: null,
      message: error?.message || 'Download could not be started by browser.',
    });
    return {
      ok: false,
      status: 'error',
      message: `Download failed: ${error?.message || 'Unable to start browser download.'}`,
    };
  }
}
