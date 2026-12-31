/**
 * Downloads the speech recognition engine and models of the dictation
 * (tinyasr, Apache-2.0) into `public/`, so that Docs serves them itself: they
 * are too heavy for git, and the browser must not call a third party.
 *
 * The files are pinned by commit and checksum in `assets.json`.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const { commit, files } = JSON.parse(
  await readFile(
    path.join(root, 'src/features/docs/doc-dictation/assets.json'),
    'utf8',
  ),
);
const outputDir = path.join(root, 'public/assets/dictation', commit);

const isValid = (content, checksum) =>
  createHash('sha256').update(content).digest('hex') === checksum;

await mkdir(outputDir, { recursive: true });

await Promise.all(
  Object.entries(files).map(async ([file, checksum]) => {
    const output = path.join(outputDir, path.basename(file));
    const existing = await readFile(output).catch(() => undefined);
    if (existing && isValid(existing, checksum)) {
      return;
    }

    const response = await fetch(
      `https://raw.githubusercontent.com/dkaraush/tinyasr/${commit}/${file}`,
    );
    if (!response.ok) {
      throw new Error(`${file}: HTTP ${response.status}`);
    }
    const content = Buffer.from(await response.arrayBuffer());
    if (!isValid(content, checksum)) {
      throw new Error(`${file}: unexpected checksum`);
    }
    await writeFile(output, content);
  }),
);
