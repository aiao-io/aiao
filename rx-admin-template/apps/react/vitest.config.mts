/// <reference types="vitest" />
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { sourceAlias } from '../../../packages/rx-collaboration/scripts/source-alias.mjs';

export default defineConfig({
  root: import.meta.dirname,
  cacheDir: '../../../node_modules/.vite/apps/rx-admin-template-react-test',
  plugins: [react()],
  // 协作包取源码：package.json 的默认入口是构建产物，改了协作包要先构建才测得到
  resolve: { alias: sourceAlias },
  test: {
    name: 'rx-admin-template-react',
    watch: false,
    globals: true,
    environment: 'happy-dom',
    setupFiles: ['src/test-setup.ts'],
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    reporters: ['default'],
    coverage: {
      reportsDirectory: '../../../coverage/apps/rx-admin-template-react',
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}']
    }
  }
});
