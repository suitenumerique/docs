import { describe, expect, it, vi } from 'vitest';

const { setWasmUrl } = vi.hoisted(() => ({ setWasmUrl: vi.fn() }));

vi.mock('@lottiefiles/dotlottie-react', () => ({
  DotLottieReact: () => null,
  setWasmUrl,
}));

describe('HeaderIcon', () => {
  it('loads the player wasm from our own origin, not from a CDN', async () => {
    const { DOTLOTTIE_WASM_URL } = await import('../components/HeaderIcon');

    const url = new URL(DOTLOTTIE_WASM_URL);
    expect(url.origin).toBe(window.location.origin);
    expect(url.pathname).toMatch(
      /@lottiefiles\/dotlottie-web\/dist\/dotlottie-player\.wasm$/,
    );
    expect(setWasmUrl).toHaveBeenCalledExactlyOnceWith(DOTLOTTIE_WASM_URL);
  });
});
