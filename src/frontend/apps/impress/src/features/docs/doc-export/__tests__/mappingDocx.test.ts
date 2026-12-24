import { DOCXExporter } from '@blocknote/xl-docx-exporter';
import { describe, expect, it } from 'vitest';

import { blockNoteSchema } from '@/docs/doc-editor/components/BlockNoteEditor';
import { DocsBlockNoteEditor } from '@/docs/doc-editor/types';

import { getDocxDocsSchemaMappings } from '../mappingDocx';

type DocsDocument = DocsBlockNoteEditor['document'];

const tableColumnWidths = async (columnWidths: (number | undefined)[]) => {
  const blocks = [
    {
      id: 'table-1',
      type: 'table',
      props: {},
      content: {
        type: 'tableContent',
        columnWidths,
        rows: [
          {
            cells: columnWidths.map((_, index) => [
              { type: 'text', text: `Column ${index + 1}`, styles: {} },
            ]),
          },
        ],
      },
      children: [],
    },
  ] as unknown as DocsDocument;

  const [table] = await new DOCXExporter(
    blockNoteSchema,
    getDocxDocsSchemaMappings(new Map(), 'Image unavailable'),
  ).transformBlocks(blocks);

  return (table as unknown as { columnWidths: number[] }).columnWidths;
};

describe('getDocxDocsSchemaMappings', () => {
  it('uses the default width for a zero-width column', async () => {
    // 120px and 200px are converted to twips: width * 0.75 * 20
    await expect(tableColumnWidths([200, 0, 120])).resolves.toEqual([
      3000, 1800, 1800,
    ]);
  });

  it('uses the default width for a missing entry in a sparse width list', async () => {
    const columnWidths = Array<number | undefined>(3);
    columnWidths[0] = 200;
    columnWidths[2] = 120;

    await expect(tableColumnWidths(columnWidths)).resolves.toEqual([
      3000, 1800, 1800,
    ]);
  });

  it('scales the columns of a table wider than the page', async () => {
    await expect(tableColumnWidths([800, 800])).resolves.toEqual([4500, 4500]);
  });

  it('keeps narrow columns visible when scaling down', async () => {
    await expect(tableColumnWidths([35, 22000])).resolves.toEqual([15, 8985]);
  });

  it('keeps room for columns without a width when scaling down', async () => {
    await expect(tableColumnWidths([480, undefined, 600])).resolves.toEqual([
      3600, 900, 4500,
    ]);
  });
});
