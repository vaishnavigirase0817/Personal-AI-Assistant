export function Footer({ manifest, activeLegalDoc, onOpenLegalDoc, onCloseLegalDoc }) {
  return (
    <footer id="about" className="footer">
      <div className="container footer-grid">
        <div className="footer-brand">
          <div className="footer-brand__title">ASTRIX</div>
          <p className="footer-brand__desc">
            An AI-powered device automation platform designed around multi-user security, strict
            action contracts, risk-based confirmations, and verified task completion.
          </p>
        </div>

        <div className="footer-col">
          <h3 className="footer-col__title">Platform</h3>
          <a href="#features">Features</a>
          <a href="#how-it-works">How It Works</a>
          <a href="#platforms">Supported Platforms</a>
          <a href="#download">Download</a>
        </div>

        <div className="footer-col">
          <h3 className="footer-col__title">Legal &amp; Contact</h3>
          <button
            type="button"
            className="footer-link-btn"
            onClick={() => onOpenLegalDoc('privacy')}
          >
            Privacy Policy
          </button>
          <button
            type="button"
            className="footer-link-btn"
            onClick={() => onOpenLegalDoc('terms')}
          >
            Terms of Use
          </button>
          <a href={manifest.repositoryUrl} target="_blank" rel="noopener noreferrer">
            GitHub Repository
          </a>
          <a
            href={`${manifest.repositoryUrl}/issues`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Contact / Issue Tracker
          </a>
        </div>

        <div className="footer-col">
          <h3 className="footer-col__title">Release Info</h3>
          <span className="footer-meta">
            Published Version: {manifest.latestPublishedVersion || 'None published yet'}
          </span>
          <span className="footer-meta">Status: {manifest.developmentPhase}</span>
          <span className="footer-meta">Publisher: {manifest.publisher}</span>
        </div>
      </div>

      {activeLegalDoc && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={onCloseLegalDoc}
        >
          <div className="legal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-card__header">
              <h2 className="modal-card__title">
                {activeLegalDoc === 'privacy' ? 'ASTRIX Privacy Policy' : 'ASTRIX Terms of Use'}
              </h2>
              <button
                type="button"
                className="modal-close-btn"
                onClick={onCloseLegalDoc}
                aria-label="Close legal dialog"
              >
                ×
              </button>
            </div>
            <div className="legal-card__body">
              {activeLegalDoc === 'privacy' ? (
                <>
                  <p>
                    This public ASTRIX website does not collect passwords, financial credentials,
                    OTPs, or personal device data. Browser platform hints are inspected strictly
                    client-side to pre-select compatible release entries.
                  </p>
                  <p>
                    In the ASTRIX desktop application, each user&apos;s profile, preferences,
                    conversations, and registered devices are isolated under their verified Firebase
                    user account, and sensitive credentials are never stored by the assistant.
                  </p>
                </>
              ) : (
                <>
                  <p>
                    ASTRIX installers are distributed exclusively over HTTPS with SHA-256
                    verification checksums when published. Never run unverified binaries from
                    unofficial mirrors.
                  </p>
                  <p>
                    Device automation runs only on user-authorized devices under explicit risk-based
                    permission policies. Sensitive financial, authentication, and destructive
                    operations always require per-action user confirmation.
                  </p>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </footer>
  );
}
