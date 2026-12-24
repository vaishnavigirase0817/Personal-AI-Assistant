import { useCallback, useEffect, useRef, useState } from 'react';
import { AutomationOverviewSection } from './components/AutomationOverviewSection.jsx';
import { DownloadModal } from './components/DownloadModal.jsx';
import { DownloadSection } from './components/DownloadSection.jsx';
import { FaqSection } from './components/FaqSection.jsx';
import { FeaturesSection } from './components/FeaturesSection.jsx';
import { Footer } from './components/Footer.jsx';
import { HeroSection } from './components/HeroSection.jsx';
import { HowItWorksSection } from './components/HowItWorksSection.jsx';
import { MobileDownloadDialog } from './components/MobileDownloadDialog.jsx';
import { Navbar } from './components/Navbar.jsx';
import { PlatformsSection } from './components/PlatformsSection.jsx';
import { SecuritySection } from './components/SecuritySection.jsx';
import { UseCasesSection } from './components/UseCasesSection.jsx';
import { WhatIsAstrixSection } from './components/WhatIsAstrixSection.jsx';
import { fetchReleaseManifest, getStaticReleaseManifest } from './services/releaseService.js';
import {
  resolveMobileDownloadAction,
  startVerifiedReleaseDownload,
  triggerExternalDistributionRoute,
} from './utils/downloadHandler.js';
import { detectVisitorPlatform, isMobilePlatform } from './utils/platformDetect.js';
import './App.css';

function App() {
  const [manifest, setManifest] = useState(() => getStaticReleaseManifest());
  const [manifestSource, setManifestSource] = useState('manifest');
  const [manifestError, setManifestError] = useState(null);
  const [isLoadingManifest, setIsLoadingManifest] = useState(false);
  const [detectedPlatform, setDetectedPlatform] = useState({
    os: 'unknown',
    label: 'Detecting device...',
    architectureHint: null,
    windowsEditionHint: null,
    isEstimated: true,
    detectionMethod: 'pending',
  });
  const [isDownloadOpen, setIsDownloadOpen] = useState(false);
  const [selectedPlatform, setSelectedPlatform] = useState('windows');
  const [mobileDialogOpen, setMobileDialogOpen] = useState(false);
  const [mobileDownloadState, setMobileDownloadState] = useState(null);
  const [activeLegalDoc, setActiveLegalDoc] = useState(null);
  const userSelectedPlatformRef = useRef(false);

  const refreshManifest = useCallback(async () => {
    setIsLoadingManifest(true);
    try {
      const { manifest: loaded, source, apiError } = await fetchReleaseManifest();
      setManifest(loaded);
      setManifestSource(source);
      setManifestError(apiError);
      return loaded;
    } finally {
      setIsLoadingManifest(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    detectVisitorPlatform().then((detected) => {
      if (!active) return;
      setDetectedPlatform(detected);
      if (!userSelectedPlatformRef.current && detected.os !== 'unknown') {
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

  async function handleMobileDownload(mobileOs) {
    setIsDownloadOpen(false);
    setMobileDialogOpen(true);
    setMobileDownloadState({
      platformKey: mobileOs,
      phase: 'checking',
      title: mobileOs === 'ios' ? 'ASTRIX for iOS' : 'ASTRIX for Android',
      message: 'Checking verified release availability...',
    });

    const latestManifest = await refreshManifest().catch(() => manifest);
    const resolution = resolveMobileDownloadAction({
      platformKey: mobileOs,
      manifest: latestManifest,
      detectedPlatform,
    });

    if (resolution.action === 'download_apk' && resolution.variant) {
      const result = await startVerifiedReleaseDownload(resolution.variant, {
        manifest: latestManifest,
        platformKey: 'android',
        onProgress: (progress) => {
          setMobileDownloadState({
            platformKey: 'android',
            phase: progress.phase === 'downloaded' ? 'downloaded' : 'downloading',
            title: resolution.title,
            message: progress.message,
            sha256: resolution.variant.sha256 || '',
          });
        },
      });
      if (!result.ok) {
        setMobileDownloadState({
          platformKey: 'android',
          phase: 'failed',
          title: 'Android download failed',
          message: result.message,
        });
      }
      return;
    }

    if (resolution.action === 'open_app_store' && resolution.url) {
      try {
        triggerExternalDistributionRoute({ url: resolution.url });
        setMobileDownloadState({
          platformKey: 'ios',
          phase: 'app_store',
          title: resolution.title,
          message: resolution.message,
          url: resolution.url,
        });
      } catch (error) {
        setMobileDownloadState({
          platformKey: 'ios',
          phase: 'failed',
          title: 'Unable to open App Store link',
          message: error?.message || 'Unable to launch official App Store route.',
        });
      }
      return;
    }

    setMobileDownloadState({
      platformKey: mobileOs,
      phase: 'unavailable',
      title: resolution.title,
      message: resolution.message,
    });
  }

  function handleOpenDownload(preferredPlatform = null) {
    const targetOs =
      typeof preferredPlatform === 'string' && preferredPlatform
        ? preferredPlatform
        : detectedPlatform.os;

    if (isMobilePlatform(targetOs)) {
      handleMobileDownload(targetOs).catch(() => {});
      return;
    }

    if (typeof preferredPlatform === 'string' && preferredPlatform && preferredPlatform !== detectedPlatform.os) {
      userSelectedPlatformRef.current = true;
    }
    setMobileDialogOpen(false);
    setSelectedPlatform(targetOs || 'unknown');
    setIsDownloadOpen(true);
    refreshManifest().catch(() => {});
  }

  function handleSelectPlatformFromModal(platformKey) {
    userSelectedPlatformRef.current = true;
    setSelectedPlatform(platformKey);
    refreshManifest().catch(() => {});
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
        isLoadingManifest={isLoadingManifest}
        onSelectPlatform={handleSelectPlatformFromModal}
        onRefreshManifest={refreshManifest}
        onClose={() => setIsDownloadOpen(false)}
      />

      <MobileDownloadDialog
        isOpen={mobileDialogOpen}
        mobileState={mobileDownloadState}
        onRetry={() => {
          if (mobileDownloadState?.platformKey) {
            handleMobileDownload(mobileDownloadState.platformKey).catch(() => {});
          }
        }}
        onClose={() => setMobileDialogOpen(false)}
      />
    </div>
  );
}

export default App;
