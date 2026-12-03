'use client';

import { useEffect } from 'react';

const SESSION_WARMED_KEY = 'pm_evidya_session_warmed_v1';

/**
 * Non-blocking post-login lightweight warmer.
 * Only primes core Neon DB socket + summary financial Data Cache (`/api/warmup?phase=db`)
 * after initial paint so navigation and DB pooling are never contended by multi-route storms.
 */
export default function SessionWarmer({ role }: { role: string }) {
  useEffect(() => {
    if (!role || role === 'VISITOR' || typeof window === 'undefined') return;
    if (sessionStorage.getItem(SESSION_WARMED_KEY) === '1') return;

    sessionStorage.setItem(SESSION_WARMED_KEY, '1');
    let cancelled = false;

    const timer = setTimeout(() => {
      if (cancelled) return;
      fetch('/api/warmup?phase=db', { cache: 'no-store' }).catch(() => null);
    }, 1000);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [role]);

  return null;
}

