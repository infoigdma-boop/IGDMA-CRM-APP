import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, RefreshCw } from 'lucide-react';

export const APP_REFRESH_EVENT = 'iclient:refresh';

export function dispatchAppRefresh(source = 'pull'): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(APP_REFRESH_EVENT, { detail: { source } }));
}

interface PullToRefreshProps {
  children: React.ReactNode;
  disabled?: boolean;
  onRefresh?: () => Promise<void> | void;
}

const MAX_PULL = 112;
const TRIGGER_THRESHOLD = 68;
const SETTLE_HEIGHT = 56;

export const PullToRefresh: React.FC<PullToRefreshProps> = ({
  children,
  disabled = false,
  onRefresh,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const startYRef = useRef<number | null>(null);
  const pullingRef = useRef(false);
  const pullDistanceRef = useRef(0);
  const refreshingRef = useRef(false);

  const [pullDistance, setPullDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const triggerRefresh = useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    setPullDistance(SETTLE_HEIGHT);
    pullDistanceRef.current = SETTLE_HEIGHT;

    try {
      dispatchAppRefresh('pull');
      if (onRefresh) {
        await Promise.race([
          Promise.resolve(onRefresh()),
          new Promise((resolve) => window.setTimeout(resolve, 1400)),
        ]);
      } else {
        await new Promise((resolve) => window.setTimeout(resolve, 750));
      }
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
      setPullDistance(0);
      pullDistanceRef.current = 0;
    }
  }, [onRefresh]);

  useEffect(() => {
    if (disabled) {
      startYRef.current = null;
      pullingRef.current = false;
      if (!refreshingRef.current) {
        setPullDistance(0);
        pullDistanceRef.current = 0;
      }
      return;
    }

    const canStartPull = (target: EventTarget | null) => {
      if (refreshingRef.current) return false;
      if (window.scrollY > 2) return false;
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return false;
      if (target instanceof HTMLElement) {
        if (target.closest('input, textarea, select, [data-no-ptr="true"]')) return false;
        let node: HTMLElement | null = target;
        while (node && node !== document.body) {
          if (node.scrollTop > 2) {
            const style = window.getComputedStyle(node);
            if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
              return false;
            }
          }
          node = node.parentElement;
        }
      }
      return true;
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      if (!canStartPull(e.target)) {
        startYRef.current = null;
        return;
      }
      startYRef.current = e.touches[0].clientY;
      pullingRef.current = false;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (startYRef.current === null || refreshingRef.current) return;
      const currentY = e.touches[0].clientY;
      const rawDelta = currentY - startYRef.current;

      if (rawDelta <= 0) {
        if (pullingRef.current) {
          pullingRef.current = false;
          setPullDistance(0);
          pullDistanceRef.current = 0;
        }
        return;
      }

      if (window.scrollY > 2) {
        startYRef.current = null;
        pullingRef.current = false;
        setPullDistance(0);
        pullDistanceRef.current = 0;
        return;
      }

      // Apply FB/IG rubber-band damping curve
      const damped = Math.min(MAX_PULL, Math.round(Math.pow(rawDelta, 0.82) * 1.45));
      if (damped > 8) {
        pullingRef.current = true;
        if (e.cancelable) {
          e.preventDefault();
        }
        pullDistanceRef.current = damped;
        setPullDistance(damped);
      }
    };

    const onTouchEnd = () => {
      if (startYRef.current === null) return;
      startYRef.current = null;
      if (pullingRef.current && pullDistanceRef.current >= TRIGGER_THRESHOLD) {
        pullingRef.current = false;
        void triggerRefresh();
      } else {
        pullingRef.current = false;
        pullDistanceRef.current = 0;
        setPullDistance(0);
      }
    };

    document.addEventListener('touchstart', onTouchStart, { passive: true });
    document.addEventListener('touchmove', onTouchMove, { passive: false });
    document.addEventListener('touchend', onTouchEnd, { passive: true });
    document.addEventListener('touchcancel', onTouchEnd, { passive: true });

    return () => {
      document.removeEventListener('touchstart', onTouchStart);
      document.removeEventListener('touchmove', onTouchMove);
      document.removeEventListener('touchend', onTouchEnd);
      document.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [disabled, triggerRefresh]);

  const progress = Math.min(1, pullDistance / TRIGGER_THRESHOLD);
  const readyToTrigger = pullDistance >= TRIGGER_THRESHOLD;
  const visible = pullDistance > 4 || refreshing;
  const rotationDeg = Math.round(progress * 260);
  const ringOffset = 50.26 * (1 - progress);

  return (
    <div ref={containerRef} className="relative min-w-0">
      {/* Floating FB/IG-style Pull-to-Refresh Spinner Badge */}
      <div
        aria-hidden={!visible}
        style={{
          transform: `translate3d(-50%, ${Math.max(-44, pullDistance - 44)}px, 0) scale(${
            refreshing ? 1 : 0.72 + progress * 0.28
          })`,
          opacity: visible ? Math.min(1, 0.35 + progress * 0.75) : 0,
        }}
        className={`pointer-events-none fixed left-1/2 top-[56px] md:top-[68px] z-30 flex items-center justify-center ${
          pullingRef.current && !refreshing
            ? 'transition-none'
            : 'transition-[transform,opacity] duration-250 ease-out'
        }`}
      >
        <div className="w-10 h-10 rounded-full bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-700 shadow-lg shadow-slate-900/10 dark:shadow-black/40 flex items-center justify-center">
          {refreshing ? (
            <RefreshCw className="w-[18px] h-[18px] text-accent animate-spin" />
          ) : (
            <div className="relative w-6 h-6 flex items-center justify-center">
              <svg
                className="w-6 h-6 -rotate-90"
                viewBox="0 0 20 20"
                fill="none"
              >
                <circle
                  cx="10"
                  cy="10"
                  r="8"
                  stroke="currentColor"
                  strokeWidth="2"
                  className="text-slate-200 dark:text-slate-700"
                />
                <circle
                  cx="10"
                  cy="10"
                  r="8"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeDasharray="50.26"
                  strokeDashoffset={ringOffset}
                  className={readyToTrigger ? 'text-accent' : 'text-slate-500 dark:text-slate-400'}
                />
              </svg>
              <ArrowDown
                style={{ transform: `rotate(${readyToTrigger ? 180 : rotationDeg * 0.35}deg)` }}
                className={`absolute w-3 h-3 transition-transform duration-150 ${
                  readyToTrigger ? 'text-accent' : 'text-slate-500 dark:text-slate-400'
                }`}
              />
            </div>
          )}
        </div>
      </div>

      {/* Subtle top-edge progress bar while refreshing */}
      {refreshing && (
        <div className="pointer-events-none fixed left-0 right-0 top-[52px] md:top-14 z-30 h-[2px] overflow-hidden bg-slate-200/60 dark:bg-slate-800/60">
          <div className="h-full w-1/3 bg-accent ptr-indeterminate-bar" />
        </div>
      )}

      {/* Smooth vertical pull shift on content */}
      <div
        style={{
          transform: pullDistance > 0 ? `translate3d(0, ${Math.min(48, Math.round(pullDistance * 0.55))}px, 0)` : undefined,
        }}
        className={
          pullingRef.current && !refreshing
            ? 'transition-none'
            : 'transition-transform duration-250 ease-out'
        }
      >
        {children}
      </div>
    </div>
  );
};
