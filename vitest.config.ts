import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

export default mergeConfig(viteConfig, defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/component/**/*.test.tsx'],
    environment: 'node',
    setupFiles: ['tests/setup.ts'],
    // How quickly the app works is checked only in tests/unit/performance.test.ts. Everywhere else a test fails on its
    // results, not its speed: a GitHub runner counting coverage takes several times as long as a laptop over the
    // heaviest tests (5,000 ms, Vitest's limit, wasn't enough for one), and a test that hangs still fails.
    testTimeout: 30_000,
    // Process the Testing Library helper with Vite so its preact import is
    // deduped to the repo's copy instead of the one beside the tools.
    server: { deps: { inline: [/@testing-library\/preact/] } },
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      exclude: ['src/main.tsx', 'src/map/**', 'src/parse/worker.ts', 'src/**/*.d.ts'],
      reporter: ['text-summary', 'html'],
    },
  },
}));
