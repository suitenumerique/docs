import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Doc } from '@/docs/doc-management';
import { AppWrapper } from '@/tests/utils';

import { DocsGridItemSharedButton } from '../DocsGridItemSharedButton';

vi.mock('@/docs/doc-share/components/DocShareModal', () => ({
  DocShareModal: ({ isRootDoc }: { isRootDoc?: boolean }) => (
    <div data-testid="doc-share-modal">{`isRootDoc: ${isRootDoc}`}</div>
  ),
}));

describe('DocsGridItemSharedButton', () => {
  [
    { depth: 1, isRootDoc: true },
    { depth: 2, isRootDoc: false },
  ].forEach(({ depth, isRootDoc }) => {
    it(`shares a doc of depth ${depth} with isRootDoc ${isRootDoc}`, async () => {
      const doc = { id: 'doc-id', depth, nb_accesses_direct: 2 } as Doc;

      render(<DocsGridItemSharedButton doc={doc} disabled={false} />, {
        wrapper: AppWrapper,
      });

      await userEvent.click(
        screen.getByRole('button', {
          name: 'Open the sharing settings for the document',
        }),
      );

      expect(await screen.findByTestId('doc-share-modal')).toHaveTextContent(
        `isRootDoc: ${isRootDoc}`,
      );
    });
  });
});
