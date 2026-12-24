export function HeroSection({ onOpenDownload }) {
  return (
    <section id="home" className="hero">
      <div className="hero-glow" aria-hidden="true" />
      <div className="container hero-grid">
        <div className="hero-copy">
          <div className="hero-badge">
            <span className="hero-badge__dot" aria-hidden="true" />
            <span>AI-Powered Device Automation Platform</span>
          </div>

          <h1 className="hero-title">Your World. Your Commands. Your ASTRIX.</h1>

          <p className="hero-subtitle">
            Meet ASTRIX, your intelligent device automation platform. Control applications, manage
            files, automate workflows and get things done across your authorized devices using
            natural voice or typed commands.
          </p>

          <div className="hero-actions">
            <button type="button" className="btn-primary btn-lg" onClick={onOpenDownload}>
              Download ASTRIX
            </button>
            <a href="#features" className="btn-secondary btn-lg">
              Explore Features
            </a>
          </div>

          <div className="hero-principles">
            <div className="principle-item">
              <span className="principle-item__label">Voice &amp; Command Modes</span>
              <span className="principle-item__sub">
                Switch seamlessly between the Voice orb and focused typed Commands (Tab+V / Tab+C)
              </span>
            </div>
            <div className="principle-item">
              <span className="principle-item__label">Permission-Checked Execution</span>
              <span className="principle-item__sub">
                Verifies disk &amp; launch results and gates financial, login &amp; destructive steps
              </span>
            </div>
          </div>
        </div>

        <div className="hero-visual" aria-label="ASTRIX orb and sample workflow demonstration">
          <div className="hero-orb-stage" aria-hidden="true">
            <div className="hero-orb-halo" />
            <svg className="hero-orb-svg" viewBox="0 0 180 180">
              <defs>
                <radialGradient id="orbCoreGrad" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#ffffff" />
                  <stop offset="50%" stopColor="#38bdf8" stopOpacity="0.7" />
                  <stop offset="100%" stopColor="#2563eb" stopOpacity="0" />
                </radialGradient>
                <linearGradient id="orbRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#0284c7" />
                  <stop offset="100%" stopColor="#06b6d4" />
                </linearGradient>
              </defs>
              <circle
                cx="90"
                cy="90"
                r="78"
                fill="none"
                stroke="rgba(14, 165, 233, 0.25)"
                strokeWidth="1.5"
                strokeDasharray="6 7"
              />
              <circle
                cx="90"
                cy="90"
                r="63"
                fill="none"
                stroke="url(#orbRingGrad)"
                strokeWidth="3"
                strokeDasharray="88 32 30 32"
                strokeLinecap="round"
                className="spin-ring-hero"
              />
              <circle cx="90" cy="90" r="34" fill="url(#orbCoreGrad)" />
              <circle cx="90" cy="90" r="10" fill="#0284c7" />
            </svg>
          </div>

          <div className="orchestration-card">
            <div className="orchestration-card__header">
              <div className="core-badge">
                <img src="/astrix-logo.png" alt="ASTRIX" className="hero-core-logo" />
                <div>
                  <div className="core-badge__title">Sample Workflow Preview</div>
                  <div className="core-badge__sub">Authorized Windows Desktop Flow</div>
                </div>
              </div>
              <span className="pill-demo">Sample Demo</span>
            </div>

            <div className="orchestration-prompt">
              <span className="orchestration-prompt__tag">Example Instruction</span>
              <p className="orchestration-prompt__text">
                &ldquo;ASTRIX, create a folder named College Projects on my Desktop.&rdquo;
              </p>
            </div>

            <ol className="orchestration-steps">
              <li className="orch-step">
                <span className="orch-step__num">1</span>
                <div className="orch-step__body">
                  <strong>create_folder</strong>
                  <span>Resolve Windows Desktop path &amp; create College Projects</span>
                </div>
                <span className="orch-step__status">Demo · Executed</span>
              </li>
              <li className="orch-step">
                <span className="orch-step__num">2</span>
                <div className="orch-step__body">
                  <strong>stat_verify</strong>
                  <span>Confirm folder exists on disk inside Desktop root</span>
                </div>
                <span className="orch-step__status">Demo · Verified</span>
              </li>
            </ol>

            <div className="orchestration-guard">
              <strong>Demo Notice:</strong> Illustrative example of ASTRIX Electron execution. Actual
              device actions run only after sign-in and authorization inside the desktop app.
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
