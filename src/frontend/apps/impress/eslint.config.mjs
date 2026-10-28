import { defineConfig } from '@eslint/config-helpers';
import docsPlugin from 'eslint-plugin-docs';

const eslintConfig = defineConfig([
  {
    ignores: [
      '.next/**',
      'out/**',
      'next-env.d.ts',
      'public/service-worker.js',
      'src/plugins/registry.generated.ts',
    ],
  },
  {
    plugins: {
      docs: docsPlugin,
    },
    extends: ['docs/next'],
    settings: {
      next: {
        rootDir: import.meta.dirname,
      },
    },
  },
]);

export default eslintConfig;
