import { useEffect } from 'react';
import {
  PLATFORM_ORDER,
  getPlatformDisplayStatus,
  isSafeDownloadableVariant,
} from '../utils/platformDetect.js';

function getVariantBadge(platformKey, variant) {
  if (isSafeDownloadableVariant(variant)) {
    return { label: 'Available', tone: 'available' };
  }
  if (platformKey === 'windows') {
    return { label: 'In Development', tone: 'dev' };
  }
  if (variant.status === 'coming_soon') {
    return { label: 'Coming Soon', tone: 'soon' };
  }
  return { label: 'Not Yet Supported', tone: 'pending' };
}

export function DownloadModal({
  isOpen,
  selectedPlatform,
  detectedPlatform,
  manifest,
  manifestSource,
  manifestError,
  onSelectPlatform,
  onClose,
}) {
  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const effectiveKey = PLATFORM_ORDER.includes(selectedPlatform) ? selectedPlatform : 'unknown';
  const currentEntry = effectiveKey !== 'unknown' ? manifest.platforms[effectiveKey] : null;
  const platformStatus = currentEntry ? getPlatformDisplayStatus(effectiveKey, currentEntry) : null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="download-modal-title"
      onClick={onClose}
    >
      <div className="modal-card" onClick={(event) => event.stopPropagation()}>
        <div className="modal-card__header">
          <div>
            <span className="section-eyebrow">Smart Download Portal</span>
            <h2 id="download-modal-title" className="modal-card__title">
              Download ASTRIX
            </h2>
            <p className="modal-card__subtitle">
              Detected environment:{' '}
              <strong>
                {detectedPlatform.label}
                {detectedPlatform.architectureHint ? ` (${detectedPlatform.architectureHint})` : ''}
              </strong>{' '}
              · Latest version:{' '}
              <strong>{manifest.latestPublishedVersion || 'None published yet'}</strong>
            </p>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            aria-label="Close download dialog"
          >
            ×
          </button>
        </div>

        <div className="platform-tabs" role="tablist" aria-label="Manual platform selector">
          {PLATFORM_ORDER.map((key) => {
            const entry = manifest.platforms[key];
            if (!entry) return null;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={effectiveKey === key}
                className={`platform-tab ${effectiveKey === key ? 'platform-tab--active' : ''}`}
                onClick={() => onSelectPlatform(key)}
              >
                {key === 'windows' ? 'Windows Desktop' : entry.label}
              </button>
            );
          })}
        </div>

        <div className="modal-card__body">
          {manifestError && (
            <div className="notice-banner" role="status">
              Live release API unavailable ({manifestError}); showing verified repository release
              manifest instead.
            </div>
          )}

          {!currentEntry ? (
            <div className="unknown-platform-box">
              <h3>Select your platform manually</h3>
              <p>
                We could not confidently detect your operating system from browser hints. Select a
                platform tab above to view release availability and installation requirements.
              </p>
            </div>
          ) : (
            <>
              <div className="platform-overview">
                <div className="platform-overview__top">
                  <strong className="platform-overview__name">
                    {effectiveKey === 'windows' ? 'Windows Desktop' : currentEntry.label}
                  </strong>
                  {platformStatus && (
                    <span className={`platform-badge platform-badge--${platformStatus.tone}`}>
                      {platformStatus.text}
                    </span>
                  )}
                </div>
                <p className="platform-overview__summary">{currentEntry.summary}</p>
                {currentEntry.requirementsNote && (
                  <p className="platform-overview__req">{currentEntry.requirementsNote}</p>
                )}
              </div>

              {effectiveKey === 'windows' && (
                <div className="notice-banner">
                  <strong>Windows Installer Policy:</strong> Signed NSIS installers for Windows 11
                  (64-bit) and Windows 10 (64-bit) will be enabled here as soon as the first binary
                  release and SHA-256 checksum are published.
                </div>
              )}

              <div className="variant-list">
                {(currentEntry.variants || []).map((variant) => {
                  const badge = getVariantBadge(effectiveKey, variant);
                  const canDownload = isSafeDownloadableVariant(variant);

                  return (
                    <article key={variant.id} className="variant-card">
                      <div className="variant-card__top">
                        <div>
                          <h3 className="variant-card__title">{variant.osLabel}</h3>
                          <span className="variant-card__sub">
                            {variant.installerFormat} · Minimum: {variant.minOsVersion}
                          </span>
                        </div>
                        <span className={`platform-badge platform-badge--${badge.tone}`}>
                          {badge.label}
                        </span>
                      </div>

                      <div className="variant-meta">
                        <div>
                          <span>Architecture</span>
                          <strong>{variant.architecture}</strong>
                        </div>
                        <div>
                          <span>Version</span>
                          <strong>{variant.version || 'Not published yet'}</strong>
                        </div>
                        <div>
                          <span>Installer Size</span>
                          <strong>{variant.fileSizeDisplay || 'Not published yet'}</strong>
                        </div>
                      </div>

                      <div className="variant-checksum">
                        <span>SHA-256 Checksum:</span>{' '}
                        <code>
                          {variant.sha256 || 'Published alongside verified installer binary'}
                        </code>
                      </div>

                      <p className="variant-notes">{variant.releaseNotes}</p>

                      <div className="variant-actions">
                        {canDownload ? (
                          <a
                            href={variant.installerUrl}
                            download
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn-primary"
                          >
                            Download {variant.osLabel}
                          </a>
                        ) : (
                          <button type="button" className="btn-disabled" disabled>
                            {badge.label} — No Installer Published Yet
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </>
          )}
        </div>

        <div className="modal-card__footer">
          <span className="modal-card__source">
            Publisher: {manifest.publisher} · Source:{' '}
            {manifestSource === 'backend-api' ? 'Backend /api/releases' : 'shared/releases.json'} ·
            HTTPS-only downloads
          </span>
          <button type="button" className="btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
