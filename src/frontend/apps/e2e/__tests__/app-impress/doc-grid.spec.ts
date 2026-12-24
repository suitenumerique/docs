import { expect, test } from '@playwright/test';

import {
  clickInDocOptionMenu,
  clickInEditorShareButton,
  createDoc,
  getGridRow,
  getOtherBrowserName,
  goToGridDoc,
  verifyDocName,
} from './utils-common';
import { addNewMember, connectOtherUserToDoc } from './utils-share';
import { createRootSubPage, navigateToPageFromTree } from './utils-sub-pages';

type SmallDoc = {
  id: string;
  title: string;
};

test.describe('Documents Grid mobile', () => {
  test.use({ viewport: { width: 500, height: 1200 } });

  test('it checks the grid when mobile', async ({ page }) => {
    await page.route(/.*\/documents\/.*/, async (route) => {
      const request = route.request();
      if (request.method().includes('GET') && request.url().includes('page=')) {
        await route.fulfill({
          json: {
            count: 1,
            next: null,
            previous: null,
            results: [
              {
                id: 'b7fd9d9b-0642-4b4f-8617-ce50f69519ed',
                title: 'My mocked document',
                accesses: [
                  {
                    id: '8c1e047a-24e7-4a80-942b-8e9c7ab43e1f',
                    user: {
                      id: '7380f42f-02eb-4ad5-b8f0-037a0e66066d',
                      email: 'test.test@test.test',
                      full_name: 'John Doe',
                      short_name: 'John',
                    },
                    team: '',
                    role: 'owner',
                    abilities: {
                      destroy: false,
                      update: false,
                      partial_update: false,
                      retrieve: true,
                      set_role_to: [],
                    },
                  },
                ],
                abilities: {
                  attachment_upload: true,
                  destroy: true,
                  link_configuration: true,
                  accesses_manage: true,
                  partial_update: true,
                  retrieve: true,
                  update: true,
                  versions_list: true,
                },
                link_role: 'reader',
                link_reach: 'public',
                created_at: '2024-10-07T13:02:41.085298Z',
                updated_at: '2024-10-07T13:30:21.829690Z',
                user_roles: ['owner'],
              },
            ],
          },
        });
      } else {
        await route.continue();
      }
    });

    await page.goto('/');

    const docsGrid = page.getByTestId('docs-grid');
    await expect(docsGrid).toBeVisible();
    await expect(page.getByTestId('grid-loader')).toBeHidden();

    const rows = docsGrid.getByRole('listitem');
    const row = rows.filter({
      hasText: 'My mocked document',
    });

    await expect(row.getByTestId('doc-title')).toHaveText('My mocked document');
  });
});

