import posthog from 'posthog-js';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { Analytics } from '@/libs';

import { FLAGS_LOADING_TIMEOUT_MS, PostHogAnalytic } from '../PosthogAnalytic';

const posthogState = vi.hoisted(() => {
  const flags: Record<string, boolean> = {};
  const flagsCallbacks: (() => void)[] = [];

  return {
    flags,
    loaded: false,
    flagsCallbacks,
    initMock: vi.fn(),
    identifyMock: vi.fn(),
    resetMock: vi.fn(),
    isFeatureEnabledMock: vi.fn(),
    setConfigMock: vi.fn(),
  };
});

vi.mock('posthog-js', () => {
  const mock = {
    __loaded: false,
    init: (...args: unknown[]) => {
      mock.__loaded = true;
      posthogState.initMock(...args);
    },
    identify: posthogState.identifyMock,
    reset: posthogState.resetMock,
    set_config: posthogState.setConfigMock,
    get flagsEndpointWasHit() {
      return posthogState.loaded;
    },
    featureFlags: {
      getFlags: () => Object.keys(posthogState.flags),
    },
    isFeatureEnabled: (flag: string, options?: unknown) => {
      posthogState.isFeatureEnabledMock(flag, options);
      return posthogState.flags[flag];
    },
    onFeatureFlags: (callback: () => void) => {
      posthogState.flagsCallbacks.push(callback);
      return () => {};
    },
  };

  return { default: mock };
});

const conf = { key: 'key', host: 'https://posthog.test' };

const loadFlags = (flags: Record<string, boolean>) => {
  posthogState.flags = flags;
  posthogState.loaded = true;
  posthogState.flagsCallbacks.forEach((callback) => callback());
};

describe('PostHogAnalytic', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    Analytics.clearAnalytics();
    posthog.__loaded = false;
    posthogState.flags = {};
    posthogState.loaded = false;
    posthogState.flagsCallbacks = [];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('initialises posthog before identifying the user tracked earlier', () => {
    Analytics.trackEvent({
      eventName: 'user',
      id: '123',
      email: 'test@example.com',
    });

    new PostHogAnalytic(conf);

    const { initMock, identifyMock } = posthogState;
    expect(initMock).toHaveBeenCalledTimes(1);
    expect(identifyMock).toHaveBeenCalledWith('123', {
      email: 'test@example.com',
    });
    expect(initMock.mock.invocationCallOrder[0]).toBeLessThan(
      identifyMock.mock.invocationCallOrder[0],
    );
  });

  test('captures the pageviews and only the clicks on marked elements', () => {
    new PostHogAnalytic(conf);

    expect(posthogState.initMock).toHaveBeenCalledWith(
      'key',
      expect.objectContaining({
        person_profiles: 'identified_only',
        capture_pageview: 'history_change',
        capture_pageleave: false,
        autocapture: {
          dom_event_allowlist: ['click'],
          css_selector_allowlist: ['[data-analytics]'],
        },
        rageclick: false,
        capture_heatmaps: false,
        capture_dead_clicks: false,
        disable_session_recording: true,
        disable_surveys: true,
      }),
    );
  });

  test('does not capture the pageviews when the instance turns them off', () => {
    new PostHogAnalytic({ ...conf, capturePageview: false });

    expect(posthogState.initMock).toHaveBeenCalledWith(
      'key',
      expect.objectContaining({ capture_pageview: false }),
    );
  });

  test('switches the pageviews when the setting changes', () => {
    const analytic = new PostHogAnalytic(conf);

    analytic.setCapturePageview(false);
    expect(posthogState.setConfigMock).toHaveBeenLastCalledWith({
      capture_pageview: false,
    });

    analytic.setCapturePageview(true);
    expect(posthogState.setConfigMock).toHaveBeenLastCalledWith({
      capture_pageview: 'history_change',
    });
  });

  test('reads a flag without sending a $feature_flag_called event', () => {
    const analytic = new PostHogAnalytic(conf);
    loadFlags({ my_flag: false });

    expect(analytic.isFeatureFlagActivated('my_flag')).toBe(false);
    expect(posthogState.isFeatureEnabledMock).toHaveBeenCalledWith('my_flag', {
      send_event: false,
    });
  });

  test('keeps the flags off until they are loaded, and notifies', () => {
    const notifySpy = vi.spyOn(Analytics, 'notifyChange');
    new PostHogAnalytic(conf);
    notifySpy.mockClear();

    expect(Analytics.isFeatureFlagActivated('on-flag')).toBe(false);
    expect(Analytics.isFeatureFlagActivated('unknown-flag')).toBe(false);

    loadFlags({ 'on-flag': true, 'off-flag': false });

    expect(notifySpy).toHaveBeenCalled();
    expect(Analytics.isFeatureFlagActivated('on-flag')).toBe(true);
    expect(Analytics.isFeatureFlagActivated('off-flag')).toBe(false);
    expect(Analytics.isFeatureFlagActivated('unknown-flag')).toBe(true);
  });

  test('enables the unknown flags when the flags cannot be loaded', () => {
    const notifySpy = vi.spyOn(Analytics, 'notifyChange');
    new PostHogAnalytic(conf);
    notifySpy.mockClear();

    vi.advanceTimersByTime(FLAGS_LOADING_TIMEOUT_MS);

    expect(notifySpy).toHaveBeenCalledTimes(1);
    expect(Analytics.isFeatureFlagActivated('unknown-flag')).toBe(true);
  });

  test('resets posthog', () => {
    new PostHogAnalytic(conf);

    Analytics.reset();

    expect(posthogState.resetMock).toHaveBeenCalledTimes(1);
  });
});
