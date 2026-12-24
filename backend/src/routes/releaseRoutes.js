const express = require('express');
const releaseManifest = require('../../../shared/releases.json');
const { ApiError } = require('../middleware/validate');

function isValidHttpsReleaseUrl(rawUrl) {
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

function sanitizeVariant(variant) {
  const hasValidRelease =
    variant.status === 'available' &&
    isValidHttpsReleaseUrl(variant.installerUrl) &&
    typeof variant.sha256 === 'string' &&
    /^[a-f0-9]{64}$/i.test(variant.sha256);

  return {
    ...variant,
    status: hasValidRelease ? 'available' : variant.status === 'coming_soon' ? 'coming_soon' : 'not_yet_available',
    installerUrl: hasValidRelease ? variant.installerUrl : null,
    sha256: hasValidRelease ? variant.sha256.toLowerCase() : null,
    downloadable: hasValidRelease,
  };
}

function buildPublicReleasePayload() {
  const platforms = {};
  for (const [key, entry] of Object.entries(releaseManifest.platforms)) {
    const variants = (entry.variants || []).map(sanitizeVariant);
    const anyAvailable = variants.some((v) => v.downloadable);
    platforms[key] = {
      ...entry,
      overallStatus: anyAvailable ? 'available' : entry.overallStatus,
      variants,
    };
  }

  return {
    productName: releaseManifest.productName,
    tagline: releaseManifest.tagline,
    publisher: releaseManifest.publisher,
    repositoryUrl: releaseManifest.repositoryUrl,
    releasesPageUrl: releaseManifest.releasesPageUrl,
    latestPublishedVersion: releaseManifest.latestPublishedVersion,
    latestReleaseDate: releaseManifest.latestReleaseDate || null,
    developmentPhase: releaseManifest.developmentPhase,
    securityPolicy: releaseManifest.securityPolicy,
    platforms,
  };
}

function createReleaseRoutes() {
  const router = express.Router();

  router.get('/releases', (req, res, next) => {
    try {
      const payload = buildPublicReleasePayload();
      const rawPlatform = req.query.platform;
      if (rawPlatform !== undefined) {
        if (typeof rawPlatform !== 'string' || !Object.hasOwn(payload.platforms, rawPlatform.trim().toLowerCase())) {
          throw new ApiError(400, 'INVALID_PLATFORM', 'Requested platform is not recognized.');
        }
        const key = rawPlatform.trim().toLowerCase();
        return res.json({
          ok: true,
          productName: payload.productName,
          publisher: payload.publisher,
          latestPublishedVersion: payload.latestPublishedVersion,
          latestReleaseDate: payload.latestReleaseDate,
          securityPolicy: payload.securityPolicy,
          platform: payload.platforms[key],
        });
      }

      return res.json({
        ok: true,
        ...payload,
      });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

module.exports = { buildPublicReleasePayload, createReleaseRoutes };
