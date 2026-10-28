/**
 * Cookie-probe hook.
 *
 * Runs the two-step cookie probe once on mount and exposes the outcome.
 * `checking` is `true` while the probe is in flight; `ok` is `true` when the
 * browser kept the partitioned probe cookie (usable in-iframe session), false
 * when it did not (new-tab hand-off required), and `null` before the first
 * probe completes.
 */

import { useEffect, useState } from 'react';

import { runCookieProbe } from '../api/cookieProbe';

export interface UseCookieProbeResult {
  checking: boolean;
  ok: boolean | null;
}

export const useCookieProbe = (enabled = true): UseCookieProbeResult => {
  const [checking, setChecking] = useState(enabled);
  const [ok, setOk] = useState<boolean | null>(null);

  useEffect(() => {
    if (!enabled) {
      setChecking(false);
      return;
    }

    let cancelled = false;
    setChecking(true);
    void runCookieProbe().then((result) => {
      if (cancelled) {
        return;
      }
      setOk(result);
      setChecking(false);
    });

    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return { checking, ok };
};
