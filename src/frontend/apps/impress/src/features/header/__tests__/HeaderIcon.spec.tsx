import { describe, expect, it, vi } from 'vitest';

const { setWasmUrl } = vi.hoisted(() => ({ setWasmUrl: vi.fn() }));

vi.mock('@lottiefiles/dotlottie-react', () => ({
  DotLottieReact: () => null,
  setWasmUrl,
}));

describe('HeaderIcon', () => {
  it('loads the player wasm from our own origin, not from a CDN', async () => {
    const { DOTLOTTIE_WASM_URL } = await import('../components/HeaderIcon');

    expect(DOTLOTTIE_WASM_URL).toBe('/assets/dotlottie-player.wasm');
    expect(setWasmUrl).toHaveBeenCalledExactlyOnceWith(DOTLOTTIE_WASM_URL);
  });
});
