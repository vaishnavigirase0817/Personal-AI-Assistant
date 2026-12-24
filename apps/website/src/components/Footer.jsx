export function Footer({
  manifest,
  activeLegalDoc,
  onOpenLegalDoc,
  onCloseLegalDoc,
  onOpenDownload,
}) {
  return (
    <footer id="about" className="footer">
      <div className="container footer-grid">
        <div className="footer-brand">
          <img src="/astrix-logo.png" alt="ASTRIX" className="footer-brand__logo" />
          <p className="footer-brand__desc">
            An AI-powered device automation platform connecting natural voice and typed commands with
            contract-validated, permission-guarded desktop execution.
          </p>
          <div className="footer-cta-wrap">
            <button type="button" className="btn-primary" onClick={onOpenDownload}>
              Download ASTRIX
            </button>
          </div>
        </div>

        <div className="footer-col">
          <h3 className="footer-col__title">Navigation</h3>
          <a href="#home">Home</a>
          <a href="#features">Features</a>
          <a href="#how-it-works">How It Works</a>
          <a href="#platforms">Platforms</a>
          <a href="#security">Security</a>
          <a href="#faq">FAQ</a>
        </div>

        <div className="footer-col">
          <h3 className="footer-col__title">Documentation &amp; Legal</h3>
          <a
            href={`${manifest.repositoryUrl}/blob/main/docs/architecture.md`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Architecture Docs
          </a>
          <a
            href={`${manifest.repositoryUrl}/blob/main/docs/security-model.md`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Security Model Docs
          </a>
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
            Terms of Service
          </button>
          <a
            href={`${manifest.repositoryUrl}/issues`}
            target="_blank"
            rel="noopener noreferrer"
          >
            GitHub Issues &amp; Contact
          </a>
        </div>

        <div className="footer-col">
          <h3 className="footer-col__title">Release Status</h3>
          <span className="footer-meta">
            Published Version: {manifest.latestPublishedVersion || 'None published yet'}
          </span>
          <span className="footer-meta">Status: {manifest.developmentPhase}</span>
          <span className="footer-meta">Publisher: {manifest.publisher}</span>
          <span className="footer-copyright">© 2026 ASTRIX · Personal-AI-Assistant</span>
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
                {activeLegalDoc === 'privacy' ? 'ASTRIX Privacy Policy' : 'ASTRIX Terms of Service'}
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
                    This public ASTRIX website does not require login and does not collect
                    passwords, financial credentials, OTPs, or personal device data. Browser platform
                    hints are inspected strictly client-side to suggest compatible release options.
                  </p>
                  <p>
                    Inside the ASTRIX application, each user&apos;s profile, preferences, task runs,
                    and registered devices are isolated under their verified Firebase account, and
                    secrets are never stored by ASTRIX.
                  </p>
                </>
              ) : (
                <>
                  <p>
                    Official ASTRIX installers will be distributed over HTTPS with SHA-256 checksums
                    once published. Always verify checksums before installing any binary.
                  </p>
                  <p>
                    Automated device execution operates only on user-authorized devices under explicit
                    permissions. Sensitive financial, authentication, and destructive file operations
                    always require per-action user confirmation.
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
