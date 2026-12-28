import { afterEach, describe, expect, it, vi } from 'vitest';

import { findFirstVisibleChange, scrollToFirstVisibleChange } from '../utils';

const USER = 'data-user-ids=\'["user"]\'';

/** A comparison as the preview renders it: blocks holding change marks. */
const createPreview = (blocks: string) => {
  const root = document.createElement('div');
  root.innerHTML = blocks;
  return root;
};

const block = (content: string) =>
  `<div class="bn-block-outer"><div class="bn-block-content">${content}</div></div>`;

describe('findFirstVisibleChange', () => {
  it('skips the empty paragraphs added and the attributes written again', () => {
    const root = createPreview(
      `<ins ${USER}>${block('<p></p>')}</ins>` +
        `<div ${USER} data-type="attributes">${block('<p>Same</p>')}</div>` +
        block(`<p>Old <ins ${USER}>new text</ins></p>`),
    );

    expect(findFirstVisibleChange(root)?.textContent).toBe('new text');
  });

  it('takes a removed text, or a media without text', () => {
    expect(
      findFirstVisibleChange(
        createPreview(block(`<p><del ${USER}>gone</del></p>`)),
      )?.tagName,
    ).toBe('DEL');
    expect(
      findFirstVisibleChange(
        createPreview(`<ins ${USER}>${block('<img src="a.png" />')}</ins>`),
      )?.tagName,
    ).toBe('INS');
  });

  it('falls back to a block whose attributes changed', () => {
    const root = createPreview(
      `<div ${USER} data-type="attributes">${block('<p>Checked</p>')}</div>`,
    );

    expect(findFirstVisibleChange(root)?.getAttribute('data-type')).toBe(
      'attributes',
    );
  });

  it('finds nothing when no change shows anything', () => {
    expect(
      findFirstVisibleChange(createPreview(`<ins ${USER}>${block('')}</ins>`)),
    ).toBeUndefined();
  });
});

describe('scrollToFirstVisibleChange', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('centres the block of the first text edited', () => {
    const root = createPreview(
      `<ins ${USER}>${block('<p></p>')}</ins>` +
        block(`<p>Old <ins ${USER}>new text</ins></p>`),
    );
    // jsdom lays nothing out: every block gets a box
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 100,
      height: 20,
    } as DOMRect);
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;

    scrollToFirstVisibleChange(root);

    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView.mock.contexts[0]).toBe(
      root.querySelectorAll('.bn-block-content')[1],
    );
    expect(scrollIntoView).toHaveBeenCalledWith(
      expect.objectContaining({ block: 'center' }),
    );
  });
});
