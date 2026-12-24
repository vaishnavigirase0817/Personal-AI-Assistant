import { useEffect, useState } from 'react';
import { AutomationOverviewSection } from './components/AutomationOverviewSection.jsx';
import { DownloadModal } from './components/DownloadModal.jsx';
import { DownloadSection } from './components/DownloadSection.jsx';
import { FaqSection } from './components/FaqSection.jsx';
import { FeaturesSection } from './components/FeaturesSection.jsx';
import { Footer } from './components/Footer.jsx';
import { HeroSection } from './components/HeroSection.jsx';
import { HowItWorksSection } from './components/HowItWorksSection.jsx';
import { Navbar } from './components/Navbar.jsx';
import { PlatformsSection } from './components/PlatformsSection.jsx';
import { SecuritySection } from './components/SecuritySection.jsx';
import { UseCasesSection } from './components/UseCasesSection.jsx';
import { WhatIsAstrixSection } from './components/WhatIsAstrixSection.jsx';
import { fetchReleaseManifest, getStaticReleaseManifest } from './services/releaseService.js';
import { detectVisitorPlatform } from './utils/platformDetect.js';
import './App.css';

function App() {
  const [manifest, setManifest] = useState(() => getStaticReleaseManifest());
  const [manifestSource, setManifestSource] = useState('manifest');
  const [manifestError, setManifestError] = useState(null);
  const [detectedPlatform, setDetectedPlatform] = useState({
    os: 'unknown',
    label: 'Detecting device...',
    architectureHint: null,
    windowsEditionHint: null,
    detectionMethod: 'pending',
  });
  const [isDownloadOpen, setIsDownloadOpen] = useState(false);
  const [selectedPlatform, setSelectedPlatform] = useState('windows');
  const [activeLegalDoc, setActiveLegalDoc] = useState(null);

  useEffect(() => {
    let active = true;

    detectVisitorPlatform().then((detected) => {
      if (!active) return;
      setDetectedPlatform(detected);
      if (detected.os !== 'unknown') {
        setSelectedPlatform(detected.os);
      }
    });

    fetchReleaseManifest().then(({ manifest: loaded, source, apiError }) => {
      if (!active) return;
      setManifest(loaded);
      setManifestSource(source);
      setManifestError(apiError);
    });

    return () => {
      active = false;
    };
  }, []);

  function handleOpenDownload(preferredPlatform = null) {
    const nextPlatform =
      typeof preferredPlatform === 'string' && preferredPlatform
        ? preferredPlatform
        : detectedPlatform.os;
    setSelectedPlatform(nextPlatform || 'unknown');
    setIsDownloadOpen(true);
  }

  return (
    <div className="site-shell">
      <Navbar onOpenDownload={() => handleOpenDownload(detectedPlatform.os)} />

      <main>
        <HeroSection onOpenDownload={() => handleOpenDownload(detectedPlatform.os)} />
        <WhatIsAstrixSection />
        <FeaturesSection />
        <HowItWorksSection />
        <AutomationOverviewSection />
        <PlatformsSection
          manifest={manifest}
          onSelectPlatform={(platformKey) => handleOpenDownload(platformKey)}
        />
        <SecuritySection />
        <UseCasesSection />
        <DownloadSection
          detectedPlatform={detectedPlatform}
          manifest={manifest}
          onOpenDownload={(platformKey) => handleOpenDownload(platformKey)}
        />
        <FaqSection />
      </main>

      <Footer
        manifest={manifest}
        activeLegalDoc={activeLegalDoc}
        onOpenLegalDoc={setActiveLegalDoc}
        onCloseLegalDoc={() => setActiveLegalDoc(null)}
        onOpenDownload={() => handleOpenDownload(detectedPlatform.os)}
      />

      <DownloadModal
        isOpen={isDownloadOpen}
        selectedPlatform={selectedPlatform}
        detectedPlatform={detectedPlatform}
        manifest={manifest}
        manifestSource={manifestSource}
        manifestError={manifestError}
        onSelectPlatform={setSelectedPlatform}
        onClose={() => setIsDownloadOpen(false)}
      />
    </div>
  );
}

export default App;
