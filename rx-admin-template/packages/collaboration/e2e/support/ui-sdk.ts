import { expect, type Locator } from '@playwright/test';

/**
 * 在 ui-sdk 下拉里选一项：点开触发按钮，再点弹层里 `value` 对得上的选项（弹层挂在 body 上，只认当前可见的那一个）。
 * 原生下拉的 `selectOption` 在这里不适用。页面在展开期间整块重绘（例如实时推来的新讨论）会把下拉连同弹层一起换掉，选项在点到之前
 * 就脱离了文档：这时对新的下拉重新展开再选，直到点中为止。
 *
 * @param trigger - 下拉的触发按钮（按标签、测试标识或角色取到）
 * @param value - 选项的取值
 */
export async function chooseItem(trigger: Locator, value: string): Promise<void> {
  const item = trigger.page().locator(`ui-select-item[value="${value}"]:visible`);
  await expect(async () => {
    if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click({ timeout: 2000 });
    await item.click({ timeout: 2000 });
  }).toPass({ timeout: 15_000 });
}

/**
 * ui-sdk 下拉的触发按钮。根元素（`ui-select`）是 `display: contents`，不能聚焦也不能点：键盘焦点、停用（原生 `disabled`，锁定时是
 * `aria-disabled`）与 `aria-describedby` 都在触发按钮上；取值（`value`）与收起时的选项仍在根元素上。
 *
 * @param select - 下拉的根元素（按测试标识取到）
 */
export function selectTrigger(select: Locator): Locator {
  return select.getByRole('combobox');
}

/**
 * ui-sdk 下拉里全部选项的取值，按显示顺序（收起时选项在根元素里）。
 *
 * @param select - 下拉的根元素
 */
export function itemValues(select: Locator): Promise<string[]> {
  return select.locator('ui-select-item').evaluateAll(items => items.map(item => item.getAttribute('value') ?? ''));
}

/**
 * 同 {@link chooseItem}，按选项的可见文字选：偏好抽屉的下拉选项是 `role=option`，没有 `value` 属性可依。
 *
 * @param trigger - 下拉的触发按钮
 * @param name - 选项的可见文字
 */
export async function chooseItemByName(trigger: Locator, name: string): Promise<void> {
  await trigger.click();
  await trigger.page().getByRole('option', { name, exact: true }).click();
}
