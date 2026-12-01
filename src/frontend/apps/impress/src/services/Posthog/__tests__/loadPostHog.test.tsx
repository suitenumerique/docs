import { beforeEach, describe, expect, test, vi } from 'vitest';

const posthog = vi.hoisted(() => ({
  constructorMock: vi.fn(),
  setCapturePageviewMock: vi.fn(),
}));

vi.mock('../PosthogAnalytic', () => ({
  PostHogAnalytic: class {
    constructor(conf: unknown) {
      posthog.constructorMock(conf);
    }

    setCapturePageview(capturePageview?: boolean) {
      posthog.setCapturePageviewMock(capturePageview);
    }
  },
}));

const conf = { key: 'key', host: 'https://posthog.test' };

// The loader keeps its state in the module: a fresh one per test
const loadModule = () => import('../loadPostHog');

describe('loadPostHog', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  test('registers PostHog with the latest pageview setting', async () => {
    const { loadPostHog, setPostHogCapturePageview } = await loadModule();

    setPostHogCapturePageview(false);
    await loadPostHog(conf, new AbortController().signal);

    expect(posthog.constructorMock).toHaveBeenCalledWith({
      ...conf,
      capturePageview: false,
    });
  });

  test('does not register PostHog once aborted', async () => {
    const { loadPostHog } = await loadModule();
    const controller = new AbortController();

    const loading = loadPostHog(conf, controller.signal);
    controller.abort();
    await loading;

    expect(posthog.constructorMock).not.toHaveBeenCalled();
  });

  test('applies a pageview setting refreshed after the load', async () => {
    const { loadPostHog, setPostHogCapturePageview } = await loadModule();

    await loadPostHog(conf, new AbortController().signal);
    setPostHogCapturePageview(false);

    expect(posthog.setCapturePageviewMock).toHaveBeenCalledWith(false);
  });
});
