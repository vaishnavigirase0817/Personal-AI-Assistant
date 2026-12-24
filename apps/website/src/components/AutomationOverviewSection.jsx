export function AutomationOverviewSection() {
  return (
    <section id="security" className="section">
      <div className="container">
        <div className="section-header">
          <span className="section-eyebrow">Voice &amp; Command Control</span>
          <h2 className="section-title">Two input modes built around real device execution</h2>
          <p className="section-subtitle">
            Traditional chatbots stop at generating text. ASTRIX plans structured tasks, routes
            them through your permission rules, and verifies actual completion on Windows—whether
            you speak or type.
          </p>
        </div>

        <div className="cards-grid cards-grid--2">
          <article className="mode-overview-card">
            <span className="status-chip">Voice Mode · Tab + V</span>
            <h3 className="feature-card__title">Hands-Free Orb &amp; Wake-Phrase Control</h3>
            <p className="feature-card__desc">
              Activate Voice mode to speak commands like &ldquo;ASTRIX, open Instagram&rdquo; or
              &ldquo;ASTRIX, create a folder named College Projects on my Desktop.&rdquo; Explicit
              microphone permission, live listening indicators, mute, stop, and cancel controls stay
              visible at all times.
            </p>
          </article>

          <article className="mode-overview-card">
            <span className="status-chip">Command Mode · Tab + C</span>
            <h3 className="feature-card__title">Focused Typed Command Center</h3>
            <p className="feature-card__desc">
              Prefer keyboard precision? Enter direct multi-step instructions, review exact tool
              parameters and dependencies before or during execution, and inspect real file/launch
              verification output without conversational clutter.
            </p>
          </article>
        </div>

        <div className="security-pillars">
          <div className="security-pillar">
            <strong>Isolated Multi-User Accounts</strong>
            <span>
              Firebase Authentication and user-scoped Firestore rules ensure every user controls
              only their own registered devices and preferences.
            </span>
          </div>
          <div className="security-pillar">
            <strong>Contract-Validated Execution</strong>
            <span>
              Electron Main + Local Agent validate every action against allowlists, path bounds, and
              symlink checks—never arbitrary shell strings.
            </span>
          </div>
          <div className="security-pillar">
            <strong>Zero-Secret Privacy Boundary</strong>
            <span>
              Passwords, PINs, CVVs, and OTPs are never stored by ASTRIX. Financial, login, and
              destructive actions always require explicit confirmation.
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
