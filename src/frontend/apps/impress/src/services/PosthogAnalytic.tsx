import { Router } from 'next/router';
import posthog from 'posthog-js';
import { PostHogProvider as PHProvider } from 'posthog-js/react';
import { JSX, PropsWithChildren, ReactNode, useEffect } from 'react';

import { useIsOffline } from '@/features/service-worker/hooks/useOffline';
import { AbstractAnalytic, AnalyticEvent, Analytics } from '@/libs/';

/**
 * PostHog does not call back when the flags cannot be fetched (blocked,
 * offline) and none were stored: past this delay, the flags it does not
 * know fall back to enabled.
 */
export const FLAGS_LOADING_TIMEOUT_MS = 3000;

export interface PostHogConf {
  key: string;
  host: string;
}

const initPostHog = ({ key, host }: PostHogConf) => {
  if (posthog.__loaded) {
    return;
  }

  posthog.init(key, {
    api_host: host,
    person_profiles: 'always',
    loaded: (posthogInstance) => {
      if (process.env.NODE_ENV === 'development') {
        posthogInstance.debug();
      }

      if (process.env.NEXT_PUBLIC_APP_VERSION) {
        posthogInstance.register({
          app_version: process.env.NEXT_PUBLIC_APP_VERSION,
        });
      }
    },
    capture_pageview: false,
    capture_pageleave: true,
    capture_performance: { web_vitals: false },
  });
};

const areFlagsLoaded = () =>
  posthog.flagsEndpointWasHit || posthog.featureFlags.getFlags().length > 0;

export class PostHogAnalytic extends AbstractAnalytic {
  private flagsLoadingTimedOut: boolean;

  public constructor(conf: PostHogConf) {
    // Before super(): the registration replays the identify of the user
    initPostHog(conf);
    super();

    this.flagsLoadingTimedOut = false;

    // Called when the flags are loaded, and reloaded after an identify
    posthog.onFeatureFlags(() => Analytics.notifyChange());

    setTimeout(() => {
      this.flagsLoadingTimedOut = true;
      if (!areFlagsLoaded()) {
        Analytics.notifyChange();
      }
    }, FLAGS_LOADING_TIMEOUT_MS);
  }

  public Provider(children?: ReactNode): JSX.Element {
    return <PostHogProvider>{children}</PostHogProvider>;
  }

  public trackEvent(evt: AnalyticEvent): void {
    if (evt.eventName === 'user') {
      posthog.identify(evt.id, { email: evt.email });
    }
  }

  /**
   * A flag is off until the flags are loaded, rather than showing a feature
   * that would disappear. A flag PostHog does not know is on.
   */
  public isFeatureFlagActivated(flagName: string): boolean {
    if (!areFlagsLoaded() && !this.flagsLoadingTimedOut) {
      return false;
    }

    return !(
      posthog.featureFlags.getFlags().includes(flagName) &&
      posthog.isFeatureEnabled(flagName) === false
    );
  }

  public reset(): void {
    posthog.reset();
  }
}

export function PostHogProvider({ children }: PropsWithChildren) {
  const isOffline = useIsOffline((state) => state.isOffline);

  useEffect(() => {
    const handleRouteChange = () => posthog.capture('$pageview');

    Router.events.on('routeChangeComplete', handleRouteChange);

    return () => {
      Router.events.off('routeChangeComplete', handleRouteChange);
    };
  }, []);

  // Disable PostHog when offline to prevent retry requests
  useEffect(() => {
    if (isOffline) {
      posthog.opt_out_capturing();
    } else {
      posthog.opt_in_capturing({ captureEventName: false });
    }
  }, [isOffline]);

  return <PHProvider client={posthog}>{children}</PHProvider>;
}
