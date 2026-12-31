import path from 'path';

import { expect, test } from '@playwright/test';
import cs from 'convert-stream';

import {
  createDoc,
  getOtherBrowserName,
  goToGridDoc,
  verifyDocName,
} from './utils-common';
import { getEditor, openSuggestionMenu, writeInEditor } from './utils-editor';
import {
  addNewMember,
  connectOtherUserToDoc,
  updateShareLink,
} from './utils-share';
import {
  createRootSubPage,
  getTreeRow,
  navigateToPageFromTree,
} from './utils-sub-pages';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test.describe('Doc Editor', () => {
  test('it checks toolbar buttons are displayed', async ({
    page,
    browserName,
  }) => {
    await createDoc(page, 'doc-toolbar', browserName, 1);

    const editor = await writeInEditor({ page, text: 'test content' });

    await editor
      .getByText('test content', {
        exact: true,
      })
      .selectText();

    const toolbar = page.locator('.bn-formatting-toolbar');

    await expect(toolbar.locator('button[data-test="bold"]')).toBeVisible();
    await expect(toolbar.locator('button[data-test="italic"]')).toBeVisible();
    await expect(
      toolbar.locator('button[data-test="underline"]'),
    ).toBeVisible();
    await expect(toolbar.locator('button[data-test="strike"]')).toBeVisible();
    await expect(
      toolbar.locator('button[data-test="alignTextLeft"]'),
    ).toBeVisible();
    await expect(
      toolbar.locator('button[data-test="alignTextCenter"]'),
    ).toBeVisible();
    await expect(
      toolbar.locator('button[data-test="alignTextRight"]'),
    ).toBeVisible();
    await expect(toolbar.locator('button[data-test="colors"]')).toBeVisible();
    await expect(
      toolbar.locator('button[data-test="unnestBlock"]'),
    ).toBeVisible();
    await expect(
      toolbar.locator('button[data-test="createLink"]'),
    ).toBeVisible();

    await expect(
      toolbar.locator('button[data-test="comment-toolbar-button"]'),
    ).toBeVisible();
    await expect(
      toolbar.locator('button[data-test="convertMarkdown"]'),
    ).toBeVisible();

    // Only heading levels 1 to 3 are offered in the block type select, whose
    // menu is portaled out of the toolbar
    await toolbar.getByRole('button', { name: 'Paragraph' }).click();
    for (const level of [1, 2, 3]) {
      await expect(
        page.getByRole('menuitem', {
          name: `Heading ${level}`,
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByRole('menuitem', { name: `Toggle Heading ${level}` }),
      ).toBeVisible();
    }
    for (const level of [4, 5, 6]) {
      await expect(
        page.getByRole('menuitem', { name: `Heading ${level}` }),
      ).toBeHidden();
    }
    await page.keyboard.press('Escape');

    // Same in the slash menu
    const { suggestionMenu } = await openSuggestionMenu({ page });
    await page.keyboard.type('heading');
    for (const level of [1, 2, 3]) {
      await expect(
        suggestionMenu.getByText(`Heading ${level}`, { exact: true }),
      ).toBeVisible();
      await expect(
        suggestionMenu.getByText(`Toggle Heading ${level}`, { exact: true }),
      ).toBeVisible();
    }
    for (const level of [4, 5, 6]) {
      await expect(
        suggestionMenu.getByText(`Heading ${level}`, { exact: true }),
      ).toBeHidden();
    }

    await page.keyboard.press('Escape');

    await page.locator('.bn-block-outer').last().click();

    await page.keyboard.press('Enter');

    const fileChooserPromise = page.waitForEvent('filechooser');
    await openSuggestionMenu({
      page,
      suggestion: 'Resizable image with caption',
    });
    await page.getByText('Upload image').click();

    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles(
      path.join(__dirname, 'assets/logo-suite-numerique.png'),
    );

    const image = page
      .locator('.--docs--editor-container img.bn-visual-media')
      .first();

    await image.click();

    await expect(
      toolbar.locator('button[data-test="comment-toolbar-button"]'),
    ).toBeHidden();
    await expect(
      toolbar.locator('button[data-test="convertMarkdown"]'),
    ).toBeHidden();

    await expect(
      toolbar.locator('button[data-test="editcaption"]'),
    ).toBeVisible();
    await expect(
      toolbar.locator('button[data-test="downloadfile"]'),
    ).toBeVisible();
  });

  test('it checks side menu buttons are displayed', async ({
    page,
    browserName,
  }) => {
    await createDoc(page, 'doc-side-menu', browserName, 1);

    const { editor } = await openSuggestionMenu({ page, suggestion: 'Table' });

    await editor.locator('.tableWrapper').first().hover();

    await page.locator('.bn-side-menu > button').last().click();
    await expect(page.getByRole('menuitem', { name: 'Colors' })).toBeVisible();
    await expect(
      page.getByRole('menuitem', { name: 'Header row' }),
    ).toBeVisible();
    await expect(
      page.getByRole('menuitem', { name: 'Header column' }),
    ).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeVisible();
    await expect(
      page.getByRole('menuitem', { name: 'Copy link to block' }),
    ).toBeVisible();
  });

  test('markdown button converts from markdown to the editor syntax json', async ({
    page,
    browserName,
  }) => {
    const randomDoc = await createDoc(page, 'doc-markdown', browserName, 1);

    await verifyDocName(page, randomDoc[0]);

    const editor = page.locator('.ProseMirror');
    await editor.click();
    await editor.fill('[test markdown](http://test-markdown.html)');

    await expect(editor.getByText('[test markdown]')).toBeVisible();

    await editor.getByText('[test markdown]').selectText();
    await page.locator('button[data-test="convertMarkdown"]').click();

    await expect(editor.getByText('[test markdown]')).toBeHidden();
    await expect(
      editor.getByRole('link', {
        name: 'test markdown',
      }),
    ).toHaveAttribute('href', 'http://test-markdown.html');
  });

  test('it renders correctly when we switch from one doc to another', async ({
    page,
    browserName,
  }) => {
    // Check the first doc
    const [firstDoc] = await createDoc(page, 'doc-switch-1', browserName, 1);

    const editor = page.locator('.ProseMirror');
    await editor.click();
    await editor.fill('Hello World Doc 1');
    await expect(editor.getByText('Hello World Doc 1')).toBeVisible();

    // Check the second doc
    await createDoc(page, 'doc-switch-2', browserName, 1);

    await expect(editor.getByText('Hello World Doc 1')).toBeHidden();
    await editor.click();
    await editor.fill('Hello World Doc 2');
    await expect(editor.getByText('Hello World Doc 2')).toBeVisible();

    // Check the first doc again
    await goToGridDoc(page, {
      title: firstDoc,
    });
    await verifyDocName(page, firstDoc);
    await expect(editor.getByText('Hello World Doc 2')).toBeHidden();
    await expect(editor.getByText('Hello World Doc 1')).toBeVisible();

    await page.goto('/');
    await page
      .getByRole('link', {
        name: 'New',
        exact: true,
      })
      .click();

    await expect(editor.getByText('Hello World Doc 1')).toBeHidden();
    await expect(editor.getByText('Hello World Doc 2')).toBeHidden();
  });

  test('it saves the doc when we change pages', async ({
    page,
    browserName,
  }) => {
    // Check the first doc
    const [doc] = await createDoc(page, 'doc-saves-change', browserName);

    const editor = await writeInEditor({
      page,
      text: 'Hello World Doc persisted 1',
    });

    await createDoc(page, 'doc-saves-change-other', browserName);

    await goToGridDoc(page, {
      title: doc,
    });

    await verifyDocName(page, doc);
    await expect(editor.getByText('Hello World Doc persisted 1')).toBeVisible();
  });

  test('it saves the doc when we quit pages', async ({ page, browserName }) => {
    test.skip(browserName === 'webkit', 'This test is very flaky with webkit');

    // Check the first doc
    const [doc] = await createDoc(page, 'doc-quit-1', browserName, 1);
    await verifyDocName(page, doc);

    const editor = await writeInEditor({
      page,
      text: 'Hello World Doc persisted 2',
    });

    const urlDoc = page.url();
    await page.goto(urlDoc);

    // Wait for editor to load
    await expect(editor).toBeVisible();
    await expect(editor.getByText('Hello World Doc persisted 2')).toBeVisible();
  });

  test('it adds an image to the doc editor', async ({ page, browserName }) => {
    await createDoc(page, 'doc-image', browserName, 1);

    const fileChooserPromise = page.waitForEvent('filechooser');

    await writeInEditor({ page, text: 'Hello World' });

    await openSuggestionMenu({
      page,
      suggestion: 'Resizable image with caption',
    });
    await page.getByText('Upload image').click();

    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles(
      path.join(__dirname, 'assets/logo-suite-numerique.png'),
    );

    const image = page
      .locator('.--docs--editor-container img.bn-visual-media')
      .first();

    await expect(image).toBeVisible({
      timeout: 10000,
    });

    // Wait for the media-check to be processed
    await page.waitForTimeout(1000);

    // Check src of image
    expect(await image.getAttribute('src')).toMatch(
      /media\/.*\/attachments\/.*.png/,
    );
  });

  if (process.env.IS_INSTANCE !== 'true') {
    test('it downloads unsafe files', async ({ page, browserName }) => {
      const [randomDoc] = await createDoc(page, 'doc-editor', browserName, 1);

      const fileChooserPromise = page.waitForEvent('filechooser');
      const downloadPromise = page.waitForEvent('download', (download) => {
        return download.suggestedFilename().includes(`html`);
      });
      const responseCheckPromise = page.waitForResponse(
        (response) =>
          response.url().includes('media-check') && response.status() === 200,
      );

      await verifyDocName(page, randomDoc);

      await writeInEditor({ page, text: 'Hello World' });
      await openSuggestionMenu({
        page,
        suggestion: 'Embedded file',
      });
      await page.getByText('Upload file').click();

      const fileChooser = await fileChooserPromise;
      await fileChooser.setFiles(path.join(__dirname, 'assets/test.html'));

      await responseCheckPromise;

      await page.locator('.bn-block-content[data-name="test.html"]').click();
      await page.getByRole('button', { name: 'Download file' }).click();

      await expect(
        page.getByText('This file is flagged as unsafe.'),
      ).toBeVisible();

      await expect(
        page.getByRole('button', {
          name: 'Download',
          exact: true,
        }),
      ).toBeVisible();

      void page
        .getByRole('button', {
          name: 'Download',
          exact: true,
        })
        .click();

      const download = await downloadPromise;
      expect(download.suggestedFilename()).toContain(`-unsafe.html`);

      const svgBuffer = await cs.toBuffer(await download.createReadStream());
      expect(svgBuffer.toString()).toContain('Hello svg');
    });
  }

  test('it analyzes uploads', async ({ page, browserName }) => {
    const [randomDoc] = await createDoc(page, 'doc-editor', browserName, 1);

    let requestCount = 0;
    await page.route(
      /.*\/documents\/.*\/media-check\/\?key=.*/,
      async (route) => {
        const request = route.request();
        if (request.method().includes('GET')) {
          await route.fulfill({
            json: {
              status: requestCount > 1 ? 'ready' : 'processing',
              file: '/anything.html',
            },
          });

          requestCount++;
        } else {
          await route.continue();
        }
      },
    );

    const fileChooserPromise = page.waitForEvent('filechooser');

    // Upload in a column whose sibling is empty: the swaps of the upload
    // block must not let BlockNote dissolve the column layout
    const { editor, suggestionMenu } = await openSuggestionMenu({ page });
    await suggestionMenu.getByText('Two Columns', { exact: true }).click();
    const columns = editor.locator('[data-node-type="column"]');
    await expect(columns).toHaveCount(2);

    await page.keyboard.type('/');
    await page.getByText('Embedded file').click();
    await page.getByText('Upload file').click();

    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles(path.join(__dirname, 'assets/test.html'));

    await expect(columns.first().getByText('Analyzing the file')).toBeVisible();

    // To be sure the retry happens even after a page reload
    await goToGridDoc(page, {
      title: randomDoc,
    });

    await expect(columns.first().getByText('Analyzing the file')).toBeVisible();

    // The retry takes a few seconds
    await expect(columns.first().getByText('test.html')).toBeVisible({
      timeout: 7000,
    });
    await expect(editor.getByText('Analyzing the file')).toBeHidden();
    await expect(columns).toHaveCount(2);
  });

  test('it resizes columns by dragging their border', async ({
    page,
    browserName,
  }) => {
    await createDoc(page, 'doc-columns-resize', browserName, 1);

    const { editor, suggestionMenu } = await openSuggestionMenu({ page });
    await suggestionMenu.getByText('Two Columns', { exact: true }).click();
    const columns = editor.locator('[data-node-type="column"]');
    await expect(columns).toHaveCount(2);

    const widthGap = async () => {
      const left = await columns.first().boundingBox();
      const right = await columns.last().boundingBox();
      return (left?.width ?? 0) - (right?.width ?? 0);
    };
    const initialGap = await widthGap();

    // Grab the border between the two columns and drag it to the right
    const leftColumn = await columns.first().boundingBox();
    expect(leftColumn).not.toBeNull();
    const borderX = leftColumn!.x + leftColumn!.width - 2;
    const borderY = leftColumn!.y + leftColumn!.height / 2;
    await page.mouse.move(borderX, borderY);
    await page.mouse.down();
    await page.mouse.move(borderX + 150, borderY, { steps: 10 });
    await page.mouse.up();

    await expect.poll(widthGap).toBeGreaterThan(initialGap + 100);
  });

  test('it checks if callout custom block', async ({ page, browserName }) => {
    await createDoc(page, 'doc-toolbar', browserName, 1);

    await openSuggestionMenu({ page });
    await page.getByText('Add a callout block').click();

    const calloutBlock = page
      .locator('div[data-content-type="callout"]')
      .first();

    await expect(calloutBlock).toBeVisible();

    await calloutBlock.locator('.inline-content').fill('example text');

    await expect(
      page.locator('.bn-block-content[data-content-type="callout"]').first(),
    ).toHaveAttribute('data-background-color', 'yellow');

    const emojiButton = calloutBlock.getByRole('button');
    await expect(emojiButton).toHaveText('💡');
    await emojiButton.click();
    // The list is virtualized: reach one emoji of several groups by searching
    const search = page.getByRole('searchbox', { name: 'Search' });
    for (const label of [
      'Cowboy hat face', // Smileys
      'Duck', // Animals
      'Monorail', // Travel
      'Key', // Objects
      'Passport control', // Symbols
    ]) {
      await search.fill(label);
      await expect(
        page.getByRole('gridcell', { name: label, exact: true }),
      ).toBeVisible();
    }

    await page.keyboard.press('Escape');

    await page.locator('.bn-side-menu > button').last().click();
    await page.getByRole('menuitem', { name: 'Color' }).click();
    await page.locator('.bn-color-picker-dropdown > button').last().click();

    await expect(
      page.locator('.bn-block-content[data-content-type="callout"]').first(),
    ).toHaveAttribute('data-background-color', 'pink');
  });

  test('it checks interlink feature', async ({ page, browserName }) => {
    const [randomDoc] = await createDoc(page, 'doc-interlink', browserName, 1);

    const { name: docChild1 } = await createRootSubPage(
      page,
      browserName,
      'doc-interlink-child-1',
    );

    const { name: docChild2 } = await createRootSubPage(
      page,
      browserName,
      'doc-interlink-child-2',
    );

    const treeRow = await getTreeRow(page, docChild2);

    // To let the time for the emoji-picker to load
    await page.waitForTimeout(500);

    await treeRow.locator('.--docs--doc-icon').click();
    await page
      .getByRole('gridcell', { name: 'Grinning face', exact: true })
      .click();

    await navigateToPageFromTree({ page, title: docChild1 });

    await openSuggestionMenu({ page });
    await page.getByText('Link a doc').first().click();

    const input = page.locator(
      "span[data-inline-content-type='mentionSearchInline'] input",
    );
    const searchContainer = page.locator('.quick-search-container');

    await input.fill('doc-interlink');

    await expect(searchContainer.getByText(randomDoc)).toBeVisible();
    await expect(searchContainer.getByText(docChild1)).toBeVisible();
    await expect(searchContainer.getByText(docChild2)).toBeVisible();

    const searchContainerRow = searchContainer
      .getByRole('option')
      .filter({
        hasText: docChild2,
      })
      .first();

    await expect(searchContainerRow).toContainText('😀');

    await input.pressSequentially('-child');

    await expect(searchContainer.getByText(docChild1)).toBeVisible();
    await expect(searchContainer.getByText(docChild2)).toBeVisible();
    await expect(searchContainer.getByText(randomDoc)).toBeHidden();

    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');

    // Wait for the search container to disappear, indicating selection was made
    await expect(searchContainer).toBeHidden();

    // Wait for the interlink to be created and rendered
    const editor = await getEditor({ page });

    const interlinkChild = editor
      .locator('.--docs--interlinking-link-inline-content')
      .first();

    await expect(interlinkChild).toBeVisible({ timeout: 10000 });
    await expect(interlinkChild).toContainText('😀');
    await expect(interlinkChild).toContainText(docChild2);
    await expect(interlinkChild.locator('svg').first()).toBeHidden();
    await interlinkChild.click();

    // wait for navigation to complete
    await page.waitForTimeout(1000);

    await verifyDocName(page, docChild2);

    await editor.click();

    await page.keyboard.press('@');
    await input.fill(docChild1);
    await searchContainer.getByText(docChild1).click();

    await expect(interlinkChild).toContainText(docChild1);
    await expect(interlinkChild).toBeVisible({ timeout: 10000 });
    await expect(interlinkChild.locator('svg').first()).toBeVisible();

    await page.keyboard.press('@');

    await page.keyboard.press('Escape');

    await expect(editor.getByText('@')).toBeVisible();

    // Copy current url
    const currentUrl = page.url();
    await page.evaluate(async (url) => {
      await navigator.clipboard.writeText(url);
    }, currentUrl);

    // Create new doc
    await createDoc(page, 'new-doc', browserName, 1);
    // Paste event the copied URL into the new doc's editor
    await editor.focus();
    await page.keyboard.press('Control+V');

    // The paste url becomes an interlink to the copied doc
    await expect(interlinkChild).toContainText(docChild2);
    await interlinkChild.click();
    await verifyDocName(page, docChild2);
  });

  test('it checks user mention feature', async ({ page, browserName }) => {
    await createDoc(page, 'doc-user-mention', browserName, 1);

    // Only the users of the doc allowed to comment can be mentioned
    const otherBrowserName = getOtherBrowserName(browserName);
    await page.getByRole('button', { name: 'Share' }).click();
    await addNewMember(page, 0, 'Editor', otherBrowserName);
    await page.getByRole('button', { name: 'close' }).click();

    // The first block of a new doc has no real id yet, the mention is
    // recorded on an anchor block, so we mention from a second one
    const editor = await writeInEditor({ page, text: 'Hello' });
    await page.keyboard.press('Enter');
    await page.keyboard.press('@');

    const input = page.getByRole('combobox', {
      name: 'Search for a person or a document',
    });
    const searchContainer = page.locator('.quick-search-container');

    await input.fill(otherBrowserName);

    const userOption = searchContainer
      .getByRole('option')
      .filter({ hasText: new RegExp(otherBrowserName, 'i') })
      .first();
    await expect(searchContainer.getByText('Mention a person')).toBeVisible();
    await expect(userOption).toBeVisible();

    const responseMention = page.waitForResponse(
      (response) =>
        response.url().includes('/mention/') && response.status() === 201,
    );
    await userOption.click();
    await responseMention;

    await expect(searchContainer).toBeHidden();

    const userMention = editor.locator('.--docs--user-mention-inline-content');
    await expect(userMention).toBeVisible();
    await expect(userMention).toContainText(new RegExp(otherBrowserName, 'i'));
  });

  test('it checks multiple big doc scroll to the top', async ({
    page,
    browserName,
  }) => {
    const [randomDoc] = await createDoc(page, 'doc-scroll', browserName, 1);

    for (let i = 0; i < 30; i++) {
      await page.keyboard.press('Enter');
      await writeInEditor({ page, text: 'Hello Parent ' + i });
    }

    const editor = await getEditor({ page });
    await expect(
      editor.getByText('Hello Parent 1', { exact: true }),
    ).not.toBeInViewport();
    await expect(editor.getByText('Hello Parent 29')).toBeInViewport();

    const { name: docChild } = await createRootSubPage(
      page,
      browserName,
      'doc-scroll-child',
    );

    for (let i = 0; i < 30; i++) {
      await page.keyboard.press('Enter');
      await writeInEditor({ page, text: 'Hello Child ' + i });
    }

    await expect(
      editor.getByText('Hello Child 1', { exact: true }),
    ).not.toBeInViewport();
    await expect(editor.getByText('Hello Child 29')).toBeInViewport();

    await navigateToPageFromTree({ page, title: randomDoc });

    await expect(
      editor.getByText('Hello Parent 1', { exact: true }),
    ).toBeInViewport();
    await expect(editor.getByText('Hello Parent 29')).not.toBeInViewport();

    await navigateToPageFromTree({ page, title: docChild });

    await expect(
      editor.getByText('Hello Child 1', { exact: true }),
    ).toBeInViewport();
    await expect(editor.getByText('Hello Child 29')).not.toBeInViewport();
  });

  test('it embeds PDF', async ({ page, browserName }) => {
    await createDoc(page, 'doc-toolbar', browserName, 1);

    await page.getByRole('button', { name: 'Share' }).click();
    await updateShareLink(page, 'Public', 'Reading');

    await page.getByRole('button', { name: 'Close the share modal' }).click();

    await openSuggestionMenu({ page, suggestion: 'Embed a PDF file' });

    const pdfBlock = page.locator('div[data-content-type="pdf"]').last();

    await expect(pdfBlock).toBeVisible();

    // Try with invalid PDF first
    await page
      .getByText(/Add (PDF|file)/)
      .first()
      .click();

    await page.locator('[data-test="embed-tab"]').click();

    await page
      .locator('[data-test="embed-input"]')
      .fill('https://example.test/test.test');

    await page.locator('[data-test="embed-input-button"]').click();

    await expect(page.getByText('Invalid or missing PDF file')).toBeVisible();

    await openSuggestionMenu({ page, suggestion: 'Embed a PDF file' });

    // Now with a valid PDF
    await page.getByText(/Add (PDF|file)/).click();
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.getByText(/Upload (PDF|file)/).click();
    const fileChooser = await fileChooserPromise;

    await fileChooser.setFiles(path.join(__dirname, 'assets/test-pdf.pdf'));

    // Wait for the media-check to be processed
    await page.waitForTimeout(1000);

    const pdfIframe = page
      .locator('.--docs--editor-container iframe.bn-visual-media')
      .first();

    // Check src of pdf
    expect(await pdfIframe.getAttribute('src')).toMatch(
      /\/media\/.*\/attachments\/.*.pdf/,
    );

    await expect(pdfIframe).toHaveAttribute('role', 'presentation');
  });

  test('it preserves text when switching between mobile and desktop views', async ({
    page,
    browserName,
  }) => {
    await createDoc(page, 'doc-viewport-test', browserName, 1);

    const editor = await writeInEditor({
      page,
      text: 'Hello World - Desktop Text',
    });
    await expect(editor.getByText('Hello World - Desktop Text')).toBeVisible();

    await page.waitForTimeout(500);

    // Switch to mobile viewport
    await page.setViewportSize({ width: 500, height: 1200 });
    await page.waitForTimeout(500);

    await expect(editor.getByText('Hello World - Desktop Text')).toBeVisible();

    await writeInEditor({
      page,
      text: 'Mobile Text',
    });

    await page.waitForTimeout(500);

    // Switch back to desktop viewport
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForTimeout(500);

    await expect(editor.getByText('Mobile Text')).toBeVisible();
  });

  test('it searches and replaces occurrences', async ({
    page,
    browserName,
  }) => {
    await createDoc(page, 'doc-search-replace', browserName);

    const editor = await writeInEditor({
      page,
      text: 'World',
    });

    await writeInEditor({
      page,
      text: 'Hello World - Hello World',
    });

    // Open the find and replace panel
    await page.keyboard.press('Control+f');

    // Search for "Hello" and check that the occurrences are highlighted
    await page.getByRole('textbox', { name: 'Find in document' }).fill('Hello');
    await expect(page.getByText('1 / 2')).toBeVisible();
    await expect(
      editor
        .locator('.find-and-replace-result-current')
        .first()
        .getByText('Hello'),
    ).toBeVisible();
    await expect(editor.locator('.find-and-replace-result')).toHaveCount(2);

    await page.getByRole('button', { name: 'Next match' }).click();
    await expect(page.getByText('2 / 2')).toBeVisible();

    await page.keyboard.press('Escape');

    // Select World then press Ctrl+f to check if the selected text is prefilled in the find input
    await editor.getByText('World', { exact: true }).dblclick();
    await page.keyboard.press('Control+f');
    await expect(
      page.getByRole('textbox', { name: 'Find in document' }),
    ).toHaveValue('World');

    // Replace occurrences
    await page.getByRole('button', { name: 'Next match' }).click();
    await page.getByRole('button', { name: 'Toggle replace' }).click();
    await page.getByRole('textbox', { name: 'Replace with' }).fill('Docs');
    await page.getByRole('button', { name: 'Replace', exact: true }).click();
    await expect(editor.getByText('Hello Docs - Hello World')).toBeVisible();
    await page.getByRole('button', { name: 'Replace all' }).click();
    await expect(editor.getByText('Docs', { exact: true })).toBeVisible();
    await expect(editor.getByText('Hello Docs - Hello Docs')).toBeVisible();
  });

  test('it checks "Copy link to block" feature', async ({
    page,
    browserName,
  }) => {
    await createDoc(page, 'doc-copy-link-to-block', browserName, 1);

    const editor = await writeInEditor({ page, text: 'First Block' });

    for (let i = 0; i < 30; i++) {
      await page.keyboard.press('Enter');
    }

    await writeInEditor({ page, text: 'My Block' });

    await editor
      .locator('.bn-block-outer')
      .filter({ hasText: 'My Block' })
      .first()
      .hover();

    await page.locator('.bn-side-menu > button').last().click();
    await page.getByRole('menuitem', { name: 'Link to block' }).click();
    await expect(page.getByText('Link Copied !')).toBeVisible();

    const url = page.url();

    const handle = await page.evaluateHandle(() =>
      navigator.clipboard.readText(),
    );
    const clipboardContent = await handle.jsonValue();

    await expect(editor.getByText('First Block')).not.toBeInViewport();
    await page.goto(url);
    await expect(editor.getByText('First Block')).toBeInViewport();
    await expect(editor.getByText('My Block')).not.toBeInViewport();

    await page.goto(clipboardContent);
    await expect(editor.getByText('First Block')).not.toBeInViewport();
    await expect(editor.getByText('My Block')).toBeInViewport();

    await page.getByRole('button', { name: 'Share' }).click();
    await updateShareLink(page, 'Public', 'Reading');

    // Check link on read-only view for another user
    const { otherPage, cleanup } = await connectOtherUserToDoc({
      browserName,
      docUrl: clipboardContent,
      withoutSignIn: true,
    });

    await expect(otherPage.getByText('First Block')).not.toBeInViewport();
    await expect(otherPage.getByText('My Block')).toBeInViewport();

    await cleanup();

    // Pasted in the same doc, the link shows the text of its block and
    // scrolls to it
    await page.goto(url);
    await expect(editor.getByText('First Block')).toBeInViewport();

    await page.evaluate(async (blockUrl) => {
      await navigator.clipboard.writeText(blockUrl);
    }, clipboardContent);
    await editor.getByText('First Block').click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Control+V');

    const blockLink = editor.locator(
      '.--docs--interlinking-link-inline-content',
    );
    await expect(blockLink).toHaveText('My Block');

    // Pasted on a selected text, the link keeps that text as its label
    await page.keyboard.press('Enter');
    await page.keyboard.type('Go to my block');
    await editor.getByText('Go to my block').selectText();
    await page.keyboard.press('Control+V');

    const labelLink = blockLink.filter({ hasText: 'Go to my block' });
    await expect(labelLink).toBeVisible();
    await expect(blockLink).toHaveCount(2);

    await labelLink.click();
    await expect(page).toHaveURL(clipboardContent);
    await expect(labelLink).not.toBeInViewport();
    await expect(editor.getByText('My Block').last()).toBeInViewport();
  });

  test('it checks "Equation block" feature', async ({ page, browserName }) => {
    await createDoc(page, 'doc-equation', browserName, 1);

    const { editor } = await openSuggestionMenu({
      page,
      suggestion: 'Block Equation',
    });

    await editor.getByLabel('E = mc^2').fill('E = mc^2');
    await editor.locator('.bn-code-block-source-popup-ok-button').click();
    await expect(
      editor.locator('.katex-html').filter({ hasText: 'E=mc2' }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Share' }).click();
    await updateShareLink(page, 'Public', 'Reading');

    // The source popup must stay hidden on a read-only view
    const { otherPage, cleanup } = await connectOtherUserToDoc({
      browserName,
      docUrl: page.url(),
      withoutSignIn: true,
    });

    const equation = otherPage.locator('.katex-html').filter({
      hasText: 'E=mc2',
    });
    await expect(equation).toBeVisible();
    await equation.click();
    await expect(otherPage.locator('.bn-source-block-popup')).toHaveCSS(
      'display',
      'none',
    );

    await cleanup();
  });

  test('it checks "Diagram block" feature', async ({ page, browserName }) => {
    await createDoc(page, 'doc-diagram', browserName, 1);

    const { editor } = await openSuggestionMenu({
      page,
      suggestion: 'Diagram',
    });

    await editor.getByRole('img', { name: 'Mermaid diagram' }).click();

    const diagramCode = editor.getByLabel('Enter diagram code');
    await diagramCode.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');

    await page.keyboard.type('graph TD');
    await page.keyboard.press('Enter');
    await page.keyboard.type('    A[Hello] --> B[World]');

    await editor.locator('.bn-code-block-source-popup-ok-button').click();

    await expect(
      editor.getByLabel('Mermaid diagram').filter({ hasText: 'HelloWorld' }),
    ).toBeVisible();
  });

  test('it lays out right-to-left blocks from the right', async ({
    page,
    browserName,
  }) => {
    await createDoc(page, 'doc-rtl', browserName, 1);

    const editor = await writeInEditor({ page, text: 'שלום עולם' });
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.type('עולם מקונן');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.type('Hello world');

    const hebrewBlock = editor
      .locator('.bn-block-content')
      .filter({ hasText: 'שלום עולם' });
    const nestedBlock = editor
      .locator('.bn-block-group .bn-block-group .bn-block-content')
      .filter({ hasText: 'עולם מקונן' });
    const englishBlock = editor
      .locator('.bn-block-content')
      .filter({ hasText: 'Hello world' });

    await expect(hebrewBlock).toHaveCSS('direction', 'rtl');
    await expect(nestedBlock).toHaveCSS('direction', 'rtl');
    await expect(englishBlock).toHaveCSS('direction', 'ltr');

    // A nested right-to-left block is indented from the right
    const parentText = await hebrewBlock
      .locator('.bn-inline-content')
      .boundingBox();
    const childText = await nestedBlock
      .locator('.bn-inline-content')
      .boundingBox();
    expect(parentText).not.toBeNull();
    expect(childText).not.toBeNull();
    expect(
      parentText!.x + parentText!.width - (childText!.x + childText!.width),
    ).toBeGreaterThan(20);

    // "Align right" keeps a right-to-left block on the right edge
    const toolbar = page.locator('.bn-formatting-toolbar');
    await hebrewBlock.getByText('שלום עולם').selectText();
    await toolbar.locator('button[data-test="alignTextRight"]').click();
    await expect(hebrewBlock).toHaveAttribute('data-text-alignment', 'right');

    const hebrewBox = await hebrewBlock.boundingBox();
    const textBox = await hebrewBlock
      .locator('.bn-inline-content')
      .boundingBox();
    expect(hebrewBox).not.toBeNull();
    expect(textBox).not.toBeNull();
    expect(
      Math.abs(hebrewBox!.x + hebrewBox!.width - (textBox!.x + textBox!.width)),
    ).toBeLessThan(2);

    // A right aligned image stays on the right with a right-to-left caption
    const fileChooserPromise = page.waitForEvent('filechooser');
    await openSuggestionMenu({
      page,
      suggestion: 'Resizable image with caption',
    });
    await page.getByText('Upload image').click();
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles(
      path.join(__dirname, 'assets/logo-suite-numerique.png'),
    );

    const fileBlock = editor.locator('.bn-block-content[data-file-block]');
    const image = fileBlock.locator('img.bn-visual-media');
    // Wait for the final image, which replaces the media-check one
    await expect(image).toHaveAttribute(
      'src',
      /media\/.*\/attachments\/.*\.png/,
      { timeout: 10000 },
    );

    await image.click();
    await toolbar.locator('button[data-test="editcaption"]').click();
    await page.getByPlaceholder('Edit caption').fill('כיתוב בעברית');
    await page.keyboard.press('Enter');
    await expect(fileBlock.locator('.bn-file-caption')).toHaveText(
      'כיתוב בעברית',
    );

    // Shrink the image so that its alignment shows
    await image.hover();
    const handle = await fileBlock
      .locator('.bn-resize-handle')
      .last()
      .boundingBox();
    expect(handle).not.toBeNull();
    await page.mouse.move(
      handle!.x + handle!.width / 2,
      handle!.y + handle!.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(handle!.x - 300, handle!.y + handle!.height / 2, {
      steps: 10,
    });
    await page.mouse.up();

    await image.click();
    await toolbar.locator('button[data-test="alignTextRight"]').click();
    await expect(fileBlock).toHaveAttribute('data-text-alignment', 'right');

    const blockBox = await fileBlock.boundingBox();
    const imageBox = await image.boundingBox();
    expect(blockBox).not.toBeNull();
    expect(imageBox).not.toBeNull();
    expect(imageBox!.width).toBeLessThan(blockBox!.width - 100);
    expect(
      Math.abs(blockBox!.x + blockBox!.width - (imageBox!.x + imageBox!.width)),
    ).toBeLessThan(6);
  });

  test('it dictates text in the document', async ({ page, browserName }) => {
    // The speech models are not part of the app: stand in for the recognition
    // and for the microphone, up to the text the engine would send.
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () =>
        Promise.resolve(
          new AudioContext().createMediaStreamDestination().stream,
        );

      const answers: Record<string, unknown[]> = {
        start: [
          { type: 'listening' },
          { type: 'text', committed: 'Hello Docs.', preview: 'How are' },
        ],
        stop: [{ type: 'text', committed: 'How are you?', preview: '' }],
      };
      window.Worker = class extends window.Worker {
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options);
          if (options?.name === 'dictation') {
            this.postMessage = ({ type }: { type: string }) =>
              answers[type]?.forEach((data) =>
                this.dispatchEvent(new MessageEvent('message', { data })),
              );
          }
        }
      };
    });
    await page.reload();

    await createDoc(page, 'doc-voice', browserName, 1);
    const editor = await writeInEditor({ page, text: 'Notes:' });

    const dictation = page.getByRole('button', {
      name: 'Dictation',
      exact: true,
    });
    await dictation.click();
    await expect(dictation).toHaveAttribute('aria-pressed', 'true');
    await expect(editor).toHaveText('Notes: Hello Docs. How are');

    await dictation.click();
    await expect(dictation).toHaveAttribute('aria-pressed', 'false');
    await expect(editor).toHaveText('Notes: Hello Docs. How are you?');
  });
});
