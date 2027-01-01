import { useEffect, useState } from 'react';
import './App.css';

const INSTALLER_URL =
  'https://github.com/vaishnavigirase0817/Personal-AI-Assistant/releases/download/v0.1.0/ASTRIX-Setup-0.1.0-x64.exe';
const REPO_URL = 'https://github.com/vaishnavigirase0817/Personal-AI-Assistant';
const RELEASE_PAGE_URL =
  'https://github.com/vaishnavigirase0817/Personal-AI-Assistant/releases/tag/v0.1.0';

const FEATURES = [
  {
    title: 'Natural Voice Commands',
    badge: 'Available',
    desc: 'Interact with your Windows PC using natural spoken instructions powered by local Whisper transcription.',
  },
  {
    title: 'Desktop Automation',
    badge: 'Available',
    desc: 'Open applications, manage windows, and perform supported desktop actions through a validated Device Agent.',
  },
  {
    title: 'Intelligent Workflows',
    badge: 'Available',
    desc: 'Organize multi-step tasks—such as creating project folders, writing files, and launching IDEs—into ordered plans.',
  },
  {
    title: 'Floating Assistant',
    badge: 'Available',
    desc: 'Access ASTRIX from a resizable, always-on-top floating assistant while working in Chrome, VS Code, or other apps.',
  },
  {
    title: 'Wake Word Activation',
    badge: 'Available',
    desc: 'Activate ASTRIX locally with the "ASTRIX" wake word using offline Sherpa-ONNX keyword spotting.',
  },
  {
    title: 'Context Awareness',
    badge: 'In Progress',
    desc: 'Detects your active foreground application and window context, with deeper browser-tab automation expanding.',
  },
  {
    title: 'Smart Task Execution',
    badge: 'Available',
    desc: 'Plans supported actions, enforces risk-based confirmations for sensitive steps, and verifies results where supported.',
  },
  {
    title: 'Privacy-Conscious Design',
    badge: 'Available',
    desc: 'Processes wake-word and Whisper speech locally on your device without uploading continuous ambient audio.',
  },
];

const HOW_STEPS = [
  {
    num: 'STEP 01',
    title: 'Speak or Command',
    desc: 'Give ASTRIX a natural voice or typed instruction from the floating assistant or main dashboard.',
  },
  {
    num: 'STEP 02',
    title: 'Understand',
    desc: 'ASTRIX interprets your instruction, checks active context, and plans the appropriate supported actions.',
  },
  {
    num: 'STEP 03',
    title: 'Execute',
    desc: 'ASTRIX performs the task through its local Device Agent and verifies the result where supported.',
  },
];

const BENEFITS = [
  'Less repetitive work across daily desktop routines',
  'Natural device interaction by voice or typed command',
  'Smarter multi-step desktop workflows',
  'Convenient always-available floating assistant access',
  'Designed to grow across devices and platforms',
];

const FAQS = [
  {
    q: 'What is ASTRIX?',
    a: 'ASTRIX is an AI-powered desktop automation assistant that understands natural voice and typed instructions, plans workflows, and executes supported tasks on your Windows device.',
  },
  {
    q: 'Is ASTRIX a chatbot?',
    a: 'No. Unlike a traditional chatbot that only replies with text, ASTRIX connects natural-language understanding to a validated local Device Agent to perform real desktop actions.',
  },
  {
    q: 'Which platform is currently supported?',
    a: 'Windows 10 / Windows 11 (64-bit / x64) is currently supported. Additional platforms are planned for future releases.',
  },
  {
    q: 'How do I install ASTRIX?',
    a: 'Download ASTRIX-Setup-0.1.0-x64.exe (~137 MB) from the Download section, run the installer, and sign in to configure your assistant and microphone preferences.',
  },
  {
    q: 'Does ASTRIX support voice commands?',
    a: 'Yes. ASTRIX supports local wake-word activation ("ASTRIX") via Sherpa-ONNX and offline speech transcription via Faster-Whisper, alongside typed commands.',
  },
  {
    q: 'Is ASTRIX free to download?',
    a: 'Yes, the v0.1.0 Windows x64 release is free to download from the official GitHub release.',
  },
];

