export function AutomationOverviewSection() {
  return (
    <section id="modes" className="section section--tinted">
      <div className="container">
        <div className="section-header">
          <span className="section-eyebrow">Dual Control Experience</span>
          <h2 className="section-title">Voice Mode and Chat Mode run the same execution engine</h2>
          <p className="section-subtitle">
            After signing in, choose Voice or Command control—and switch anytime with Tab+V or
            Tab+C without leaving your workflow.
          </p>
        </div>

        <div className="cards-grid cards-grid--2">
          <article className="mode-overview-card">
            <span className="status-chip">VOICE MODE · Tab + V</span>
            <h3 className="mode-overview-card__title">Hands-Free Spoken Automation</h3>
            <p className="feature-card__desc">
              Speak naturally to ASTRIX through the animated central orb interface. Explicit
              microphone consent, live listening state, mute, stop, and cancel controls stay visible
              around the orb at all times.
            </p>
            <div className="mode-overview-card__example">
              &ldquo;ASTRIX, open WhatsApp&rdquo; · &ldquo;ASTRIX, create a folder named College
              Projects on my Desktop&rdquo;
            </div>
          </article>

          <article className="mode-overview-card">
            <span className="status-chip">CHAT MODE · Tab + C</span>
            <h3 className="mode-overview-card__title">Command Interface, Not a Chatbot</h3>
            <p className="feature-card__desc">
              Enter direct typed commands to request Windows automation. Chat Mode prioritizes
              structured execution cards, step statuses, approval prompts, and disk verification—not
              conversational chat bubbles.
            </p>
            <div className="mode-overview-card__example">
              &ldquo;Open VS Code and create a Java project&rdquo; · &ldquo;Open Chrome and search for
              distributed systems&rdquo;
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}
