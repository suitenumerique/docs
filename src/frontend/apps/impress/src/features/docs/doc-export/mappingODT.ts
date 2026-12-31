import { renderDiagramToImage } from '@blocknote/diagram-block';
import { createDiagramBlockMapping } from '@blocknote/diagram-block/odt-exporter';
import {
  inlineMathMapping,
  mathBlockMapping,
} from '@blocknote/math-block/odt-exporter';
import { odtDefaultSchemaMappings } from '@blocknote/xl-odt-exporter';
import React from 'react';

import {
  blockMappingCalloutODT,
  blockMappingUploadLoaderODT,
  createBlockMappingImageODT,
} from './blocks-mapping';
import {
  createInlineContentMappingInterlinkingLinkODT,
  inlineContentMappingMentionSearchODT,
  inlineContentMappingUserMentionODT,
} from './inline-content-mapping';
import { DocsExporterODT } from './types';

// Align default inline mappings to our editor inline schema without using `any`
const baseInlineMappings =
  odtDefaultSchemaMappings.inlineContentMapping as unknown as DocsExporterODT['mappings']['inlineContentMapping'];

export const getOdtDocsSchemaMappings = (
  interlinkTitles: Map<string, string>,
  imageUnavailableText: string,
): DocsExporterODT['mappings'] => ({
  ...odtDefaultSchemaMappings,
  blockMapping: {
    ...odtDefaultSchemaMappings.blockMapping,
    callout: blockMappingCalloutODT,
    image: createBlockMappingImageODT(imageUnavailableText),
    // We're reusing the file block mapping for PDF blocks
    // The types don't match exactly but the implementation is compatible
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    pdf: odtDefaultSchemaMappings.blockMapping.file as any,
    uploadLoader: blockMappingUploadLoaderODT,
    // Replaced by a list of links before export, see expandDocChildrenBlocks
    docChildren: () => React.createElement('text:p'),
    // Renders the LaTeX as a native (editable) ODF formula object.
    mathBlock: mathBlockMapping,
    // Renders the Mermaid source to a PNG: the SVG embedded by default is blank
    // in the viewers that do not support it.
    diagram: createDiagramBlockMapping({ renderDiagram: renderDiagramToImage }),
  },

  inlineContentMapping: {
    ...baseInlineMappings,
    interlinkingLinkInline:
      createInlineContentMappingInterlinkingLinkODT(interlinkTitles),
    mentionSearchInline: inlineContentMappingMentionSearchODT,
    userMentionInline: inlineContentMappingUserMentionODT,
    // Renders inline math as a native (editable) ODF formula object.
    math: inlineMathMapping,
  },
});
