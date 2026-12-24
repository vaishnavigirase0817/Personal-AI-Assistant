const SECURITY_ITEMS = [
  {
    title: 'User-Authorized Device Access',
    detail:
      'Local Windows execution inside Electron stays locked until a verified user session unlocks the main-process device bridge.',
  },
  {
    title: 'Secure Authentication',
    detail:
      'Firebase Authentication protects accounts with token verification on protected backend routes and session-expiry lockouts.',
  },
  {
    title: 'User-Specific Device Connections',
    detail:
      'Firestore ownership rules scope profiles, preferences, task records, and registered devices strictly to each authenticated UID.',
  },
  {
    title: 'Permission-Based Execution',
    detail:
      'Allowlisted tool contracts enforce workspace bounds, symlink checks, and safe Windows app resolution—never arbitrary PowerShell.',
  },
  {
    title: 'Confirmation for Sensitive Actions',
    detail:
      'Financial apps, payments, logins, file overwrites, and file deletions always pause for fresh single-use user confirmation.',
  },
  {
    title: 'Protection of Personal Files',
    detail:
      'Workspace actions stay contained inside authorized user roots (Desktop, Documents, Downloads) with path-traversal and reserved-name blocking.',
  },
  {
    title: 'No Secret Collection',
    detail:
      'ASTRIX never asks for, collects, or stores passwords, OTPs, CVVs, or payment PINs in chat logs or database records.',
  },
  {
    title: 'Honest Execution Reporting',
    detail:
      'Steps display distinct Waiting, Executing, Verified Result, Denied, or Failed states—never faking success outside Desktop Mode.',
  },
];

export function SecuritySection() {
  return (
    <section id="security" className="section section--tinted">
      <div className="container">
        <div className="section-header">
          <span className="section-eyebrow">Security &amp; Privacy</span>
          <h2 className="section-title">Strict authorization boundaries built into the core</h2>
          <p className="section-subtitle">
            Every instruction passes through shared contracts, main-process validation, and
            user-scoped permissions before any local action runs.
          </p>
        </div>

        <div className="cards-grid cards-grid--4">
          {SECURITY_ITEMS.map((item) => (
            <article key={item.title} className="security-card">
              <h3 className="security-card__title">{item.title}</h3>
              <p className="security-card__desc">{item.detail}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
