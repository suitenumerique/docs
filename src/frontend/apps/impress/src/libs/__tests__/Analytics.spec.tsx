import { act, render, renderHook, screen } from '@testing-library/react';
import React, { Fragment } from 'react';
import { afterEach, beforeEach, vi } from 'vitest';

import {
  ANALYTICS_LOADING_TIMEOUT_MS,
  AbstractAnalytic,
  Analytics,
  AnalyticsLoader,
  useAnalytics,
  useRegisterAnalytics,
} from '@/libs';
import { AppWrapper } from '@/tests/utils';

class TestAnalytic1 extends AbstractAnalytic {
  public constructor() {
    super();
  }

  public Provider() {
    return <Fragment />;
  }

  public trackEvent() {}

  public isFeatureFlagActivated(flagName: string): boolean {
    if (flagName === 'test-flag') {
      return false;
    }

    if (flagName === 'test-flag2') {
      return true;
    }

    return true;
  }
}

class TestAnalytic2 extends AbstractAnalytic {
  public constructor() {
    super();
  }

  public Provider() {
    return <Fragment />;
  }

  public trackEvent() {}

  public isFeatureFlagActivated(): boolean {
    return true;
  }
}

const TestComponent = ({ flag }: { flag: string }) => {
  const { isFeatureFlagActivated } = useAnalytics();

  return (
    <div>
      {isFeatureFlagActivated(flag) ? (
        <span>Feature is enabled</span>
      ) : (
        <span>Feature is not enabled</span>
      )}
    </div>
  );
};

describe('Analytics feature flag', () => {
  beforeEach(() => {
    Analytics.clearAnalytics();
  });

  test('renders feature when feature flag is not existing', async () => {
    new TestAnalytic1();
    new TestAnalytic2();

    render(<TestComponent flag="unexisting-flag" />, {
      wrapper: AppWrapper,
    });
    expect(await screen.findByText('Feature is enabled')).toBeInTheDocument();
  });

  test('renders feature when feature flag is not enabled', async () => {
    new TestAnalytic1();
    new TestAnalytic2();

    render(<TestComponent flag="test-flag" />, {
      wrapper: AppWrapper,
    });
    expect(screen.getByText('Feature is not enabled')).toBeInTheDocument();
  });

  test('renders feature when feature flag is enabled', async () => {
    new TestAnalytic1();
    new TestAnalytic2();

    render(<TestComponent flag="test-flag2" />, {
      wrapper: AppWrapper,
    });
    expect(screen.getByText('Feature is enabled')).toBeInTheDocument();
  });
});

// Not class fields: the registration replays the user during super()
const trackEventMock = vi.fn();
const resetMock = vi.fn();

class FlagAnalytic extends AbstractAnalytic {
  public flags: Record<string, boolean> = {};

  public constructor() {
    super();
  }

  public Provider() {
    return <Fragment />;
  }

  public trackEvent(evt: unknown) {
    trackEventMock(evt);
  }

  public isFeatureFlagActivated(flagName: string): boolean {
    return this.flags[flagName] ?? true;
  }

  public reset() {
    resetMock();
  }
}

const userEvent = {
  eventName: 'user',
  id: '123',
  email: 'test@example.com',
} as const;

describe('Analytics identify', () => {
  beforeEach(() => {
    Analytics.clearAnalytics();
    vi.clearAllMocks();
  });

  test('replays the user tracked before an analytic is registered', () => {
    Analytics.trackEvent(userEvent);

    new FlagAnalytic();

    expect(trackEventMock).toHaveBeenCalledWith(userEvent);
  });

  test('does not track the same user twice', () => {
    new FlagAnalytic();

    Analytics.trackEvent(userEvent);
    Analytics.trackEvent({ ...userEvent });
    expect(trackEventMock).toHaveBeenCalledTimes(1);

    Analytics.trackEvent({ ...userEvent, id: '456' });
    expect(trackEventMock).toHaveBeenCalledTimes(2);
  });

  test('forgets the user at reset', () => {
    new FlagAnalytic();
    Analytics.trackEvent(userEvent);
    trackEventMock.mockClear();

    Analytics.reset();
    expect(resetMock).toHaveBeenCalledTimes(1);

    new FlagAnalytic();
    expect(trackEventMock).not.toHaveBeenCalled();
  });
});

describe('Analytics feature flag reactivity', () => {
  beforeEach(() => {
    Analytics.clearAnalytics();
  });

  test('re-renders when an analytic is registered', () => {
    render(<TestComponent flag="test-flag" />, { wrapper: AppWrapper });
    expect(screen.getByText('Feature is enabled')).toBeInTheDocument();

    act(() => {
      new TestAnalytic1();
    });

    expect(screen.getByText('Feature is not enabled')).toBeInTheDocument();
  });

  test('re-renders when the flags change', () => {
    const analytic = new FlagAnalytic();
    analytic.flags['my-flag'] = false;

    render(<TestComponent flag="my-flag" />, { wrapper: AppWrapper });
    expect(screen.getByText('Feature is not enabled')).toBeInTheDocument();

    act(() => {
      analytic.flags['my-flag'] = true;
      Analytics.notifyChange();
    });

    expect(screen.getByText('Feature is enabled')).toBeInTheDocument();
  });
});

const flush = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });

const deferred = () => {
  let resolve = () => {};
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

type Props = Parameters<typeof useRegisterAnalytics>[0];

describe('useRegisterAnalytics', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('waits for the config', () => {
    const { result } = renderHook(() =>
      useRegisterAnalytics({ isConfLoaded: false }),
    );

    expect(result.current).toBe(false);
  });

  test('waits for the analytics before the app renders', async () => {
    const loading = deferred();
    const load = vi.fn<AnalyticsLoader>(() => loading.promise);
    const { result } = renderHook(() =>
      useRegisterAnalytics({ isConfLoaded: true, load }),
    );

    expect(result.current).toBe(false);

    loading.resolve();
    await flush();

    expect(result.current).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
  });

  test('loads the analytics a refreshed config brings', async () => {
    const load = vi.fn<AnalyticsLoader>(() => Promise.resolve());
    const { result, rerender } = renderHook<boolean, Props>(
      (props) => useRegisterAnalytics(props),
      { initialProps: { isConfLoaded: true } },
    );

    expect(result.current).toBe(true);

    rerender({ isConfLoaded: true, load });
    rerender({ isConfLoaded: true, load: vi.fn<AnalyticsLoader>() });
    await flush();

    expect(load).toHaveBeenCalledTimes(1);
  });

  test('renders the app and aborts when the analytics stall', async () => {
    let signal: AbortSignal | undefined;
    const load: AnalyticsLoader = (abortSignal) => {
      signal = abortSignal;
      return deferred().promise;
    };
    const { result } = renderHook(() =>
      useRegisterAnalytics({ isConfLoaded: true, load }),
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(ANALYTICS_LOADING_TIMEOUT_MS);
    });

    expect(result.current).toBe(true);
    expect(signal?.aborted).toBe(true);
  });

  test('renders the app when the analytics fail to load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() =>
      useRegisterAnalytics({
        isConfLoaded: true,
        load: () => Promise.reject(new Error('chunk')),
      }),
    );

    await flush();

    expect(result.current).toBe(true);
  });
});
