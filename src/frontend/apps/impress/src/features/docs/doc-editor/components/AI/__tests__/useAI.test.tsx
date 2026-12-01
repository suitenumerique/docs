import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAI } from '../useAI';

const { mockAIExtension, mockConfig } = vi.hoisted(() => ({
  mockAIExtension: vi.fn(),
  mockConfig: { data: {} },
}));

vi.mock('@blocknote/xl-ai', () => ({ AIExtension: mockAIExtension }));

vi.mock('@/core', async () => {
  const actual = await vi.importActual<any>('@/core');
  return { ...actual, useConfig: () => mockConfig };
});

describe('useAI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('names the cursor with the translated default without a bot name', () => {
    mockConfig.data = { AI_BOT: { name: null, color: '#8bc6ff' } };

    renderHook(() => useAI('doc-id', true));

    expect(mockAIExtension).toHaveBeenCalledWith(
      expect.objectContaining({
        agentCursor: { name: 'Docs AI', color: '#8bc6ff' },
      }),
    );
  });

  it('keeps the bot name set by the operator', () => {
    mockConfig.data = { AI_BOT: { name: 'Custom Bot', color: '#000000' } };

    renderHook(() => useAI('doc-id', true));

    expect(mockAIExtension).toHaveBeenCalledWith(
      expect.objectContaining({
        agentCursor: { name: 'Custom Bot', color: '#000000' },
      }),
    );
  });

  it('creates no extension when the AI is not allowed', () => {
    mockConfig.data = { AI_BOT: { name: null, color: '#8bc6ff' } };

    const { result } = renderHook(() => useAI('doc-id', false));

    expect(result.current).toBeNull();
    expect(mockAIExtension).not.toHaveBeenCalled();
  });
});
