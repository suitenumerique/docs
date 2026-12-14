import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import fetchMock from 'fetch-mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AppWrapper } from '@/tests/utils';

const mockReplace = vi.fn();
vi.mock('next/router', () => ({
  useRouter: () => ({ replace: mockReplace }),
}));

const mockIsFramed = vi.fn();
vi.mock('../utils/frame', () => ({
  isFramed: () => mockIsFramed(),
}));

const mockUseCookieProbe = vi.fn();
vi.mock('../hooks/useCookieProbe', () => ({
  useCookieProbe: (...args: unknown[]) => mockUseCookieProbe(...args),
}));

// Importing after the mocks are declared.

import { EmbeddedEnter } from '../components/EmbeddedEnter';
import { EMBEDDED_ENTRY_PATH } from '../conf';

describe('<EmbeddedEnter />', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchMock.hardReset();
    fetchMock.mockGlobal();
    mockUseCookieProbe.mockReturnValue({ checking: false, ok: null });
  });

  describe('top-level, in the new tab', () => {
    beforeEach(() => {
      mockIsFramed.mockReturnValue(false);
    });

    it('asks for a session link when no code is provided', () => {
      render(<EmbeddedEnter />, { wrapper: AppWrapper });

      expect(
        screen.getByText('This page requires a session link'),
      ).toBeInTheDocument();
      expect(fetchMock.callHistory.calls().length).toBe(0);
      expect(mockUseCookieProbe).toHaveBeenLastCalledWith(false);
    });

    it('exchanges the code, then opens the document', async () => {
      fetchMock.post('*', { status: 200 });

      render(<EmbeddedEnter code="abc123" nextUrl="/docs/42/" />, {
        wrapper: AppWrapper,
      });

      await waitFor(() => {
        expect(mockReplace).toHaveBeenCalledWith('/docs/42/');
      });
    });

    it('says the link is no longer valid when the exchange fails', async () => {
      fetchMock.post('*', { status: 404 });

      render(<EmbeddedEnter code="unknown-code" />, { wrapper: AppWrapper });

      await waitFor(() => {
        expect(
          screen.getByText('This link is no longer valid'),
        ).toBeInTheDocument();
      });
      expect(mockReplace).not.toHaveBeenCalled();
    });
  });

  describe('framed, in the embedding application', () => {
    beforeEach(() => {
      mockIsFramed.mockReturnValue(true);
    });

    it('opens the document when the browser keeps the session cookie', async () => {
      mockUseCookieProbe.mockReturnValue({ checking: false, ok: true });

      render(<EmbeddedEnter code="abc123" nextUrl="/docs/42/" />, {
        wrapper: AppWrapper,
      });

      await waitFor(() => {
        expect(mockReplace).toHaveBeenCalledWith('/docs/42/');
      });
      expect(fetchMock.callHistory.calls().length).toBe(0);
      expect(mockUseCookieProbe).toHaveBeenLastCalledWith(true);
      expect(screen.queryByText(/session|available|valid/)).toBeNull();
    });

    it('opens the home page when the document is not named', async () => {
      mockUseCookieProbe.mockReturnValue({ checking: false, ok: true });

      render(<EmbeddedEnter />, { wrapper: AppWrapper });

      await waitFor(() => {
        expect(mockReplace).toHaveBeenCalledWith('/');
      });
    });

    it('says nothing before the probe has answered', () => {
      mockUseCookieProbe.mockReturnValue({ checking: false, ok: null });

      render(<EmbeddedEnter />, { wrapper: AppWrapper });

      expect(
        screen.queryByText('This page requires a session link'),
      ).toBeNull();
      expect(mockReplace).not.toHaveBeenCalled();
    });

    it('waits for the probe before offering anything', () => {
      mockUseCookieProbe.mockReturnValue({ checking: true, ok: false });

      render(<EmbeddedEnter code="abc123" />, { wrapper: AppWrapper });

      expect(
        screen.queryByText('Open Docs in a new tab to continue'),
      ).toBeNull();
      expect(mockReplace).not.toHaveBeenCalled();
    });

    it('opens the entry page in a new tab with the code and the target', () => {
      mockUseCookieProbe.mockReturnValue({ checking: false, ok: false });
      const open = vi.spyOn(window, 'open').mockImplementation(() => null);

      render(<EmbeddedEnter code="a&b=c" nextUrl="/docs/42/?x=1" />, {
        wrapper: AppWrapper,
      });
      fireEvent.click(
        screen.getByRole('button', { name: 'Open in a new tab' }),
      );

      expect(open).toHaveBeenCalledWith(
        `${EMBEDDED_ENTRY_PATH}#code=a%26b%3Dc&next=%2Fdocs%2F42%2F%3Fx%3D1`,
        '_blank',
        'noopener,noreferrer',
      );
      open.mockRestore();
    });

    it('offers a new tab, or explains the activity, or explains the activity is not available, when the cookie is dropped', () => {
      mockUseCookieProbe.mockReturnValue({ checking: false, ok: false });

      const { unmount } = render(
        <EmbeddedEnter code="abc123" nextUrl="/docs/42/" />,
        { wrapper: AppWrapper },
      );

      expect(
        screen.getByText('Open Docs in a new tab to continue'),
      ).toBeInTheDocument();
      unmount();

      render(<EmbeddedEnter nextUrl="/docs/42/" />, { wrapper: AppWrapper });

      expect(
        screen.getByText('This document is not available'),
      ).toBeInTheDocument();
      expect(mockReplace).not.toHaveBeenCalled();
    });
  });
});
