import { Locator, expect, test } from '@playwright/test';

import { createDoc, verifyDocName } from './utils-common';
import { updateShareLink } from './utils-share';
import {
  createRootSubPage,
  navigateToTopParentFromTree,
} from './utils-sub-pages';

/**
 * Whether the element is what the pointer hits at its center: `toBeVisible`
 * does not see an element clipped by an `overflow: hidden` ancestor or hidden
 * behind another one.
 */
const isOnTop = (locator: Locator) =>
  locator.evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    const hit = document.elementFromPoint(left + width / 2, top + height / 2);
    return !!hit && element.contains(hit);
  });

test.describe('Inherited share accesses', () => {
  test('it checks inherited accesses', async ({ page, browserName }) => {
    await page.goto('/');
    const [parentTitle] = await createDoc(page, 'root-doc', browserName, 1);

    // Wait for and intercept the POST request to create a new page
    await createRootSubPage(page, browserName, 'sub-page');

    await page.getByRole('button', { name: 'Share' }).click();
    await expect(
      page.getByText('People with access via the parent document'),
    ).toBeVisible();

    const users = page.locator('.--docs--doc-share-member-item');
    await expect(users).toBeVisible();
    await expect(
      users.getByText(
        process.env[`SIGN_IN_USERNAME_${browserName.toUpperCase()}`] || '',
      ),
    ).toBeVisible();
    await expect(users.getByText('Owner')).toBeVisible();

    await page
      .locator('.--docs--doc-inherited-share-content')
      .getByRole('link')
      .click();

    await page.getByRole('button', { name: 'close' }).first().click();

    await verifyDocName(page, parentTitle);
  });

  test('it checks if the link is inherited', async ({ page, browserName }) => {
    await page.goto('/');
    // Create root doc
    await createDoc(page, 'root-doc', browserName, 1);

    // Update share link
    await page.getByRole('button', { name: 'Share' }).click();
    await updateShareLink(page, 'Connected', 'Reading');
    await page.getByRole('button', { name: 'OK' }).click();

    // Create sub page
    await createRootSubPage(page, browserName, 'sub-page');

    // Verify share link is like the parent document
    await page.getByRole('button', { name: 'Share' }).click();
    const docVisibilityCard = page.getByLabel('Doc visibility card');

    await expect(docVisibilityCard.getByText('Connected')).toBeVisible();
    await expect(docVisibilityCard.getByText('Reading')).toBeVisible();

    await docVisibilityCard.getByText('Reading').click();
    await page.getByRole('menuitemradio', { name: 'Editing' }).click();

    await expect(docVisibilityCard.getByText('Reading')).toBeHidden();
    await expect(docVisibilityCard.getByText('Editing')).toBeVisible();

    // Verify inherited link
    await docVisibilityCard.getByText('Connected').click();
    await expect(
      page.getByRole('menuitemradio', { name: 'Private' }),
    ).toBeDisabled();

    // Update child link
    await page.getByRole('menuitemradio', { name: 'Public' }).click();

    await expect(docVisibilityCard.getByText('Connected')).toBeHidden();
    await expect(
      docVisibilityCard.getByText('Public', {
        exact: true,
      }),
    ).toBeVisible();

    await expect(
      docVisibilityCard.getByText(
        'The link sharing rules differ from the parent document',
      ),
    ).toBeVisible();

    // Restore inherited link
    await page.getByRole('button', { name: 'Restore' }).click();

    await expect(docVisibilityCard.getByText('Connected')).toBeVisible();
    await expect(docVisibilityCard.getByText('Reading')).toBeVisible();
    await expect(docVisibilityCard.getByText('Public')).toBeHidden();
    await expect(docVisibilityCard.getByText('Editing')).toBeHidden();
    await expect(
      docVisibilityCard.getByText(
        'The link sharing rules differ from the parent document',
      ),
    ).toBeHidden();
  });

  test('it shows in the tree the sub-pages whose link differs', async ({
    page,
    browserName,
  }) => {
    await page.goto('/');
    await createDoc(page, 'root-doc', browserName, 1);
    const { docTreeItem, name: subPageName } = await createRootSubPage(
      page,
      browserName,
      'sub-page',
    );
    const linkIcon = docTreeItem.getByRole('img', {
      name: /Link sharing differs from the parent document/,
    });
    const visibilityUpdated = page
      .getByText('The document visibility has been updated')
      .first();
    await expect(linkIcon).toBeHidden();

    // The sub-page opens wider than its private parent
    await page.getByRole('button', { name: 'Share' }).click();
    await updateShareLink(page, 'Connected');
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(linkIcon).toHaveAccessibleName(
      'Link sharing differs from the parent document: Connected, Reading',
    );

    // Its tooltip is not clipped by the tree
    await linkIcon.hover();
    const tooltip = page.locator('.c__tooltip', {
      hasText: 'Link sharing differs from the parent document',
    });
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toBeInViewport({ ratio: 1 });
    expect(await isOnTop(tooltip)).toBe(true);

    // A long title gets cut, not the icon
    const titleInput = page.getByRole('textbox', { name: 'Document title' });
    await titleInput.fill(`${subPageName} `.repeat(8), { force: true });
    await titleInput.blur();
    await expect(docTreeItem).toContainText(`${subPageName} ${subPageName}`);
    await expect(linkIcon).toBeInViewport({ ratio: 1 });
    expect(await isOnTop(linkIcon)).toBe(true);

    await page.getByRole('button', { name: 'Share' }).click();
    await page.getByTestId('doc-access-mode').click();
    await page.getByRole('menuitemradio', { name: 'Editing' }).click();
    await expect(visibilityUpdated).toBeVisible();
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(linkIcon).toHaveAccessibleName(
      'Link sharing differs from the parent document: Connected, Editing',
    );

    await page.getByRole('button', { name: 'Share' }).click();
    await updateShareLink(page, 'Public');
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(linkIcon).toHaveAccessibleName(
      'Link sharing differs from the parent document: Public, Editing',
    );

    // The parent catches up: the tree is reloaded and nothing differs any more
    await navigateToTopParentFromTree({ page });
    await page.getByRole('button', { name: 'Share' }).click();
    await updateShareLink(page, 'Public', 'Editing');
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(docTreeItem).toBeVisible();
    await expect(linkIcon).toBeHidden();

    // The parent closes again: the sub-page differs again
    await page.getByRole('button', { name: 'Share' }).click();
    await updateShareLink(page, 'Private');
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(linkIcon).toHaveAccessibleName(
      'Link sharing differs from the parent document: Public, Editing',
    );

    // The sub-page takes the link of its parent back
    await docTreeItem.click();
    await page.getByRole('button', { name: 'Share' }).click();
    await page.getByRole('button', { name: 'Restore' }).click();
    await expect(
      page.getByText('The document visibility restored.').first(),
    ).toBeVisible();
    await page.getByRole('button', { name: 'OK' }).click();
    await expect(docTreeItem).toBeVisible();
    await expect(linkIcon).toBeHidden();
  });
});
