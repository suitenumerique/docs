import { announce, clearAnnouncer } from '@react-aria/live-announcer';
import { useQueryClient } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FocusScope } from 'react-aria';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { css } from 'styled-components';

import { Box } from '@/components';
import { useEditorStore } from '@/docs/doc-editor/stores';
import { Doc, getEmojiAndTitle } from '@/docs/doc-management';
import { useFocusStore } from '@/stores';

import { PRESENTER_WINDOW_RADIUS } from '../constants';
import { useBrowserFullscreen } from '../hooks/useBrowserFullscreen';
import { useCopyPresenterLink } from '../hooks/useCopyPresenterLink';
import { usePresenterShortcuts } from '../hooks/usePresenterShortcuts';
import { getSlideTitle, useSlides } from '../hooks/useSlides';
import type { PresenterBlock, PresenterSlideData } from '../types';
import { printPresenterSlides } from '../utils_print';

import { PresenterDocsLogo } from './PresenterDocsLogo';
import { PresenterFloatingBar } from './PresenterFloatingBar';
import { PresenterSlide } from './PresenterSlide';

const ModalExport = dynamic(
  () =>
    import('@/docs/doc-export/components/ModalExport').then((mod) => ({
      default: mod.ModalExport,
    })),
  { ssr: false },
);

interface PresenterOverlayProps {
  doc: Doc;
  initialSlideIndex: number;
  onClose: () => void;
  /** Notified whenever the current slide changes (used to sync the URL). */
  onIndexChange?: (index: number) => void;
}

const overlayCss = css`
  position: fixed;
  inset: 0;
  z-index: 999;
  background: white;
  display: flex;
  flex-direction: column;
`;

const slideAreaCss = css`
  flex: 1;
  position: relative;
  overflow: hidden;
  background: white;
`;

const clampSlideIndex = (index: number, total: number) =>
  Math.max(0, Math.min(index, Math.max(total - 1, 0)));

const docsLogoCss = css`
  position: fixed;
  bottom: 1rem;
  left: 1rem;
  z-index: 1;
`;