test.describe('Document grid item options', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('it checks the share modal', async ({ page, browserName }) => {
    const [docTitle] = await createDoc(page, `check share modal`, browserName);

    await page.goto('/');

    await expect(page.getByText(docTitle)).toBeVisible();
    const row = await getGridRow(page, docTitle);
    await clickInDocOptionMenu(page, row, 'Share');

    await expect(
      page.getByRole('dialog').getByText('Share the document'),
    ).toBeVisible();
  });

  test('it stars a document', async ({ page, browserName }) => {
    const [docTitle] = await createDoc(page, `Favorite doc`, browserName);
    const [docTitle2] = await createDoc(page, `Not Favorite doc`, browserName);

    await page.getByRole('link', { name: 'Back to homepage' }).click();

    const row = await getGridRow(page, docTitle);

    // Star
    await clickInDocOptionMenu(page, row, 'Star');

    // Check is starred
    await expect(row.getByText(/This document is starred/)).toBeVisible();
    await expect(page.getByText(docTitle2)).toBeVisible();

    await page.getByRole('link', { name: 'Starred', exact: true }).click();
    await expect(row.getByText(/This document is starred/)).toBeVisible();
    await expect(page.getByText(docTitle2)).toBeHidden();

    // Unstar
    await clickInDocOptionMenu(page, row, 'Unstar');
    await expect(row).toBeHidden();

    // Check is unstarred
    await page.getByRole('link', { name: 'Recent', exact: true }).click();
    await expect(row).toBeVisible();
    await expect(row.getByText(/This document is starred/)).toBeHidden();
  });

  test('it deletes the document', async ({ page, browserName }) => {
    const [docTitle] = await createDoc(page, `delete doc`, browserName);

    await verifyDocName(page, docTitle);

    await page.goto('/');

    await expect(page.getByText(docTitle)).toBeVisible();
    const row = await getGridRow(page, docTitle);

    await clickInDocOptionMenu(page, row, 'Delete');

    await expect(
      page.getByRole('heading', { name: 'Delete a doc', exact: true }),
    ).toBeVisible();

    await page
      .getByRole('button', {
        name: 'Delete document',
      })
      .click();

    await expect(
      page.getByText('The document has been deleted.'),
    ).toBeVisible();

    await expect(
      page.getByLabel('Documents grid').getByText(docTitle),
    ).toBeHidden();
  });

  test('it checks the leave feature', async ({ page, browserName }) => {
    const [docTitle] = await createDoc(page, `leave doc`, browserName);

    await page.goto('/');

    // Assert the document is visible in the grid results
    await expect(
      page.getByLabel('Documents grid').getByText(docTitle),
    ).toBeVisible();

    const row = await getGridRow(page, docTitle);
    await clickInDocOptionMenu(page, row, 'Leave');

    const modal = page.getByRole('dialog', {
      name: 'Leave a doc',
    });

    await expect(
      modal.getByRole('heading', { name: 'Leave a doc', exact: true }),
    ).toBeVisible();

    // Check the message when the user is the unique owner
    await expect(
      modal.getByText(
        'You cannot leave this document because you are the unique owner.',
      ),
    ).toBeVisible();

    await expect(
      modal.getByRole('button', {
        name: 'Confirm leaving the document',
      }),
    ).toBeHidden();

    await modal.getByRole('button', { name: 'Close the leave modal' }).click();

    // Assert the document is visible in the search results
    await page.getByRole('button', { name: 'Search docs' }).click();
    await page.getByPlaceholder('Type the name of a document').fill(docTitle);
    await page.getByRole('option').getByText(docTitle).click();
    await verifyDocName(page, docTitle);

    // We share the doc with another user with owner role
    const otherBrowserName = getOtherBrowserName(browserName);
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await addNewMember(page, 0, 'Owner', otherBrowserName);
    await expect(
      page
        .getByRole('listbox', { name: 'Suggestions' })
        .getByText(new RegExp(otherBrowserName)),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Close the share modal' }).click();

    // Leave the document
    await page
      .getByRole('button', { name: /Open the document options/ })
      .click();
    await page.getByRole('menuitem', { name: 'Leave' }).click();
    // Check the message
    await expect(
      modal.getByText(
        'This document and all the sub-documents will no longer be visible',
      ),
    ).toBeVisible();
    await page
      .getByRole('button', { name: 'Confirm leaving the document' })
      .click();

    // We are on the grid page and the document is not visible in the grid results
    await expect(page.getByLabel('Documents grid')).toBeVisible();
    await expect(
      page.getByLabel('Documents grid').getByText(docTitle),
    ).toBeHidden();

    // We search the document and it's not visible in the search results either
    await page.getByRole('button', { name: 'Search docs' }).click();
    await page.getByPlaceholder('Type the name of a document').fill(docTitle);
    await expect(page.getByRole('option').getByText(docTitle)).toBeHidden();
  });
});

test.describe('Documents filters', () => {
  test('it checks the left panel filters', async ({ page, browserName }) => {
    void page.goto('/');

    const [docName] = await createDoc(page, 'my-doc', browserName, 1);

    // Another user create a doc and share it with me
    const { cleanup, otherPage, otherBrowserName } =
      await connectOtherUserToDoc({
        browserName,
        docUrl: '/',
      });

    const [docShareName] = await createDoc(
      otherPage,
      'my-share-doc',
      otherBrowserName,
      1,
    );

    await clickInEditorShareButton(otherPage);

    await addNewMember(otherPage, 0, 'Editor', browserName);

    // Let's check the filters
    await page.getByRole('link', { name: 'Back to homepage' }).click();

    const row = await getGridRow(page, docName);
    const rowShare = await getGridRow(page, docShareName);

    // All Docs
    await expect(row).toBeVisible();
    await expect(rowShare).toBeVisible();

    // My Docs
    await page.getByRole('link', { name: 'My docs' }).click();
    await expect(row).toBeVisible();
    await expect(rowShare).toBeHidden();

    // Shared with me
    await page.getByRole('link', { name: 'Shared with me' }).click();
    await expect(row).toBeHidden();
    await expect(rowShare).toBeVisible();

    await cleanup();
  });
});

