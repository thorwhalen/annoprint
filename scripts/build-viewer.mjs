// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
// Build the replica template: the viewer (pdf.js included, its worker run on the main thread),
// its CSS, the embedded font and the icons, all inlined into dist/replica-template.html.
// buildReplica (src/replica.ts) fills in the data and the PDF.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const r = (p) => path.join(root, p);
const ICON_NAMES = ['list', 'layers', 'x', 'chevron-left', 'chevron-right', 'download', 'external-link', 'pen-line'];

const icons = Object.fromEntries(
  ICON_NAMES.map((n) => [n, fs.readFileSync(r(`node_modules/lucide-static/icons/${n}.svg`), 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').replace('<svg ', '<svg aria-hidden="true" focusable="false" ').trim()]),
);
const iconsPlugin = {
  name: 'icons',
  setup(b) {
    b.onResolve({ filter: /^annoprint:icons$/ }, () => ({ path: 'icons', namespace: 'annoprint' }));
    b.onLoad({ filter: /.*/, namespace: 'annoprint' }, () => ({ contents: `export default ${JSON.stringify(icons)};`, loader: 'js' }));
  },
};

const out = await build({
  entryPoints: [r('src/viewer/main.ts')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  write: false,
  legalComments: 'eof',
  // pdf.js marks its notice with @licstart, which minifiers drop; Apache-2.0 asks that it travel with the code.
  banner: {
    js: `/*! Includes pdf.js ${JSON.parse(fs.readFileSync(r('node_modules/pdfjs-dist/package.json'), 'utf8')).version}, Copyright Mozilla Foundation, licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0); approx-string-match (MIT, Robert Knight); annoquest anchoring (MIT); Lucide icons (ISC); Source Serif 4 (SIL OFL 1.1). See THIRD_PARTY_NOTICES.md in the annoprint package. */`,
  },
  plugins: [iconsPlugin],
  logLevel: 'warning',
});
const js = out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = fs.readFileSync(r('src/viewer/styles.css'), 'utf8');
const fontFile = r('node_modules/@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-normal.woff2');
const italicFile = r('node_modules/@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-italic.woff2');
const face = (file, style) => `@font-face{font-family:"Source Serif 4 Variable";font-style:${style};font-display:swap;font-weight:200 900;src:url(data:font/woff2;base64,${fs.readFileSync(file).toString('base64')}) format("woff2")}`;
const font = face(fontFile, 'normal') + face(italicFile, 'italic');
const template = fs.readFileSync(r('src/viewer/template.html'), 'utf8');
// Replace with functions: the bundle contains `$&`-like sequences a string replacement would expand.
const html = template.replace('/*FONT*/', () => font).replace('/*CSS*/', () => css).replace('/*JS*/', () => js);
fs.mkdirSync(r('dist'), { recursive: true });
fs.writeFileSync(r('dist/replica-template.html'), html);
console.log(`dist/replica-template.html ${(html.length / 1024).toFixed(0)} KB`);
