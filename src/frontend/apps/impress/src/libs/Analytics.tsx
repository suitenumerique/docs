import {
  JSX,
  PropsWithChildren,
  ReactNode,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

type AnalyticEventClick = {
  eventName: 'click';
};
type AnalyticEventUser = {
  eventName: 'user';
  id: string;
  email: string;
};
type AnalyticEventDoc = {
  eventName: 'doc';
  isPublic: boolean;
  authenticated: boolean;
};

export type AnalyticEvent =
  AnalyticEventClick | AnalyticEventUser | AnalyticEventDoc;

export abstract class AbstractAnalytic {
  /**
   * The registration replays the `user` event of the current user, so
   * `trackEvent` can be called during `super()`, before the rest of the
   * constructor of the subclass runs.
   */
  public constructor() {
    Analytics.registerAnalytic(this);
  }

  public abstract Provider(children: ReactNode): JSX.Element;

  public abstract trackEvent(evt: AnalyticEvent): void;

  public abstract isFeatureFlagActivated(flagName: string): boolean;

  /**
   * Forget the identified user, e.g. at logout.
   */
  public reset(): void {}
}

export class Analytics {
  private static analytics: AbstractAnalytic[] = [];
  private static userEvent?: AnalyticEventUser;
  private static listeners = new Set<() => void>();
  private static version = 0;

  public static clearAnalytics(): void {
    Analytics.analytics = [];
    Analytics.userEvent = undefined;
    Analytics.notifyChange();
  }

  public static registerAnalytic(analytic: AbstractAnalytic): void {
    Analytics.analytics.push(analytic);

    // The user is often known before an analytic is registered
    if (Analytics.userEvent) {
      analytic.trackEvent(Analytics.userEvent);
    }

    Analytics.notifyChange();
  }

  /**
   * The `user` event identifies who is using the app: it is kept to be
   * replayed to the analytics registered later, and not sent again while
   * the user is unchanged.
   */
  public static trackEvent(evt: AnalyticEvent): void {
    if (evt.eventName === 'user') {
      if (
        Analytics.userEvent?.id === evt.id &&
        Analytics.userEvent?.email === evt.email
      ) {
        return;
      }

      Analytics.userEvent = evt;
    }

    Analytics.analytics.forEach((analytic) => analytic.trackEvent(evt));
  }

  public static reset(): void {
    Analytics.userEvent = undefined;
    Analytics.analytics.forEach((analytic) => analytic.reset());
    Analytics.notifyChange();
  }

  public static providers(children: ReactNode) {
    return Analytics.analytics.reduceRight(
      (acc, analytic) => analytic.Provider(acc),
      children,
    );
  }

  /**
   * Check if a feature flag is activated
   *
   * A feature flag is considered active only if ALL analytics agree it is.
   * This ensures that if one analytic explicitly disables a flag,
   * it takes precedence over analytics that do not manage flags.
   * If no analytics are registered, default to true so features are not hidden
   * when analytics are not configured.
   */
  public static isFeatureFlagActivated(flagName: string): boolean {
    if (!Analytics.analytics.length) {
      return true;
    }

    return Analytics.analytics.every((analytic) =>
      analytic.isFeatureFlagActivated(flagName),
    );
  }

  /**
   * To call when the answer of `isFeatureFlagActivated` may have changed
   * (e.g. the feature flags are loaded), so that `useAnalytics` re-renders.
   */
  public static notifyChange(): void {
    Analytics.version++;
    Analytics.listeners.forEach((listener) => listener());
  }

  public static subscribe(listener: () => void): () => void {
    Analytics.listeners.add(listener);
    return () => {
      Analytics.listeners.delete(listener);
    };
  }

  public static getVersion(): number {
    return Analytics.version;
  }
}

const AnalyticsProvider = ({ children }: PropsWithChildren) => {
  return Analytics.providers(children);
};

const isFeatureFlagActivated = (flagName: string) =>
  Analytics.isFeatureFlagActivated(flagName);

const trackEvent = (evt: AnalyticEvent) => Analytics.trackEvent(evt);

const subscribe = (listener: () => void) => Analytics.subscribe(listener);
const getVersion = () => Analytics.getVersion();

export const useAnalytics = () => {
  // Re-render when an analytic is registered or its feature flags change
  useSyncExternalStore(subscribe, getVersion, getVersion);

  return {
    AnalyticsProvider,
    isFeatureFlagActivated,
    trackEvent,
  };
};

/**
 * Past this delay the app renders without the analytics, so a stalled
 * download cannot hide the app.
 */
export const ANALYTICS_LOADING_TIMEOUT_MS = 3000;

/**
 * Loads and registers an analytic. Once the signal is aborted, the app has
 * rendered without it: registering it then would remount the app under its
 * provider.
 */
export type AnalyticsLoader = (signal: AbortSignal) => Promise<void>;

interface RegisterAnalyticsProps {
  isConfLoaded: boolean;
  /** Undefined while there is nothing to load */
  load?: AnalyticsLoader;
}

/**
 * The app waits for its analytics: they must identify the user and evaluate
 * the feature flags from the first page.
 *
 * @returns true once the app can render
 */
export const useRegisterAnalytics = ({
  isConfLoaded,
  load,
}: RegisterAnalyticsProps) => {
  const [isAnalyticsReady, setIsAnalyticsReady] = useState(false);
  const isLoading = useRef(false);

  useEffect(() => {
    if (!isConfLoaded || isLoading.current) {
      return;
    }

    // Not latched: a refreshed config can still bring an analytic
    if (!load) {
      setIsAnalyticsReady(true);
      return;
    }

    isLoading.current = true;

    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      setIsAnalyticsReady(true);
    }, ANALYTICS_LOADING_TIMEOUT_MS);

    void load(controller.signal)
      .catch((error) => {
        console.error('Failed to load the analytics', error);
      })
      .finally(() => {
        clearTimeout(timeout);
        setIsAnalyticsReady(true);
      });
  }, [isConfLoaded, load]);

  return isAnalyticsReady;
};
