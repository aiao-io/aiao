import { expect, test } from '@playwright/test';
import { saveEvidence } from './evidence.js';
import type { ValidationApi } from './page/main.js';

declare const validation: ValidationApi;

/**
 * V8（ADMIN-US-226 AC#8）：启用了版本能力的空间库（sqlite-wasm 主线程 + IndexedDB，1 万条记录）同时装搜索与活动索引，
 * 切分支、导入、放弃修改、恢复历史版本之后，搜索结果与当前分支的数据逐条一致（通过判定）；活动索引能否建上、活动查询是否
 * 只返回当前分支的变更、存量回填耗时与「不装插件重开再带插件重开」另记结论。数据写进 `v8-search-activity.json`。
 */
test('V8：版本库同时装搜索与活动索引，切分支、导入、放弃、恢复之后搜索结果与当前分支逐条一致（ADMIN-US-226 AC#8）', async ({
  page
}) => {
  test.setTimeout(600_000);
  await page.goto('/');
  await page.waitForFunction(() => 'validation' in globalThis);
  const result = await page.evaluate(() => validation.runV8({ records: 10_000 }));
  await saveEvidence('v8-search-activity', result);
  for (const check of result.checks) expect(check.matches, JSON.stringify(check)).toBe(true);
});
