import { useState } from 'react';

export function Navbar({ onOpenDownload }) {
  const [menuOpen, setMenuOpen] = useState(false);

  function closeMenu() {
    setMenuOpen(false);
  }

  return (
    <header className="navbar-wrap">
      <nav className="navbar container" aria-label="Primary navigation">
        <a href="#home" className="nav-brand" onClick={closeMenu}>
          <span className="nav-brand__icon" aria-hidden="true">
            <svg viewBox="0 0 36 36" width="24" height="24" fill="none">
              <circle
                cx="18"
                cy="18"
                r="14"
                stroke="url(#navGrad)"
                strokeWidth="2.4"
                strokeDasharray="24 7"
              />
              <circle cx="18" cy="18" r="6.5" fill="url(#navGrad)" />
              <defs>
                <linearGradient id="navGrad" x1="4" y1="4" x2="32" y2="32" gradientUnits="userSpaceOnUse">
                  <stop stopColor="#2563EB" />
                  <stop offset="1" stopColor="#7C3AED" />
                </linearGradient>
              </defs>
            </svg>
          </span>
          <span className="nav-brand__text">ASTRIX</span>
        </a>

        <button
          type="button"
          className="nav-toggle"
          aria-expanded={menuOpen}
          aria-label="Toggle navigation menu"
          onClick={() => setMenuOpen((prev) => !prev)}
        >
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2">
            {menuOpen ? (
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 6l12 12M18 6L6 18" />
            ) : (
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
            )}
          </svg>
        </button>

        <div className={`nav-links ${menuOpen ? 'nav-links--open' : ''}`}>
          <a href="#home" className="nav-link" onClick={closeMenu}>
            Home
          </a>
          <a href="#features" className="nav-link" onClick={closeMenu}>
            Features
          </a>
          <a href="#how-it-works" className="nav-link" onClick={closeMenu}>
            How It Works
          </a>
          <a href="#security" className="nav-link" onClick={closeMenu}>
            Security
          </a>
          <a href="#faq" className="nav-link" onClick={closeMenu}>
            FAQ
          </a>
          <a href="#download" className="nav-link" onClick={closeMenu}>
            Download
          </a>
          <a href="#about" className="nav-link" onClick={closeMenu}>
            About
          </a>
          <button
            type="button"
            className="btn-primary nav-cta"
            onClick={() => {
              closeMenu();
              onOpenDownload();
            }}
          >
            Download ASTRIX
          </button>
        </div>
      </nav>
    </header>
  );
}
