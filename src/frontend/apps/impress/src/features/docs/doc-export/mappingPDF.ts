import {
  inlineMathMapping,
  mathBlockMapping,
} from '@blocknote/math-block/typst-exporter';
import { typstDefaultSchemaMappings } from '@blocknote/xl-pdf-exporter';

import {
  blockMappingCalloutPDF,
  blockMappingDiagramPDF,
  blockMappingUploadLoaderPDF,
  createBlockMappingImagePDF,
} from './blocks-mapping';
import {
  createInlineContentMappingInterlinkingLinkPDF,
  inlineContentMappingMentionSearchPDF,
  inlineContentMappingUserMentionPDF,
} from './inline-content-mapping';
import { DocsExporterPDF } from './types';
import { fitColumnWidths, getBlockMappingFunction } from './utils';

/**
 * Width available for the content on an A4 page with the default 48pt
 * margins of the Typst exporter, in pixels.
 */
const PAGE_CONTENT_WIDTH = (595 - 2 * 48) / 0.75;

export const getPdfDocsSchemaMappings = (
  interlinkTitles: Map<string, string>,
  imageUnavailableText: string,
): DocsExporterPDF['mappings'] => ({
  ...typstDefaultSchemaMappings,
  blockMapping: {
    ...typstDefaultSchemaMappings.blockMapping,
    callout: blockMappingCalloutPDF,
    image: createBlockMappingImagePDF(imageUnavailableText),
    // We're using the file block mapping for PDF blocks
    // The types don't match exactly but the implementation is compatible
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    pdf: typstDefaultSchemaMappings.blockMapping.file as any,
    table: (block, ...args) =>
      getBlockMappingFunction(typstDefaultSchemaMappings.blockMapping.table)(
        {
          ...block,
          content: {
            ...block.content,
            columnWidths: fitColumnWidths(
              block.content.columnWidths,
              PAGE_CONTENT_WIDTH,
            ),
          },
        },
        ...args,
      ),
    uploadLoader: blockMappingUploadLoaderPDF,
    // Replaced by a list of links before export, see expandDocChildrenBlocks
    docChildren: () => '',
    // Renders the LaTeX as a native Typst equation.
    mathBlock: mathBlockMapping,
    // Renders the Mermaid source to an embedded vector SVG.
    diagram: blockMappingDiagramPDF,
  },
  inlineContentMapping: {
    ...typstDefaultSchemaMappings.inlineContentMapping,
    interlinkingLinkInline:
      createInlineContentMappingInterlinkingLinkPDF(interlinkTitles),
    mentionSearchInline: inlineContentMappingMentionSearchPDF,
    userMentionInline: inlineContentMappingUserMentionPDF,
    math: inlineMathMapping,
  },
});
