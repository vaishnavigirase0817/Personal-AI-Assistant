const STATUS_DESCRIPTIONS = {
  Idle: 'Systems nominal — ready for task instructions',
  Listening: 'Awaiting voice or text signal',
  Thinking: 'Planning validated workflow steps',
  Responding: 'Executing authorized task actions',
};

export function AssistantCore({ status, compact = false, reducedMotion = false }) {
  const statusClass = `core-visual--${status.toLowerCase()}`;

  return (
    <div
      className={`core-stage ${compact ? 'core-stage--compact' : ''} ${
        reducedMotion ? 'core-stage--reduced-motion' : ''
      }`}
    >
      <div className={`core-visual ${statusClass}`} aria-hidden="true">
        <div className="core-aura" />

        <svg className="core-svg" viewBox="0 0 220 220">
          <defs>
            <radialGradient id="coreCenterGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="1" />
              <stop offset="45%" stopColor="#38bdf8" stopOpacity="0.65" />
              <stop offset="100%" stopColor="#0284c7" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="coreArcGradient" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#0284c7" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#06b6d4" stopOpacity="0.35" />
            </linearGradient>
          </defs>

          <circle
            className="core-ring core-ring--outer"
            cx="110"
            cy="110"
            r="98"
            fill="none"
            stroke="rgba(2, 132, 199, 0.25)"
            strokeWidth="1.5"
            strokeDasharray="6 8"
          />

          <circle
            className="core-ring core-ring--mid"
            cx="110"
            cy="110"
            r="82"
            fill="none"
            stroke="url(#coreArcGradient)"
            strokeWidth="3.2"
            strokeDasharray="110 42 40 42"
            strokeLinecap="round"
          />

          <circle
            className="core-ring core-ring--inner"
            cx="110"
            cy="110"
            r="64"
            fill="none"
            stroke="rgba(14, 165, 233, 0.65)"
            strokeWidth="2"
            strokeDasharray="34 20 12 20"
            strokeLinecap="round"
          />

          <circle
            cx="110"
            cy="110"
            r="44"
            fill="rgba(240, 249, 255, 0.92)"
            stroke="rgba(14, 165, 233, 0.42)"
            strokeWidth="1.5"
          />

          <circle className="core-orb" cx="110" cy="110" r="34" fill="url(#coreCenterGlow)" />
          <circle cx="110" cy="110" r="11" fill="#0284c7" opacity="0.88" />
        </svg>
      </div>

      {!compact && (
        <div className="core-caption">
          <span className="core-caption__label">{status}</span>
          <span className="core-caption__sub">{STATUS_DESCRIPTIONS[status]}</span>
        </div>
      )}
    </div>
  );
}
