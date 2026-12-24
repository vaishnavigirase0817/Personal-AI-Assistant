const STEPS = [
  {
    step: '01',
    title: 'Download',
    detail: 'Download the verified ASTRIX installer for your operating system once published.',
  },
  {
    step: '02',
    title: 'Install',
    detail: 'Install the signed desktop application cleanly on your authorized device.',
  },
  {
    step: '03',
    title: 'Sign In',
    detail: 'Create an account or sign in securely with Firebase Authentication.',
  },
  {
    step: '04',
    title: 'Connect Your Device',
    detail: 'Register your device under your account and configure your permission boundaries.',
  },
  {
    step: '05',
    title: 'Give Commands',
    detail: 'Pick Voice mode (Tab+V) or typed Command mode (Tab+C) to issue natural instructions.',
  },
  {
    step: '06',
    title: 'Get Things Done',
    detail: 'ASTRIX executes permitted Windows actions locally and verifies actual results.',
  },
];

export function HowItWorksSection() {
  return (
    <section id="how-it-works" className="section">
      <div className="container">
        <div className="section-header">
          <span className="section-eyebrow">How It Works</span>
          <h2 className="section-title">From download to verified desktop automation</h2>
          <p className="section-subtitle">
            Six transparent steps connect your account, your device authorization, and local task
            execution.
          </p>
        </div>

        <ol className="pipeline-grid pipeline-grid--6">
          {STEPS.map((item) => (
            <li key={item.step} className="pipeline-card">
              <span className="pipeline-card__num">{item.step}</span>
              <h3 className="pipeline-card__title">{item.title}</h3>
              <p className="pipeline-card__desc">{item.detail}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
