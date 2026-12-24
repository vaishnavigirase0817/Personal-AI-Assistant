import { useEffect } from 'react';
import { PLATFORM_ORDER, isSafeDownloadableVariant } from '../utils/platformDetect.js';

function getVariantBadge(variant) {
  if (isSafeDownloadableVariant(variant)) {
    return { label: 'Available', tone: 'available' };
  }
  if (variant.status === 'coming_soon') {
    return { label: 'Coming Soon', tone: 'soon' };
  }
  return { label: 'Not Yet Available', tone: 'pending' };
}

export function DownloadModal({
  isOpen,
  selectedPlatform,
  detectedPlatform,
  manifest,
  manifestSource,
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
              · Publisher: <strong>{manifest.publisher}</strong>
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
                {entry.label}
              </button>
            );
          })}
        </div>

        <div className="modal-card__body">
          {!currentEntry ? (
            <div className="unknown-platform-box">
              <h3>Select your platform manually</h3>
              <p>
                We could not confidently determine your operating system from browser hints. Choose
                a platform tab above to inspect release status and installation requirements.
              </p>
            </div>
          ) : (
            <>
              <div className="platform-overview">
                <p className="platform-overview__summary">{currentEntry.summary}</p>
                {currentEntry.requirementsNote && (
                  <p className="platform-overview__req">{currentEntry.requirementsNote}</p>
                )}
              </div>

              {effectiveKey === 'windows' && (
                <div className="notice-banner">
                  <strong>Note on 32-bit Windows:</strong> Only 64-bit Windows builds (Windows 11 /
                  Windows 10 x64) are planned; no 32-bit Windows build exists or is offered.
                </div>
              )}

              <div className="variant-list">
                {(currentEntry.variants || []).map((variant) => {
                  const badge = getVariantBadge(variant);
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
                          <strong>{variant.fileSizeDisplay || 'Pending build'}</strong>
                        </div>
                      </div>

                      <div className="variant-checksum">
                        <span>SHA-256 Verification:</span>{' '}
                        <code>
                          {variant.sha256 || 'Published alongside signed release binary'}
                        </code>
                      </div>

                      <p className="variant-notes">{variant.releaseNotes}</p>

                      <div className="variant-actions">
                        {canDownload ? (
                          <a
                            href={variant.installerUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn-primary"
                          >
                            Download {variant.osLabel}
                          </a>
                        ) : (
                          <button type="button" className="btn-disabled" disabled>
                            {variant.status === 'coming_soon'
                              ? 'Coming Soon — Not Published'
                              : 'Installer Not Yet Available'}
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>

              {effectiveKey === 'windows' && (
                <div className="dev-source-box">
                  <strong>Running from source (Developers):</strong> The Windows Electron desktop
                  application is currently in <code>apps/desktop</code> on GitHub and can be tested
                  locally with <code>npm run dev</code> after configuring <code>.env</code>.
                </div>
              )}
            </>
          )}
        </div>

        <div className="modal-card__footer">
          <span className="modal-card__source">
            Manifest source: {manifestSource === 'backend-api' ? 'Backend /api/releases' : 'Release Manifest'} ·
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
