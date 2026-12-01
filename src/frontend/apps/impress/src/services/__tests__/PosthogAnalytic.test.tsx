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
    get flagsEndpointWasHit() {
      return posthogState.loaded;
    },
    featureFlags: {
      getFlags: () => Object.keys(posthogState.flags),
    },
    isFeatureEnabled: (flag: string) => posthogState.flags[flag],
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

  test('captures the pageview of the first page and of each path', () => {
    new PostHogAnalytic(conf);

    expect(posthogState.initMock).toHaveBeenCalledWith(
      'key',
      expect.objectContaining({ capture_pageview: 'history_change' }),
    );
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
