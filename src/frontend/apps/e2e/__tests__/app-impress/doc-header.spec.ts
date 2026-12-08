import { expect, test } from '@playwright/test';

import {
  clickInDocOptionMenu,
  clickInEditorMenu,
  createDoc,
  getGridRow,
  goToGridDoc,
  mockedDocument,
  verifyDocName,
} from './utils-common';
import { writeInEditor } from './utils-editor';
import {
  connectOtherUserToDoc,
  mockedAccesses,
  mockedInvitations,
  updateShareLink,
} from './utils-share';
import {
  createRootSubPage,
  getTreeRow,
  navigateToTopParentFromTree,
} from './utils-sub-pages';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test.describe('Doc Header', () => {
  test('toggles panel collapse from floating bar button', async ({
    page,
    browserName,
  }) => {
    const [docTitle] = await createDoc(
      page,
      'doc-floating-bar',
      browserName,
      1,
    );

    const cardCollapse = page.locator('.--docs--left-panel-collapse-button');
    const collapseButton = cardCollapse.getByTestId(
      'floating-bar-toggle-left-panel',
    );
    await expect(collapseButton).toBeVisible();

    // Panel open
    await expect(collapseButton).toHaveAttribute('aria-expanded', 'true');
    await expect(collapseButton.getByText(docTitle)).toBeHidden();

    // Collapse panel
    await collapseButton.click();
    await expect(collapseButton).toHaveAttribute('aria-expanded', 'false');
    await expect(cardCollapse.getByText(docTitle)).toBeHidden();

    // When the title is not visible in the viewport, the button should show the title
    const editor = await writeInEditor({ page, text: 'Lorem ipsum' });
    for (let i = 0; i < 25; i++) {
      await editor.press('Enter');
    }
    await writeInEditor({ page, text: 'Lorem ipsum 2' });
    await expect(cardCollapse.getByText(docTitle)).toBeVisible();

    // Expand panel and check the title is hidden again
    await collapseButton.click();
    await expect(collapseButton).toHaveAttribute('aria-expanded', 'true');
    await expect(cardCollapse.getByText(docTitle)).toBeHidden();
  });

  test('it checks the element are correctly displayed', async ({
    page,
    browserName,
  }) => {
    await createDoc(page, 'doc-update', browserName, 1);

    await writeInEditor({ page, text: 'Hello Content' });

    const card = page.getByLabel(
      'It is the card information about the document.',
    );

    const docTitle = card.getByRole('textbox', { name: 'Document title' });
    await expect(docTitle).toBeVisible();

    await page.getByRole('button', { name: 'Share' }).click();

    await page.getByTestId('doc-visibility').click();

    await page.getByRole('menuitemradio', { name: 'Public' }).click();

    await page.getByRole('button', { name: 'close' }).first().click();

    await expect(card.getByText('Public ·')).toBeVisible();
    await expect(card.getByText('Owner ·')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Share' })).toBeVisible();
    await page
      .getByRole('button', { name: 'Open the document options' })
      .click();
    await expect(
      page.getByRole('menuitem', { name: 'Download' }),
    ).toBeVisible();
    await expect(page.getByText('Word count: 2 words').first()).toBeVisible();
  });

  test('it updates the title doc and check the broadcast', async ({
    page,
    browserName,
  }) => {
    const [docTitle] = await createDoc(
      page,
      'doc-title-update',
      browserName,
      1,
    );

    await writeInEditor({ page, text: 'Hello Content' });

    await page.getByRole('button', { name: 'Share' }).click();
    await updateShareLink(page, 'Public', 'Editing');

    const docUrl = page.url();

    const { otherPage, cleanup } = await connectOtherUserToDoc({
      docUrl,
      browserName,
      withoutSignIn: true,
      docTitle,
    });

    await expect(otherPage.getByText('Hello Content')).toBeVisible();

    // Wait for other page to broadcast sync
    await page.waitForTimeout(1000);

    await page.keyboard.press('Escape');
    const elTitle = page.getByRole('textbox', { name: 'Document title' });
    await expect(elTitle).toBeVisible();
    await elTitle.fill('Hello World');
    await elTitle.blur();

    // Wait for other page to broadcast sync
    await page.waitForTimeout(1000);

    // Check other user page
    await verifyDocName(otherPage, 'Hello World');

    const elTitleOther = otherPage.getByRole('textbox', {
      name: 'Document title',
    });
    await elTitleOther.fill('Hello Other World');
    await elTitleOther.blur();

    // Check first user page
    await verifyDocName(page, 'Hello Other World');

    await cleanup();
  });

  test('it pastes plain text in the title without keeping formatting', async ({
    page,
    browserName,
  }) => {
    await createDoc(page, 'doc-title-paste', browserName, 1);

    const docTitle = page.getByRole('textbox', { name: 'Document title' });
    await docTitle.click();
    await page.keyboard.press('Control+a');

    await page.evaluate(() => {
      const el = document.querySelector('[aria-label="Document title"]');
      if (!el) {
        return;
      }

      const dt = new DataTransfer();
      dt.setData('text/plain', 'Pasted plain text');
      dt.setData('text/html', '<b><em>Pasted plain text</em></b>');
      el.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }),
      );
    });

    await docTitle.blur();
    await expect(docTitle).toHaveText('Pasted plain text');
    // Ensure formatting tags from text/html were not inserted.
    await expect(docTitle.locator('b, em, strong, i')).toHaveCount(0);
  });

  test('it updates the title doc adding a leading emoji', async ({
    page,
    browserName,
  }) => {
    await createDoc(page, 'doc-update-emoji', browserName, 1);

    const emojiPicker = page.locator('.--docs--doc-title').getByRole('button');
    const docHeader = page.getByLabel(
      'It is the card information about the document.',
    );
    const addEmoji = docHeader.getByRole('button', { name: 'Add emoji' });
    const removeEmoji = docHeader.getByRole('button', {
      name: 'Remove emoji',
    });

    // Top parent should not have emoji picker
    await expect(emojiPicker).toBeHidden();
    await expect(addEmoji).toBeHidden();
    await expect(removeEmoji).toBeHidden();
    await page.keyboard.press('Escape');

    const { name: docChild } = await createRootSubPage(
      page,
      browserName,
      'doc-update-emoji-child',
    );

    await verifyDocName(page, docChild);

    // Emoji picker should be hidden initially
    await expect(emojiPicker).toBeHidden();

    // Add emoji
    await expect(removeEmoji).toBeHidden();
    await addEmoji.click();
    await page
      .getByRole('gridcell', { name: 'Smiling face with heart-eyes' })
      .click();
    // The 1 April the emoji is a fish
    await expect(emojiPicker).toHaveText(/😍|🐟/);

    // Change emoji
    await emojiPicker.click({
      delay: 100,
    });
    await page
      .getByRole('gridcell', { name: 'Grinning face', exact: true })
      .click();
    await expect(emojiPicker).toHaveText('😀');

    // Update title
    const docTitle = page.getByRole('textbox', { name: 'Document title' });
    await docTitle.fill('Hello Emoji World');
    await docTitle.blur();
    await verifyDocName(page, 'Hello Emoji World');

    // Check the tree
    const row = await getTreeRow(page, 'Hello Emoji World');
    await expect(row.getByText('😀')).toBeVisible();

    // Remove emoji
    await expect(addEmoji).toBeHidden();
    await removeEmoji.click();
    await expect(emojiPicker).toBeHidden();
  });

  test('it deletes the doc', async ({ page, browserName }) => {
    const [randomDoc] = await createDoc(page, 'doc-delete', browserName, 1);

    await clickInEditorMenu(page, 'Delete');

    await expect(
      page.getByRole('heading', { name: 'Delete a doc', exact: true }),
    ).toBeVisible();

    await expect(page.getByText(`This document will be`)).toBeVisible();

    await page
      .getByRole('button', {
        name: 'Delete document',
      })
      .click();

    await expect(
      page.getByText('The document has been deleted.'),
    ).toBeVisible();

    await expect(page.getByRole('button', { name: 'New do' })).toBeVisible();

    const row = page
      .getByLabel('Datagrid of the documents page 1')
      .getByRole('table')
      .getByRole('row')
      .filter({
        hasText: randomDoc,
      });

    await expect(row).toHaveCount(0);
  });

  test('it checks the options available if administrator', async ({ page }) => {
    await mockedDocument(page, {
      abilities: {
        accesses_create: true,
        accesses_manage: true, // Means admin
        accesses_view: true,
        destroy: false, // Means not owner
        link_configuration: true,
        versions_list: true,
        update: true,
        partial_update: true,
        retrieve: true,
      },
    });

    await mockedInvitations(page);
    await mockedAccesses(page);

    await goToGridDoc(page);

    await expect(
      page.getByRole('textbox', { name: 'Document title' }),
    ).toContainText('Mocked document');

    await page.getByLabel('Open the document options').click();

    await expect(
      page.getByRole('menuitem', { name: 'Download' }),
    ).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeHidden();

    // Click somewhere else to close the options
    await page.locator('body').click({ position: { x: 0, y: 0 } });

    await page.getByRole('button', { name: 'Share' }).click();

    const shareModal = page.getByRole('dialog', {
      name: 'Share the document',
    });
    await expect(shareModal).toBeVisible();
    await expect(page.getByText('Share the document')).toBeVisible();

    const invitationCard = shareModal.getByLabel('List invitation card');
    await expect(invitationCard).toBeVisible();
    await expect(
      invitationCard.getByText('test.test@invitation.test').first(),
    ).toBeVisible();
    const invitationRole = invitationCard.getByTestId('doc-role-dropdown');
    await expect(invitationRole).toBeVisible();

    await invitationRole.click();

    await page.getByRole('menuitemradio', { name: 'Remove access' }).click();
    await expect(invitationCard).toBeHidden();

    const memberCard = shareModal.getByLabel('List members card');
    const roles = memberCard.getByTestId('doc-role-dropdown');
    await expect(memberCard).toBeVisible();
    await expect(
      memberCard.getByText('test.test@accesses.test').first(),
    ).toBeVisible();
    await expect(roles).toBeVisible();

    await roles.click();
    await expect(
      page.getByRole('menuitemradio', { name: 'Remove access' }),
    ).toBeEnabled();
  });

  test('it checks the options available if editor', async ({ page }) => {
    await mockedDocument(page, {
      abilities: {
        accesses_manage: false, // Means not admin
        accesses_view: true,
        destroy: false, // Means not owner
        link_configuration: false,
        versions_list: true,
        update: true,
        partial_update: true, // Means editor
        retrieve: true,
      },
    });

    await mockedInvitations(page, {
      abilities: {
        destroy: false,
        update: false,
        partial_update: false,
        retrieve: true,
      },
    });
    await mockedAccesses(page);

    await goToGridDoc(page);

    await expect(
      page.getByRole('textbox', { name: 'Document title' }),
    ).toContainText('Mocked document');

    await page.getByLabel('Open the document options').click();

    await expect(
      page.getByRole('menuitem', { name: 'Download' }),
    ).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeHidden();

    // Click somewhere else to close the options
    await page.locator('body').click({ position: { x: 0, y: 0 } });

    await page.getByRole('button', { name: 'Share' }).click();

    const shareModal = page.getByRole('dialog', {
      name: 'Share the document',
    });
    await expect(shareModal).toBeVisible();
    await expect(page.getByText('Share the document')).toBeVisible();

    await expect(page.getByPlaceholder('Type a name or email')).toBeHidden();

    const invitationCard = shareModal.getByLabel('List invitation card');
    await expect(invitationCard).toBeVisible();
    await expect(
      invitationCard.getByText('test.test@invitation.test').first(),
    ).toBeVisible();
    await expect(invitationCard.getByLabel('Document role text')).toBeVisible();
    await expect(
      invitationCard.getByRole('button', { name: 'more_horiz' }),
    ).toBeHidden();

    const memberCard = shareModal.getByLabel('List members card');
    await expect(memberCard.getByText('test.test@accesses.test')).toBeVisible();
    await expect(memberCard.getByLabel('Document role text')).toBeVisible();
    await expect(
      memberCard.getByRole('button', { name: 'more_horiz' }),
    ).toBeHidden();
  });

  test('it checks the options available if reader', async ({ page }) => {
    await mockedDocument(page, {
      abilities: {
        accesses_manage: false, // Means not admin
        accesses_view: true,
        destroy: false, // Means not owner
        link_configuration: false,
        versions_list: true,
        update: false,
        partial_update: false, // Means not editor
        retrieve: true,
      },
    });

    await mockedInvitations(page, {
      abilities: {
        destroy: false,
        update: false,
        partial_update: false,
        retrieve: true,
      },
    });
    await mockedAccesses(page);

    await goToGridDoc(page);

    await expect(
      page.getByRole('heading', { name: 'Mocked document' }),
    ).toBeVisible();

    await page.getByLabel('Open the document options').click();

    await expect(
      page.getByRole('menuitem', { name: 'Download' }),
    ).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeHidden();

    // Click somewhere else to close the options
    await page.locator('body').click({ position: { x: 0, y: 0 } });

    await page.getByRole('button', { name: 'Share' }).click();

    const shareModal = page.getByRole('dialog', {
      name: 'Share the document',
    });
    await expect(page.getByText('Share the document')).toBeVisible();

    await expect(page.getByPlaceholder('Type a name or email')).toBeHidden();

    const invitationCard = shareModal.getByLabel('List invitation card');
    await expect(invitationCard).toBeVisible();
    await expect(
      invitationCard.getByText('test.test@invitation.test').first(),
    ).toBeVisible();
    await expect(invitationCard.getByLabel('Document role text')).toBeVisible();
    await expect(
      invitationCard.getByRole('button', { name: 'more_horiz' }),
    ).toBeHidden();

    const memberCard = shareModal.getByLabel('List members card');
    await expect(memberCard.getByText('test.test@accesses.test')).toBeVisible();
    await expect(memberCard.getByLabel('Document role text')).toBeVisible();
    await expect(
      memberCard.getByRole('button', { name: 'more_horiz' }),
    ).toBeHidden();
  });

  test('it checks the copy link button', async ({ page, browserName }) => {
    test.skip(
      browserName === 'webkit',
      'navigator.clipboard is not working with webkit and playwright',
    );
    await mockedDocument(page, {
      abilities: {
        destroy: false, // Means owner
        link_configuration: true,
        versions_list: true,
        accesses_manage: false,
        accesses_view: false,
        update: true,
        partial_update: true,
        retrieve: true,
      },
    });

    await goToGridDoc(page);

    const shareButton = page.getByRole('button', {
      name: 'Share',
      exact: true,
    });

    await shareButton.click();
    await page.getByRole('button', { name: 'Copy link' }).click();
    await expect(page.getByText('Link Copied !')).toBeVisible();

    const handle = await page.evaluateHandle(() =>
      navigator.clipboard.readText(),
    );
    const clipboardContent = await handle.jsonValue();

    const url = page.url();
    expect(clipboardContent.trim()).toMatch(url);
  });

  test('it stars a document', async ({ page, browserName }) => {
    await createDoc(page, `Star doc`, browserName);

    // Star
    await clickInEditorMenu(page, 'Star');
    await expect(page.getByText('This document is starred')).toBeVisible();

    // UnStar
    await clickInEditorMenu(page, 'Unstar');
    await expect(page.getByText('This document is starred')).toBeHidden();
  });

  test('it duplicates a document', async ({ page, browserName }) => {
    const [docTitle] = await createDoc(page, `Duplicate doc`, browserName);

    await writeInEditor({
      page,
      text: 'Hello Duplicated World',
    });

    await clickInEditorMenu(page, 'Duplicate');

    const toast = page.getByRole('status').filter({
      hasText: 'Document duplicated to My docs',
    });
    await expect(toast).toBeVisible();
    await toast.getByRole('link', { name: 'Open' }).click();

    const duplicateTitle = docTitle + ' (copy)';
    await verifyDocName(page, duplicateTitle);

    await page.goto('/');

    const row = await getGridRow(page, duplicateTitle);

    await expect(row.getByText(duplicateTitle)).toBeVisible();

    await clickInDocOptionMenu(page, row, 'Duplicate');

    const gridToast = page.getByRole('status').filter({
      has: page.getByText('Document duplicated', { exact: true }),
    });
    await expect(gridToast).toBeVisible();
    await gridToast.getByRole('link', { name: 'Open' }).click();

    const duplicateDuplicateTitle = duplicateTitle + ' (copy)';
    await verifyDocName(page, duplicateDuplicateTitle);
    await expect(page.getByText('Hello Duplicated World')).toBeVisible();
  });

  test('it duplicates a child document', async ({ page, browserName }) => {
    await createDoc(page, `Duplicate doc`, browserName);

    const { name: childTitle } = await createRootSubPage(
      page,
      browserName,
      'Duplicate doc - child',
    );

    const editor = page.locator('.ProseMirror');
    await editor.click();
    await editor.fill('Hello Duplicated World');

    const duplicateTitle = childTitle + ' (copy)';
    const docTree = page.getByTestId('doc-tree');
    const currentUrl = page.url();

    const child = docTree
      .getByRole('treeitem')
      .locator('.--docs-sub-page-item')
      .filter({
        hasText: childTitle,
      });

    await child.hover();
    await clickInDocOptionMenu(page, child, 'Duplicate');

    await expect(page).not.toHaveURL(currentUrl);

    await verifyDocName(page, duplicateTitle);

    await expect(
      page.getByTestId('doc-tree').getByText(duplicateTitle),
    ).toBeVisible();

    // The toast lets the user undo the duplication and go back to the original document
    const toast = page.getByRole('status').filter({
      has: page.getByText('Document duplicated', { exact: true }),
    });
    await expect(toast).toBeVisible();
    await toast.getByRole('button', { name: 'Undo' }).click();

    await expect(page).toHaveURL(currentUrl);
    await verifyDocName(page, childTitle);
    await expect(
      page.getByTestId('doc-tree').getByText(duplicateTitle),
    ).toBeHidden();
  });

  test('it asks whether to duplicate subdocuments when the document has some', async ({
    page,
    browserName,
  }) => {
    const [docTitle] = await createDoc(
      page,
      `Duplicate doc parent`,
      browserName,
    );

    const { name: childTitle } = await createRootSubPage(
      page,
      browserName,
      'Duplicate doc parent - child',
    );

    await navigateToTopParentFromTree({ page });
    await verifyDocName(page, docTitle);

    // The document has a subdocument, so a confirmation modal is shown
    await clickInEditorMenu(page, 'Duplicate');
    const modal = page.getByRole('dialog', {
      name: 'Duplicate',
    });
    await expect(modal).toBeVisible();
    const subdocsCheckbox = modal.getByRole('checkbox', {
      name: 'Duplicate subdocs',
    });
    await expect(subdocsCheckbox).toBeChecked();

    // Duplicate with subdocuments included (default)
    await modal
      .getByRole('button', { name: 'Confirm the duplicate action' })
      .click();
    await expect(modal).toBeHidden();

    const toast = page.getByRole('status').filter({
      hasText: 'Document duplicated to My docs',
    });
    await expect(toast).toBeVisible();
    await toast.getByRole('link', { name: 'Open' }).click();

    const duplicateTitle = docTitle + ' (copy)';
    await verifyDocName(page, duplicateTitle);
    await expect(
      page.getByTestId('doc-tree').getByText(childTitle),
    ).toBeVisible();

    // Duplicate again from the tree root, this time excluding the subdocuments
    const rootItem = page.getByTestId('doc-tree-root-item');
    await rootItem.hover();
    await clickInDocOptionMenu(page, rootItem, 'Duplicate');
    await expect(modal).toBeVisible();
    await modal.getByText('Duplicate subdocs').click();
    await expect(subdocsCheckbox).not.toBeChecked();
    const duplicateRequest = page.waitForRequest(
      (request) =>
        request.url().includes('/duplicate/') && request.method() === 'POST',
    );
    await modal
      .getByRole('button', { name: 'Confirm the duplicate action' })
      .click();
    expect((await duplicateRequest).postDataJSON()).toMatchObject({
      with_descendants: false,
    });
    await expect(modal).toBeHidden();

    await expect(
      toast.getByText('Document duplicated to My docs'),
    ).toBeVisible();
    await toast.getByRole('link', { name: 'Open' }).click();

    const duplicateWithoutSubdocsTitle = duplicateTitle + ' (copy)';
    await verifyDocName(page, duplicateWithoutSubdocsTitle);
    await expect(
      page.getByTestId('doc-tree').getByText(childTitle),
    ).toBeHidden();
  });
});
