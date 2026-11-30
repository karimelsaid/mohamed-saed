import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Every spec boots a full Nest app against the same single-connection local
    // Postgres server, so files must run one at a time.
    fileParallelism: false,
  },
});
