export const PLATFORM_ORDER = ['windows', 'android', 'macos', 'ios', 'linux'];

export function getPlatformDisplayStatus(platformKey, entry) {
  if (entry?.overallStatus === 'available') {
    return { text: 'Available', tone: 'available' };
  }
  if (platformKey === 'windows') {
    return { text: 'In Development', tone: 'dev' };
  }
  if (entry?.overallStatus === 'coming_soon') {
    return { text: 'Coming Soon', tone: 'soon' };
  }
  return { text: 'Not Yet Supported', tone: 'pending' };
}

export function isValidHttpsUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isSafeDownloadableVariant(variant) {
  if (!variant || typeof variant !== 'object') {
    return false;
  }
  return (
    variant.status === 'available' &&
    variant.downloadable !== false &&
    isValidHttpsUrl(variant.installerUrl) &&
    typeof variant.sha256 === 'string' &&
    /^[a-f0-9]{64}$/i.test(variant.sha256)
  );
}

export function isOfficialIosDistributionVariant(variant) {
  if (!variant || typeof variant !== 'object') {
    return false;
  }
  if (variant.status !== 'available' || !isValidHttpsUrl(variant.installerUrl)) {
    return false;
  }
  try {
    const parsed = new URL(variant.installerUrl.trim());
    if (/\.apk$/i.test(parsed.pathname)) {
      return false;
    }
    return (
      parsed.hostname === 'apps.apple.com' ||
      parsed.hostname.endsWith('.apps.apple.com')
    );
  } catch {
    return false;
  }
}

export function getDetectedArchKey(detectedPlatform) {
  const hint = (detectedPlatform?.architectureHint || '').toLowerCase();
  if (!hint) return null;
  if (hint.includes('x64') || hint.includes('64-bit')) {
    return 'x64';
  }
  if (hint.includes('arm64')) {
    return 'arm64';
  }
  if (hint.includes('armv7')) {
    return 'armv7';
  }
  if (hint.includes('x86') || hint.includes('32-bit')) {
    return 'x86';
  }
  return null;
}

export function isMobilePlatform(os) {
  return os === 'android' || os === 'ios';
}

export function normalizeArchitectureHint(rawArch, rawBitness, ua = '') {
  const arch = (rawArch || '').toLowerCase();
  const bitness = String(rawBitness || '').trim();
  const lowerUa = (ua || '').toLowerCase();

  if (arch === 'arm') {
    return bitness === '32' ? 'armv7 (estimate)' : 'arm64 (estimate)';
  }
  if (arch === 'x86') {
    if (bitness === '64') {
      return 'x64 (estimate)';
    }
    if (bitness === '32') {
      return 'x86 32-bit (estimate)';
    }
  }
  if (/aarch64|arm64/.test(lowerUa)) {
    return 'arm64 (estimate)';
  }
  if (/win64|wow64|x86_64|amd64|x64/.test(lowerUa)) {
    return 'x64 (estimate)';
  }
  return null;
}

export async function detectVisitorPlatform(
  nav = typeof navigator !== 'undefined' ? navigator : null,
) {
  if (!nav) {
    return {
      os: 'unknown',
      label: 'Unknown Device',
      architectureHint: null,
      windowsEditionHint: null,
      isEstimated: true,
      detectionMethod: 'none',
    };
  }

  const uaData = nav.userAgentData;
  const rawPlatform = (uaData?.platform || nav.platform || '').toLowerCase();
  const ua = (nav.userAgent || '').toLowerCase();

  let architectureHint = normalizeArchitectureHint(null, null, ua);
  let windowsEditionHint = null;

  if (uaData && typeof uaData.getHighEntropyValues === 'function') {
    try {
      const hints = await uaData.getHighEntropyValues([
        'architecture',
        'bitness',
        'platformVersion',
      ]);
      const clientArch = normalizeArchitectureHint(hints.architecture, hints.bitness, ua);
      if (clientArch) {
        architectureHint = clientArch;
      }
      if (rawPlatform.includes('win') && hints.platformVersion) {
        const major = Number.parseInt(String(hints.platformVersion).split('.')[0], 10);
        if (Number.isFinite(major) && major > 0) {
          windowsEditionHint = major >= 13 ? 'Windows 11 (estimated)' : 'Windows 10 (estimated)';
        }
      }
    } catch {
      // Fallback safely to basic navigator fields
    }
  }

  if (rawPlatform.includes('android') || ua.includes('android')) {
    return {
      os: 'android',
      label: 'Android',
      architectureHint,
      windowsEditionHint: null,
      isEstimated: true,
      detectionMethod: uaData?.platform ? 'userAgentData' : 'userAgent',
    };
  }

  const isIpadDesktopMode =
    rawPlatform.includes('mac') && typeof nav.maxTouchPoints === 'number' && nav.maxTouchPoints > 1;
  if (
    rawPlatform.includes('iphone') ||
    rawPlatform.includes('ipad') ||
    rawPlatform.includes('ipod') ||
    isIpadDesktopMode ||
    /iphone|ipad|ipod/.test(ua)
  ) {
    return {
      os: 'ios',
      label: 'iOS / iPadOS',
      architectureHint: 'arm64 (estimate)',
      windowsEditionHint: null,
      isEstimated: true,
      detectionMethod: 'platform',
    };
  }

  if (rawPlatform.includes('win') || ua.includes('windows')) {
    return {
      os: 'windows',
      label: windowsEditionHint || 'Windows (version estimated)',
      architectureHint,
      windowsEditionHint,
      isEstimated: true,
      detectionMethod: uaData?.platform ? 'userAgentData' : 'platform',
    };
  }

  if (rawPlatform.includes('mac') || ua.includes('macintosh')) {
    return {
      os: 'macos',
      label: 'macOS',
      architectureHint,
      windowsEditionHint: null,
      isEstimated: true,
      detectionMethod: uaData?.platform ? 'userAgentData' : 'platform',
    };
  }

  if (rawPlatform.includes('linux') || ua.includes('linux')) {
    return {
      os: 'linux',
      label: 'Linux',
      architectureHint,
      windowsEditionHint: null,
      isEstimated: true,
      detectionMethod: uaData?.platform ? 'userAgentData' : 'platform',
    };
  }

  return {
    os: 'unknown',
    label: 'Unknown Device',
    architectureHint: null,
    windowsEditionHint: null,
    isEstimated: true,
    detectionMethod: 'fallback',
  };
}
