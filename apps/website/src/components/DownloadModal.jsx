import { useEffect, useMemo, useState } from 'react';
import {
  PLATFORM_ORDER,
  getPlatformDisplayStatus,
  isOfficialIosDistributionVariant,
  isSafeDownloadableVariant,
} from '../utils/platformDetect.js';
import {
  deriveInstallerFilename,
  selectPublishedModalOptions,
  startVerifiedReleaseDownload,
} from '../utils/downloadHandler.js';

function formatSigningStatus(signingStatus, isDownloadable) {
  if (!isDownloadable) {
    return 'Not published yet';
  }
  if (signingStatus === 'signed') {
    return 'Code-signed installer';
  }
  if (signingStatus === 'unsigned') {
    return 'Unsigned build (verify SHA-256 before running)';
  }
  return 'Verification required';
}

const IDLE_DOWNLOAD_STATE = {
  contextKey: '',
  phase: 'idle',
  message: '',
  variantId: null,
  fileName: '',
  sha256: '',
  variant: null,
};

export function DownloadModal({
  isOpen,
  selectedPlatform,
  detectedPlatform,
  manifest,
  manifestSource,
  manifestError,
  isLoadingManifest = false,
  onSelectPlatform,
  onRefreshManifest,
  onClose,
}) {
  const modalContextKey = `${isOpen ? 'open' : 'closed'}:${selectedPlatform || ''}`;
  const [archSelection, setArchSelection] = useState({
    contextKey: modalContextKey,
    arch: null,
  });
  const [downloadState, setDownloadState] = useState(IDLE_DOWNLOAD_STATE);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const platforms = manifest?.platforms || {};
  const currentEntry = selectedPlatform && platforms[selectedPlatform] ? platforms[selectedPlatform] : null;
  const variants = useMemo(() => currentEntry?.variants || [], [currentEntry]);

  const manualArch = archSelection.contextKey === modalContextKey ? archSelection.arch : null;
  const { publishedArchitectures, selectedArch, visibleVariants } = useMemo(
    () =>
      selectPublishedModalOptions(variants, {
        platformKey: selectedPlatform,
        detectedPlatform,
        manualArch,
      }),
    [variants, selectedPlatform, detectedPlatform, manualArch],
  );

  const activeDownloadState =
    downloadState.contextKey === modalContextKey ? downloadState : IDLE_DOWNLOAD_STATE;

  if (!isOpen) return null;

  const detectedOsLabel =
    detectedPlatform?.windowsEditionHint || detectedPlatform?.label || 'Unknown Device';
  const detectedArchLabel = detectedPlatform?.architectureHint
    ? ` · ${detectedPlatform.architectureHint}`
    : '';
  const detectionNote = detectedPlatform?.isEstimated
    ? ' (estimated from browser signals — verify or choose manually)'
    : '';

  async function handleStartDownload(variant) {
    const result = await startVerifiedReleaseDownload(variant, {
      manifest,
      platformKey: selectedPlatform,
      selectedArch,
      onProgress: (progress) => {
        setDownloadState((prev) => ({
          ...prev,
          contextKey: modalContextKey,
          phase: progress.phase,
          message: progress.message,
          variantId: variant.id,
          variant,
        }));
      },
    });

    if (result.ok) {
      setDownloadState({
        contextKey: modalContextKey,
        phase: 'downloaded',
        message: result.message,
        variantId: variant.id,
        fileName: result.fileName,
        sha256: result.sha256,
        variant,
      });
    } else {
      setDownloadState({
        contextKey: modalContextKey,
        phase: 'failed',
        message: result.message,
        variantId: variant.id,
        fileName: deriveInstallerFilename(variant),
        sha256: variant.sha256 || '',
        variant,
      });
    }
  }

  const currentOverallStatus = currentEntry
    ? getPlatformDisplayStatus(selectedPlatform, currentEntry)
    : null;

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="download-modal-title"
      >
        <div className="modal-card__header">
          <div>
            <h2 id="download-modal-title" className="modal-card__title">
              Download ASTRIX
            </h2>
            <p className="modal-card__subtitle">
              Detected environment: <strong>{detectedOsLabel}</strong>
              {detectedArchLabel}
              {detectionNote}
            </p>
          </div>
          <div className="modal-header-actions">
            {onRefreshManifest && (
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={onRefreshManifest}
                disabled={isLoadingManifest}
              >
                {isLoadingManifest ? 'Checking...' : 'Refresh'}
              </button>
            )}
            <button
              type="button"
              className="modal-close-btn"
              onClick={onClose}
              aria-label="Close download modal"
            >
              ×
            </button>
          </div>
        </div>

        <div className="platform-tabs" role="tablist" aria-label="Operating system platforms">
          {PLATFORM_ORDER.map((key) => {
            const entry = platforms[key];
            const isActive = selectedPlatform === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`platform-tab ${isActive ? 'platform-tab--active' : ''}`}
                onClick={() => onSelectPlatform(key)}
              >
                {entry?.label || key}
              </button>
            );
          })}
        </div>

        <div className="modal-card__body">
          {isLoadingManifest && (
            <div className="download-status-banner download-status-banner--info" role="status">
              Checking latest release metadata for {currentEntry?.label || 'your platform'}...
            </div>
          )}

          {manifestError && (
            <div className="notice-banner notice-banner--actions" role="alert">
              <span>
                Live release API unreachable ({manifestError}). Showing bundled release manifest instead.
              </span>
              {onRefreshManifest && (
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={onRefreshManifest}
                >
                  Retry
                </button>
              )}
            </div>
          )}

          {!currentEntry ? (
            <div className="unknown-platform-box">
              <h3>Select your platform manually</h3>
              <p>
                We could not reliably identify your operating system from browser signals. Select Windows,
                Android, macOS, iOS, or Linux above to inspect release compatibility and builds.
              </p>
            </div>
          ) : (
            <>
              <div>
                <p className="platform-overview__summary">{currentEntry.summary}</p>
                {currentEntry.requirementsNote && (
                  <p className="platform-overview__req">{currentEntry.requirementsNote}</p>
                )}
              </div>

              {publishedArchitectures.length > 0 && (
                <div className="arch-selector" role="group" aria-label="Published architecture selection">
                  <span className="arch-selector__label">Published Architecture:</span>
                  {publishedArchitectures.map((arch) => (
                    <button
                      key={arch}
                      type="button"
                      className={`arch-pill ${selectedArch === arch ? 'arch-pill--active' : ''}`}
                      onClick={() => setArchSelection({ contextKey: modalContextKey, arch })}
                    >
                      {arch}
                    </button>
                  ))}
                </div>
              )}

              {activeDownloadState.phase !== 'idle' && (
                <div
                  className={`download-status-banner download-status-banner--${
                    activeDownloadState.phase === 'downloaded'
                      ? 'success'
                      : activeDownloadState.phase === 'failed'
                        ? 'error'
                        : 'info'
                  }`}
                  role={activeDownloadState.phase === 'failed' ? 'alert' : 'status'}
                >
                  <div className="download-status-banner__text">
                    <strong>{activeDownloadState.message}</strong>
                    {activeDownloadState.phase === 'downloaded' && activeDownloadState.sha256 && (
                      <p className="download-verify-hint">
                        Verify integrity after download (SHA-256): <code>{activeDownloadState.sha256}</code>
                      </p>
                    )}
                  </div>
                  {activeDownloadState.phase === 'failed' && activeDownloadState.variant && (
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={() => handleStartDownload(activeDownloadState.variant)}
                    >
                      Retry Download
                    </button>
                  )}
                </div>
              )}

              <div className="variant-list">
                {visibleVariants.map((variant) => {
                  const statusInfo = getPlatformDisplayStatus(selectedPlatform, {
                    overallStatus: variant.status,
                  });
                  const isIosStore =
                    selectedPlatform === 'ios' && isOfficialIosDistributionVariant(variant);
                  const downloadable =
                    selectedPlatform === 'ios' ? false : isSafeDownloadableVariant(variant);
                  const isDownloadingThis =
                    activeDownloadState.variantId === variant.id &&
                    (activeDownloadState.phase === 'checking' || activeDownloadState.phase === 'downloading');

                  return (
                    <div key={variant.id} className="variant-card">
                      <div className="variant-card__top">
                        <div>
                          <h3 className="variant-card__title">{variant.osLabel || variant.id}</h3>
                          <span className="variant-card__sub">
                            {manifest?.publisher || 'ASTRIX'} · {variant.installerFormat || 'Installer'} ·{' '}
                            {variant.fileName || deriveInstallerFilename(variant)}
                          </span>
                        </div>
                        <span className={`platform-badge platform-badge--${statusInfo.tone}`}>
                          {statusInfo.text}
                        </span>
                      </div>

                      <div className="variant-meta">
                        <div>
                          <span>Version</span>
                          <strong>{variant.version || 'None published yet'}</strong>
                        </div>
                        <div>
                          <span>Architecture</span>
                          <strong>{variant.architecture || 'TBD'}</strong>
                        </div>
                        <div>
                          <span>File Size</span>
                          <strong>{variant.fileSizeDisplay || 'Pending build'}</strong>
                        </div>
                        <div>
                          <span>Release Date</span>
                          <strong>{variant.releaseDate || 'Not published yet'}</strong>
                        </div>
                        <div>
                          <span>Minimum OS</span>
                          <strong>{variant.minOsVersion || 'TBD'}</strong>
                        </div>
                        <div>
                          <span>Publisher Trust</span>
                          <strong>
                            {formatSigningStatus(variant.signingStatus, downloadable || isIosStore)}
                          </strong>
                        </div>
                      </div>

                      <div className="variant-checksum">
                        <span>SHA-256 Checksum: </span>
                        <code>{variant.sha256 || 'Published alongside verified installer'}</code>
                      </div>

                      {variant.releaseNotes && (
                        <p className="variant-notes">{variant.releaseNotes}</p>
                      )}

                      <div>
                        {isIosStore ? (
                          <a
                            href={variant.installerUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn-primary"
                          >
                            Open Official App Store
                          </a>
                        ) : downloadable ? (
                          <button
                            type="button"
                            className="btn-primary"
                            disabled={isDownloadingThis}
                            onClick={() => handleStartDownload(variant)}
                          >
                            {isDownloadingThis
                              ? 'Preparing Download...'
                              : `Download ${variant.osLabel || currentEntry.label}`}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn-disabled"
                            disabled
                            aria-disabled="true"
                          >
                            {currentOverallStatus?.text || statusInfo.text}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {manifest?.securityPolicy?.checksumVsSignatureNote && (
                <div className="dev-source-box">
                  <strong>Verification Policy:</strong>{' '}
                  {manifest.securityPolicy.checksumVsSignatureNote}
                </div>
              )}
            </>
          )}
        </div>

        <div className="modal-card__footer">
          <span className="modal-card__source">
            Manifest source:{' '}
            {manifestSource === 'backend-api' ? 'Live Backend (/api/releases)' : 'Static bundled manifest'}
            {manifest?.latestPublishedVersion
              ? ` · v${manifest.latestPublishedVersion}`
              : ' · No public installer published yet'}
          </span>
          <div className="modal-footer-actions">
            {(manifest?.releasesPageUrl || manifest?.repositoryUrl) && (
              <a
                href={manifest.releasesPageUrl || manifest.repositoryUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-secondary btn-sm"
              >
                GitHub Releases
              </a>
            )}
            <button type="button" className="btn-secondary btn-sm" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default DownloadModal;
