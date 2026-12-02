import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SAVE_CONFIRM_WINDOW_MS, useSaveShortcut } from '../useSaveShortcut';

const { mockToast, mockAnnounce } = vi.hoisted(() => ({
  mockToast: vi.fn(),
  mockAnnounce: vi.fn(),
}));

vi.mock('@gouvfr-lasuite/ui-components', async () => {
  const actual = await vi.importActual<any>('@gouvfr-lasuite/ui-components');
  return {
    ...actual,
    useToastProvider: () => ({ toast: mockToast }),
  };
});

vi.mock('@react-aria/live-announcer', () => ({
  announce: mockAnnounce,
}));

const pressSave = (init: KeyboardEventInit = { ctrlKey: true }) => {
  const event = new KeyboardEvent('keydown', {
    key: 's',
    cancelable: true,
    bubbles: true,
    ...init,
  });
  document.dispatchEvent(event);
  return event;
};

describe('useSaveShortcut', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('intercepts the first Ctrl+S and explains that Docs saves automatically', () => {
    renderHook(() => useSaveShortcut());

    const event = pressSave();

    expect(event.defaultPrevented).toBe(true);
    expect(mockToast).toHaveBeenCalledTimes(1);
    expect(mockToast.mock.calls[0][0]).toBe(
      'Docs saves your work automatically',
    );
    expect(mockAnnounce).toHaveBeenCalledWith(
      'Docs saves your work automatically',
      'polite',
    );
  });

  it('also handles Cmd+S on macOS', () => {
    renderHook(() => useSaveShortcut());

    const event = pressSave({ metaKey: true });

    expect(event.defaultPrevented).toBe(true);
    expect(mockToast).toHaveBeenCalledTimes(1);
  });

  it('lets a second press within the window fall through to the browser', () => {
    renderHook(() => useSaveShortcut());

    pressSave();
    act(() => {
      vi.advanceTimersByTime(SAVE_CONFIRM_WINDOW_MS - 500);
    });
    const event = pressSave();

    expect(event.defaultPrevented).toBe(false);
    expect(mockToast).toHaveBeenCalledTimes(1);
  });

  it('intercepts again once the confirmation window has passed', () => {
    renderHook(() => useSaveShortcut());

    pressSave();
    act(() => {
      vi.advanceTimersByTime(SAVE_CONFIRM_WINDOW_MS + 1);
    });
    const event = pressSave();

    expect(event.defaultPrevented).toBe(true);
    expect(mockToast).toHaveBeenCalledTimes(2);
  });

  it('starts over after a fall-through, so the next press is intercepted', () => {
    renderHook(() => useSaveShortcut());

    pressSave();
    pressSave();
    const event = pressSave();

    expect(event.defaultPrevented).toBe(true);
    expect(mockToast).toHaveBeenCalledTimes(2);
  });

  it('blocks held-key repeats inside the window and still lets a later second press through', () => {
    renderHook(() => useSaveShortcut());

    pressSave();
    const repeat = pressSave({ ctrlKey: true, repeat: true });
    expect(repeat.defaultPrevented).toBe(true);
    expect(mockToast).toHaveBeenCalledTimes(1);

    const second = pressSave();
    expect(second.defaultPrevented).toBe(false);
  });

  it('never lets a held key repeat reach the browser', () => {
    renderHook(() => useSaveShortcut());

    pressSave();
    act(() => {
      vi.advanceTimersByTime(SAVE_CONFIRM_WINDOW_MS + 1);
    });
    const event = pressSave({ ctrlKey: true, repeat: true });

    expect(event.defaultPrevented).toBe(true);
    expect(mockToast).toHaveBeenCalledTimes(1);
  });

  it('ignores other shortcuts', () => {
    renderHook(() => useSaveShortcut());

    expect(pressSave({ ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(
      false,
    );
    expect(pressSave({ ctrlKey: true, altKey: true }).defaultPrevented).toBe(
      false,
    );
    expect(pressSave({ key: 's' }).defaultPrevented).toBe(false);
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('removes its listener on unmount', () => {
    const { unmount } = renderHook(() => useSaveShortcut());

    unmount();
    const event = pressSave();

    expect(event.defaultPrevented).toBe(false);
    expect(mockToast).not.toHaveBeenCalled();
  });
});
