import { expect, test } from '@playwright/test';
import { saveEvidence } from './evidence.js';
import type { ValidationApi } from './page/main.js';

declare const validation: ValidationApi;

/**
 * V5（ADMIN-US-226 AC#5）的浏览器层：五类定向场景在 sqlite-wasm 上的本机重放。重放写入后读回的记录与合并结果逐字一致，
 * 撞唯一键与引用已删除记录两类不写入、分支不动。与服务端合并预览的逐字比对在 Node 层（`replay-parity.integration.spec.ts`）。
 */
test('V5（浏览器层）：五类定向场景在 sqlite-wasm 上重放，读回与合并结果逐字一致，检查不通过的不写入（ADMIN-US-226 AC#5）', async ({
  page
}) => {
  test.setTimeout(300_000);
  await page.goto('/');
  await page.waitForFunction(() => 'validation' in globalThis);
  const results = await page.evaluate(() => validation.runV5Browser());
  await saveEvidence('v5-replay-browser', results);
  expect(results.map(result => result.outcome)).toEqual([
    'written',
    'written',
    'refused-by-checks',
    'refused-by-checks',
    'written'
  ]);
  for (const result of results) expect(result.matches, `${result.name}: ${result.detail ?? ''}`).toBe(true);
});
