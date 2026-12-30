import { expect, test } from '@playwright/test';
import { saveEvidence } from './evidence.js';
import type { ValidationApi } from './page/main.js';

declare const validation: ValidationApi;

/**
 * V9（ADMIN-US-226 AC#9）：空间库（多条分支、已存成的版本与未存成的修改）备份后恢复到空库，各分支的头、版本历史、未存成的修改与数据
 * 和备份前一致，之后的保存、存版本与拉取成功；同一套件补 ADMIN-US-268 的五项观测。数据写进 `v9-backup-restore.json`。
 */
test('V9：版本库备份后恢复到空库，分支、头、历史与未存成的修改一致，之后保存、推送与拉取成功（ADMIN-US-226 AC#9）', async ({
  page,
  context
}) => {
  test.setTimeout(300_000);
  const teamId = `v9-${crypto.randomUUID()}`;
  await page.goto('/');
  await page.waitForFunction(() => 'validation' in globalThis);
  await page.evaluate(id => validation.v9Prepare({ teamId: id, records: 300 }), teamId);
  // 观测二：这个页面开着库时，另一个标签页备份
  const other = await context.newPage();
  await other.goto('/');
  await other.waitForFunction(() => 'validation' in globalThis);
  const backupWhileOtherTabOpen = await other.evaluate(
    id => validation.v9BackupWhileOtherTabOpen({ teamId: id }),
    teamId
  );
  await other.close();
  const result = await page.evaluate(([id, otherId]) => validation.v9Run({ teamId: id, otherTeamId: otherId }), [
    teamId,
    `v9-other-${crypto.randomUUID()}`
  ] as const);
  await saveEvidence('v9-backup-restore', {
    ...result,
    observations: { ...result.observations, backupWhileOtherTabOpen }
  });
  expect(result.same, JSON.stringify({ before: result.before, after: result.after }).slice(0, 2000)).toBe(true);
  expect(result.followUp).toEqual({ save: 'ok', push: 'ok', pull: 'ok' });
});
