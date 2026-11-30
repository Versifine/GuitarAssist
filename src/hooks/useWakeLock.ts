import { useCallback, useEffect, useRef, useState } from 'react';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: string, listener: () => void) => void;
}

export function useWakeLock() {
  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  const [active, setActive] = useState(false);
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);
  const desiredRef = useRef(false);

  const request = useCallback(async () => {
    if (!supported) return false;
    desiredRef.current = true;
    try {
      const nav = navigator as unknown as {
        wakeLock: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
      };
      const sentinel = await nav.wakeLock.request('screen');
      sentinelRef.current = sentinel;
      setActive(true);
      sentinel.addEventListener?.('release', () => {
        setActive(false);
      });
      return true;
    } catch {
      setActive(false);
      return false;
    }
  }, [supported]);

  const release = useCallback(async () => {
    desiredRef.current = false;
    if (sentinelRef.current) {
      try {
        await sentinelRef.current.release();
      } catch {
        // ignore
      }
      sentinelRef.current = null;
    }
    setActive(false);
  }, []);

  const toggle = useCallback(() => {
    if (active) {
      void release();
    } else {
      void request();
    }
  }, [active, release, request]);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'visible' && desiredRef.current && !sentinelRef.current) {
        void request();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      void release();
    };
  }, [request, release]);

  return { supported, active, request, release, toggle };
}
