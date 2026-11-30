import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import fetchMock from 'fetch-mock';
import { Fragment } from 'react';
import { beforeEach, describe, expect, vi } from 'vitest';

import { AbstractAnalytic, Analytics } from '@/libs';
import { AppWrapper } from '@/tests/utils';

import { useAuthQuery } from '../../api';
import { useAuth } from '../useAuth';

const trackEventMock = vi.fn();
class TestAnalytic extends AbstractAnalytic {
  public constructor() {
    super();
  }

  public Provider() {
    return <Fragment />;
  }

  public trackEvent(props: any) {
    trackEventMock(props);
  }

  public isFeatureFlagActivated(): boolean {
    return true;
  }
}

vi.mock('next/router', async () => ({
  ...(await vi.importActual('next/router')),
  useRouter: () => ({
    pathname: '/dashboard',
    replace: vi.fn(),
  }),
}));

const dummyUser = { id: '123', email: 'test@example.com' };
const userEvent = {
  eventName: 'user',
  id: dummyUser.id,
  email: dummyUser.email,
};

describe('useAuth hook - trackEvent effect', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Analytics.clearAnalytics();
    fetchMock.hardReset();
    fetchMock.mockGlobal();
    fetchMock.get('http://test.jest/api/v1.0/users/me/', {
      body: JSON.stringify(dummyUser),
    });
  });

  test('identifies the user once loaded', async () => {
    new TestAnalytic();

    renderHook(() => useAuth(), {
      wrapper: AppWrapper,
    });

    await waitFor(() => {
      expect(trackEventMock).toHaveBeenCalledWith(userEvent);
    });
  });

  test('identifies the user to an analytic registered afterwards', async () => {
    const { result } = renderHook(() => useAuth(), {
      wrapper: AppWrapper,
    });

    await waitFor(() => {
      expect(result.current.authenticated).toBe(true);
    });
    expect(trackEventMock).not.toHaveBeenCalled();

    act(() => {
      new TestAnalytic();
    });

    expect(trackEventMock).toHaveBeenCalledTimes(1);
    expect(trackEventMock).toHaveBeenCalledWith(userEvent);
  });

  test('identifies the user when it was fetched before useAuth mounts', async () => {
    new TestAnalytic();

    const AuthConsumer = () => {
      const { authenticated } = useAuth();
      return authenticated ? <span>authenticated</span> : null;
    };
    const Parent = () => {
      const { isFetched } = useAuthQuery();
      return isFetched ? <AuthConsumer /> : null;
    };

    render(<Parent />, { wrapper: AppWrapper });

    expect(await screen.findByText('authenticated')).toBeInTheDocument();
    expect(trackEventMock).toHaveBeenCalledTimes(1);
    expect(trackEventMock).toHaveBeenCalledWith(userEvent);
  });
});
