import { expect, type Locator, type Page } from '@playwright/test';
import { openBranchMenu } from './collaboration.js';

/**
 * 更新分支（ADMIN-US-256）的浏览器助手：分支菜单里的入口 `branch-update`（停用时 `aria-disabled` 并带 `data-disabled-reason`）、
 * 冲突处理（ADMIN-US-255 的对话框，`conflict-dialog[data-scene="update"]`）、确认框 `branch-update-confirm`（`data-kind` 为
 * `local` 或 `pushed`）与结果提示 `branch-update-result`（`data-outcome` 为 `done` 或 `refused`）。三端同一份原生 DOM。
 */

/** 打开分支菜单，交回其中的「更新分支」（入口不在时是空定位，调用方断言 `toHaveCount(0)`）。 */
export async function updateEntry(page: Page): Promise<Locator> {
  return (await openBranchMenu(page)).getByTestId('branch-update');
}

/** 点分支菜单里的「更新分支」：先等它可用；有同字段冲突时停在冲突处理，没有时停在确认框。 */
export async function updateBranch(page: Page) {
  const entry = await updateEntry(page);
  await expect(entry).toBeVisible();
  await expect(entry).not.toHaveAttribute('aria-disabled', 'true');
  await entry.click();
}

/** 更新分支场景的冲突处理对话框。 */
export const updateConflicts = (page: Page) => page.locator('[data-testid="conflict-dialog"][data-scene="update"]');

/** 冲突处理里的一处（键是 `<记录标识>/<字段>`）。 */
export const conflictItem = (page: Page, key: string) =>
  updateConflicts(page).locator(`[data-testid="conflict-item"][data-conflict-key="${key}"]`);

/** 在一处冲突上选「用我的」（`source`）或「用主干的」（`target`）。 */
export async function chooseConflict(page: Page, key: string, choice: 'source' | 'target') {
  await conflictItem(page, key).getByTestId(`conflict-use-${choice}`).check();
}

/** 冲突处理的确认（「按所选更新分支」）：全部处理之后可用，确认后面板关闭、打开确认框。 */
export async function confirmConflicts(page: Page) {
  // 还有没处理的那处时确认停用并写明原因（conflict-confirm-reason）
  await expect(updateConflicts(page).getByTestId('conflict-confirm-reason')).toHaveCount(0);
  await updateConflicts(page).getByTestId('conflict-confirm').click();
  await expect(updateConflicts(page)).toHaveCount(0);
}

/** 取消冲突处理：零变化，面板关闭。 */
export async function cancelConflicts(page: Page) {
  await updateConflicts(page).getByTestId('conflict-cancel').click();
  await expect(updateConflicts(page)).toHaveCount(0);
}

/** 更新分支的确认框。 */
export const updateConfirm = (page: Page) => page.getByTestId('branch-update-confirm');

/** 确认框里写明的各行（文字顺序即显示顺序）。 */
export async function updateConfirmLines(page: Page): Promise<string[]> {
  const lines = updateConfirm(page).getByTestId('branch-update-lines').locator('li');
  await expect(lines.first()).toBeVisible();
  return lines.allTextContents();
}

/** 结果提示。 */
export const updateResult = (page: Page) => page.getByTestId('branch-update-result');

/**
 * 在确认框上确认（「更新分支」或「更新并推送」），等结果提示出现：本机重放与接替登记都可能要几秒，放宽到 30 秒。
 * @returns 结果提示
 */
export async function confirmUpdate(page: Page) {
  await expect(updateConfirm(page)).toBeVisible();
  await updateConfirm(page).getByTestId('branch-update-accept').click();
  await expect(updateConfirm(page)).toHaveCount(0);
  await expect(updateResult(page)).toBeVisible({ timeout: 30_000 });
  return updateResult(page);
}

/** 在确认框上取消：零变化，确认框关闭、没有结果提示。 */
export async function cancelUpdate(page: Page) {
  await expect(updateConfirm(page)).toBeVisible();
  await updateConfirm(page).getByTestId('branch-update-cancel').click();
  await expect(updateConfirm(page)).toHaveCount(0);
  await expect(updateResult(page)).toHaveCount(0);
}
