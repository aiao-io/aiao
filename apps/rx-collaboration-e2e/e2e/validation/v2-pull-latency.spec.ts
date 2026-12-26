import { expect, test } from '@playwright/test';
import { saveEvidence } from './evidence.js';
import type { ValidationApi } from './page/main.js';

declare const validation: ValidationApi;

/** V2 的通过口径：10 轮中最慢一轮的整轮耗时（毫秒）。 */
const budgetMs = 3000;

/**
 * V2（ADMIN-US-226 AC#2）：主干 1 万条记录、本机落后 100 个版本、工作分支上 100 条未推送修改，完整拉取 10 轮并分步计时，数据写进
 * `requirements/plans/evidence/sync-workbench-validation/v2-pull-latency.json`，结论与处置写在验证记录里（不通过时按超时的步骤处置）。
 * 用例断言的是处置的前提：不带入修改的拉取（切到主干镜像、导入、切回）每一轮都在 3 秒以内——这一步也超时就要改判为
 * 「切换与导入本身超时」（ADMIN-US-230、ADMIN-US-235 标 Blocked）。
 */
test('V2：万级数据完整拉取 10 轮分步计时；不带入修改的拉取（切换、导入、切回）每轮不超过 3 秒（ADMIN-US-226 AC#2）', async ({
  page
}) => {
  test.setTimeout(600_000);
  await page.goto('/');
  await page.waitForFunction(() => 'validation' in globalThis);
  const result = await page.evaluate(() =>
    validation.runV2({ records: 10_000, behind: 100, perVersion: 5, pending: 100, rounds: 10 })
  );
  const totals = result.rounds.map(round => round.total);
  const withoutCarry = result.rounds.map(round => round.switchToMain + round.importCommits + round.switchBack);
  const slowest = Math.max(...totals);
  const verdict = slowest <= budgetMs ? 'pass' : 'fail';
  await saveEvidence('v2-pull-latency', {
    ...result,
    budgetMs,
    slowestRoundMs: slowest,
    slowestWithoutCarryMs: Math.max(...withoutCarry),
    verdict
  });
  expect(Math.max(...withoutCarry), JSON.stringify(result.rounds)).toBeLessThanOrEqual(budgetMs);
});