test.describe('Documents Grid', () => {
  test('opens a document with keyboard (Tab + Enter)', async ({
    page,
    browserName,
  }) => {
    await page.goto('/');

    const [docTitle] = await createDoc(page, 'keyboard-nav-test', browserName);

    await page.goto('/');
    await expect(page.getByTestId('grid-loader')).toBeHidden();

    const row = await getGridRow(page, docTitle);
    const link = row.getByRole('link').first();

    await link.focus();
    await expect(link).toBeFocused();

    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(/\/docs\//);
    await verifyDocName(page, docTitle);
  });

  test('checks the infinite scroll', async ({ page }) => {
    let docs: SmallDoc[];
    const responsePromisePage1 = page.waitForResponse((response) => {
      return (
        response
          .url()
          .endsWith(`/documents/?page=1&ordering=-subtree_updated_at`) &&
        response.status() === 200
      );
    });

    const responsePromisePage2 = page.waitForResponse(
      (response) =>
        response
          .url()
          .endsWith(`/documents/?page=2&ordering=-subtree_updated_at`) &&
        response.status() === 200,
    );

    await page.goto('/');

    const responsePage1 = await responsePromisePage1;
    expect(responsePage1.ok()).toBeTruthy();
    let result = await responsePage1.json();
    docs = result.results as SmallDoc[];
    await Promise.all(
      docs.map(async (doc) => {
        await expect(
          page.getByTestId(`docs-grid-name-${doc.id}`),
        ).toBeVisible();
      }),
    );

    await page.getByTestId('infinite-scroll-trigger').scrollIntoViewIfNeeded();
    const responsePage2 = await responsePromisePage2;
    result = await responsePage2.json();
    docs = result.results as SmallDoc[];
    await Promise.all(
      docs.map(async (doc) => {
        await expect(
          page.getByTestId(`docs-grid-name-${doc.id}`),
        ).toBeVisible();
      }),
    );
  });

  test('it checks the sorting feature', async ({ page, browserName }) => {
    await page.goto('/');

    const [docA] = await createDoc(page, 'a-sorting-feat-aaa', browserName);
    const [docB] = await createDoc(page, 'b-sorting-feat-bbb', browserName);
    const [docZ] = await createDoc(page, 'z-sorting-feat-zzz', browserName);

    await page.getByRole('link', { name: 'Back to homepage' }).click();

    const rowFilter = (text: string) =>
      page.getByTestId('docs-grid').getByRole('listitem').filter({
        hasText: text,
      });

    const row = rowFilter('sorting-feat');

    // By default, the documents are sorted by descending order (last modified first)
    await expect(row.nth(0).getByTestId('doc-title')).toHaveText(docZ);
    await expect(row.nth(1).getByTestId('doc-title')).toHaveText(docB);
    await expect(row.nth(2).getByTestId('doc-title')).toHaveText(docA);

    // Sort by ascending order - should be empty
    await page
      .getByRole('button', { name: 'Sorted documents by Last modified' })
      .click();
    await expect(row).toHaveCount(0);

    // Sort by title ascending
    await page.getByRole('button', { name: 'Sort documents by Name' }).click();
    await expect(rowFilter(docA)).toHaveCount(1);
    await expect(rowFilter(docB)).toHaveCount(1);
    await expect(rowFilter(docZ)).toHaveCount(0);

    // Sort by title descending
    await page
      .getByRole('button', { name: 'Sorted documents by Name' })
      .click();
    await expect(rowFilter(docZ)).toHaveCount(1);
    await expect(rowFilter(docA)).toHaveCount(0);
    await expect(rowFilter(docB)).toHaveCount(0);
  });

  test('it moves a document up when one of its sub-documents is edited', async ({
    page,
    browserName,
  }) => {
    await page.goto('/');

    const [rootTitle] = await createDoc(page, 'subtree-root', browserName);
    const { name: subPageTitle, item: subPage } = await createRootSubPage(
      page,
      browserName,
      'subtree-sub-page',
    );
    const [otherTitle] = await createDoc(page, 'subtree-other', browserName);

    await page.getByRole('link', { name: 'Back to homepage' }).click();

    // Sub-documents are not listed: only the two root documents match
    const rows = page
      .getByTestId('docs-grid')
      .getByRole('listitem')
      .filter({ hasText: new RegExp(`${rootTitle}|${otherTitle}`) });

    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).getByTestId('doc-title')).toHaveText(otherTitle);
    await expect(rows.nth(1).getByTestId('doc-title')).toHaveText(rootTitle);

    // Edit the sub-document
    await goToGridDoc(page, { title: rootTitle });
    await navigateToPageFromTree({ page, title: subPageTitle });

    const responsePromiseUpdateDoc = page.waitForResponse(
      (response) =>
        response.url().includes(`/api/v1.0/documents/${subPage.id}/`) &&
        response.request().method() === 'PATCH' &&
        response.status() === 200,
    );
    const input = page.getByRole('textbox', { name: 'Document title' });
    await input.fill(`${subPageTitle}-renamed`);
    await input.blur();
    await responsePromiseUpdateDoc;

    // Its root document is now the latest updated
    await page.getByRole('link', { name: 'Back to homepage' }).click();
    await expect(rows.nth(0).getByTestId('doc-title')).toHaveText(rootTitle);
    await expect(rows.nth(1).getByTestId('doc-title')).toHaveText(otherTitle);
  });
});
