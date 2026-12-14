import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const mockUseAuth = vi.fn();
vi.mock('@/features/auth', () => ({
  useAuth: () => mockUseAuth(),
}));

// Importing after the mocks are declared.

import { useIsEmbedded } from '../hooks/useIsEmbedded';

describe('useIsEmbedded', () => {
  it('is embedded only when the request grants an access to a document', () => {
    mockUseAuth.mockReturnValue({ user: { id: 'u', granted_access: null } });
    expect(renderHook(() => useIsEmbedded()).result.current).toBe(false);

    mockUseAuth.mockReturnValue({
      user: { id: 'u', granted_access: { document: 'd', role: 'reader' } },
    });
    expect(renderHook(() => useIsEmbedded()).result.current).toBe(true);
  });

  it('is not embedded while the user is unknown', () => {
    mockUseAuth.mockReturnValue({ user: undefined });

    expect(renderHook(() => useIsEmbedded()).result.current).toBe(false);
  });
});
