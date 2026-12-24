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

          <h1 className="hero-title">Your Devices. Your Voice. Your Control.</h1>

          <p className="hero-subtitle">
            ASTRIX is not a chatbot. It is a secure device automation platform that understands your
            natural voice or text instructions, builds a structured multi-step workflow, enforces
            risk-based permissions, and executes verified tasks on your authorized devices.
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
              <span className="principle-item__label">Risk-Checked Execution</span>
              <span className="principle-item__sub">
                Normal tasks run directly; financial, login &amp; destructive steps require explicit approval
              </span>
            </div>
            <div className="principle-item">
              <span className="principle-item__label">Verified Outcomes</span>
              <span className="principle-item__sub">
                Checks file creation, app launches, and action status before reporting completion
              </span>
            </div>
          </div>
        </div>

        <div className="hero-visual" aria-label="ASTRIX automation architecture preview">
          <div className="orchestration-card">
            <div className="orchestration-card__header">
              <div className="core-badge">
                <svg viewBox="0 0 40 40" width="28" height="28" fill="none" aria-hidden="true">
                  <circle
                    cx="20"
                    cy="20"
                    r="16"
                    stroke="url(#heroOrb)"
                    strokeWidth="2.5"
                    strokeDasharray="28 8"
                    className="spin-ring"
                  />
                  <circle cx="20" cy="20" r="7" fill="url(#heroOrb)" />
                  <defs>
                    <linearGradient id="heroOrb" x1="4" y1="4" x2="36" y2="36" gradientUnits="userSpaceOnUse">
                      <stop stopColor="#2563EB" />
                      <stop offset="1" stopColor="#7C3AED" />
                    </linearGradient>
                  </defs>
                </svg>
                <div>
                  <div className="core-badge__title">ASTRIX Orchestration Engine</div>
                  <div className="core-badge__sub">Authorized Windows Device Agent</div>
                </div>
              </div>
              <span className="pill-verified">Verified Flow</span>
            </div>

            <div className="orchestration-prompt">
              <span className="orchestration-prompt__tag">Instruction</span>
              <p className="orchestration-prompt__text">
                &ldquo;Open VS Code and write a Java program to check whether a number is prime.&rdquo;
              </p>
            </div>

            <ol className="orchestration-steps">
              <li className="orch-step">
                <span className="orch-step__num">1</span>
                <div className="orch-step__body">
                  <strong>create_folder</strong>
                  <span>Ensure workspace directory in authorized Documents root</span>
                </div>
                <span className="orch-step__status">Normal · Auto</span>
              </li>
              <li className="orch-step">
                <span className="orch-step__num">2</span>
                <div className="orch-step__body">
                  <strong>write_file</strong>
                  <span>Generate &amp; save PrimeCheck.java cleanly (overwrite-protected)</span>
                </div>
                <span className="orch-step__status">Normal · Auto</span>
              </li>
              <li className="orch-step">
                <span className="orch-step__num">3</span>
                <div className="orch-step__body">
                  <strong>verify_file</strong>
                  <span>Confirm file exists on disk with expected Java class</span>
                </div>
                <span className="orch-step__status">Verified</span>
              </li>
              <li className="orch-step">
                <span className="orch-step__num">4</span>
                <div className="orch-step__body">
                  <strong>open_in_vscode</strong>
                  <span>Open workspace &amp; PrimeCheck.java directly in VS Code</span>
                </div>
                <span className="orch-step__status">Completed</span>
              </li>
            </ol>

            <div className="orchestration-guard">
              <strong>Policy Boundary:</strong> Sensitive actions (PhonePe, logins, payments, file
              deletes) always pause for explicit per-action confirmation.
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
