import { diagramBlockMapping } from '@blocknote/diagram-block/docx-exporter';
import {
  inlineMathMapping,
  mathBlockMapping,
} from '@blocknote/math-block/docx-exporter';
import { docxDefaultSchemaMappings } from '@blocknote/xl-docx-exporter';
import { Paragraph } from 'docx';

import {
  blockMappingCalloutDocx,
  blockMappingQuoteDocx,
  blockMappingUploadLoaderDocx,
  createBlockMappingImageDocx,
} from './blocks-mapping';
import {
  createInlineContentMappingInterlinkingLinkDocx,
  inlineContentMappingMentionSearchDocx,
  inlineContentMappingUserMentionDocx,
} from './inline-content-mapping';
import { DocsExporterDocx } from './types';
import { fitColumnWidths, getBlockMappingFunction } from './utils';

/**
 * Width available for the content on the A4 page created by the DOCX exporter
 * with its default 1440 twip margins, in pixels. The exporter converts pixels
 * to twips with a factor of 0.75 * 20.
 */
const PAGE_CONTENT_WIDTH = (11906 - 2 * 1440) / (0.75 * 20);

export const getDocxDocsSchemaMappings = (
  interlinkTitles: Map<string, string>,
  imageUnavailableText: string,
): DocsExporterDocx['mappings'] => ({
  ...docxDefaultSchemaMappings,
  blockMapping: {
    ...docxDefaultSchemaMappings.blockMapping,
    callout: blockMappingCalloutDocx,
    // We're reusing the file block mapping for PDF blocks; both share the same
    // implementation signature, so we can reuse the handler directly.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    pdf: docxDefaultSchemaMappings.blockMapping.file as any,
    // Renders the LaTeX as a native (editable) Word equation.
    mathBlock: mathBlockMapping,
    // Renders the Mermaid source to a PNG in the browser (async mapping).
    diagram: diagramBlockMapping,
    quote: blockMappingQuoteDocx,
    image: createBlockMappingImageDocx(imageUnavailableText),
    uploadLoader: blockMappingUploadLoaderDocx,
    // Replaced by a list of links before export, see expandDocChildrenBlocks
    docChildren: () => new Paragraph(''),
    table: (block, exporter, nestedLevel, numberedListIndex) => {
      const columnWidths = Array.from(block.content.columnWidths, (width) =>
        typeof width === 'number' && Number.isFinite(width) && width > 0
          ? width
          : undefined,
      );

      return getBlockMappingFunction(
        docxDefaultSchemaMappings.blockMapping.table,
      )(
        {
          ...block,
          content: {
            ...block.content,
            columnWidths: fitColumnWidths(columnWidths, PAGE_CONTENT_WIDTH),
          },
        },
        exporter,
        nestedLevel,
        numberedListIndex,
      );
    },
  },
  inlineContentMapping: {
    ...docxDefaultSchemaMappings.inlineContentMapping,
    interlinkingLinkInline:
      createInlineContentMappingInterlinkingLinkDocx(interlinkTitles),
    mentionSearchInline: inlineContentMappingMentionSearchDocx,
    userMentionInline: inlineContentMappingUserMentionDocx,
    // Renders inline math as a native (editable) Word equation.
    math: inlineMathMapping,
  },
  styleMapping: {
    ...docxDefaultSchemaMappings.styleMapping,
    // Switch to core PDF "Courier" font to avoid relying on GeistMono
    // that is not available in italics
    code: (enabled?: boolean) =>
      enabled
        ? {
            font: 'Courier New',
            shading: { fill: 'DCDCDC' },
          }
        : {},
  },
});
