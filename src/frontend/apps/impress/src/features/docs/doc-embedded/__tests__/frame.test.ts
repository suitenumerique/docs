import { afterEach, describe, expect, it, vi } from 'vitest';

import { isFramed } from '../utils/frame';

describe('isFramed', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns false when window.self === window.top (top-level page)', () => {
    expect(isFramed()).toBe(false);
  });

  it('returns true when window.top differs from window.self (embedded in an iframe)', () => {
    const originalTop = window.top;
    Object.defineProperty(window, 'top', {
      value: {},
      configurable: true,
    });

    expect(isFramed()).toBe(true);

    Object.defineProperty(window, 'top', {
      value: originalTop,
      configurable: true,
    });
  });

  it('returns true (fails toward the probe path) when accessing window.top throws', () => {
    const originalTop = window.top;
    Object.defineProperty(window, 'top', {
      get() {
        throw new Error('cross-origin access blocked');
      },
      configurable: true,
    });

    expect(isFramed()).toBe(true);

    Object.defineProperty(window, 'top', {
      value: originalTop,
      configurable: true,
    });
  });
});
