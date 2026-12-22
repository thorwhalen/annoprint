import { defineConfig } from 'tsup';

/** The library and the CLI (Node, ESM). The replica page is built separately by scripts/build-viewer.mjs. */
export default defineConfig({
  entry: { index: 'src/index.ts', node: 'src/node.ts', cli: 'src/cli.ts', register: 'src/register.ts' },
  format: ['esm'],
  dts: { entry: { index: 'src/index.ts', node: 'src/node.ts', register: 'src/register.ts' } },
  splitting: true,
  clean: false,
  target: 'node20',
  platform: 'node',
  external: ['zod', 'pdfjs-dist', '@techstark/opencv-js'],
  noExternal: ['approx-string-match'],
  // Bundled third-party code keeps a notice in every built file; full texts in LICENSES/.
  banner: { js: '/*! annoprint (MIT). Bundles approx-string-match (MIT, Robert Knight) and the anchoring core of annoquest (MIT, i2mint). See LICENSES/ and THIRD_PARTY_NOTICES.md. */' },
});
