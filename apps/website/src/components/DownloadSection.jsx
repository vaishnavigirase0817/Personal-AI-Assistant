import { PLATFORM_ORDER } from '../utils/platformDetect.js';

export function DownloadSection({ detectedPlatform, manifest, onOpenDownload }) {
  const detectedEntry = manifest.platforms[detectedPlatform.os];

  return (
    <section id="download" className="section">
      <div className="container">
        <div className="download-panel">
          <div className="download-panel__info">
            <span className="section-eyebrow">Smart Download Portal</span>
            <h2 className="section-title">Get ASTRIX for your device</h2>
            <p className="section-subtitle">
              We inspect browser platform hints to pre-select your operating system, and always give
              you a manual platform selector, HTTPS-only distribution, and SHA-256 verification.
            </p>

            <div className="detected-banner">
              <div>
                <span className="detected-banner__label">Detected Device</span>
                <strong className="detected-banner__value">
                  {detectedPlatform.label}
                  {detectedPlatform.architectureHint
                    ? ` · ${detectedPlatform.architectureHint}`
                    : ''}
                </strong>
              </div>
              <span className="status-chip">
                {detectedEntry?.overallStatus === 'available'
                  ? 'Installer Available'
                  : 'No Public Installer Published Yet'}
              </span>
            </div>

            <div className="download-panel__actions">
              <button
                type="button"
                className="btn-primary btn-lg"
                onClick={() => onOpenDownload(detectedPlatform.os)}
              >
                Open Smart Download Portal
              </button>
              <a
                href={manifest.releasesPageUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-secondary btn-lg"
              >
                GitHub Releases
              </a>
            </div>
          </div>

          <div className="download-panel__manual">
            <div className="manual-grid-title">Choose platform manually</div>
            <div className="manual-platform-list">
              {PLATFORM_ORDER.map((platformKey) => {
                const entry = manifest.platforms[platformKey];
                if (!entry) return null;
                return (
                  <button
                    key={platformKey}
                    type="button"
                    className="manual-platform-btn"
                    onClick={() => onOpenDownload(platformKey)}
                  >
                    <span>{entry.label}</span>
                    <span className="manual-platform-btn__status">
                      {entry.overallStatus === 'available'
                        ? 'Download'
                        : entry.overallStatus === 'coming_soon'
                          ? 'Coming Soon'
                          : 'Not Published'}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="security-note">
              <strong>Download Security Guarantee:</strong> Downloads are served exclusively over
              HTTPS with SHA-256 verification checksums and clear publisher identification. ASTRIX
              never auto-executes downloaded installers and never collects secrets on this portal.
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
