import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { LinkReach } from '@/docs/doc-management/types';
import { AppWrapper } from '@/tests/utils';

import { useTranslatedShareSettings } from '../useTranslatedShareSettings';

describe('useTranslatedShareSettings', () => {
  it('uses "Internal" for LinkReach.AUTHENTICATED to match the document header', () => {
    const { result } = renderHook(() => useTranslatedShareSettings(), {
      wrapper: AppWrapper,
    });

    expect(result.current.linkReachTranslations[LinkReach.AUTHENTICATED]).toBe(
      'Internal',
    );
    expect(result.current.linkReachChoices[LinkReach.AUTHENTICATED].label).toBe(
      'Internal',
    );
  });
});
