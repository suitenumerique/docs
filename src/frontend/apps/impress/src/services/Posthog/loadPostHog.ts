import type { PostHogAnalytic, PostHogConf } from './PosthogAnalytic';

/**
 * PostHog is loaded in its own chunk, out of the bundle of the instances
 * that do not configure it: import this file, not `PosthogAnalytic`.
 */
let posthogAnalytic: PostHogAnalytic | undefined;
let capturePageview: PostHogConf['capturePageview'];

export const loadPostHog = async (
  conf: Pick<PostHogConf, 'key' | 'host'>,
  signal: AbortSignal,
) => {
  const { PostHogAnalytic } = await import('./PosthogAnalytic');

  if (signal.aborted) {
    return;
  }

  posthogAnalytic = new PostHogAnalytic({ ...conf, capturePageview });
};

/**
 * The config served from the cache can be refreshed before or after PostHog
 * is loaded.
 */
export const setPostHogCapturePageview = (
  value: PostHogConf['capturePageview'],
) => {
  capturePageview = value;
  posthogAnalytic?.setCapturePageview(value);
};
