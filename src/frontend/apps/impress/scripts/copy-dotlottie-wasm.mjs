/**
 * Copy the dotLottie player wasm into `public/`, so the header animation
 * loads it from our own origin instead of a third-party CDN (see HeaderIcon).
 * Runs before `dev` and `build`, so the copy follows the installed version.
 */
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

const source =
  require.resolve('@lottiefiles/dotlottie-web/dotlottie-player.wasm');
const destination = join(
  dirname(fileURLToPath(import.meta.url)),
  '../public/assets/dotlottie-player.wasm',
);

mkdirSync(dirname(destination), { recursive: true });
copyFileSync(source, destination);
