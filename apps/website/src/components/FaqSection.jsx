const FAQ_ITEMS = [
  {
    q: 'How is ASTRIX different from an AI chatbot?',
    a: 'A chatbot replies with text suggestions. ASTRIX converts your natural instruction into validated workflow steps, executes permitted actions on your authorized device (creating folders/files, launching apps, opening VS Code workspaces), and verifies actual completion on disk.',
  },
  {
    q: 'Can I switch between Voice mode and typed Command mode anytime?',
    a: 'Yes. Immediately after signing in to the desktop application, you choose Go with Voice or Go with Chat, and you can switch anytime via mode controls or keyboard shortcuts (Tab + V / Tab + C in-app, plus configurable global shortcuts).',
  },
  {
    q: 'Does ASTRIX run arbitrary PowerShell or unsafe system commands?',
    a: 'No. Every request is checked against strict shared action contracts and executed inside Electron Main with shell: false, workspace path containment, symlink escape detection, and mandatory confirmation for sensitive actions.',
  },
  {
    q: 'How are banking apps, logins, and passwords protected?',
    a: 'Recognized financial apps, payments, authentication flows, file overwrites, and file deletions always pause for fresh single-use user confirmation. ASTRIX never asks for, stores, or logs passwords, PINs, CVVs, or OTPs.',
  },
  {
    q: 'Why do some platforms show Coming Soon or Not Yet Available?',
    a: 'ASTRIX only offers downloads backed by verified, HTTPS-hosted installers and SHA-256 checksums. Unpublished Windows installers and planned Android, macOS, and iOS builds are honestly labeled until released.',
  },
];

export function FaqSection() {
  return (
    <section id="faq" className="section section--tinted">
      <div className="container">
        <div className="section-header">
          <span className="section-eyebrow">FAQ</span>
          <h2 className="section-title">Frequently asked questions</h2>
          <p className="section-subtitle">
            Clear answers about how ASTRIX executes device workflows safely and transparently.
          </p>
        </div>

        <div className="faq-list">
          {FAQ_ITEMS.map((item) => (
            <details key={item.q} className="faq-item">
              <summary className="faq-item__q">{item.q}</summary>
              <p className="faq-item__a">{item.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
