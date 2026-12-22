import { Locator, expect, test } from '@playwright/test';

import {
  createDoc,
  getOtherBrowserName,
  goToGridDoc,
  mockedDocument,
  overrideConfig,
  verifyDocName,
} from './utils-common';
import { writeInEditor } from './utils-editor';
import { connectOtherUserToDoc, updateShareLink } from './utils-share';

const COLLABORATION_VERSION_GRANULARITY_MS = 2000;
// yhub caches an activity answer that long, a write does not clear it
const YHUB_ACTIVITY_CACHE_TTL_MS = 5000;
// The `timezoneId` of the browsers, see playwright.config.ts
const TIME_ZONE = 'Europe/Paris';

/**
 * The date of a version as the list shows it (`02 December · 14:05`),
 * whatever minute between `from` and `to` it was saved at.
 */
const versionDates = (from: number, to: number) => {
  const format = (time: number, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-GB', {
      timeZone: TIME_ZONE,
      ...options,
    }).format(time);
  const dates = new Set<string>();
  for (let time = from; time < to + 60_000; time += 60_000) {
    const at = Math.min(time, to);
    const day = format(at, { day: '2-digit' });
    const month = format(at, { month: 'long' });
    const hour = format(at, {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    dates.add(`${day} ${month} · ${hour}`);
  }
  return new RegExp(`^(${[...dates].join('|')})$`);
};

/** The colour of the dot next to an author in a row of the list. */
const authorColor = (row: Locator, author: RegExp) =>
  row
    .getByText(author)
    .evaluate(
      (name) =>
        getComputedStyle(name.previousElementSibling as Element)
          .backgroundColor,
    );

test.describe('Doc Version', () => {
  test('it browses, compares and restores the versions', async ({
    page,
    browserName,
  }) => {
    // Three versions apart in time, and a second browser
    test.slow();

    await overrideConfig(page, {
      COLLABORATION_VERSION_GRANULARITY_MS: `${COLLABORATION_VERSION_GRANULARITY_MS}`,
    });

    await page.goto('/');

    const start = Date.now();
    const [docTitle] = await createDoc(page, 'doc-version', browserName, 1);

    await page.getByRole('button', { name: 'Share' }).click();
    await updateShareLink(page, 'Connected', 'Editing');
    await page.getByRole('button', { name: 'close' }).click();

    // Three versions: mine, one of a non-member through the link, mine
    const editor = await writeInEditor({ page, text: 'Hello World' });
    await page.waitForTimeout(COLLABORATION_VERSION_GRANULARITY_MS + 10);
    const firstVersionAt = Date.now();

    const otherBrowserName = getOtherBrowserName(browserName);
    const { otherPage, cleanup } = await connectOtherUserToDoc({
      otherBrowserName,
      docUrl: page.url(),
      docTitle,
    });
    await writeInEditor({ page: otherPage, text: 'Written by another user' });
    await expect(editor.getByText('Written by another user')).toBeVisible();
    await cleanup();
    await page.waitForTimeout(COLLABORATION_VERSION_GRANULARITY_MS + 10);
    const secondVersionAt = Date.now();

    await writeInEditor({ page, text: 'Last change' });
    await page.waitForTimeout(COLLABORATION_VERSION_GRANULARITY_MS + 10);

    await page.getByLabel('Open the document options').click();
    await page.getByRole('menuitem', { name: 'History' }).click();

    const modal = page.getByRole('dialog', { name: 'Version history' });
    const rows = modal.getByLabel('Version list').getByRole('listitem');
    const versionButton = (index: number) =>
      rows
        .nth(index)
        .getByRole('button', { name: /^Show the (current )?version/ });
    await expect(rows).toHaveCount(3);

    // The keyboard hint stays at the bottom, the arrows browse at once
    await expect(
      modal.getByText('Use ↑ and ↓ to browse versions'),
    ).toBeVisible();
    await expect(versionButton(0)).toBeFocused();

    // The changes of the version opened are shown at once
    const showChanges = modal.getByRole('checkbox', { name: 'Show changes' });
    await expect(showChanges).toBeChecked();
    const insertions = modal.getByRole('insertion');
    await expect(
      insertions.filter({ hasText: 'Last change' }).first(),
    ).toBeVisible();

    // The dates and the authors of each version
    const me = new RegExp(`${process.env.FIRST_NAME} ${browserName}`, 'i');
    const other = new RegExp(
      `${process.env.FIRST_NAME} ${otherBrowserName}`,
      'i',
    );
    await expect(rows.nth(0).getByText('Current')).toBeVisible();
    await expect(rows.nth(0).getByText(me)).toBeVisible();
    await expect(
      rows.nth(1).getByText(versionDates(firstVersionAt, secondVersionAt)),
    ).toBeVisible();
    await expect(rows.nth(1).getByText(other)).toBeVisible();
    await expect(rows.nth(1).getByText(me)).toHaveCount(0);
    await expect(
      rows.nth(2).getByText(versionDates(start, firstVersionAt)),
    ).toBeVisible();
    await expect(rows.nth(2).getByText(me)).toBeVisible();

    // The preview follows the version selected
    await expect(modal.getByText('Last change')).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(versionButton(1)).toBeFocused();
    await expect(modal.getByText('Written by another user')).toBeVisible();
    await expect(modal.getByText('Last change')).toBeHidden();
    await page.keyboard.press('ArrowDown');
    await expect(modal.getByText('Hello World')).toBeVisible();
    await expect(modal.getByText('Written by another user')).toBeHidden();
    await page.keyboard.press('ArrowUp');
    await expect(modal.getByText('Written by another user')).toBeVisible();

    // Only what a version changed is highlighted, in the colour of its author
    // The dot of an author in the solid shade of their palette, their changes
    // in its darker shade, readable on the highlight
    const otherColor = await authorColor(rows.nth(1), other);
    const otherInsertion = insertions
      .filter({ hasText: 'Written by another user' })
      .first();
    await expect(otherInsertion).toBeVisible();
    const otherTextColor = await otherInsertion.evaluate(
      (element) => getComputedStyle(element).color,
    );
    await expect(insertions.filter({ hasText: 'Hello World' })).toHaveCount(0);

    await versionButton(2).click();
    const myColor = await authorColor(rows.nth(2), me);
    expect(myColor).not.toBe(otherColor);
    const myInsertion = insertions.filter({ hasText: 'Hello World' }).first();
    await expect(myInsertion).toBeVisible();
    await expect(myInsertion).not.toHaveCSS('color', otherTextColor);

    // Without the changes, nor the colours of their authors: the tick of the
    // checkbox covers its input, the label takes the click
    await modal.getByText('Show changes').click();
    await expect(showChanges).not.toBeChecked();
    await expect(insertions).toHaveCount(0);
    await expect(modal.locator('.--docs--version-author-color')).toHaveCount(0);

    // Restore the first version
    await rows
      .nth(2)
      .getByRole('button', { name: /Open the options of the version/ })
      .click();
    await page.getByRole('menuitem', { name: 'Restore this version' }).click();
    const confirmation = page.getByRole('dialog', {
      name: 'Restore this version?',
    });
    await expect(
      confirmation.getByText(
        'Your current version will be saved in the history before restoring.',
      ),
    ).toBeVisible();
    await confirmation.getByRole('button', { name: 'Restore' }).click();
    await expect(modal).toBeHidden();

    await expect(editor.getByText('Hello World')).toBeVisible();
    await expect(editor.getByText('Written by another user')).toBeHidden();
    await expect(editor.getByText('Last change')).toBeHidden();

    // The state before the restore stays in the history, once the answer
    // cached when the history opened has expired
    await page.waitForTimeout(YHUB_ACTIVITY_CACHE_TTL_MS);
    await page.getByLabel('Open the document options').click();
    await page.getByRole('menuitem', { name: 'History' }).click();
    await expect(rows).toHaveCount(4);
    await expect(modal.getByText('Last change')).toBeHidden();
    await versionButton(1).click();
    await expect(modal.getByText('Last change')).toBeVisible();
  });

  test('it does not display the doc versions if not allowed', async ({
    page,
  }) => {
    await page.goto('/');

    await mockedDocument(page, {
      abilities: {
        versions_list: false,
        partial_update: true,
      },
    });

    await goToGridDoc(page);

    await verifyDocName(page, 'Mocked document');

    await page.getByLabel('Open the document options').click();
    await expect(page.getByRole('menuitem', { name: 'History' })).toBeHidden();
  });

  test('it restores a version without its comments', async ({
    page,
    browserName,
  }) => {
    await overrideConfig(page, {
      COLLABORATION_VERSION_GRANULARITY_MS: `${COLLABORATION_VERSION_GRANULARITY_MS}`,
    });

    await page.goto('/');

    await createDoc(page, 'doc-version', browserName, 1);

    const editor = await writeInEditor({ page, text: 'Hello' });

    // Add a comment
    await editor.getByText('Hello').selectText();
    await page.getByRole('button', { name: 'Add comment' }).click();

    const thread = page.locator('.bn-thread');
    await thread.getByRole('paragraph').first().fill('This is a comment');
    await thread.locator('[data-test="save"]').click();
    await expect(thread).toBeHidden();

    await page.waitForTimeout(COLLABORATION_VERSION_GRANULARITY_MS + 10);

    await writeInEditor({ page, text: 'World' });

    await page.waitForTimeout(COLLABORATION_VERSION_GRANULARITY_MS + 10);

    await editor.getByText('Hello').click();
    await thread.getByText('This is a comment').first().hover();
    await thread.locator('[data-test="resolve"]').click();
    await expect(thread).toBeHidden();

    await page.getByLabel('Open the document options').click();
    await page.getByRole('menuitem', { name: 'History' }).click();

    const modal = page.getByRole('dialog', { name: 'Version history' });
    const panel = modal.getByLabel('Version list');
    await expect(panel).toBeVisible();

    await expect(page.getByText('History', { exact: true })).toBeVisible();
    const items = panel.locator('.version-item');
    await expect(items).toHaveCount(3);
    await items.nth(2).click();

    await expect(modal.getByText('World')).toBeHidden();

    await panel
      .getByRole('listitem')
      .nth(2)
      .getByRole('button', { name: /Open the options of the version/ })
      .click();
    await page.getByRole('menuitem', { name: 'Restore this version' }).click();

    const confirmation = page.getByRole('dialog', {
      name: 'Restore this version?',
    });
    await expect(
      confirmation.getByText(
        'Your current version will be saved in the history before restoring.',
      ),
    ).toBeVisible();
    await confirmation.getByRole('button', { name: 'Restore' }).click();

    const mainEditor = page.getByLabel('Document editor');

    await expect(mainEditor.getByText('Hello')).toBeVisible();
    await expect(mainEditor.getByText('World')).toBeHidden();

    // The old comment is not restored
    await expect(mainEditor.getByText('Hello')).toHaveCSS(
      'background-color',
      'rgba(0, 0, 0, 0)',
    );

    // We can add a new comment
    await mainEditor.getByText('Hello').selectText();
    await page.getByRole('button', { name: 'Add comment' }).click();

    await thread.getByRole('paragraph').first().fill('This is a comment');
    await thread.locator('[data-test="save"]').click();
    await expect(mainEditor.getByText('Hello')).toHaveClass('bn-thread-mark');
  });
});
