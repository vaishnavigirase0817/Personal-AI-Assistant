import { useEffect } from 'react';

export function MobileDownloadDialog({
  isOpen,
  mobileState,
  onRetry,
  onClose,
}) {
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

  if (!isOpen || !mobileState) return null;

  const isIos = mobileState.platformKey === 'ios';
  const platformTitle = isIos ? 'iOS / iPadOS' : 'Android';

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
        className="modal-card mobile-download-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mobile-download-title"
      >
        <div className="modal-card__header">
          <div>
            <h2 id="mobile-download-title" className="modal-card__title">
              {mobileState.title || `ASTRIX for ${platformTitle}`}
            </h2>
            <p className="modal-card__subtitle">
              Detected mobile platform: <strong>{platformTitle}</strong> (estimated from browser signals)
            </p>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            aria-label="Close mobile download notice"
          >
            ×
          </button>
        </div>

        <div className="modal-card__body">
          {mobileState.phase === 'checking' && (
            <div className="download-status-banner download-status-banner--info" role="status">
              Checking verified {platformTitle} release availability...
            </div>
          )}

          {mobileState.phase === 'unavailable' && (
            <div className="unknown-platform-box" role="status">
              <h3>{mobileState.title}</h3>
              <p>{mobileState.message}</p>
              <p className="platform-overview__req">
                {isIos
                  ? 'ASTRIX for iOS will be distributed exclusively through the official Apple App Store once published.'
                  : 'Verified signed APK downloads for Android will be enabled once a genuine build is published.'}
              </p>
            </div>
          )}

          {mobileState.phase === 'downloading' || mobileState.phase === 'downloaded' ? (
            <div
              className={`download-status-banner ${
                mobileState.phase === 'downloaded'
                  ? 'download-status-banner--success'
                  : 'download-status-banner--info'
              }`}
              role="status"
            >
              <div className="download-status-banner__text">
                <strong>{mobileState.message}</strong>
                {mobileState.sha256 && (
                  <p className="download-verify-hint">
                    SHA-256: <code>{mobileState.sha256}</code>
                  </p>
                )}
              </div>
            </div>
          ) : null}

          {mobileState.phase === 'failed' && (
            <div className="download-status-banner download-status-banner--error" role="alert">
              <div className="download-status-banner__text">
                <strong>{mobileState.message}</strong>
              </div>
              {onRetry && (
                <button type="button" className="btn-secondary btn-sm" onClick={onRetry}>
                  Retry
                </button>
              )}
            </div>
          )}

          {mobileState.phase === 'app_store' && mobileState.url && (
            <div className="download-status-banner download-status-banner--success" role="status">
              <div className="download-status-banner__text">
                <strong>{mobileState.message}</strong>
                <a
                  href={mobileState.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-primary btn-sm"
                >
                  Open Official App Store
                </a>
              </div>
            </div>
          )}
        </div>

        <div className="modal-card__footer">
          <span className="modal-card__source">
            {isIos ? 'Official App Store distribution only' : 'HTTPS + SHA-256 verified distribution'}
          </span>
          <button type="button" className="btn-secondary btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

export default MobileDownloadDialog;
