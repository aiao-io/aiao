import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { settleAnimations } from '../app/app-support.js';

/**
 * 扫描 `selector` 范围内的 axe 违规（axe 的全部默认规则，不排除规则与元素），读成「规则：元素」；先等弹层的入场动画结束，免得动画途中混灰的
 * 前景色报假的对比度违规。
 *
 * @param page - 页面
 * @param selector - 扫描范围
 * @returns 违规，没有时是空数组
 */
export async function violations(page: Page, selector: string): Promise<string[]> {
  await settleAnimations(page);
  const results = await new AxeBuilder({ page }).include(selector).analyze();
  return results.violations.map(
    violation => `${violation.id}: ${violation.nodes.map(node => node.target.join(' ')).join(', ')}`
  );
}
