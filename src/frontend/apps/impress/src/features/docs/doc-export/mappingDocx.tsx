import { renderDiagramToImage } from '@blocknote/diagram-block';
import { createDiagramBlockMapping } from '@blocknote/diagram-block/docx-exporter';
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
import { getBlockMappingFunction } from './utils';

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
    // Renders the Mermaid source to a PNG: the SVG embedded by default is blank
    // in the viewers that do not support it.
    diagram: createDiagramBlockMapping({ renderDiagram: renderDiagramToImage }),
    quote: blockMappingQuoteDocx,
    image: createBlockMappingImageDocx(imageUnavailableText),
    uploadLoader: blockMappingUploadLoaderDocx,
    // Replaced by a list of links before export, see expandDocChildrenBlocks
    docChildren: () => new Paragraph(''),
    table: (block, exporter, nestedLevel, numberedListIndex) => {
      /**
       * Nan values are not supported, so we need to replace them with undefined
       * to avoid issues during the export.
       */
      const { columnWidths } = block.content;
      const hasNaN = columnWidths.some(
        (width) => typeof width === 'number' && Number.isNaN(width),
      );
      if (hasNaN) {
        block.content.columnWidths = columnWidths.map((width) =>
          typeof width === 'number' && Number.isNaN(width) ? undefined : width,
        );
      }

      return getBlockMappingFunction(
        docxDefaultSchemaMappings.blockMapping.table,
      )(block, exporter, nestedLevel, numberedListIndex);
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