export const PresenterOverlay = ({
  doc,
  initialSlideIndex,
  onClose,
  onIndexChange,
}: PresenterOverlayProps) => {
  const { t } = useTranslation();
  const { isFullscreen, enter, exit, exitIfOwned, toggle } =
    useBrowserFullscreen();
  const editor = useEditorStore((state) => state.editor);
  const copyPresenterLink = useCopyPresenterLink(doc.id);
  const queryClient = useQueryClient();

  // Track the floating bar's actions popover state so keyboard shortcuts
  // can avoid closing the presenter while the popover is open.
  const [isActionsOpen, setIsActionsOpen] = useState(false);

  // Snapshot the editor's blocks once at mount. Subsequent collaborator
  // edits do not affect the ongoing presentation (by design).
  const snapshotRef = useRef<PresenterBlock[] | null>(null);
  if (snapshotRef.current === null) {
    snapshotRef.current = editor ? [...editor.document] : [];
  }
  const snapshotBlocks = snapshotRef.current;

  const contentSlides = useSlides(snapshotBlocks);
  const title = useMemo(() => {
    const { emoji, titleWithoutEmoji } = getEmojiAndTitle(doc.title ?? '');
    return [
      emoji,
      titleWithoutEmoji.trim() ||
        t('Untitled document', {
          description: 'Name displayed for a document without a title',
        }),
    ]
      .filter(Boolean)
      .join(' ');
  }, [doc.title, t]);
  const slides = useMemo<PresenterSlideData[]>(
    () => [
      { kind: 'title', title, showDividerHint: false },
      ...contentSlides.map((blocks) => ({ kind: 'content' as const, blocks })),
    ],
    [contentSlides, title],
  );
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [isPdfModalOpen, setIsPdfModalOpen] = useState(false);
  const restoreFocus = useFocusStore((state) => state.restoreFocus);

  const total = slides.length;
  const [currentIndex, setCurrentIndex] = useState(() =>
    clampSlideIndex(initialSlideIndex, total),
  );
  const clamp = useCallback((i: number) => clampSlideIndex(i, total), [total]);

  useEffect(() => {
    setCurrentIndex(clamp(initialSlideIndex));
  }, [initialSlideIndex, clamp]);

  // `total` is only known after slides are computed, so a deep-link with an
  // out-of-range slide (e.g. `slide=99`) is snapped to the last slide here.
  useEffect(() => {
    setCurrentIndex((i) => clamp(i));
  }, [clamp]);

  // Keep the URL (or any consumer) in sync with the displayed slide. Also fires
  // on mount, so opening manually writes `slide=1` to the address bar. The ref
  // guard ensures we only notify on a real slide change: `onIndexChange` may
  // change identity when the consumer rewrites the URL, and re-emitting the
  // same index would loop.
  const lastEmittedRef = useRef<number | null>(null);
  useEffect(() => {
    if (lastEmittedRef.current !== currentIndex) {
      lastEmittedRef.current = currentIndex;
      onIndexChange?.(currentIndex);
    }
  }, [currentIndex, onIndexChange]);

  const goPrev = useCallback(
    () => setCurrentIndex((i) => clamp(i - 1)),
    [clamp],
  );
  const goNext = useCallback(
    () => setCurrentIndex((i) => clamp(i + 1)),
    [clamp],
  );
  const goFirst = useCallback(() => setCurrentIndex(0), []);
  const goLast = useCallback(
    () => setCurrentIndex(clamp(total - 1)),
    [clamp, total],
  );
  const exportPdf = useCallback(
    async (includeTitle: boolean) => {
      if (isExportingPdf) {
        return;
      }

      const slidesToPrint = includeTitle
        ? slides
        : slides.filter((slide) => slide.kind !== 'title');

      setIsExportingPdf(true);
      try {
        await exit();
        await printPresenterSlides(slidesToPrint, { queryClient });
      } finally {
        setIsExportingPdf(false);
      }
    },
    [exit, isExportingPdf, queryClient, slides],
  );

  useEffect(() => {
    void enter();
    return () => {
      void exitIfOwned();
    };
  }, [enter, exitIfOwned]);

  usePresenterShortcuts({
    onPrev: goPrev,
    onNext: goNext,
    onFirst: goFirst,
    onLast: goLast,
    onToggleFullscreen: () => void toggle(),
    onClose,
    isFullscreen,
    isPopoverOpen: isActionsOpen,
    isDisabled: isPdfModalOpen,
  });

  const mountedIndices = useMemo(() => {
    const from = Math.max(0, currentIndex - PRESENTER_WINDOW_RADIUS);
    const to = Math.min(total - 1, currentIndex + PRESENTER_WINDOW_RADIUS);
    return Array.from({ length: to - from + 1 }, (_, k) => from + k);
  }, [currentIndex, total]);

  const frameRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const currentSlide = slides[currentIndex];
    const slideTitle =
      currentSlide?.kind === 'title'
        ? currentSlide.title
        : getSlideTitle(currentSlide?.blocks ?? []);
    const message = slideTitle
      ? t('Slide {{current}} of {{total}}: {{title}}', {
          description: 'Screen reader announcement of the current slide',
          current: currentIndex + 1,
          total,
          title: slideTitle,
        })
      : t('Slide {{current}} of {{total}}', {
          description:
            'Screen reader announcement or accessible name of a slide',
          current: currentIndex + 1,
          total,
        });
    announce(message, 'polite');
    return () => clearAnnouncer('polite');
  }, [slides, currentIndex, total, t]);

  if (typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <FocusScope
      contain={!isActionsOpen && !isPdfModalOpen}
      autoFocus
      restoreFocus
    >
      <Box
        $css={overlayCss}
        role="dialog"
        aria-modal="true"
        aria-label={t('Presenter mode', {
          description: 'Accessible name of the presentation mode',
        })}
      >
        <Box ref={frameRef} $css={slideAreaCss}>
          {mountedIndices.map((i) => (
            <PresenterSlide
              key={i}
              frameRef={frameRef}
              isCurrent={i === currentIndex}
              slide={slides[i]}
              ariaLabel={t('Slide {{current}} of {{total}}', {
                description:
                  'Screen reader announcement or accessible name of a slide',
                current: i + 1,
                total,
              })}
            />
          ))}
        </Box>

        <Box $css={docsLogoCss}>
          <PresenterDocsLogo />
        </Box>

        <PresenterFloatingBar
          index={currentIndex}
          total={total}
          isFullscreen={isFullscreen}
          onPrev={goPrev}
          onNext={goNext}
          onCopyLink={() => copyPresenterLink(currentIndex)}
          onExportPdf={() => setIsPdfModalOpen(true)}
          isExportingPdf={isExportingPdf}
          onActionsOpenChange={setIsActionsOpen}
          onToggleFullscreen={() => void toggle()}
          onClose={onClose}
        />
      </Box>
      {isPdfModalOpen && (
        <ModalExport
          onClose={() => {
            setIsPdfModalOpen(false);
            restoreFocus();
          }}
          doc={doc}
          onPrint={(includeTitle) => void exportPdf(includeTitle)}
        />
      )}
    </FocusScope>,
    document.body,
  );
};
