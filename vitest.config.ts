import { defineConfig } from 'vitest/config';

export default defineConfig({
  // the viewer's icons are made by its build (scripts/build-viewer.mjs): any name is an empty one here
  resolve: { alias: { 'annoprint:icons': new URL('./tests/icons.ts', import.meta.url).pathname } },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
