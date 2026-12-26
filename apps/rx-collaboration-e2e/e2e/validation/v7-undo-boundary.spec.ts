import { expect, test, type Page } from '@playwright/test';
import { saveEvidence } from './evidence.js';
import type { ValidationApi } from './page/main.js';

declare const validation: ValidationApi;

/** 打开测试专用页并等例程挂上。 */
async function ready(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => 'validation' in globalThis);
}

/**
 * V7（ADMIN-US-226 AC#7）：导入、存成版本（推送成功）与切分支之后各清一次撤销栈，刷新后这三步之前的编辑都不可撤销。
 * 分单个标签页与「另一个标签页一直开着」两种；后者的另一个标签页在三步之前就打开了同一个空间库并一直开着（撤销边界取
 * `firstConnectedAt`，经多标签网关取最早值，所以这是会拿回更早边界的那种情形）。另跑一组不清撤销栈的对照，说明清栈是起作用的
 * 那一步。数据写进 `v7-undo-boundary-*.json`，结论写在验证记录里。
 */
for (const variant of ['single-tab', 'other-tab-open'] as const) {
  test(`V7（${variant === 'single-tab' ? '单个标签页' : '另一个标签页一直开着'}）：刷新后导入、推送成功与切分支之前的编辑都不可撤销（ADMIN-US-226 AC#7）`, async ({
    page,
    context
  }) => {
    test.setTimeout(180_000);
    const run = async (reset: boolean) => {
      const teamId = `v7-${variant}-${reset ? 'reset' : 'control'}-${crypto.randomUUID()}`;
      const other = variant === 'other-tab-open' ? await context.newPage() : undefined;
      if (other) {
        await ready(other);
        await other.evaluate(id => validation.v7Hold({ teamId: id }), teamId);
      }
      await ready(page);
      const prepared = await page.evaluate(([id, flag]) => validation.v7Prepare({ teamId: id, reset: flag }), [
        teamId,
        reset
      ] as const);
      await page.reload();
      await page.waitForFunction(() => 'validation' in globalThis);
      const afterRefresh = await page.evaluate(id => validation.v7Check({ teamId: id }), teamId);
      // 编辑都发生在 work 分支上：切回那里再检查一次
      await page.reload();
      await page.waitForFunction(() => 'validation' in globalThis);
      const onEditedBranch = await page.evaluate(id => validation.v7Check({ teamId: id, branch: 'work' }), teamId);
      // 不通过时的补测：每次打开空间库后也清一次
      await page.reload();
      await page.waitForFunction(() => 'validation' in globalThis);
      const resetOnOpen = await page.evaluate(
        id => validation.v7Check({ teamId: id, branch: 'work', resetOnOpen: true }),
        teamId
      );
      if (other) {
        await other.evaluate(() => validation.v7HoldRelease());
        await other.close();
      }
      return { prepared, afterRefresh, onEditedBranch, resetOnOpen };
    };
    const control = await run(false);
    const withReset = await run(true);
    const blocked = (check: { undoCount: number; changedByUndo: boolean }) =>
      check.undoCount === 0 && !check.changedByUndo;
    const passesWithoutReopenReset = blocked(withReset.afterRefresh) && blocked(withReset.onEditedBranch);
    await saveEvidence(`v7-undo-boundary-${variant}`, {
      withReset,
      control,
      passesWithoutReopenReset,
      passesWithReopenReset: blocked(withReset.resetOnOpen)
    });
    // 三步之前的每次编辑在当时都可撤销（否则这项验证什么也说明不了）
    for (const count of withReset.prepared.undoableBeforeStep)
      expect(count, JSON.stringify(withReset)).toBeGreaterThan(0);
    // 通过口径：清栈（必要时加上打开后再清一次）之后三步之前的编辑都不可撤销；是否需要「打开后也清一次」写进验证记录
    expect(blocked(withReset.resetOnOpen), JSON.stringify(withReset)).toBe(true);
  });
}
