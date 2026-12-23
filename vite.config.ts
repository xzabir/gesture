import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Two builds share this config and one output directory:
//   vite build             -> the playground (index.html) into dist/
//   vite build --mode lib  -> dist/gesture.js + gesture.cjs alongside it
// `npm run build` runs both, then emits declarations into dist/ too, so
// GitHub Pages serves the playground from the same dist/ the package
// entry points at. base './' keeps asset paths relative, which is
// what a project page under /gesture/ needs.
export default defineConfig(({ mode }) => ({
  base: './',
  build:
    mode === 'lib'
      ? {
          target: 'es2022',
          emptyOutDir: false,
          sourcemap: true,
          lib: {
            entry: fileURLToPath(new URL('./src/index.ts', import.meta.url)),
            name: 'Gesture',
            formats: ['es', 'cjs'],
            fileName: (format) => (format === 'cjs' ? 'gesture.cjs' : 'gesture.js'),
          },
        }
      : {
          target: 'es2022',
          sourcemap: true,
        },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
  },
}));
