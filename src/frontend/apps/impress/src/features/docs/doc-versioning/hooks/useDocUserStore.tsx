import {
  type User as BlockNoteUser,
  createUserStore,
  userColorPalette,
} from '@blocknote/core';
import { type VersionSnapshot } from '@blocknote/core/extensions';
import { RefObject, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { useCunninghamTheme } from '@/cunningham';
import { avatarUrlFromName, useAuth } from '@/features/auth';

import { type DocAuthor, getDocAuthors } from '../api/getDocAuthors';
import { getAuthorsWindow } from '../utils';

/** What the collaboration server attributes the edits of visitors to. */
export const ANONYMOUS_AUTHOR = 'anonymous';
/** What the collaboration server attributes the imported legacy history to. */
export const SYSTEM_AUTHOR = 'system';

/**
 * A BlockNote user store resolving the author ids of the history of a
 * document (the version list and the attributions of "Show changes").
 *
 * The authors are not all members of the document (link-reach editors), so
 * they come from the backend's `authors/` endpoint, which reads them from the
 * history. It is asked for the window of the loaded `versions` the ids appear
 * in, not the whole history: the answer stays the size of a page. yhub still
 * loads the whole document for each call. An author it does not return (a
 * deleted user) stays an unknown user.
 */
export const useDocUserStore = (
  docId: string,
  versions: RefObject<VersionSnapshot[]>,
) => {
  const { user } = useAuth();
  const { t } = useTranslation();
  const { themeTokens } = useCunninghamTheme();
  const fontFamily = themeTokens?.font?.families?.base;

  // Read by the resolver, so that the store, and the editor using it, are not
  // recreated when they change.
  const context = useRef({ user, t, fontFamily });
  useEffect(() => {
    context.current = { user, t, fontFamily };
  }, [user, t, fontFamily]);

  return useMemo(() => {
    // Colours are handed out in order of appearance: the palette's hues are
    // far apart, a hash of the ids could give two authors the same one.
    const colorIndexes = new Map<string, number>();
    const colorsFor = (id: string) => {
      if (!colorIndexes.has(id)) {
        colorIndexes.set(id, colorIndexes.size);
      }
      const { dark, light } =
        userColorPalette[(colorIndexes.get(id) ?? 0) % userColorPalette.length];
      return { color: dark, colorLight: light };
    };

    return createUserStore<BlockNoteUser>(async (userIds) => {
      const { user, t, fontFamily } = context.current;

      const known = new Map<string, DocAuthor>();
      if (user) {
        known.set(user.id, user);
      }

      const unknownIds = userIds.filter(
        (id) =>
          id !== ANONYMOUS_AUTHOR && id !== SYSTEM_AUTHOR && !known.has(id),
      );
      const window = getAuthorsWindow(versions.current, unknownIds);
      let failed = false;
      if (window) {
        try {
          const authors = await getDocAuthors(docId, window);
          authors.forEach((author) => known.set(author.id, author));
        } catch {
          failed = true;
        }
      }

      const toUser = (id: string, username: string) => ({
        id,
        username,
        avatarUrl: avatarUrlFromName(username, fontFamily, id),
        ...colorsFor(id),
      });

      return userIds.flatMap((id) => {
        if (id === ANONYMOUS_AUTHOR) {
          return [
            toUser(
              id,
              t('Anonymous', {
                description: 'Display name of a user without a known name',
              }),
            ),
          ];
        }
        if (id === SYSTEM_AUTHOR) {
          return [
            toUser(
              id,
              t('Imported', {
                description:
                  'Author of the history imported from the former storage of the documents',
              }),
            ),
          ];
        }

        const author = known.get(id);
        if (author) {
          return [toUser(id, author.full_name || author.short_name)];
        }

        // Left unresolved after a failure, so that a later load asks again
        return failed
          ? []
          : [
              toUser(
                id,
                t('Unknown user', {
                  description:
                    'Display name of an author of the version history that cannot be resolved',
                }),
              ),
            ];
      });
    });
  }, [docId, versions]);
};
