import { VariantType } from '@gouvfr-lasuite/ui-components';
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppWrapper } from '@/tests/utils';

import { DocsBlockNoteEditor } from '../../types';
import { useSaveShortcut } from '../useSaveShortcut';

const { mockToast, mockAnnounce } = vi.hoisted(() => ({
  mockToast: vi.fn(),
  mockAnnounce: vi.fn(),
}));

vi.mock('@gouvfr-lasuite/ui-components', async () => {
  const actual = await vi.importActual<
    typeof import('@gouvfr-lasuite/ui-components')
  >('@gouvfr-lasuite/ui-components');
  return {
    ...actual,
    useToastProvider: () => ({ toast: mockToast }),
  };
});

vi.mock('@react-aria/live-announcer', () => ({
  announce: mockAnnounce,
}));

const mockEditor = {} as DocsBlockNoteEditor;

const dispatchSaveKeydown = (
  options: Partial<KeyboardEventInit> = { ctrlKey: true },
) => {
  const event = new KeyboardEvent('keydown', {
    key: 's',
    cancelable: true,
    ...options,
  });
  document.dispatchEvent(event);
  return event;
};

describe('useSaveShortcut', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('prevents default and shows toast and announcement on first Ctrl+S', () => {
    renderHook(() => useSaveShortcut(mockEditor), { wrapper: AppWrapper });

    const event = dispatchSaveKeydown({ ctrlKey: true });

    expect(event.defaultPrevented).toBe(true);
    expect(mockToast).toHaveBeenCalledTimes(1);
    expect(mockToast).toHaveBeenCalledWith(
      'Docs saves your work automatically',
      VariantType.INFO,
    );
    expect(mockAnnounce).toHaveBeenCalledWith(
      'Docs saves your work automatically',
      'polite',
    );
  });

  it('prevents default on Cmd+S (metaKey)', () => {
    renderHook(() => useSaveShortcut(mockEditor), { wrapper: AppWrapper });

    const event = dispatchSaveKeydown({ metaKey: true });

    expect(event.defaultPrevented).toBe(true);
    expect(mockToast).toHaveBeenCalledTimes(1);
  });

  it('allows browser save dialog on second press within 2 seconds', () => {
    renderHook(() => useSaveShortcut(mockEditor), { wrapper: AppWrapper });

    const firstEvent = dispatchSaveKeydown({ ctrlKey: true });
    expect(firstEvent.defaultPrevented).toBe(true);
    expect(mockToast).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1500);
    const secondEvent = dispatchSaveKeydown({ ctrlKey: true });
    expect(secondEvent.defaultPrevented).toBe(false);
    expect(mockToast).toHaveBeenCalledTimes(1);
    expect(mockAnnounce).toHaveBeenCalledTimes(1);
  });

  it('intercepts again after the 2 second window expires', () => {
    renderHook(() => useSaveShortcut(mockEditor), { wrapper: AppWrapper });

    dispatchSaveKeydown({ ctrlKey: true });
    vi.advanceTimersByTime(2001);

    const secondEvent = dispatchSaveKeydown({ ctrlKey: true });
    expect(secondEvent.defaultPrevented).toBe(true);
    expect(mockToast).toHaveBeenCalledTimes(2);
    expect(mockAnnounce).toHaveBeenCalledTimes(2);
  });

  it('prevents default on key repeat without triggering browser save', () => {
    renderHook(() => useSaveShortcut(mockEditor), { wrapper: AppWrapper });

    dispatchSaveKeydown({ ctrlKey: true });
    const repeatEvent = dispatchSaveKeydown({ ctrlKey: true, repeat: true });

    expect(repeatEvent.defaultPrevented).toBe(true);
    expect(mockToast).toHaveBeenCalledTimes(1);
  });

  it('ignores unrelated shortcuts or when editor is undefined', () => {
    renderHook(() => useSaveShortcut(undefined), { wrapper: AppWrapper });
    expect(dispatchSaveKeydown({ ctrlKey: true }).defaultPrevented).toBe(false);

    renderHook(() => useSaveShortcut(mockEditor), { wrapper: AppWrapper });
    expect(
      dispatchSaveKeydown({ ctrlKey: true, shiftKey: true }).defaultPrevented,
    ).toBe(false);
    expect(
      dispatchSaveKeydown({ ctrlKey: true, altKey: true }).defaultPrevented,
    ).toBe(false);
    expect(dispatchSaveKeydown({}).defaultPrevented).toBe(false);
    expect(mockToast).not.toHaveBeenCalled();
  });
});
