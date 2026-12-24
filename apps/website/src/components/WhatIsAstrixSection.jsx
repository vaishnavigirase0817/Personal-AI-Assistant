const PIPELINE_PHASES = [
  {
    label: 'Understand',
    detail: 'Parses your natural voice or typed goal and catches missing details before acting.',
  },
  {
    label: 'Plan',
    detail: 'Builds a structured sequence of validated actions instead of issuing text guesses.',
  },
  {
    label: 'Authorize',
    detail: 'Checks user session ownership and pauses for explicit confirmation on sensitive steps.',
  },
  {
    label: 'Execute',
    detail: 'Dispatches permitted instructions to the trusted local device agent on your PC.',
  },
  {
    label: 'Verify',
    detail: 'Confirms disk writes, folder creation, or process launch results before reporting back.',
  },
];

export function WhatIsAstrixSection() {
  return (
    <section id="what-is-astrix" className="section">
      <div className="container">
        <div className="what-card">
          <div className="what-card__copy">
            <span className="section-eyebrow">What Is ASTRIX?</span>
            <h2 className="section-title">
              An intelligent digital ecosystem connecting AI understanding with real device actions
            </h2>
            <p className="what-card__lead">
              Unlike traditional AI chatbots that only reply with text inside a browser tab, ASTRIX
              is built to execute supported workflows directly on your authorized devices—and report
              honest verification results at every step.
            </p>
          </div>

          <div className="ecosystem-flow" role="list" aria-label="ASTRIX execution pipeline">
            {PIPELINE_PHASES.map((phase, idx) => (
              <div key={phase.label} className="ecosystem-step" role="listitem">
                <div className="ecosystem-step__head">
                  <span className="ecosystem-step__badge">{phase.label}</span>
                  {idx < PIPELINE_PHASES.length - 1 && (
                    <span className="ecosystem-step__arrow" aria-hidden="true">
                      →
                    </span>
                  )}
                </div>
                <p className="ecosystem-step__desc">{phase.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
