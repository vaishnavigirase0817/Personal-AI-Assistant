const FEATURES = [
  {
    code: 'A',
    title: 'Voice Automation',
    status: 'UI + Mic Ready · STT Runtime Dependent',
    description:
      'Orb-centered voice interface with explicit microphone gating, listening/execution status, opt-in "ASTRIX" wake phrase, mute, stop, and cancel controls.',
  },
  {
    code: 'B',
    title: 'Smart Command Control',
    status: 'Available in Desktop Core',
    description:
      'Type natural instructions to generate structured execution plans, review exact targets, and trigger validated Windows actions without chatbot chatter.',
  },
  {
    code: 'C',
    title: 'Application Control',
    status: 'Allowlisted Windows + Web Fallback',
    description:
      'Launches Notepad, Calculator, File Explorer, Paint, Chrome, Edge, and VS Code, plus desktop discovery with browser fallback for Instagram and WhatsApp.',
  },
  {
    code: 'D',
    title: 'File & Folder Automation',
    status: 'Workspace Roots · Expandable',
    description:
      'Creates nested folders, writes/verifies/reads workspace files in Desktop, Documents, and Downloads, filters known folders, and gates overwrites/deletes. Move/rename tools are on the roadmap.',
  },
  {
    code: 'E',
    title: 'Developer Assistance',
    status: 'Code Gen & VS Code Ready',
    description:
      'Generates starter code files, verifies content on disk, and opens workspaces directly in VS Code. Automated compiler/test runner integration is planned for future updates.',
  },
  {
    code: 'F',
    title: 'Browser Automation',
    status: 'URL & Search Handoff',
    description:
      'Opens validated HTTPS sites and search queries in your default browser while clearly separating browser navigation from completing account/payment transactions.',
  },
  {
    code: 'G',
    title: 'Multi-Step Workflows',
    status: 'Sequential DAG · Approved',
    description:
      'Breaks compound commands into dependency-ordered steps, pauses on sensitive confirmations, halts downstream steps if a prerequisite fails, and verifies outcomes.',
  },
  {
    code: 'H',
    title: 'Cross-Platform Ecosystem',
    status: 'Windows Core · Mobile Coming Soon',
    description:
      'Multi-user Firebase authentication and per-user device registration architecture ready for Windows Desktop now, with Android, macOS, and iOS agents planned.',
  },
];

export function FeaturesSection() {
  return (
    <section id="features" className="section section--tinted">
      <div className="container">
        <div className="section-header">
          <span className="section-eyebrow">Platform Capabilities</span>
          <h2 className="section-title">Built for real task completion, not chat replies</h2>
          <p className="section-subtitle">
            Every feature clearly reflects its current verified scope—combining safe Windows execution
            today with an extensible tool architecture.
          </p>
        </div>

        <div className="cards-grid cards-grid--4">
          {FEATURES.map((feature) => (
            <article key={feature.title} className="feature-card">
              <div className="feature-card__top">
                <span className="feature-card__code">{feature.code}</span>
                <span className="status-chip">{feature.status}</span>
              </div>
              <h3 className="feature-card__title">{feature.title}</h3>
              <p className="feature-card__desc">{feature.description}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
