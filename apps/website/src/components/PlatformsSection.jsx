import { getPlatformDisplayStatus } from '../utils/platformDetect.js';

const DISPLAY_PLATFORMS = ['windows', 'android', 'macos', 'ios', 'linux'];

export function PlatformsSection({ manifest, onSelectPlatform }) {
  return (
    <section id="platforms" className="section">
      <div className="container">
        <div className="section-header">
          <span className="section-eyebrow">Platforms</span>
          <h2 className="section-title">Honest release availability across every platform</h2>
          <p className="section-subtitle">
            ASTRIX labels a platform as Available only after a verified, signed installer has
            actually been built and published.
          </p>
        </div>

        <div className="cards-grid cards-grid--5">
          {DISPLAY_PLATFORMS.map((key) => {
            const entry = manifest.platforms[key];
            if (!entry) {
              return null;
            }
            const badge = getPlatformDisplayStatus(key, entry);
            const displayTitle = key === 'windows' ? 'Windows Desktop' : entry.label;

            return (
              <article key={key} className="platform-card">
                <div className="platform-card__top">
                  <h3 className="platform-card__title">{displayTitle}</h3>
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
                  Inspect {displayTitle} →
                </button>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
