import { type VersionSnapshot } from '@blocknote/core/extensions';
import { renderHook } from '@testing-library/react';
import fetchMock from 'fetch-mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { tokens } from '@/cunningham/cunningham-tokens';
import {
  USER_PALETTES,
  type UserPalette,
  paletteColors,
} from '@/features/auth/userColors';
import { AppWrapper } from '@/tests/utils';

import { useDocUserStore } from '../useDocUserStore';

vi.mock('@/features/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/auth')>();

  return {
    ...actual,
    useAuth: () => ({
      authenticated: true,
      user: { id: 'me', full_name: 'Me Myself', short_name: 'Me' },
    }),
  };
});

const VERSIONS: VersionSnapshot[] = [
  { id: '500-600', createdAt: 600, by: ['other'] },
  { id: '300-400', createdAt: 400, by: ['link-editor', 'me'] },
  { id: '100-200', createdAt: 200, by: ['gone', 'anonymous', 'system'] },
];

const AUTHORS_URL = 'http://test.jest/api/v1.0/documents/doc-id/authors/';

const colorsOf = (palette: UserPalette) =>
  paletteColors(palette, tokens.themes.default.globals.colors);

const renderStore = () =>
  renderHook(() => useDocUserStore('doc-id', { current: VERSIONS }), {
    wrapper: AppWrapper,
  }).result;

describe('useDocUserStore', () => {
  beforeEach(() => {
    fetchMock.hardReset();
    fetchMock.mockGlobal();
  });

  it('asks the backend for the authors of the versions they appear in only', async () => {
    fetchMock.get(`${AUTHORS_URL}?from=100&to=400`, [
      { id: 'link-editor', full_name: 'Link Editor', short_name: 'Link' },
    ]);
    const result = renderStore();

    await result.current.loadUsers([
      'me',
      'link-editor',
      'gone',
      'anonymous',
      'system',
    ]);

    const username = (id: string) => result.current.getUser(id)?.username;
    expect(username('me')).toBe('Me Myself');
    expect(username('link-editor')).toBe('Link Editor');
    expect(username('gone')).toBe('Unknown user');
    expect(username('anonymous')).toBe('Anonymous');
    expect(username('system')).toBe('Imported');
    // The versions of `other`, not asked about, are out of the window
    expect(fetchMock.callHistory.calls()).toHaveLength(1);
  });

  it('colours the authors in the order they appear in, newest first', async () => {
    fetchMock.get(`begin:${AUTHORS_URL}`, []);
    const result = renderStore();
    const colorOf = (id: string) => {
      const user = result.current.getUser(id);
      return {
        colorSolid: user?.colorSolid,
        color: user?.color,
        colorLight: user?.colorLight,
      };
    };

    // asked in any order, coloured in the order of the versions
    await result.current.loadUsers(['gone', 'me', 'link-editor', 'anonymous']);
    expect(colorOf('link-editor')).toEqual(colorsOf(USER_PALETTES[0]));
    expect(colorOf('me')).toEqual(colorsOf(USER_PALETTES[1]));
    expect(colorOf('gone')).toEqual(colorsOf(USER_PALETTES[2]));
    // the visitors and the import in gray, out of the palettes
    expect(colorOf('anonymous')).toEqual(colorsOf('gray'));

    // An author met later takes the next colour, the others keep theirs
    await result.current.loadUsers(['other', 'system']);
    expect(colorOf('other')).toEqual(colorsOf(USER_PALETTES[3]));
    expect(colorOf('system')).toEqual(colorsOf('gray'));
    expect(colorOf('link-editor')).toEqual(colorsOf(USER_PALETTES[0]));
    // the avatar in the colour of the author
    expect(
      decodeURIComponent(result.current.getUser('me')?.avatarUrl ?? ''),
    ).toContain(colorsOf(USER_PALETTES[1]).colorSolid);
  });

  it('reuses the palettes once all given', async () => {
    const ids = Array.from(
      { length: USER_PALETTES.length + 1 },
      (_, index) => `author-${index}`,
    );
    fetchMock.get(`begin:${AUTHORS_URL}`, []);
    const result = renderHook(
      () =>
        useDocUserStore('doc-id', {
          current: [{ id: '100-200', createdAt: 200, by: ids }],
        }),
      { wrapper: AppWrapper },
    ).result;

    await result.current.loadUsers(ids);

    expect(result.current.getUser(ids.at(-1)!)?.color).toBe(
      colorsOf(USER_PALETTES[0]).color,
    );
  });

  it('asks nothing for the authors it resolves itself', async () => {
    const result = renderStore();

    await result.current.loadUsers(['me', 'anonymous', 'system']);

    expect(fetchMock.callHistory.calls()).toHaveLength(0);
    expect(result.current.getUser('me')?.username).toBe('Me Myself');
  });

  it('asks again after a failure', async () => {
    fetchMock.getOnce(`${AUTHORS_URL}?from=500&to=600`, 500);
    const result = renderStore();

    await result.current.loadUsers(['other']);
    expect(result.current.getUser('other')).toBeUndefined();

    fetchMock.getOnce(`${AUTHORS_URL}?from=500&to=600`, [
      { id: 'other', full_name: 'Other Author', short_name: 'Other' },
    ]);
    await result.current.loadUsers(['other']);
    expect(result.current.getUser('other')?.username).toBe('Other Author');
  });
});
