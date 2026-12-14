import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  FRAME_RESIZE_SUBJECT,
  SHRINK_DELAY_MS,
  useFrameResize,
} from '../hooks/useFrameResize';

describe('useFrameResize', () => {
  let resize: () => void;
  let disconnect: ReturnType<typeof vi.fn>;
  let observe: ReturnType<typeof vi.fn>;
  let height: number;
  let element: HTMLElement;
  let postMessage: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    height = 500;
    disconnect = vi.fn();
    observe = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe = observe;
        disconnect = disconnect;
      },
    );
    element = document.createElement('div');
    element.getBoundingClientRect = () => ({ height }) as DOMRect;
    postMessage = vi
      .spyOn(window.parent, 'postMessage')
      .mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('posts the height of the element, then each greater height', () => {
    const { unmount } = renderHook(() =>
      useFrameResize({ current: element }, true),
    );

    expect(postMessage).toHaveBeenLastCalledWith(
      { subject: FRAME_RESIZE_SUBJECT, height: 500 },
      '*',
    );

    height = 1234.4;
    resize();
    expect(postMessage).toHaveBeenLastCalledWith(
      { subject: FRAME_RESIZE_SUBJECT, height: 1235 },
      '*',
    );

    expect(observe).toHaveBeenCalledWith(element);

    unmount();
    expect(disconnect).toHaveBeenCalled();
  });

  it('does not post the same height twice', () => {
    renderHook(() => useFrameResize({ current: element }, true));
    resize();
    resize();

    expect(postMessage).toHaveBeenCalledTimes(1);
  });

  it('waits before shrinking the frame, and cancels if it grows back', () => {
    vi.useFakeTimers();
    renderHook(() => useFrameResize({ current: element }, true));
    expect(postMessage).toHaveBeenCalledTimes(1);

    // A loading state between two documents: short, then tall again.
    height = 300;
    resize();
    vi.advanceTimersByTime(SHRINK_DELAY_MS - 100);
    height = 800;
    resize();
    vi.advanceTimersByTime(SHRINK_DELAY_MS);

    expect(postMessage).toHaveBeenCalledTimes(2);
    expect(postMessage).toHaveBeenLastCalledWith(
      { subject: FRAME_RESIZE_SUBJECT, height: 800 },
      '*',
    );

    // A shorter document: sent once it lasts, with the settled height.
    height = 300;
    resize();
    height = 250;
    resize();
    expect(postMessage).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(SHRINK_DELAY_MS);
    expect(postMessage).toHaveBeenLastCalledWith(
      { subject: FRAME_RESIZE_SUBJECT, height: 250 },
      '*',
    );
    vi.useRealTimers();
  });

  it('posts nothing when disabled', () => {
    renderHook(() => useFrameResize({ current: element }, false));

    expect(postMessage).not.toHaveBeenCalled();
  });

  it('does not post a smaller height that did not last', () => {
    vi.useFakeTimers();
    renderHook(() => useFrameResize({ current: element }, true));

    height = 300;
    resize();
    height = 500;
    vi.advanceTimersByTime(SHRINK_DELAY_MS);

    expect(postMessage).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('restarts the wait when a shrink follows a growth that cancelled one', () => {
    vi.useFakeTimers();
    renderHook(() => useFrameResize({ current: element }, true));

    height = 300;
    resize();
    vi.advanceTimersByTime(SHRINK_DELAY_MS - 100);
    height = 800;
    resize();
    height = 300;
    resize();
    vi.advanceTimersByTime(SHRINK_DELAY_MS);

    expect(postMessage).toHaveBeenLastCalledWith(
      { subject: FRAME_RESIZE_SUBJECT, height: 300 },
      '*',
    );
    vi.useRealTimers();
  });

  it('posts nothing once unmounted, even with a shrink pending', () => {
    vi.useFakeTimers();
    const { unmount } = renderHook(() =>
      useFrameResize({ current: element }, true),
    );

    height = 300;
    resize();
    unmount();
    vi.advanceTimersByTime(SHRINK_DELAY_MS);

    expect(postMessage).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('starts observing when it gets enabled', () => {
    const { rerender } = renderHook(
      ({ enabled }) => useFrameResize({ current: element }, enabled),
      { initialProps: { enabled: false } },
    );
    expect(postMessage).not.toHaveBeenCalled();

    rerender({ enabled: true });

    expect(postMessage).toHaveBeenCalledTimes(1);
  });

  it('posts nothing in a browser without ResizeObserver', () => {
    vi.stubGlobal('ResizeObserver', undefined);

    renderHook(() => useFrameResize({ current: element }, true));

    expect(postMessage).not.toHaveBeenCalled();
  });
});
