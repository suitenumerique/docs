import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { useEditorStore } from '@/docs/doc-editor/stores/useEditorStore';
import type { DocsBlockNoteEditor } from '@/docs/doc-editor/types';
import type { Doc } from '@/docs/doc-management';
import { AppWrapper } from '@/tests/utils';

const mockUpdateDocTitle = vi.fn((_doc: Doc, title: string) => title);

vi.mock('@/docs/doc-management', async () => {
  const actual = await vi.importActual('@/docs/doc-management');
  return {
    ...actual,
    useDocTitleUpdate: () => ({
      updateDocTitle: mockUpdateDocTitle,
      updateDocEmoji: vi.fn(),
    }),
  };
});

import { DocTitle } from '../components/DocTitle';

const doc = (overrides: Partial<Doc> = {}) =>
  ({
    id: 'doc-1',
    title: '',
    depth: 1,
    abilities: { partial_update: true },
    ...overrides,
  }) as Doc;

const getTitleInput = () =>
  screen.getByRole('textbox', { name: 'Document title' });

describe('<DocTitle />', () => {
  afterEach(() => {
    mockUpdateDocTitle.mockClear();
    act(() => useEditorStore.setState({ editor: undefined }));
  });

  test('focuses the title of a new doc', () => {
    render(<DocTitle doc={doc()} />, { wrapper: AppWrapper });

    expect(getTitleInput()).toHaveFocus();
  });

  test('focuses the title of a doc whose title is null', () => {
    render(<DocTitle doc={doc({ title: null as unknown as string })} />, {
      wrapper: AppWrapper,
    });

    expect(getTitleInput()).toHaveFocus();
  });

  test('leaves the title of a titled doc alone', () => {
    render(<DocTitle doc={doc({ title: 'My document' })} />, {
      wrapper: AppWrapper,
    });

    expect(getTitleInput()).not.toHaveFocus();
  });

  test('focuses the title of the next new doc', () => {
    const { rerender } = render(
      <DocTitle doc={doc({ title: 'My document' })} />,
      { wrapper: AppWrapper },
    );

    rerender(<DocTitle doc={doc({ id: 'doc-2' })} />);

    expect(getTitleInput()).toHaveFocus();
  });

  test('does not take the focus back when the title is emptied', () => {
    const { rerender } = render(
      <DocTitle doc={doc({ title: 'My document' })} />,
      { wrapper: AppWrapper },
    );

    rerender(<DocTitle doc={doc({ title: '' })} />);

    expect(getTitleInput()).not.toHaveFocus();
  });

  test('saves the title on Enter and hands the focus to the editor', () => {
    const focus = vi.fn();
    useEditorStore.setState({
      editor: { focus } as unknown as DocsBlockNoteEditor,
    });
    render(<DocTitle doc={doc()} />, { wrapper: AppWrapper });

    const titleInput = getTitleInput();
    titleInput.textContent = 'My new document';
    fireEvent.keyDown(titleInput, { key: 'Enter' });
    act(() => titleInput.blur());

    expect(mockUpdateDocTitle).toHaveBeenCalledTimes(1);
    expect(mockUpdateDocTitle).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'doc-1' }),
      'My new document',
    );
    expect(focus).toHaveBeenCalled();
  });

  test('leaves the focus on an Enter that confirms an IME composition', () => {
    const focus = vi.fn();
    useEditorStore.setState({
      editor: { focus } as unknown as DocsBlockNoteEditor,
    });
    render(<DocTitle doc={doc()} />, { wrapper: AppWrapper });

    const titleInput = getTitleInput();
    fireEvent.keyDown(titleInput, { isComposing: true, key: 'Enter' });

    expect(focus).not.toHaveBeenCalled();
    expect(mockUpdateDocTitle).not.toHaveBeenCalled();
    expect(titleInput).toHaveFocus();
  });

  test('saves the title of a doc reached from another doc after Enter', () => {
    const { rerender } = render(<DocTitle doc={doc()} />, {
      wrapper: AppWrapper,
    });

    const titleInput = getTitleInput();
    titleInput.textContent = 'My new document';
    fireEvent.keyDown(titleInput, { key: 'Enter' });

    rerender(<DocTitle doc={doc({ id: 'doc-2' })} />);
    act(() => titleInput.blur());

    expect(mockUpdateDocTitle).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'doc-2' }),
      'My new document',
    );
  });

  test('saves a title edited without Enter', () => {
    render(<DocTitle doc={doc()} />, { wrapper: AppWrapper });

    const titleInput = getTitleInput();
    titleInput.textContent = 'My new document';
    act(() => titleInput.blur());

    expect(mockUpdateDocTitle).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'doc-1' }),
      'My new document',
    );
  });
});
