const USE_CASES = [
  {
    audience: 'Students',
    headline: 'Keep assignments & folders structured fast',
    examples: [
      '"Create a folder named College Projects on my Desktop."',
      '"Open my Downloads folder and show me the PDF files."',
      '"Open VS Code and write a Java program for factorial."',
    ],
  },
  {
    audience: 'Developers',
    headline: 'Kick off files & open code editors immediately',
    examples: [
      '"Open VS Code and write PrimeCheck.java in Documents."',
      '"Verify the saved source file exists before opening it."',
      '"Open GitHub sign-in page securely with confirmation."',
    ],
  },
  {
    audience: 'Professionals',
    headline: 'Standardize workspace & daily web launches',
    examples: [
      '"Open Chrome and search for quarterly planning templates."',
      '"Read or verify notes inside Documents without clutter."',
      '"Switch instantly between Voice (Tab+V) and Command (Tab+C) modes."',
    ],
  },
  {
    audience: 'Everyday Users',
    headline: 'Natural spoken & typed desktop control',
    examples: [
      '"ASTRIX, open Instagram." (Native app or web fallback)',
      '"ASTRIX, open WhatsApp."',
      '"Open PhonePe" — protected automatically with confirmation',
    ],
  },
];

export function UseCasesSection() {
  return (
    <section id="use-cases" className="section">
      <div className="container">
        <div className="section-header">
          <span className="section-eyebrow">Use Cases</span>
          <h2 className="section-title">Practical automation for how you actually work</h2>
          <p className="section-subtitle">
            Designed for real desktop tasks across study, software engineering, and daily
            workflows.
          </p>
        </div>

        <div className="cards-grid cards-grid--4">
          {USE_CASES.map((item) => (
            <article key={item.audience} className="usecase-card">
              <span className="status-chip">{item.audience}</span>
              <h3 className="usecase-card__title">{item.headline}</h3>
              <ul className="usecase-card__list">
                {item.examples.map((ex) => (
                  <li key={ex}>{ex}</li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
