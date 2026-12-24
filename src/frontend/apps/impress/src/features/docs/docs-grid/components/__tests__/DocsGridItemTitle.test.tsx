import { act, render, screen } from '@testing-library/react';
import { DateTime } from 'luxon';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { Doc, LinkReach } from '@/docs/doc-management';
import { useResponsiveStore } from '@/stores';
import { AppWrapper } from '@/tests/utils';

import { DocsGridItemTitle } from '../DocsGridItem';

const formatted = (date: DateTime) =>
  date.setLocale('en').toLocaleString({
    month: '2-digit',
    day: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

describe('DocsGridItemTitle', () => {
  const subtreeUpdatedAt = DateTime.now().minus({ minutes: 1 });
  const updatedAt = DateTime.now().minus({ days: 5 });
  const doc = {
    id: 'doc-id',
    title: 'My doc',
    depth: 1,
    link_reach: LinkReach.RESTRICTED,
    subtree_updated_at: subtreeUpdatedAt.toISO(),
    updated_at: updatedAt.toISO(),
  } as Doc;

  beforeEach(() => {
    useResponsiveStore.setState({ isSmallMobile: true });
  });

  afterEach(() => {
    // the rendered item is still mounted here
    act(() => useResponsiveStore.setState({ isSmallMobile: false }));
  });

  it('shows the subtree date on small mobile and in the accessible name', () => {
    render(<DocsGridItemTitle doc={doc} withTooltip={false} />, {
      wrapper: AppWrapper,
    });

    expect(screen.getByText('1 minute ago')).toBeInTheDocument();
    expect(screen.queryByText('5 days ago')).not.toBeInTheDocument();
    expect(
      screen.getByLabelText(
        `Open document My doc. Last update: ${formatted(subtreeUpdatedAt)}`,
      ),
    ).toBeInTheDocument();
  });

  it('shows the date given by the caller', () => {
    render(
      <DocsGridItemTitle
        doc={doc}
        withTooltip={false}
        updatedAt={doc.updated_at}
      />,
      { wrapper: AppWrapper },
    );

    expect(screen.getByText('5 days ago')).toBeInTheDocument();
    expect(screen.queryByText('1 minute ago')).not.toBeInTheDocument();
    expect(
      screen.getByLabelText(
        `Open document My doc. Last update: ${formatted(updatedAt)}`,
      ),
    ).toBeInTheDocument();
  });
});
