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
          <img src="/astrix-logo.png" alt="ASTRIX" className="nav-brand__logo" />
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
          <a href="#platforms" className="nav-link" onClick={closeMenu}>
            Platforms
          </a>
          <a href="#security" className="nav-link" onClick={closeMenu}>
            Security
          </a>
          <a href="#faq" className="nav-link" onClick={closeMenu}>
            FAQ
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
