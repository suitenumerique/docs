import { expect, test } from '@playwright/test';

import { createDoc, verifyDocName } from './utils-common';
import { getEditor, openSuggestionMenu } from './utils-editor';
import { addChild, navigateToPageFromTree } from './utils-sub-pages';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test.describe('Doc Editor - Children block', () => {
  test('it lists the sub-docs of the doc and follows the tree', async ({
    page,
    browserName,
  }) => {
    const [parentTitle] = await createDoc(
      page,
      'children-block-parent',
      browserName,
      1,
    );
    await verifyDocName(page, parentTitle);

    await openSuggestionMenu({ page, suggestion: 'Sub-docs' });

    const editor = await getEditor({ page });
    await expect(editor.getByText('No sub-docs yet')).toBeVisible();

    const firstChild = await addChild({
      page,
      browserName,
      docParent: parentTitle,
      docName: 'children-block-first',
    });
    await navigateToPageFromTree({ page, title: parentTitle });

    const secondChild = await addChild({
      page,
      browserName,
      docParent: parentTitle,
      docName: 'children-block-second',
    });
    await navigateToPageFromTree({ page, title: parentTitle });

    const links = page.locator('.--docs--doc-children').getByRole('link');
    await expect(links).toHaveCount(2);
    await expect(links.nth(0)).toContainText(firstChild);
    await expect(links.nth(1)).toContainText(secondChild);

    await links.nth(1).click();
    await verifyDocName(page, secondChild);
  });

  test('it is selected and deleted with the keyboard', async ({
    page,
    browserName,
  }) => {
    const [docTitle] = await createDoc(
      page,
      'children-block-keyboard',
      browserName,
      1,
    );
    await verifyDocName(page, docTitle);

    await openSuggestionMenu({ page, suggestion: 'Sub-docs' });

    const editor = await getEditor({ page });
    const emptyState = editor.getByText('No sub-docs yet');
    await expect(emptyState).toBeVisible();

    // The cursor is in the paragraph that follows the block
    await page.keyboard.press('ArrowUp');

    const selectedBlock = editor
      .locator('.ProseMirror-selectednode')
      .filter({ hasText: 'No sub-docs yet' });
    await expect(selectedBlock).toBeVisible();

    // The selection is drawn as a ring on an ::after overlay
    const ring = await emptyState.evaluate((element) => {
      const { content, boxShadow } = getComputedStyle(
        element.parentElement as HTMLElement,
        '::after',
      );
      return { content, boxShadow };
    });
    expect(ring.content).not.toBe('none');
    expect(ring.boxShadow).not.toBe('none');

    await page.keyboard.press('Backspace');
    await expect(emptyState).toBeHidden();
  });
});
