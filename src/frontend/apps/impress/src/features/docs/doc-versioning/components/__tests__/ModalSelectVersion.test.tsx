import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { Doc } from '@/docs/doc-management';
import { AppWrapper } from '@/tests/utils';

import { ModalSelectVersion } from '../ModalSelectVersion';

vi.mock('../../hooks/useVersionHistory', () => ({
  useVersionHistory: () => ({ isRestoring: false }),
}));
vi.mock('../DocVersionEditor', () => ({ DocVersionEditor: () => null }));
vi.mock('../VersionList', () => ({
  VersionList: ({ onRestore }: { onRestore: (id: string) => void }) => (
    <button onClick={() => onRestore('100-150')}>Restore</button>
  ),
}));
vi.mock('../ModalConfirmationVersion', () => ({
  ModalConfirmationVersion: () => <p>Restore this version?</p>,
}));

const docWith = (partial_update: boolean) =>
  ({ id: 'doc-id', abilities: { partial_update } }) as unknown as Doc;

describe('ModalSelectVersion', () => {
  it('drops the restore confirmation when the right to edit is lost', async () => {
    const { rerender } = render(
      <ModalSelectVersion doc={docWith(true)} onClose={vi.fn()} />,
      { wrapper: AppWrapper },
    );

    await userEvent.click(screen.getByRole('button', { name: 'Restore' }));
    expect(await screen.findByText('Restore this version?')).toBeVisible();

    rerender(<ModalSelectVersion doc={docWith(false)} onClose={vi.fn()} />);
    expect(screen.queryByText('Restore this version?')).not.toBeInTheDocument();

    // the right back does not confirm on the user's behalf
    rerender(<ModalSelectVersion doc={docWith(true)} onClose={vi.fn()} />);
    expect(screen.queryByText('Restore this version?')).not.toBeInTheDocument();
  });
});
