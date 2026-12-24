import { render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';

import { AppWrapper } from '@/tests/utils';

import { AlertModal } from '../AlertModal';

describe('AlertModal', () => {
  test('renders its title as a single heading', () => {
    render(
      <AlertModal
        title="Delete this document?"
        description="This action cannot be undone."
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />,
      { wrapper: AppWrapper },
    );

    const headings = screen.getAllByRole('heading', {
      name: 'Delete this document?',
    });
    expect(headings).toHaveLength(1);
    expect(headings[0].tagName).toBe('H2');
    expect(headings[0].querySelector('h1, h2, h3, h4, h5, h6')).toBeNull();
  });
});
