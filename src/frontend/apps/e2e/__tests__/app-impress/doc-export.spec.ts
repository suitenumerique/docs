import path from 'path';

import { expect, test } from '@playwright/test';
import cs from 'convert-stream';
import JSZip from 'jszip';
import { PDFParse } from 'pdf-parse';

import {
  TestLanguage,
  clickInEditorMenu,
  createDoc,
  verifyDocName,
  waitForLanguageSwitch,
} from './utils-common';
import { openSuggestionMenu, writeInEditor } from './utils-editor';
import { comparePDFWithAssetFolder, overrideDocContent } from './utils-export';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test.describe('Doc Export', () => {
  test('it check if all elements are visible', async ({
    page,
    browserName,
  }) => {
    await createDoc(page, 'doc-editor', browserName, 1);
    await clickInEditorMenu(page, 'Download');

    await expect(page.getByTestId('modal-export-title')).toBeVisible();
    await expect(
      page.getByText(
        'Export your document to download in .pdf, .docx, .odt, .md(zip) or .html(zip) format.',
      ),
    ).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Format' })).toBeVisible();
    await expect(
      page.getByRole('button', {
        name: 'Close the download modal',
      }),
    ).toBeVisible();
    await expect(page.getByTestId('doc-export-download-button')).toBeVisible();
  });

  /**
   * We override the document content to ensure that the exported DOCX
   * contains various elements for testing.
   * We don't check the content of the DOCX here, just that the export works
   * and the file is correctly named.
   */
  test('it exports the doc to docx', async ({ page, browserName }) => {
    const randomDoc = await overrideDocContent({ page, browserName });

    await clickInEditorMenu(page, 'Download');

    await page.getByRole('combobox', { name: 'Format' }).click();
    await page.getByRole('option', { name: 'Docx' }).click();

    await expect(page.getByTestId('doc-export-download-button')).toBeVisible();

    const downloadPromise = page.waitForEvent('download', (download) => {
      return download.suggestedFilename().includes(`${randomDoc}.docx`);
    });

    void page.getByTestId('doc-export-download-button').click();

    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(`${randomDoc}.docx`);
  });

  /**
   * We override the document content to ensure that the exported ODT
   * contains various elements for testing.
   * We don't check the content of the ODT here, just that the export works
   * and the file is correctly named.
   */
  test('it exports the doc to odt', async ({ page, browserName }) => {
    const randomDoc = await overrideDocContent({ page, browserName });

    await clickInEditorMenu(page, 'Download');

    await page.getByRole('combobox', { name: 'Format' }).click();
    await page.getByRole('option', { name: 'Odt' }).click();

    await expect(page.getByTestId('doc-export-download-button')).toBeVisible();

    const downloadPromise = page.waitForEvent('download', (download) => {
      return download.suggestedFilename().includes(`${randomDoc}.odt`);
    });

    void page.getByTestId('doc-export-download-button').click();

    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(`${randomDoc}.odt`);
  });

  test('it exports a markdown-only document as md', async ({
    page,
    browserName,
  }) => {
    const [randomDoc] = await createDoc(
      page,
      'doc-editor-markdown-only',
      browserName,
      1,
    );

    await verifyDocName(page, randomDoc);
    await writeInEditor({ page, text: 'Hello Markdown export' });

    await clickInEditorMenu(page, 'Download');

    await page.getByRole('combobox', { name: 'Format' }).click();
    await page.getByRole('option', { name: 'Markdown' }).click();

    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('doc-export-download-button').click();

    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(`${randomDoc}.md`);

    const markdownBuffer = await cs.toBuffer(await download.createReadStream());
    expect(markdownBuffer.toString('utf8')).toBe(
      `# ${randomDoc}\n\nHello Markdown export\n`,
    );
  });

  test('it exports markdown with media as a zip', async ({
    page,
    browserName,
  }) => {
    const [randomDoc] = await createDoc(
      page,
      'doc-editor-markdown',
      browserName,
      1,
    );

    await verifyDocName(page, randomDoc);
    await writeInEditor({ page, text: 'Hello Markdown export' });

    await openSuggestionMenu({
      page,
      suggestion: 'Resizable image with caption',
    });

    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.getByText('Upload image').click();

    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles(path.join(__dirname, 'assets/test.svg'));

    const image = page
      .locator('.--docs--editor-container img.bn-visual-media')
      .first();
    await expect(image).toBeAttached({ timeout: 10000 });
    await expect(image).toHaveAttribute('src', /.*\.svg/);
    await expect(image).not.toHaveAttribute('src', /media-check/, {
      timeout: 10000,
    });

    await clickInEditorMenu(page, 'Download');

    await page.getByRole('combobox', { name: 'Format' }).click();
    await page.getByRole('option', { name: 'Markdown' }).click();

    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('doc-export-download-button').click();

    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(`${randomDoc}.zip`);

    const zipBuffer = await cs.toBuffer(await download.createReadStream());
    const zip = await JSZip.loadAsync(zipBuffer);

    const markdownFile = zip.file(`${randomDoc}.md`);
    expect(markdownFile).not.toBeNull();

    const markdown = await markdownFile!.async('string');
    expect(markdown).toContain('Hello Markdown export');

    const mediaFiles = Object.keys(zip.files).filter(
      (filename) => filename !== `${randomDoc}.md`,
    );
    expect(mediaFiles).toHaveLength(1);
    expect(mediaFiles[0]).toMatch(/\.svg$/);
    expect(markdown).toContain(mediaFiles[0]);
    expect(markdown).not.toContain('/media/');
  });

  test('it exports the doc to html zip', async ({ page, browserName }) => {
    const [randomDoc] = await createDoc(
      page,
      'doc-editor-html-zip',
      browserName,
      1,
    );

    await verifyDocName(page, randomDoc);

    // Add some content and at least one image so that the ZIP contains media files.
    await writeInEditor({ page, text: 'Hello HTML ZIP' });
    await openSuggestionMenu({
      page,
      suggestion: 'Resizable image with caption',
    });

    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.getByText('Upload image').click();

    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles(path.join(__dirname, 'assets/test.svg'));

    const image = page
      .locator('.--docs--editor-container img.bn-visual-media')
      .first();

    // Wait for the image to be attached and have a valid src (aria-hidden prevents toBeVisible on Chromium)
    await expect(image).toBeAttached({ timeout: 10000 });
    await expect(image).toHaveAttribute('src', /.*\.svg/);

    // Give some time for the image to be fully processed
    await page.waitForTimeout(1000);

    await clickInEditorMenu(page, 'Download');

    await page.getByRole('combobox', { name: 'Format' }).click();
    await page.getByRole('option', { name: 'HTML' }).click();

    await expect(page.getByTestId('doc-export-download-button')).toBeVisible();

    const downloadPromise = page.waitForEvent('download', (download) => {
      return download.suggestedFilename().includes(`${randomDoc}.zip`);
    });

    void page.getByTestId('doc-export-download-button').click();

    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(`${randomDoc}.zip`);

    await page.waitForTimeout(1000);

    const zipBuffer = await cs.toBuffer(await download.createReadStream());
    // Unzip and inspect contents
    const zip = await JSZip.loadAsync(zipBuffer);

    // Check that index.html exists
    const indexHtml = zip.file('index.html');
    expect(indexHtml).not.toBeNull();

    // Read and verify HTML content
    const htmlContent = await indexHtml!.async('string');
    expect(htmlContent).toContain('Hello HTML ZIP');
    expect(htmlContent).toContain(`${randomDoc}</h1>`);
    expect(htmlContent).toContain('href="styles.css"');

    // Check for media files (they are at the root of the ZIP, not in a media/ folder)
    // Media files are named like "1-test.svg" or "media-1.png" by deriveMediaFilename
    const allFiles = Object.keys(zip.files);
    const mediaFiles = allFiles.filter(
      (name) => name !== 'index.html' && !name.endsWith('/'),
    );
    expect(mediaFiles.length).toBeGreaterThan(0);

    // Verify the SVG image is included
    const svgFile = mediaFiles.find((name) => name.endsWith('.svg'));
    expect(svgFile).toBeDefined();
    const styleFile = mediaFiles.find((name) => name === 'styles.css');
    expect(styleFile).toBeDefined();
  });

  /**
   * This test tell us that the export to pdf is working with images
   * but it does not tell us if the images are being displayed correctly
   * in the pdf.
   *
   * TODO:  Check if the images are displayed correctly in the pdf
   */
  test('it exports the docs with images', async ({ page, browserName }) => {
    const [randomDoc] = await createDoc(page, 'doc-editor', browserName, 1);

    await verifyDocName(page, randomDoc);

    await writeInEditor({
      page,
      text: 'Hello World 😃🎉🚀🙋‍♀️🧑🏿‍❤️‍💋‍🧑🏾',
    });

    await page.keyboard.press('Enter');
    await openSuggestionMenu({ page });
    await page.getByText('Resizable image with caption').click();

    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.getByText('Upload image').click();
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles(path.join(__dirname, 'assets/test.svg'));

    const image = page
      .locator('.--docs--editor-container img.bn-visual-media')
      .first();

    await expect(image).toBeVisible();

    await openSuggestionMenu({
      page,
      suggestion: 'Resizable image with caption',
    });
    await page.getByRole('tab', { name: 'Embed' }).click();
    await page
      .getByRole('textbox', { name: 'Enter URL' })
      .fill('https://docs.numerique.gouv.fr/assets/logo-gouv.png');
    await page.getByText('Embed image').click();

    await clickInEditorMenu(page, 'Download');

    await new Promise((resolve) => setTimeout(resolve, 1000));

    await expect(page.getByTestId('doc-export-download-button')).toBeVisible();

    const responseCorsPromise = page.waitForResponse(
      (response) =>
        response.url().includes('/cors-proxy/') && response.status() === 200,
    );

    const downloadPromise = page.waitForEvent('download', (download) => {
      return download.suggestedFilename().includes(`${randomDoc}.pdf`);
    });

    void page.getByTestId('doc-export-download-button').click();

    const responseCors = await responseCorsPromise;
    expect(responseCors.ok()).toBe(true);
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(`${randomDoc}.pdf`);

    await page.waitForTimeout(1000);

    const pdfBuffer = await cs.toBuffer(await download.createReadStream());

    const pdfParse = new PDFParse({ data: pdfBuffer });
    const pdfText = await pdfParse.getText();
    expect(pdfText.text).toContain('Hello World');
  });

  test('it injects the correct language attribute into PDF export', async ({
    page,
    browserName,
  }) => {
    const [randomDocFrench] = await createDoc(
      page,
      'doc-language-export-french',
      browserName,
      1,
    );

    await waitForLanguageSwitch(page, TestLanguage.French);

    // Wait for the page to be ready after language switch
    await page.waitForLoadState('domcontentloaded');

    await writeInEditor({
      page,
      text: 'Contenu de test pour export en français',
    });

    await page
      .getByRole('button', {
        name: `Ouvrir les options du document: ${randomDocFrench}`,
      })
      .click();
    await page.getByRole('menuitem', { name: 'Télécharger' }).click();

    const downloadPromise = page.waitForEvent('download', (download) => {
      return download.suggestedFilename().includes(`${randomDocFrench}.pdf`);
    });

    void page.getByTestId('doc-export-download-button').click();

    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(`${randomDocFrench}.pdf`);

    await page.waitForTimeout(1000);

    const pdfBuffer = await cs.toBuffer(await download.createReadStream());
    const pdfString = pdfBuffer.toString('latin1');

    // The PDF writers do not agree on the spacing: "/Lang (fr)" or "/Lang(fr)"
    expect(pdfString).toMatch(/\/Lang\s*\(fr\)/);
  });

  test('it prints the document title only when checked', async ({
    page,
    browserName,
  }) => {
    const [randomDoc] = await createDoc(page, 'doc-print', browserName, 1);
    await page.emulateMedia({ media: 'print' });

    const getPrintedText = () =>
      page.evaluate(
        () =>
          new Promise<string>((resolve) => {
            window.print = () => resolve(document.body.innerText);
          }),
      );

    await clickInEditorMenu(page, 'Print');
    const textWithTitle = getPrintedText();
    await page.getByTestId('doc-export-download-button').click();
    expect(await textWithTitle).toContain(randomDoc);
    expect(await textWithTitle).not.toContain('Owner');

    await clickInEditorMenu(page, 'Print');
    await page.getByText('Include document title').click();
    const textWithoutTitle = getPrintedText();
    await page.getByTestId('doc-export-download-button').click();
    expect(await textWithoutTitle).not.toContain(randomDoc);
  });

  test('it exports the doc to PDF with PRINT feature and checks regressions', async ({
    page,
    browserName,
  }, testInfo) => {
    // PDF Binary comparison is different depending on the browser used
    // We only run this test on Chromium to avoid having to maintain
    // multiple sets of PDF fixtures
    if (browserName !== 'chromium') {
      test.skip();
    }

    await overrideDocContent({ page, browserName });

    await clickInEditorMenu(page, 'Print');
    await page.getByText('Include document title').click();
    await page.getByTestId('doc-export-download-button').click();

    await expect(page.locator('#print-only-content-styles')).toBeAttached();

    await page.emulateMedia({ media: 'print' });

    const pdfBuffer = await page.pdf({
      printBackground: true,
      preferCSSPageSize: true,
      format: 'A4',
      scale: 1,
    });

    // If we need to update the PDF regression fixture, uncomment the line below
    // await savePDFToAssetFolder(
    //   pdfBuffer,
    //   'doc-export-PDF-browser-regressions.pdf',
    // );

    // Assert the generated PDF matches the initial PDF regression fixture
    await comparePDFWithAssetFolder({
      originPdfBuffer: pdfBuffer,
      filename: 'doc-export-PDF-browser-regressions.pdf',
      compareTextContent: false,
      comparePixel: false,
      testInfo,
    });

    await expect(page.locator('#print-only-content-styles')).not.toBeAttached();
  });

  test('it exports the doc to PDF and checks regressions', async ({
    page,
    browserName,
  }, testInfo) => {
    test.slow();

    // PDF Binary comparison is different depending on the browser used
    // We only run this test on Chromium to avoid having to maintain
    // multiple sets of PDF fixtures
    if (browserName !== 'chromium') {
      test.skip();
    }

    const randomDoc = await overrideDocContent({ page, browserName });

    await clickInEditorMenu(page, 'Download');
    await page.getByText('Include document title').click();

    const downloadPromise = page.waitForEvent('download', (download) => {
      return download.suggestedFilename().includes(`${randomDoc}.pdf`);
    });

    await page.getByTestId('doc-export-download-button').click();

    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(`${randomDoc}.pdf`);

    await page.waitForTimeout(3000);

    const pdfBuffer = await cs.toBuffer(await download.createReadStream());

    // If we need to update the PDF regression fixture, uncomment the line below
    //await savePDFToAssetFolder(pdfBuffer, 'doc-export-regressions.pdf');

    // Assert the generated PDF matches "assets/doc-export-regressions.pdf"
    await comparePDFWithAssetFolder({
      originPdfBuffer: pdfBuffer,
      filename: 'doc-export-regressions.pdf',
      testInfo,
    });
  });
});
