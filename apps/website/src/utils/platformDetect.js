export const PLATFORM_ORDER = ['windows', 'android', 'ios', 'macos', 'linux'];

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

export async function detectVisitorPlatform(
  nav = typeof navigator !== 'undefined' ? navigator : null,
) {
  if (!nav) {
    return {
      os: 'unknown',
      label: 'Unknown Device',
      architectureHint: null,
      windowsEditionHint: null,
      detectionMethod: 'none',
    };
  }

  const uaData = nav.userAgentData;
  const rawPlatform = (uaData?.platform || nav.platform || '').toLowerCase();
  const ua = (nav.userAgent || '').toLowerCase();

  let architectureHint = null;
  let windowsEditionHint = null;

  if (uaData && typeof uaData.getHighEntropyValues === 'function') {
    try {
      const hints = await uaData.getHighEntropyValues([
        'architecture',
        'bitness',
        'platformVersion',
      ]);
      if (hints.architecture) {
        architectureHint = hints.bitness
          ? `${hints.architecture} (${hints.bitness}-bit)`
          : hints.architecture;
      }
      if (rawPlatform.includes('win') && hints.platformVersion) {
        const major = Number.parseInt(String(hints.platformVersion).split('.')[0], 10);
        if (Number.isFinite(major)) {
          windowsEditionHint = major >= 13 ? 'Windows 11' : 'Windows 10';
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
      architectureHint: 'arm64',
      windowsEditionHint: null,
      detectionMethod: 'platform',
    };
  }

  if (rawPlatform.includes('win') || ua.includes('windows')) {
    return {
      os: 'windows',
      label: windowsEditionHint || 'Windows',
      architectureHint: architectureHint || (ua.includes('win64') || ua.includes('wow64') ? 'x64 (64-bit)' : null),
      windowsEditionHint,
      detectionMethod: uaData?.platform ? 'userAgentData' : 'platform',
    };
  }

  if (rawPlatform.includes('mac') || ua.includes('macintosh')) {
    return {
      os: 'macos',
      label: 'macOS',
      architectureHint,
      windowsEditionHint: null,
      detectionMethod: uaData?.platform ? 'userAgentData' : 'platform',
    };
  }

  if (rawPlatform.includes('linux') || ua.includes('linux')) {
    return {
      os: 'linux',
      label: 'Linux',
      architectureHint,
      windowsEditionHint: null,
      detectionMethod: uaData?.platform ? 'userAgentData' : 'platform',
    };
  }

  return {
    os: 'unknown',
    label: 'Unknown Device',
    architectureHint: null,
    windowsEditionHint: null,
    detectionMethod: 'fallback',
  };
}
