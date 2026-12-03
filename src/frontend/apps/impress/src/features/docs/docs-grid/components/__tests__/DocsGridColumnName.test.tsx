import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import { DocsOrdering } from '@/docs/doc-management';
import { AppWrapper } from '@/tests/utils';

import { DocsGridColumnName } from '../DocsGridColumnName';

const Harness = () => {
  const [ordering, setOrdering] = useState<DocsOrdering>('-subtree_updated_at');

  return (
    <>
      <DocsGridColumnName ordering={ordering} setOrdering={setOrdering} />
      <output data-testid="ordering">{ordering}</output>
    </>
  );
};

describe('DocsGridColumnName', () => {
  it('sorts the "Last modified" column on the latest update of the subtree', async () => {
    const user = userEvent.setup();
    render(<Harness />, { wrapper: AppWrapper });

    await user.click(
      screen.getByRole('button', {
        name: /^Sorted documents by Last modified/,
      }),
    );
    expect(screen.getByTestId('ordering')).toHaveTextContent(
      /^subtree_updated_at$/,
    );

    await user.click(
      screen.getByRole('button', {
        name: /^Sorted documents by Last modified/,
      }),
    );
    expect(screen.getByTestId('ordering')).toHaveTextContent(
      /^-subtree_updated_at$/,
    );

    await user.click(
      screen.getByRole('button', { name: 'Sort documents by Name' }),
    );
    expect(screen.getByTestId('ordering')).toHaveTextContent(/^title$/);

    // back to the most recently modified first
    await user.click(
      screen.getByRole('button', { name: 'Sort documents by Last modified' }),
    );
    expect(screen.getByTestId('ordering')).toHaveTextContent(
      /^-subtree_updated_at$/,
    );
  });
});
