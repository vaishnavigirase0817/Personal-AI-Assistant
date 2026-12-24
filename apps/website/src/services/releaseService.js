import localReleaseManifest from '../../../../shared/releases.json' with { type: 'json' };
import { isSafeDownloadableVariant } from '../utils/platformDetect.js';

const RAW_API_BASE = (import.meta.env?.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
const isProdBuild = Boolean(import.meta.env?.PROD);
const isLoopbackUrl = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/|$)/i.test(RAW_API_BASE);
// Never call localhost API from a deployed production website build
const API_BASE_URL = isProdBuild && isLoopbackUrl ? '' : RAW_API_BASE;

function normalizeManifest(rawManifest) {
  const platforms = {};
  for (const [key, entry] of Object.entries(rawManifest.platforms || {})) {
    const variants = (entry.variants || []).map((variant) => {
      const downloadable = isSafeDownloadableVariant(variant);
      return {
        ...variant,
        status: downloadable
          ? 'available'
          : variant.status === 'coming_soon'
            ? 'coming_soon'
            : 'not_yet_available',
        installerUrl: downloadable ? variant.installerUrl : null,
        sha256: downloadable ? variant.sha256 : null,
        downloadable,
      };
    });

    platforms[key] = {
      ...entry,
      overallStatus: variants.some((v) => v.downloadable) ? 'available' : entry.overallStatus,
      variants,
    };
  }

  return {
    ...rawManifest,
    platforms,
  };
}

export function getStaticReleaseManifest() {
  return normalizeManifest(localReleaseManifest);
}

export async function fetchReleaseManifest() {
  if (!API_BASE_URL) {
    return { manifest: getStaticReleaseManifest(), source: 'manifest', apiError: null };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);

  try {
    const response = await fetch(`${API_BASE_URL}/releases`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const json = await response.json();
    if (!json || !json.platforms) {
      throw new Error('Invalid release manifest payload');
    }
    return { manifest: normalizeManifest(json), source: 'backend-api', apiError: null };
  } catch (error) {
    return {
      manifest: getStaticReleaseManifest(),
      source: 'manifest-fallback',
      apiError: error?.message || 'Release API unreachable',
    };
  } finally {
    clearTimeout(timer);
  }
}
