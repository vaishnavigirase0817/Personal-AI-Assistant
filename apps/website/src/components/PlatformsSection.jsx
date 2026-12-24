const DISPLAY_PLATFORMS = ['windows', 'android', 'macos', 'ios'];

function getStatusBadge(entry) {
  if (entry?.overallStatus === 'available') {
    return { text: 'Available', tone: 'available' };
  }
  if (entry?.overallStatus === 'coming_soon') {
    return { text: 'Coming Soon', tone: 'soon' };
  }
  return { text: 'Not Yet Published', tone: 'pending' };
}

export function PlatformsSection({ manifest, onSelectPlatform }) {
  return (
    <section id="platforms" className="section section--tinted">
      <div className="container">
        <div className="section-header">
          <span className="section-eyebrow">Supported Platforms</span>
          <h2 className="section-title">Transparent platform &amp; release availability</h2>
          <p className="section-subtitle">
            ASTRIX only marks a platform as downloadable once a verified, signed installer has
            actually been built and published.
          </p>
        </div>

        <div className="cards-grid cards-grid--4">
          {DISPLAY_PLATFORMS.map((key) => {
            const entry = manifest.platforms[key];
            if (!entry) {
              return null;
            }
            const badge = getStatusBadge(entry);

            return (
              <article key={key} className="platform-card">
                <div className="platform-card__top">
                  <h3 className="platform-card__title">{entry.label}</h3>
                  <span className={`platform-badge platform-badge--${badge.tone}`}>
                    {badge.text}
                  </span>
                </div>
                <p className="platform-card__desc">{entry.summary}</p>
                <button
                  type="button"
                  className="platform-card__link"
                  onClick={() => onSelectPlatform(key)}
                >
                  View {entry.label} release status →
                </button>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
