import { defineConfig } from '@playwright/test';

/** 给 `flaky-reporter.spec.mjs` 真跑的一组用例，不开浏览器。`BROKEN_SERVER=1` 时服务起不来，一条用例都跑不到。 */
export default defineConfig({
  testDir: '.',
  testMatch: '*.e2e.mjs',
  outputDir: process.env.SAMPLE_OUTPUT_DIR,
  reporter: [['blob', { outputDir: `${process.env.SAMPLE_OUTPUT_DIR}-blob` }]],
  retries: 2,
  workers: 1,
  projects: [{ name: 'react' }, { name: 'react-en', grep: /@bilingual/ }],
  webServer:
    process.env.BROKEN_SERVER === '1' ? { command: 'exit 1', url: 'http://127.0.0.1:9', timeout: 5000 } : undefined
});
