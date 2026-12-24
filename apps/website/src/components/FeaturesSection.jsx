const FEATURES = [
  {
    title: 'Multi-Step Task Execution',
    status: 'Desktop Core',
    description:
      'Breaks compound instructions into ordered, dependency-aware action plans rather than stopping after opening a single app.',
  },
  {
    title: 'Desktop Application Control',
    status: 'Windows Core',
    description:
      'Launches allowlisted Windows applications, opens authorized user folders, lists files, writes code, and opens projects in VS Code without unrestricted shell access.',
  },
  {
    title: 'Task Verification',
    status: 'Active Guard',
    description:
      'Checks file creation, byte size, expected code content, and launch status on disk before reporting completion or explaining any failure.',
  },
  {
    title: 'Secure Device Pairing',
    status: 'Cloud Foundation',
    description:
      'Multi-user Firebase authentication and strict Firestore ownership isolation ensure every user controls only their own registered devices.',
  },
  {
    title: 'Natural Voice Commands',
    status: 'Planned · Phase 6',
    description:
      'Hands-free speech-to-text, wake-word detection, and spoken feedback with privacy indicators built directly over the validated task planner.',
  },
  {
    title: 'Mobile Device Automation',
    status: 'Coming Soon · Phase 7',
    description:
      'Planned Android companion agent using explicit Android permissions, intents, and deep links. Not yet released.',
  },
];

export function FeaturesSection() {
  return (
    <section id="features" className="section section--tinted">
      <div className="container">
        <div className="section-header">
          <span className="section-eyebrow">Capabilities</span>
          <h2 className="section-title">Built for real task completion, not chat replies</h2>
          <p className="section-subtitle">
            Every layer enforces explicit validation, user-configured permission boundaries, and
            transparent execution status.
          </p>
        </div>

        <div className="cards-grid cards-grid--3">
          {FEATURES.map((feature) => (
            <article key={feature.title} className="feature-card">
              <div className="feature-card__top">
                <h3 className="feature-card__title">{feature.title}</h3>
                <span className="status-chip">{feature.status}</span>
              </div>
              <p className="feature-card__desc">{feature.description}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
