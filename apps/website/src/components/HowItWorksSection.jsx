const STEPS = [
  {
    step: '01',
    title: 'Speak or Type an Instruction',
    detail:
      'Give ASTRIX a complete natural-language goal such as opening folders, filtering PDFs, or setting up a code project.',
  },
  {
    step: '02',
    title: 'AI Understands Intent',
    detail:
      'Extracts the target applications, files, parameters, and dependencies—identifying when clarification or extra confirmation is needed.',
  },
  {
    step: '03',
    title: 'Automation Engine Creates a Plan',
    detail:
      'Builds an ordered sequence of typed action contracts classified into Normal, Financial, Authentication, or High-Impact risk levels.',
  },
  {
    step: '04',
    title: 'Authorized Device Agent Executes',
    detail:
      'Runs permitted actions locally on your authorized Windows machine using allowlisted OS APIs—never arbitrary PowerShell or shell strings.',
  },
  {
    step: '05',
    title: 'ASTRIX Verifies Completion',
    detail:
      'Validates real outcomes on disk or process launch and reports exact completion or any blocked/failed step honestly.',
  },
];

export function HowItWorksSection() {
  return (
    <section id="how-it-works" className="section">
      <div className="container">
        <div className="section-header">
          <span className="section-eyebrow">Architecture Flow</span>
          <h2 className="section-title">How ASTRIX turns instructions into verified actions</h2>
          <p className="section-subtitle">
            Strict separation between intent planning, permission enforcement, and local device
            execution keeps every step accountable.
          </p>
        </div>

        <ol className="pipeline-grid">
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
