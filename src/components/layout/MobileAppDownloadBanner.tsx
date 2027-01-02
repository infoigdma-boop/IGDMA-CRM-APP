import React, { useState, useEffect } from 'react';
import { Download, Smartphone, X, ExternalLink } from 'lucide-react';
import { DEFAULT_LOGO_URL } from '../../types/crm';

export const MobileAppDownloadBanner: React.FC = () => {
  const [visible, setVisible] = useState(false);
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    // Check if mobile device and not dismissed in session
    const dismissed = sessionStorage.getItem('igdma_apk_banner_dismissed');
    if (dismissed === 'true') return;

    const ua = navigator.userAgent || navigator.vendor || (window as unknown as { opera?: string }).opera || '';
    const mobileCheck = /android|iphone|ipad|ipod|blackberry|iemobile|opera mini/i.test(ua.toLowerCase());
    const isSmallScreen = window.innerWidth <= 768;

    if (mobileCheck || isSmallScreen) {
      const timer = setTimeout(() => setVisible(true), 1200);
      return () => clearTimeout(timer);
    }
  }, []);

  const handleDismiss = () => {
    setVisible(false);
    sessionStorage.setItem('igdma_apk_banner_dismissed', 'true');
  };

  const handleDownloadApk = () => {
    // Trigger APK download or redirect to APK asset URL / release
    const link = document.createElement('a');
    link.href = '/assets/igdma-crm-latest.apk'; // or direct download route
    link.download = 'IGDMA-CRM-v1.0.apk';
    // Fallback if APK is hosted at /api/download-apk
    window.location.href = '/api/download-apk';
  };

  const handleOpenApp = () => {
    // Try custom scheme or PWA standalone launch
    window.location.href = 'https://crm.igdma.com';
  };

  if (!visible) return null;

  return (
    <div className="fixed bottom-0 left-0 right-0 z-50 p-4 bg-slate-900/95 backdrop-blur-md border-t border-slate-800 text-white shadow-2xl animate-in slide-in-from-bottom duration-300 md:hidden">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center p-2 shadow-lg shrink-0">
            <img src={DEFAULT_LOGO_URL} alt="IGDMA" className="w-full h-full object-contain drop-shadow" />
          </div>
          <div>
            <div className="font-bold text-sm flex items-center gap-1.5">
              <span>IGDMA Mobile App</span>
              <span className="text-[10px] bg-emerald-500/20 text-emerald-400 font-semibold px-1.5 py-0.5 rounded">v1.0</span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">Open in app or download APK for fast access</p>
          </div>
        </div>

        <button
          onClick={handleDismiss}
          className="text-slate-400 hover:text-white p-1 rounded-full bg-slate-800/80 transition-colors"
          aria-label="Close banner"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2 mt-3 pt-3 border-t border-slate-800/80">
        <button
          onClick={handleOpenApp}
          className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold transition-colors border border-slate-700/60"
        >
          <Smartphone className="w-3.5 h-3.5 text-blue-400" />
          <span>Open App</span>
        </button>
        <button
          onClick={handleDownloadApk}
          className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-xs font-semibold shadow-md transition-all text-white"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Download APK</span>
        </button>
      </div>
    </div>
  );
};
