import { VariantType, useToastProvider } from '@gouvfr-lasuite/ui-components';
import { announce } from '@react-aria/live-announcer';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { DocsBlockNoteEditor } from '../types';

const SAVE_SHORTCUT_WINDOW_MS = 2000;

/**
 * Intercepts Cmd/Ctrl+S on the first press to inform the user that Docs saves
 * automatically; a second press within 2 s lets the browser's default save
 * dialog open.
 */
export const useSaveShortcut = (editor: DocsBlockNoteEditor | undefined) => {
  const { t } = useTranslation();
  const { toast } = useToastProvider();
  const lastPressTimeRef = useRef<number | null>(null);

  useEffect(() => {
    if (!editor) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      const isSaveShortcut =
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 's';

      if (!isSaveShortcut) {
        return;
      }

      if (event.repeat) {
        event.preventDefault();
        return;
      }

      const now = Date.now();
      if (
        lastPressTimeRef.current !== null &&
        now - lastPressTimeRef.current <= SAVE_SHORTCUT_WINDOW_MS
      ) {
        lastPressTimeRef.current = null;
        return;
      }

      event.preventDefault();
      lastPressTimeRef.current = now;

      const message = t('Docs saves your work automatically', {
        description:
          'Toast and screen reader announcement shown when pressing Ctrl/Cmd+S in the editor',
      });
      toast(message, VariantType.INFO);
      announce(message, 'polite');
    };

    document.addEventListener('keydown', handleKeyDown, true);

    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [editor, t, toast]);
};
