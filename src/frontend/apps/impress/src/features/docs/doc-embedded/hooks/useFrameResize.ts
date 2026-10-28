/**
 * Frame resize hook.
 *
 * An application embedding a document shows it in an iframe of a fixed
 * height, which leaves two scrollbars: its page and the document inside the
 * frame. The embedding page can resize the frame when the document posts its
 * height, so the document scrolls with the page instead. The message is the
 * ``frameResize`` one of the IMS LTI standard, which learning platforms
 * (Canvas, Brightspace, ...) listen to. This hook posts it whenever the
 * observed element changes height: at once when it grows, after a short delay
 * when it shrinks, to avoid flicker. A page that does not listen to it ignores it.
 */

import { RefObject, useEffect } from 'react';

export const FRAME_RESIZE_SUBJECT = 'lti.frameResize';

/**
 * How long a smaller height must last before the frame is shrunk to it.
 *
 * Added to suppress flickering: switching documents from the tree shows a
 * short loading state for a moment, and posting its height at once made the
 * embedding page shrink the frame then grow it back, so it jumped.
 */
export const SHRINK_DELAY_MS = 400;

export const useFrameResize = (
  ref: RefObject<HTMLElement | null>,
  enabled: boolean,
) => {
  useEffect(() => {
    const element = ref.current;
    if (!enabled || !element || typeof ResizeObserver === 'undefined') {
      return;
    }

    let lastHeight = 0;
    let shrinkTimer: ReturnType<typeof setTimeout> | undefined;

    const post = (height: number) => {
      lastHeight = height;
      // Only a height is sent, and the page does not know the origin of the
      // page that frames it: any origin may receive it.
      window.parent.postMessage({ subject: FRAME_RESIZE_SUBJECT, height }, '*');
    };
    const measure = () => Math.ceil(element.getBoundingClientRect().height);

    const onResize = () => {
      const height = measure();
      if (height > lastHeight) {
        clearTimeout(shrinkTimer);
        shrinkTimer = undefined;
        post(height);
      } else if (height < lastHeight && !shrinkTimer) {
        // Switching documents briefly shows a short loading state: shrinking
        // the frame to it, then growing it back, makes the embedding page jump.
        // A smaller height is only sent once it lasts.
        shrinkTimer = setTimeout(() => {
          shrinkTimer = undefined;
          const settled = measure();
          if (settled !== lastHeight) {
            post(settled);
          }
        }, SHRINK_DELAY_MS);
      }
    };

    const observer = new ResizeObserver(onResize);
    observer.observe(element);
    onResize();

    return () => {
      observer.disconnect();
      clearTimeout(shrinkTimer);
    };
  }, [ref, enabled]);
};
