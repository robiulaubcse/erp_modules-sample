import React, { useState, useEffect } from 'react';
import { Download, Share2, X, RefreshCw } from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';

export default function PWAInstallBanner() {
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [showAndroidBanner, setShowAndroidBanner] = useState(false);
  const [showIosHint, setShowIosHint] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegistered(r) {
      console.log('SW Registered:', r);
    },
    onRegisterError(error) {
      console.log('SW registration error', error);
    },
  });

  useEffect(() => {
    // Check if running in standalone mode (already installed)
    const checkStandalone = 
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as any).standalone === true ||
      document.referrer.includes('android-app://');

    setIsStandalone(checkStandalone);

    if (checkStandalone) return;

    // Handle Android / Chrome beforeinstallprompt
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
      setShowAndroidBanner(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    // Handle iOS Safari detection
    const ua = window.navigator.userAgent.toLowerCase();
    const isIos = /iphone|ipad|ipod/.test(ua);
    const dismissedIos = localStorage.getItem('cutman_ios_hint_dismissed');

    if (isIos && !dismissedIos) {
      // Show iOS hint after a short delay
      const timer = setTimeout(() => {
        setShowIosHint(true);
      }, 3000);
      return () => clearTimeout(timer);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    };
  }, []);

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      console.log('User accepted the install prompt');
    }
    setDeferredPrompt(null);
    setShowAndroidBanner(false);
  };

  const dismissIosHint = () => {
    setShowIosHint(false);
    localStorage.setItem('cutman_ios_hint_dismissed', 'true');
  };

  // Auto update handling
  useEffect(() => {
    if (needRefresh) {
      // Toast notification for auto update
      const timer = setTimeout(() => {
        updateServiceWorker(true);
      }, 1500);
      return () => clearTimeout(timer);
    }
  }, [needRefresh, updateServiceWorker]);

  if (isStandalone) {
    return null;
  }

  return (
    <>
      {/* Update Toast */}
      {needRefresh && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-900 border border-indigo-500 text-indigo-200 px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-3 animate-in fade-in slide-in-from-bottom-5">
          <RefreshCw size={18} className="animate-spin text-indigo-400" />
          <span className="text-xs font-bold uppercase tracking-wider">New version available – updating…</span>
        </div>
      )}

      {/* Android Install Banner */}
      {showAndroidBanner && (
        <div className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-4 sm:max-w-sm z-40 bg-slate-900/95 backdrop-blur-md border border-slate-800 text-white p-4 rounded-2xl shadow-2xl flex items-center justify-between gap-3 animate-in fade-in slide-in-from-bottom-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 flex items-center justify-center font-black text-white shrink-0 shadow-md">
              CM
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-tight text-white">Install CUTMAN App</p>
              <p className="text-[10px] text-slate-400">Add to your home screen for quick offline access</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={handleInstallClick}
              className="bg-indigo-600 hover:bg-indigo-500 text-white font-black text-[10px] uppercase tracking-wider px-3.5 py-2 rounded-xl transition-all cursor-pointer shadow-md"
            >
              Install
            </button>
            <button
              onClick={() => setShowAndroidBanner(false)}
              className="text-slate-400 hover:text-white p-1.5 rounded-lg transition-colors cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      {/* iOS Safari Hint Banner */}
      {showIosHint && (
        <div className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-4 sm:max-w-sm z-40 bg-slate-900/95 backdrop-blur-md border border-slate-800 text-white p-4 rounded-2xl shadow-2xl flex items-center justify-between gap-3 animate-in fade-in slide-in-from-bottom-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 flex items-center justify-center text-white shrink-0 shadow-md">
              <Share2 size={18} />
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-tight text-white">Install CUTMAN on iOS</p>
              <p className="text-[10px] text-slate-400">Tap <span className="text-indigo-400 font-bold">Share</span> <Share2 size={10} className="inline" /> → <span className="text-indigo-400 font-bold">Add to Home Screen</span></p>
            </div>
          </div>
          <button
            onClick={dismissIosHint}
            className="text-slate-400 hover:text-white p-1.5 rounded-lg transition-colors cursor-pointer shrink-0"
          >
            <X size={16} />
          </button>
        </div>
      )}
    </>
  );
}
