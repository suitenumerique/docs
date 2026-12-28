import { renderDiagramToImage } from '@blocknote/diagram-block';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getDocxDocsSchemaMappings } from '../mappingDocx';
import { getOdtDocsSchemaMappings } from '../mappingODT';

vi.mock('@blocknote/diagram-block', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@blocknote/diagram-block')>()),
  // The rasterization needs a canvas, which jsdom does not have
  renderDiagramToImage: vi.fn(),
}));

const source = 'graph TD; A --> B';
const block = {
  id: 'diagram',
  type: 'diagram',
  props: {},
  content: source,
  children: [],
};
const exporter = {
  options: {},
  registerStyle: () => 'style',
  registerPicture: () => Promise.resolve('Pictures/diagram.png'),
};

describe('diagram block in the DOCX and ODT exports', () => {
  beforeEach(() => {
    vi.mocked(renderDiagramToImage)
      .mockReset()
      .mockResolvedValue({
        image: {
          mimeType: 'image/png',
          data: new Uint8Array([1]),
          width: 10,
          height: 10,
        },
      });
  });

  it.each([
    ['DOCX', getDocxDocsSchemaMappings(new Map(), '').blockMapping.diagram],
    ['ODT', getOdtDocsSchemaMappings(new Map(), '').blockMapping.diagram],
  ])('renders the diagram to a PNG in %s', async (_format, mapping) => {
    await (mapping as (...args: unknown[]) => unknown)(
      block,
      exporter,
      0,
      0,
      [],
    );

    expect(renderDiagramToImage).toHaveBeenCalledTimes(1);
    expect(vi.mocked(renderDiagramToImage).mock.calls[0][0]).toBe(source);
  });
});
