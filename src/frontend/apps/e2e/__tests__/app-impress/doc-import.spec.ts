import { readFileSync } from 'fs';
import path from 'path';

import { Page, expect, test } from '@playwright/test';

import { createDoc, overrideConfig, randomName } from './utils-common';
import { getEditor } from './utils-editor';
import { getTreeRow } from './utils-sub-pages';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test.describe('Doc Import', () => {
  test('import is not enabled if flag is disabled', async ({ page }) => {
    await overrideConfig(page, {
      CONVERSION_UPLOAD_ENABLED: false,
    });

    await page.goto('/');

    await expect(page.getByLabel('Open new document options')).toBeHidden();
  });

  test('it imports 2 docs with the import icon', async ({ page }) => {
    const fileChooserPromise = page.waitForEvent('filechooser');

    await page.getByLabel('Open new document options').click();
    await page.getByRole('menuitem', { name: 'Import a document' }).click();

    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles([
      path.join(__dirname, 'assets/test_import.docx'),
      path.join(__dirname, 'assets/test_import.md'),
    ]);

    await expect(
      page.getByText(
        'The document "test_import.docx" has been successfully imported',
      ),
    ).toBeVisible();
    await expect(
      page.getByText(
        'The document "test_import.md" has been successfully imported',
      ),
    ).toBeVisible();

    await page.getByLabel('Back to homepage').first().click();
    const docsGrid = page.getByTestId('docs-grid');
    await expect(docsGrid.getByText('test_import.docx').first()).toBeVisible();
    await expect(docsGrid.getByText('test_import.md').first()).toBeVisible();

    // Check content of imported md
    await docsGrid.getByText('test_import.md').first().click();
    const editor = await getEditor({ page });

    const contentCheck = async (isMDCheck = false) => {
      await expect(
        editor.getByRole('heading', {
          name: 'Lorem Ipsum import Document',
          level: 1,
        }),
      ).toBeVisible();
      await expect(
        editor.getByRole('heading', {
          name: 'Introduction',
          level: 2,
        }),
      ).toBeVisible();
      await expect(
        editor.getByRole('heading', {
          name: 'Subsection 1.1',
          level: 3,
        }),
      ).toBeVisible();
      await expect(
        editor
          .locator('div[data-content-type="bulletListItem"] strong')
          .getByText('Bold text'),
      ).toBeVisible();
      await expect(
        editor
          .locator('div[data-content-type="codeBlock"]')
          .getByText('hello_world'),
      ).toBeVisible();
      await expect(
        editor
          .locator('div[data-content-type="table"] td')
          .getByText('Paragraph'),
      ).toBeVisible();
      await expect(
        editor.locator('a[href="http://localhost:3000/"]').getByText('Example'),
      ).toBeVisible();

      /* eslint-disable playwright/no-conditional-expect */
      if (isMDCheck && process.env.IS_INSTANCE !== 'true') {
        await expect(
          editor.locator(
            'img[src="http://localhost:3000/assets/logo-suite-numerique.png"]',
          ),
        ).toBeVisible();
        await expect(
          editor.locator(
            'img[src="http://localhost:3000/assets/icon-docs.svg"]',
          ),
        ).toBeVisible();
      } else {
        await expect(editor.locator('img')).toHaveCount(2);
      }
      /* eslint-enable playwright/no-conditional-expect */

      /**
       * Divider are not supported in docx import in DocSpec 2.4.4
       */
      /* eslint-disable playwright/no-conditional-expect */
      if (isMDCheck) {
        await expect(
          editor.locator('div[data-content-type="divider"] hr'),
        ).toBeVisible();
      }
      /* eslint-enable playwright/no-conditional-expect */
    };

    await contentCheck(true);

    // Check content of imported docx
    await page.getByLabel('Back to homepage').first().click();
    await docsGrid.getByText('test_import.docx').first().click();

    await contentCheck();
  });

  test('it imports a file as a sub-doc of the current doc', async ({
    page,
    browserName,
  }) => {
    const [parentTitle] = await createDoc(page, 'import-parent', browserName);

    const fileChooserPromise = page.waitForEvent('filechooser');

    await page.getByLabel('Open new document options').click();
    await expect(
      page.getByRole('menuitem', { name: 'Import a document' }),
    ).toBeHidden();
    await page.getByRole('menuitem', { name: 'Import a sub-doc' }).click();

    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles(path.join(__dirname, 'assets/test_import.md'));

    await expect(
      page.getByText(
        'The document "test_import.md" has been successfully imported',
      ),
    ).toBeVisible();

    // The imported sub-doc is opened, under its parent in the tree
    const editor = await getEditor({ page });
    await expect(
      editor.getByRole('heading', {
        name: 'Lorem Ipsum import Document',
        level: 1,
      }),
    ).toBeVisible();
    await getTreeRow(page, 'test_import.md');
    await expect(
      page.getByTestId('doc-tree').getByText(parentTitle),
    ).toBeVisible();
  });

  test('it imports 2 docs with the drag and drop area', async ({
    page,
    browserName,
  }) => {
    const docsGrid = page.getByTestId('docs-grid');
    await expect(docsGrid).toBeVisible();

    const randomImport = randomName('test_import', browserName, 1);

    await dragAndDropFiles(page, "[data-testid='docs-grid']", [
      {
        filePath: path.join(__dirname, 'assets/test_import.docx'),
        fileName: `${randomImport}.docx`,
        fileType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      },
      {
        filePath: path.join(__dirname, 'assets/test_import.md'),
        fileName: `${randomImport}.md`,
        fileType: 'text/markdown',
      },
    ]);

    // Wait for success messages
    await expect(
      page.getByText(
        `The document "${randomImport}.docx" has been successfully imported`,
      ),
    ).toBeVisible();
    await expect(
      page.getByText(
        `The document "${randomImport}.md" has been successfully imported`,
      ),
    ).toBeVisible();

    await expect(
      docsGrid.getByText(`${randomImport}.docx`).first(),
    ).toBeVisible();
    await expect(
      docsGrid.getByText(`${randomImport}.md`).first(),
    ).toBeVisible();
  });
});

const dragAndDropFiles = async (
  page: Page,
  selector: string,
  files: Array<{ filePath: string; fileName: string; fileType?: string }>,
) => {
  const filesData = files.map((file) => ({
    bufferData: `data:application/octet-stream;base64,${readFileSync(file.filePath).toString('base64')}`,
    fileName: file.fileName,
    fileType: file.fileType || '',
  }));

  const dataTransfer = await page.evaluateHandle(async (filesInfo) => {
    const dt = new DataTransfer();

    for (const fileInfo of filesInfo) {
      const blobData = await fetch(fileInfo.bufferData).then((res) =>
        res.blob(),
      );
      const file = new File([blobData], fileInfo.fileName, {
        type: fileInfo.fileType,
      });
      dt.items.add(file);
    }

    return dt;
  }, filesData);

  await page.locator(selector).dispatchEvent('drop', { dataTransfer });
};
