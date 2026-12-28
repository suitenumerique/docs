import { BlockNoteEditor } from '@blocknote/core';
import { BlockNoteView } from '@blocknote/mantine';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { AppWrapper } from '@/tests/utils';

import { CommentToolbarButton } from '../CommentToolbarButton';

// jsdom has none, Mantine reads the color scheme with it
vi.stubGlobal(
  'matchMedia',
  vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })),
);

describe('CommentToolbarButton', () => {
  it('renders nothing in an editor without comments, such as the version preview', () => {
    const editor = BlockNoteEditor.create({
      initialContent: [{ type: 'paragraph', content: 'Hello' }],
    });

    render(
      <BlockNoteView editor={editor} formattingToolbar={false}>
        <CommentToolbarButton />
      </BlockNoteView>,
      { wrapper: AppWrapper },
    );

    expect(
      screen.queryByRole('button', { name: 'Add comment' }),
    ).not.toBeInTheDocument();
  });
});