function App() {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openFaq, setOpenFaq] = useState(0);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined;
    const nodes = document.querySelectorAll('.reveal');
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('reveal--visible');
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12 },
    );
    nodes.forEach((n) => io.observe(n));
    return () => io.disconnect();
  }, []);

  return (
    <div className="site-shell">
      <header className={`nav ${scrolled ? 'nav--scrolled' : ''}`}>
        <div className="container nav__inner">
          <a href="#home" className="nav__brand">
            <img src="./astrix-logo.png" alt="ASTRIX" className="nav__logo" />
            <span className="nav__name">ASTRIX</span>
          </a>

          <nav className="nav__links" aria-label="Primary">
            <a href="#home">Home</a>
            <a href="#features">Features</a>
            <a href="#how-it-works">How It Works</a>
            <a href="#about">About</a>
            <a href="#download">Download</a>
          </nav>

          <div className="nav__actions">
            <a href={INSTALLER_URL} className="btn btn--primary btn--pulse">
              Download
            </a>
            <button
              type="button"
              className="nav__burger"
              aria-label="Toggle navigation"
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen((prev) => !prev)}
            >
              <span />
              <span />
              <span />
            </button>
          </div>
        </div>

        {mobileOpen && (
          <div className="nav__mobile">
            <a href="#home" onClick={() => setMobileOpen(false)}>Home</a>
            <a href="#features" onClick={() => setMobileOpen(false)}>Features</a>
            <a href="#how-it-works" onClick={() => setMobileOpen(false)}>How It Works</a>
            <a href="#about" onClick={() => setMobileOpen(false)}>About</a>
            <a href="#download" onClick={() => setMobileOpen(false)}>Download</a>
            <a href={INSTALLER_URL} className="btn btn--primary" onClick={() => setMobileOpen(false)}>
              Download for Windows
            </a>
          </div>
        )}
      </header>

      <main>
        <section id="home" className="hero">
          <div className="hero__bg" aria-hidden="true">
            <div className="hero__glow hero__glow--1" />
            <div className="hero__glow hero__glow--2" />
            <div className="hero__grid" />
          </div>

          <div className="container hero__inner">
            <div className="hero__copy">
              <div className="hero__badges">
                <span className="pill">Windows x64</span>
                <span className="pill pill--accent">Version 0.1.0</span>
              </div>
              <h1 className="hero__title">Your Device. Your Commands. Your ASTRIX.</h1>
              <p className="hero__subtitle">
                Meet ASTRIX — your intelligent desktop assistant that understands your commands,
                automates your workflows and makes your digital world work smarter.
              </p>
              <div className="hero__ctas">
                <a href={INSTALLER_URL} className="btn btn--primary btn--lg">
                  Download for Windows
                </a>
                <a href="#features" className="btn btn--ghost btn--lg">
                  Explore Features
                </a>
              </div>
            </div>

            <div className="hero__visual">
              <div className="orb-stage">
                <div className="orb-ring orb-ring--outer" />
                <div className="orb-ring orb-ring--inner" />
                <img src="./astrix-logo.png" alt="ASTRIX AI Core" className="orb-logo" />
              </div>

              <div className="floating-mock">
                <div className="floating-mock__bar">
                  <img src="./astrix-logo.png" alt="" className="floating-mock__icon" />
                  <div className="floating-mock__meta">
                    <strong>ASTRIX</strong>
                    <span>Listening • Google Chrome</span>
                  </div>
                  <span className="floating-mock__pill">Talk</span>
                </div>
                <div className="floating-mock__body">
                  <code>&ldquo;ASTRIX, open VS Code and create MyProject&rdquo;</code>
                  <div className="floating-mock__status">Verified • 2/2 steps completed</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="about" className="section section--light reveal">
          <div className="container split">
            <div className="split__copy">
              <span className="eyebrow">ABOUT ASTRIX</span>
              <h2 className="section__title">
                More Than an Assistant. Your Intelligent Digital Companion.
              </h2>
              <p className="section__text">
                ASTRIX connects natural language, local voice interaction, and validated desktop
                automation to help you perform everyday computer tasks more efficiently—without
                acting like a plain text-only chatbot.
              </p>
            </div>
            <div className="about-card">
              <div className="about-card__row">
                <span className="about-card__dot" />
                <span>Voice &amp; Typed Unified Pipeline</span>
              </div>
              <div className="about-card__row">
                <span className="about-card__dot" />
                <span>Allowlisted Local Device Agent</span>
              </div>
              <div className="about-card__row">
                <span className="about-card__dot" />
                <span>Risk-Aware Action Confirmations</span>
              </div>
            </div>
          </div>
        </section>

        <section id="features" className="section section--dark reveal">
          <div className="container">
            <div className="section__head">
              <span className="eyebrow">CAPABILITIES</span>
              <h2 className="section__title section__title--light">Built for Real Desktop Work</h2>
            </div>
            <div className="features-grid">
              {FEATURES.map((item) => (
                <article key={item.title} className="feature-card">
                  <div className="feature-card__top">
                    <h3>{item.title}</h3>
                    <span
                      className={`status-tag ${
                        item.badge === 'Available' ? 'status-tag--ok' : 'status-tag--soon'
                      }`}
                    >
                      {item.badge}
                    </span>
                  </div>
                  <p>{item.desc}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="how-it-works" className="section section--light reveal">
          <div className="container">
            <div className="section__head">
              <span className="eyebrow">HOW IT WORKS</span>
              <h2 className="section__title">From Voice to Verified Action</h2>
            </div>
            <div className="steps-grid">
              {HOW_STEPS.map((step) => (
                <div key={step.num} className="step-card">
                  <span className="step-card__num">{step.num}</span>
                  <h3>{step.title}</h3>
                  <p>{step.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="section section--dark reveal">
          <div className="container">
            <div className="section__head">
              <span className="eyebrow">PRODUCT EXPERIENCE</span>
              <h2 className="section__title section__title--light">
                Always-Available Floating Assistant
              </h2>
            </div>
            <div className="experience-panel">
              <div className="experience-panel__header">
                <div className="experience-panel__brand">
                  <img src="./astrix-logo.png" alt="ASTRIX" />
                  <span>ASTRIX Desktop</span>
                </div>
                <span className="status-tag status-tag--ok">Listening</span>
              </div>
              <div className="experience-panel__grid">
                <div>
                  <label className="exp-label">Command Input</label>
                  <div className="exp-box">&ldquo;ASTRIX, open Chrome and search AI&rdquo;</div>
                </div>
                <div>
                  <label className="exp-label">Active Application Context</label>
                  <div className="exp-box">Working in: Google Chrome</div>
                </div>
                <div>
                  <label className="exp-label">Task Execution Status</label>
                  <div className="exp-box">Completed • Browser window verified</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="section section--light reveal">
          <div className="container">
            <div className="section__head">
              <span className="eyebrow">WHY ASTRIX</span>
              <h2 className="section__title">Designed for Everyday Efficiency</h2>
            </div>
            <ul className="benefits-list">
              {BENEFITS.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          </div>
        </section>

        <section id="download" className="section section--dark reveal">
          <div className="container download-box">
            <span className="eyebrow">DOWNLOAD</span>
            <h2 className="section__title section__title--light">Ready to Experience ASTRIX?</h2>
            <p className="download-box__meta">
              Version 0.1.0 • Windows x64 • Installer size approximately 137 MB
            </p>
            <div className="hero__ctas download-box__ctas">
              <a href={INSTALLER_URL} className="btn btn--primary btn--lg">
                Download for Windows
              </a>
              <a
                href={RELEASE_PAGE_URL}
                target="_blank"
                rel="noreferrer"
                className="btn btn--ghost btn--lg"
              >
                View GitHub Release
              </a>
            </div>
          </div>
        </section>

        <section id="faq" className="section section--light reveal">
          <div className="container">
            <div className="section__head">
              <span className="eyebrow">FAQ</span>
              <h2 className="section__title">Frequently Asked Questions</h2>
            </div>
            <div className="faq-list">
              {FAQS.map((item, idx) => (
                <div key={item.q} className="faq-item">
                  <button
                    type="button"
                    className="faq-item__q"
                    aria-expanded={openFaq === idx}
                    onClick={() => setOpenFaq(openFaq === idx ? -1 : idx)}
                  >
                    <span>{item.q}</span>
                    <span>{openFaq === idx ? '−' : '+'}</span>
                  </button>
                  {openFaq === idx && <p className="faq-item__a">{item.a}</p>}
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="footer">
        <div className="container footer__inner">
          <div className="footer__brand">
            <img src="./astrix-logo.png" alt="ASTRIX" className="nav__logo" />
            <div>
              <strong>ASTRIX</strong>
              <p>AI-powered desktop automation assistant for Windows.</p>
            </div>
          </div>
          <div className="footer__links">
            <a href="#home">Home</a>
            <a href="#features">Features</a>
            <a href="#how-it-works">How It Works</a>
            <a href={REPO_URL} target="_blank" rel="noreferrer">
              GitHub
            </a>
            <a href={INSTALLER_URL}>Download</a>
          </div>
          <div className="footer__copy">© 2027 ASTRIX. All rights reserved.</div>
        </div>
      </footer>
    </div>
  );
}

export default App;
