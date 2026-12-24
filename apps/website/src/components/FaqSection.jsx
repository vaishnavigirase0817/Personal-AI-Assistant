const FAQ_ITEMS = [
  {
    q: 'What is ASTRIX?',
    a: 'ASTRIX is an AI-powered personal device automation platform that understands voice or typed instructions, creates structured workflow plans, executes permitted actions on your authorized device, and verifies completion.',
  },
  {
    q: 'Is ASTRIX a chatbot?',
    a: 'No. Chatbots generate conversational replies in a browser. Even ASTRIX Chat Mode is a focused command workspace designed around task execution, permissions, and verified device outcomes rather than messaging bubbles.',
  },
  {
    q: 'How does ASTRIX execute tasks?',
    a: 'Every instruction passes through Understand → Plan → Authorize → Execute → Verify. The Electron main process and local Windows device agent validate every action against shared contracts and path allowlists before executing with shell: false.',
  },
  {
    q: 'Is an internet connection required?',
    a: 'Internet access is required for Firebase Authentication, cloud task sync, opening external websites, and cloud speech/AI services. Once signed in, already-authorized Windows filesystem and local app-launch workflows execute locally on your PC.',
  },
  {
    q: 'Does ASTRIX support voice commands?',
    a: 'Yes. ASTRIX includes a dedicated Voice Mode featuring a central orb, explicit microphone permission, mute/stop/cancel controls, and an opt-in "ASTRIX" wake phrase. Note that live speech-to-text currently depends on Web Speech Recognition runtime support.',
  },
  {
    q: 'Can I type commands?',
    a: 'Yes. After signing in, choose Go with Chat (Command Mode), or press Tab+C inside ASTRIX (or your configured global shortcut) to switch from Voice Mode anytime.',
  },
  {
    q: 'Which platforms are currently supported?',
    a: 'The Windows Desktop core (apps/desktop) is actively in development and runnable locally from source; public signed installers for Windows, Android, macOS, iOS, and Linux are not yet published in the release manifest.',
  },
  {
    q: 'Is ASTRIX free?',
    a: 'No commercial pricing or paid tiers have been announced or launched yet; the current codebase is maintained as an active development repository on GitHub.',
  },
  {
    q: 'How do I connect my device?',
    a: 'Sign in inside the desktop application with your Firebase account. ASTRIX creates a unique local device identifier, verifies your ID token in the Electron main process, and registers the device strictly under your user record.',
  },
  {
    q: 'How are sensitive actions protected?',
    a: 'Financial apps (PhonePe, Google Pay, banking), payments, logins, file overwrites, and file deletions permanently require fresh single-use explicit confirmation. ASTRIX never collects or stores passwords, PINs, CVVs, or OTPs.',
  },
  {
    q: 'What happens when an application is not installed?',
    a: 'ASTRIX checks known install locations honestly. For allowlisted targets like Instagram and WhatsApp, it launches the native desktop app if found or falls back transparently to their official web URL; for missing desktop apps, it reports the exact failure.',
  },
  {
    q: 'How do I update ASTRIX?',
    a: 'Once public signed installers are published via GitHub Releases and listed in shared/releases.json, new versions and SHA-256 verification hashes will be distributed cleanly from the official Smart Download Portal.',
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
            Honest answers grounded in the current ASTRIX codebase and release configuration.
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
