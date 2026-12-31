/**
 * @packageDocumentation
 * `@aiao/rx-admin` 三端绑定共用的真实浏览器用例：每一端只提供怎么挂载，标题与断言只有这一份。
 */
import { afterEach, describe, it } from 'vitest';
import { a11yCases } from './cases/a11y.js';
import { firstPaintCases } from './cases/first-paint.js';
import { paletteCases } from './cases/palette.js';
import { preferencesCases } from './cases/preferences.js';
import { sidebarCases } from './cases/sidebar.js';
import { tabCases } from './cases/tabs.js';
import type { CaseBody } from './cases/types.js';
import { widgetCases } from './cases/widgets.js';
import { createStageManager, type MountAdminShell } from './stage.js';
import { ADMIN_SHELL_CASES, type AdminShellCase } from './titles.js';

export type { AdminShellHost, MountAdminShell } from './stage.js';

const CASES: Record<AdminShellCase, CaseBody> = {
  ...preferencesCases,
  ...widgetCases,
  ...tabCases,
  ...sidebarCases,
  ...paletteCases,
  ...firstPaintCases,
  ...a11yCases
};

/**
 * 登记这一端的全部用例。
 * @param framework - 写在分组标题里的框架名。
 * @param mount - 用这一端的绑定挂载外壳。
 */
export function describeAdminShell<TIcon>(framework: string, mount: MountAdminShell<TIcon>): void {
  describe(`真实浏览器里的后台外壳：${framework}`, () => {
    const stage = createStageManager(mount);
    afterEach(() => stage.close());
    for (const title of ADMIN_SHELL_CASES) it(title, () => CASES[title](stage.open));
  });
}
