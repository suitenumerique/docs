import { VariantType, useToastProvider } from '@gouvfr-lasuite/ui-components';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

// A second Cmd/Ctrl+S within this window lets the browser's own save dialog
// through. The toast stays as long, so a press while it shows always confirms.
export const SAVE_CONFIRM_WINDOW_MS = 6000;

/**
 * Docs saves the document continuously, so the browser's "Save page" dialog
 * brings nothing. The first Cmd/Ctrl+S is intercepted and explains that the
 * work is saved; a second press within a short window falls back to the
 * browser default for users who really want it.
 */
export const useSaveShortcut = () => {
  const { t } = useTranslation();
  const { toast } = useToastProvider();
  // Monotonic clock, so a system time change cannot widen or shrink the window.
  const lastPressRef = useRef<number>(Number.NEGATIVE_INFINITY);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const isSaveShortcut =
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 's';

      if (!isSaveShortcut) {
        return;
      }

      // Holding the keys repeats the event: never let it reach the browser.
      if (event.repeat) {
        event.preventDefault();
        return;
      }

      const now = performance.now();
      const isConfirmingPress =
        now - lastPressRef.current < SAVE_CONFIRM_WINDOW_MS;

      if (isConfirmingPress) {
        // Let the browser's default save go through and start over.
        lastPressRef.current = Number.NEGATIVE_INFINITY;
        return;
      }

      lastPressRef.current = now;
      event.preventDefault();

      const message = t('Docs saves your work automatically', {
        description:
          'Toast shown when the user presses Ctrl/Cmd+S in the editor, explaining that the document is saved continuously',
      });
      // The info toast has role="status": screen readers announce it already.
      toast(message, VariantType.INFO, { duration: SAVE_CONFIRM_WINDOW_MS });
    };

    document.addEventListener('keydown', handleKeyDown, true);

    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [t, toast]);
};
