import React, { useEffect, useState } from 'react';
import { DEFAULT_LOGO_URL } from '../../types/crm';

const BRAND_TITLE = 'IGDMA';
const BRAND_FULL_FORM = 'International Growth & Digital Marketing Agency';
const TOTAL_ANIM_MS = 3400;
const FADE_OUT_MS = 400;

interface BrandLogoSplashProps {
  /** When false, splash holds its final frame with the spinning loader until ready. */
  isReady?: boolean;
  /** Optional custom status text beneath the spinner (defaults to "Loading Client Portal"). */
  statusText?: string;
  /** Called after the splash has faded out and unmounted. */
  onFinished?: () => void;
  /** Keeps the splash visible indefinitely (used for blocking auth transitions). */
  persistent?: boolean;
}

/**
 * Animated logo launch screen (3–4 seconds total):
 * 1. Logo drops from full-screen large scale to normal centered size
 * 2. Types out "IGDMA"
 * 3. Reveals full agency name
 * 4. Shows "Loading Client Portal" with smooth circular spinner
 */
export const BrandLogoSplash: React.FC<BrandLogoSplashProps> = ({
  isReady = true,
  statusText,
  onFinished,
  persistent = false,
}) => {
  const [typedCount, setTypedCount] = useState(persistent ? BRAND_TITLE.length : 0);
  const [showFullForm, setShowFullForm] = useState(persistent);
  const [showLoader, setShowLoader] = useState(persistent);
  const [animDone, setAnimDone] = useState(false);
  const [fadingOut, setFadingOut] = useState(false);
  const [unmounted, setUnmounted] = useState(false);
  const [canSkip, setCanSkip] = useState(false);

  useEffect(() => {
    if (persistent) {
      setTypedCount(BRAND_TITLE.length);
      setShowFullForm(true);
      setShowLoader(true);
      return;
    }

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      setTypedCount(BRAND_TITLE.length);
      setShowFullForm(true);
      setShowLoader(true);
      const t = window.setTimeout(() => setAnimDone(true), 700);
      return () => window.clearTimeout(t);
    }

    const timers: number[] = [];

    // Phase 2: Type "IGDMA" from 0.90s to 1.65s
    const startTypeAt = 900;
    const letterStep = 145;
    for (let i = 1; i <= BRAND_TITLE.length; i += 1) {
      timers.push(
        window.setTimeout(() => setTypedCount(i), startTypeAt + (i - 1) * letterStep),
      );
    }

    // Phase 3: Reveal full form at 1.65s
    timers.push(window.setTimeout(() => setShowFullForm(true), 1650));

    // Phase 4: Reveal "Loading Client Portal" + circular spinner at 2.15s
    timers.push(window.setTimeout(() => setShowLoader(true), 2150));

    // Allow tap-to-skip after 1.2s
    timers.push(window.setTimeout(() => setCanSkip(true), 1200));

    // Finish total sequence at 3.4s (fade out takes 0.4s -> 3.8s total)
    timers.push(window.setTimeout(() => setAnimDone(true), TOTAL_ANIM_MS));

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [persistent]);

  useEffect(() => {
    if (persistent || !animDone || !isReady || fadingOut) return;
    setFadingOut(true);
    const hideTimer = window.setTimeout(() => {
      setUnmounted(true);
      onFinished?.();
    }, FADE_OUT_MS);
    return () => window.clearTimeout(hideTimer);
  }, [persistent, animDone, isReady, fadingOut, onFinished]);

  if (unmounted) return null;

  const typedTitle = BRAND_TITLE.slice(0, typedCount);
  const showCursor = !persistent && typedCount < BRAND_TITLE.length && typedCount >= 0;

  return (
    <div
      role="status"
      aria-label={statusText || 'Loading Client Portal'}
      onClick={() => {
        if (!persistent && canSkip && isReady) {
          setAnimDone(true);
        }
      }}
      className={`fixed inset-0 z-[200] flex flex-col items-center justify-center px-6 safe-top safe-bottom select-none overflow-hidden transition-all duration-[400ms] ease-out ${
        fadingOut ? 'opacity-0 scale-[1.03] pointer-events-none' : 'opacity-100 scale-100'
      }`}
      style={{
        background:
          'radial-gradient(circle at 50% 42%, #13223d 0%, #09101f 52%, #04070e 100%)',
      }}
    >
      {/* Subtle ambient glow behind the logo */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute w-72 h-72 rounded-full blur-3xl opacity-30 splash-glow-pulse"
        style={{
          background:
            'conic-gradient(from 120deg, #0ea5e9, #6366f1, #ec4899, #f59e0b, #0ea5e9)',
        }}
      />

      <div className="relative z-10 flex flex-col items-center text-center max-w-sm w-full">
        {/* Phase 1: Logo drops from oversized screen fill down to normal crisp size */}
        <div className={persistent ? 'mb-5' : 'mb-5 splash-logo-drop'}>
          <img
            src={DEFAULT_LOGO_URL}
            alt="IGDMA"
            className="w-28 h-28 sm:w-32 sm:h-32 object-contain drop-shadow-[0_14px_32px_rgba(14,165,233,0.32)]"
          />
        </div>

        {/* Phase 2: Animated writing "IGDMA" */}
        <div className="min-h-[44px] sm:min-h-[50px] flex items-center justify-center">
          <h1 className="font-display text-4xl sm:text-[42px] font-extrabold tracking-[0.22em] pl-[0.22em] text-white leading-none flex items-center">
            <span>{typedTitle}</span>
            {showCursor && (
              <span
                aria-hidden="true"
                className="inline-block w-[3px] h-8 sm:h-9 ml-1 rounded-full bg-sky-400 splash-cursor-blink"
              />
            )}
          </h1>
        </div>

        {/* Phase 3: Full Form Reveal */}
        <div
          className={`mt-2.5 flex flex-col items-center transition-all duration-500 ease-out ${
            showFullForm ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2.5'
          }`}
        >
          <span className="h-[2px] w-14 rounded-full bg-gradient-to-r from-sky-400 via-indigo-400 to-amber-400 mb-2.5" />
          <p className="text-[11px] sm:text-xs font-semibold uppercase tracking-[0.14em] text-slate-300/95 leading-relaxed max-w-[290px] sm:max-w-[340px]">
            {BRAND_FULL_FORM}
          </p>
        </div>

        {/* Phase 4: Round circular loader + status label */}
        <div
          className={`mt-8 flex flex-col items-center gap-3 transition-all duration-500 ease-out ${
            showLoader ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'
          }`}
        >
          <div className="relative w-9 h-9">
            <div className="absolute inset-0 rounded-full border-[3px] border-white/15" />
            <div className="absolute inset-0 rounded-full border-[3px] border-transparent border-t-sky-400 border-r-indigo-400 animate-spin" />
          </div>
          <p className="text-xs font-medium tracking-wide text-slate-300/90">
            {statusText || 'Loading Client Portal...'}
          </p>
        </div>
      </div>
    </div>
  );
};
