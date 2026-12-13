import {
  Button,
  Checkbox,
  Loader,
  Modal,
  ModalSize,
  Select,
  VariantType,
  useToastProvider,
} from '@gouvfr-lasuite/ui-components';
import { useQueryClient } from '@tanstack/react-query';
import i18next from 'i18next';
import JSZip from 'jszip';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { css } from 'styled-components';

import { Box, ButtonCloseModal, Text } from '@/components';
import { useMediaUrl } from '@/core';
import { useEditorStore } from '@/docs/doc-editor/stores/useEditorStore';
import { type Doc, useTrans } from '@/docs/doc-management';
import { fallbackLng } from '@/i18n/config';

import ModulesExport from '../hooks/';
import { createTitleBlock, downloadFile, getExportFilename } from '../utils';
import { expandDocChildrenBlocks } from '../utils_doc_children';
import {
  addMediaFilesToZip,
  generateHtmlDocument,
  improveHtmlAccessibility,
} from '../utils_html';
import { addMediaFilesToMarkdownZip } from '../utils_markdown';

const useExportXL = ModulesExport?.useExportXL;

interface ModalExportProps {
  onClose: () => void;
  doc: Doc;
  onPrint?: (includeTitle: boolean) => void;
}

export const ModalExport = ({ onClose, doc, onPrint }: ModalExportProps) => {
  const { t } = useTranslation();
  const { toast } = useToastProvider();
  const { editor } = useEditorStore();
  const queryClient = useQueryClient();
  const [isExporting, setIsExporting] = useState(false);
  const [includeTitle, setIncludeTitle] = useState(true);
  const { untitledDocument } = useTrans();
  const mediaUrl = useMediaUrl();
  const selectRef = useRef<HTMLDivElement>(null);
  const exportXL = useExportXL?.(doc, editor);
  const [format, setFormat] = useState(
    exportXL?.formats.find((opt) => opt.value === 'pdf')?.value || 'html',
  );

  useEffect(() => {
    const frameId = requestAnimationFrame(() => {
      const button = selectRef.current?.querySelector<HTMLButtonElement>(
        'button, [role="combobox"]',
      );
      button?.focus();
    });
    return () => cancelAnimationFrame(frameId);
  }, []);

  const formatSelect = useMemo(() => {
    const formatOptions = (exportXL?.formats || []).concat([
      {
        label: t('Markdown', {
          description: 'Name of the Markdown export format',
        }),
        value: 'markdown',
        labelDescription: t('.md(zip)', {
          description:
            'File extension hint of the Markdown export, a zip archive',
        }),
      },
      {
        label: t('HTML', { description: 'Name of the HTML export format' }),
        value: 'html',
        labelDescription: t('.html(zip)', {
          description: 'File extension hint of the HTML export, a zip archive',
        }),
      },
    ]);

    const formatLabels = Object.fromEntries(
      formatOptions.map((opt) => [opt.value, opt.label]),
    );

    const labels = formatOptions.map((opt) => opt.labelDescription);
    const or = t('or', {
      description:
        'Word joining the last two items of the list of available export formats',
    });
    const allFormatsLabel =
      labels.length > 1
        ? `${labels.slice(0, -1).join(', ')} ${or} ${labels[labels.length - 1]}`
        : labels.join('');

    return { formatOptions, formatLabels, allFormatsLabel };
  }, [t, exportXL?.formats]);

  function onBeforeSubmit() {
    if (!onPrint) {
      return false;
    }

    onPrint(includeTitle);
    onClose();
    return true;
  }

  /** Exports the selected format and always releases the loading state. */
  async function onSubmit() {
    const isHandled = onBeforeSubmit();
    if (isHandled) {
      return;
    }

    if (!editor) {
      toast(
        t('The export failed', {
          description: 'Toast shown when exporting the document fails',
        }),
        VariantType.ERROR,
      );
      return;
    }

    setIsExporting(true);
    let shouldClose = false;

    try {
      const documentTitle = doc.title || untitledDocument;
      const filename = getExportFilename(documentTitle);
      let downloadExtension = format === 'markdown' ? 'md' : format;

      const exportBlocks = includeTitle
        ? [createTitleBlock(documentTitle), ...editor.document]
        : editor.document;

      let blobExport = await exportXL?.docToBlob(
        format,
        documentTitle,
        exportBlocks,
      );

      if (!blobExport && format === 'markdown') {
        const zip = new JSZip();
        const blocks = await expandDocChildrenBlocks(
          structuredClone(exportBlocks),
          doc.id,
          queryClient,
        );

        const mediaFileCount = await addMediaFilesToMarkdownZip(
          blocks,
          zip,
          mediaUrl,
        );

        const markdown = await editor.blocksToMarkdownLossy(blocks);

        if (mediaFileCount === 0) {
          blobExport = new Blob([markdown], {
            type: 'text/markdown;charset=utf-8',
          });
        } else {
          zip.file(`${filename}.md`, markdown);
          blobExport = await zip.generateAsync({ type: 'blob' });
          downloadExtension = 'zip';
        }
      }

      if (!blobExport && format === 'html') {
        // Use BlockNote "full HTML" export so that we stay closer to the editor rendering.
        const fullHtml = editor.blocksToFullHTML(
          await expandDocChildrenBlocks(exportBlocks, doc.id, queryClient),
        );

        // Parse HTML and fetch media so that we can package a fully offline HTML document in a ZIP.
        const domParser = new DOMParser();
        const parsedDocument = domParser.parseFromString(fullHtml, 'text/html');

        const zip = new JSZip();

        improveHtmlAccessibility(parsedDocument, documentTitle);
        await addMediaFilesToZip(parsedDocument, zip, mediaUrl);

        const lang = i18next.language || fallbackLng;
        const body = parsedDocument.body;
        const editorHtmlWithLocalMedia = body ? body.innerHTML : '';

        const htmlContent = generateHtmlDocument(
          documentTitle,
          editorHtmlWithLocalMedia,
          lang,
        );

        zip.file('index.html', htmlContent);

        // CSS Styles
        const cssResponse = await fetch(
          new URL(
            '../assets/export-html-styles.txt',
            import.meta.url,
          ).toString(),
        );
        const cssContent = await cssResponse.text();
        zip.file('styles.css', cssContent);

        blobExport = await zip.generateAsync({ type: 'blob' });
        downloadExtension = 'zip';
      }

      if (!blobExport) {
        toast(
          t('The export failed', {
            description: 'Toast shown when exporting the document fails',
          }),
          VariantType.ERROR,
        );
        return;
      }

      downloadFile(blobExport, `${filename}.${downloadExtension}`);

      toast(
        t('Your {{format}} was downloaded succesfully', {
          description:
            'Toast shown after an export; format is PDF, Docx, ODT...',
          format,
        }),
        VariantType.SUCCESS,
      );

      shouldClose = true;
    } catch {
      toast(
        t('The export failed', {
          description: 'Toast shown when exporting the document fails',
        }),
        VariantType.ERROR,
      );
    } finally {
      setIsExporting(false);
    }

    if (shouldClose) {
      onClose();
    }
  }

  return (
    <Modal
      data-testid="modal-export"
      isOpen
      closeOnClickOutside
      onClose={() => onClose()}
      hideCloseButton
      aria-label={t('Export', {
        description: 'Title of the dialog to export a document',
      })}
      aria-labelledby="modal-export-title"
      aria-describedby={onPrint ? undefined : 'modal-export-description'}
      rightActions={
        <>
          <Button
            aria-label={t('Cancel the download', {
              description:
                'Accessible name of the button cancelling a download',
            })}
            variant="secondary"
            fullWidth
            onClick={() => onClose()}
          >
            {t('Cancel', {
              description: 'Button to dismiss a dialog without confirming',
            })}
          </Button>
          <Button
            data-testid="doc-export-download-button"
            aria-label={t('Download {{format}}', {
              description:
                'Accessible name of the export button; format is PDF, Docx, ODT...',
              format: formatSelect.formatLabels[format],
            })}
            variant="primary"
            fullWidth
            onClick={() => void onSubmit()}
            disabled={isExporting}
          >
            {t('Download', {
              description: 'Dropdown menu item to download the document',
            })}
          </Button>
        </>
      }
      size={ModalSize.MEDIUM}
      title={
        <>
          <Text
            as="h1"
            $margin="0"
            id="modal-export-title"
            $size="h6"
            $align="flex-start"
            data-testid="modal-export-title"
          >
            {t('Export', {
              description: 'Title of the dialog to export a document',
            })}
          </Text>
          <Box $position="absolute" $css="top: 8px; right: 8px;">
            <ButtonCloseModal
              aria-label={t('Close the download modal', {
                description:
                  'Accessible name of the button closing the export dialog',
              })}
              onClick={() => onClose()}
              disabled={isExporting}
            />
          </Box>
        </>
      }
    >
      <Box
        $margin={{ bottom: 'xl' }}
        $gap="1rem"
        className="--docs--modal-export-content"
      >
        {!onPrint && (
          <>
            <Text
              $variation="secondary"
              $size="sm"
              as="p"
              id="modal-export-description"
            >
              {t('Export your document to download in {{format}} format.', {
                description: 'Explanation in the export dialog',
                format: formatSelect.allFormatsLabel,
              })}
            </Text>
            <Box ref={selectRef}>
              <Select
                clearable={false}
                fullWidth
                label={t('Format', {
                  description: 'Label of the export format selector',
                })}
                options={formatSelect.formatOptions}
                value={format}
                onChange={(options) =>
                  setFormat(options.target.value as string)
                }
              />
            </Box>
          </>
        )}
        <Checkbox
          label={t('Include document title', {
            description:
              'Checkbox label in the export dialog: start the exported file with the document title',
          })}
          checked={includeTitle}
          onChange={(e) => setIncludeTitle(e.target.checked)}
        />

        {isExporting && (
          <Box
            $align="center"
            $margin={{ top: 'big' }}
            $css={css`
              position: absolute;
              left: 50%;
              top: 50%;
              transform: translate(-50%, -100%);
            `}
          >
            <Loader />
          </Box>
        )}
      </Box>
    </Modal>
  );
};
