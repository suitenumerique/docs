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
  capturePageview?: boolean;
}

/**
 * Autocapture only records the clicks on the elements marked with this
 * attribute, e.g. `data-analytics="share-button"`, or inside them.
 */
export const ANALYTICS_ATTRIBUTE = 'data-analytics';

// The first page of a visit, then each change of path
const toCapturePageview = (capturePageview = true) =>
  capturePageview ? 'history_change' : false;

const initPostHog = ({ key, host, capturePageview }: PostHogConf) => {
  if (posthog.__loaded) {
    return;
  }

  posthog.init(key, {
    api_host: host,
    // No paid person profile for the anonymous readers of public docs
    person_profiles: 'identified_only',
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
    capture_pageview: toCapturePageview(capturePageview),
    capture_pageleave: false,
    /**
     * Every event is billed: only what we chose is captured, whatever the
     * settings of the PostHog project enable.
     */
    autocapture: {
      dom_event_allowlist: ['click'],
      css_selector_allowlist: [`[${ANALYTICS_ATTRIBUTE}]`],
    },
    rageclick: false,
    capture_heatmaps: false,
    capture_dead_clicks: false,
    capture_exceptions: false,
    capture_performance: false,
    disable_session_recording: true,
    disable_surveys: true,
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
      posthog.isFeatureEnabled(flagName, { send_event: false }) === false
    );
  }

  public reset(): void {
    posthog.reset();
  }

  public setCapturePageview(capturePageview?: boolean): void {
    posthog.set_config({
      capture_pageview: toCapturePageview(capturePageview),
    });
  }
}

export function PostHogProvider({ children }: PropsWithChildren) {
  const isOffline = useIsOffline((state) => state.isOffline);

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
