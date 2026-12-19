/// <reference types='vitest' />
import path from 'node:path';
import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/packages/rx-plugin-p2p',
  plugins: [
    dts({ entryRoot: 'src', pathsToAliases: false, tsconfigPath: path.join(import.meta.dirname, 'tsconfig.lib.json') })
  ],
  build: {
    outDir: './dist',
    emptyOutDir: true,
    lib: { entry: 'src/index.ts', name: '@aiao/rx-plugin-p2p', fileName: 'index', formats: ['es' as const] },
    rolldownOptions: { external: ['@aiao/rx', 'rxjs'] }
  },
  test: {
    // 与其余包同一口径：发布前置的全量包校验并行跑全部包，固定的默认上限（5 秒）在负载下会假红
    testTimeout: process.env.CI ? 120000 : 30000,
    hookTimeout: process.env.CI ? 120000 : 30000,
    name: 'rx-plugin-p2p',
    globals: true,
    environment: 'node',
    include: ['src/**/*.spec.ts'],
    reporters: ['default', 'junit'],
    outputFile: { junit: '../../coverage/packages/rx-plugin-p2p/junit.xml' },
    coverage: {
      enabled: true,
      reportsDirectory: '../../coverage/packages/rx-plugin-p2p',
      provider: 'v8',
      reporter: ['text', 'json', 'json-summary', 'clover', 'lcovonly', 'html'],
      include: ['src/**/*'],
      exclude: ['src/**/*.spec.*', 'src/**/*.test.*', 'src/**/*.d.ts', 'src/__tests__/**']
    }
  }
}));
