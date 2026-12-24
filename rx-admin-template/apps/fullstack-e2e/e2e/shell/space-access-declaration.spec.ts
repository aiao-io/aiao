import { expect, test, type Page } from '@playwright/test';
import type { Permission } from '../../../../../packages/rx-collaboration/src/model.js';
import { roleLabel, type RoleId } from '../../../../../packages/rx-collaboration/src/roles.js';
import { roleFixture } from '../fixtures.js';
import { accountMenu, bilingual, editor, enterWorkbench, freshOtp, login, t } from '../support/index.js';

/**
 * 二次开发者声明的所需权限（ADMIN-US-242 AC#6）的浏览器用例。默认模板没有登记自定义页面、也不声明 `spaceAccess`；全栈用例服务的
 * 三端产物都是用例构建（`build-e2e`，`vite build --mode e2e`，阶段 1 补齐 Angular/Vue 的 e2e 夹具基座），各带一份夹具：本键在
 * localStorage 里时，工作台登记一个自定义页面（段名 `fixture-report`、菜单标识 `space-fixture-report`），并为实体菜单「里程碑」
 * （`planning/Milestone`）与这个页面各声明 `requires: ["merge"]`（见三端各自的 `apps/<端>/src/e2e-fixture/`）。键不在时用例构建与正式产物
 * 的行为相同，别的用例不受影响；正式构建里没有这份夹具。三端都读这份夹具；D-30 的 CI 验收口径不变：本轮仍只以 React（`react`、
 * `react-en`）的结果放行。
 */
const fixtureKey = 'admin-e2e.space-access-fixture';
/** 夹具的三种配置：正确的声明；声明指向不存在的实体；声明里有六项之外的权限名。 */
type FixtureMode = 'declared' | 'unknown-entity' | 'unknown-permission';

/** 声明了所需权限的实体页与自定义页面（站点根下的地址）。 */
const entityPath = '/entities/planning/Milestone';
const pagePath = '/fixture-report';
/** 两处都声明的所需权限：持有它的预设里权限项数最少的是合并者（无权访问页写明的「需要的角色」）。 */
const declared: Permission = 'merge';

/** 在这个页面之后的每次载入之前写好夹具开关（应用在启动时读一次）。 */
async function useFixture(page: Page, mode: FixtureMode) {
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [fixtureKey, mode] as const);
}

/** 工作台侧栏里「里程碑」的实体菜单项与登记的自定义页面的菜单项。 */
const entityMenu = (page: Page) => page.locator(`[data-testid="space-entity-nav-link"][href$="${entityPath}"]`);
const pageMenu = (page: Page) => page.getByTestId('space-fixture-report');
/** 无权访问页（门的说明页）。 */
const deniedPage = (page: Page) => page.getByTestId('space-unavailable');

/** 直达一个声明了所需权限的地址：有权限时打开页面，没有时地址不变、内容区是无权访问页并写明需要合并者与当前角色。 */
async function expectDirect(page: Page, path: string, role: RoleId, allowed: boolean, opened: () => Promise<void>) {
  await page.goto(path);
  await enterWorkbench(page);
  if (allowed) {
    await opened();
    await expect(deniedPage(page)).toHaveCount(0);
  } else {
    await expect(deniedPage(page)).toHaveAttribute('data-reason', 'missing-permission', { timeout: 20_000 });
    await expect(deniedPage(page)).toHaveAttribute('data-required-role', 'merger');
    await expect(deniedPage(page)).toHaveAttribute('data-current-role', role);
    await expect(deniedPage(page)).toContainText(
      t('这个页面需要{v0}的角色。你当前是{v1}，可以请管理员调整你的角色', { v0: t('合并者'), v1: t(roleLabel(role)) })
    );
  }
  expect(new URL(page.url()).pathname).toBe(path);
}

for (const role of ['viewer', 'reviewer', 'editor', 'merger', 'admin'] as const satisfies readonly RoleId[])
  test(
    `${roleLabel(role)}：为实体菜单「里程碑」与登记的自定义页面声明合并权之后，侧栏与直达按声明显隐，无权时写明需要合并者；原本机库地址落到工作台、同样按声明（AC#6，按 D-30 只在 React 上验收）`,
    { tag: [bilingual.tag, '@local-fixture'] },
    async ({ page, request }) => {
      test.slow();
      const fixture = await roleFixture(request);
      const allowed = (fixture.permissions[role] as Permission[]).includes(declared);
      await useFixture(page, 'declared');
      await login(page, await freshOtp(request, fixture.accounts[role]));
      await enterWorkbench(page);
      // 侧栏：有合并权的角色看到两项，其余角色两项都不出现；别的实体菜单照常
      await expect(page.getByTestId('space-entity-nav-link').first()).toBeVisible();
      await expect(entityMenu(page)).toHaveCount(allowed ? 1 : 0);
      await expect(pageMenu(page)).toHaveCount(allowed ? 1 : 0);
      // 直达两个地址
      await expectDirect(page, entityPath, role, allowed, () =>
        expect(editor(page).locator('canvas').first()).toBeVisible({ timeout: 20_000 })
      );
      await expectDirect(page, pagePath, role, allowed, () =>
        expect(page.getByTestId('e2e-fixture-page')).toBeVisible({ timeout: 20_000 })
      );
      // 本机工作台库已下线（ADMIN-US-267）：账号菜单没有本机数据的入口，原本机库的实体页地址落到工作台的同名页面、照样按声明放行或拦下
      await accountMenu(page).click();
      await expect(page.getByTestId('account-local-data')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await page.goto(`/local${entityPath}`);
      await expect.poll(() => new URL(page.url()).pathname).toBe(entityPath);
      await enterWorkbench(page);
      if (allowed) await expect(deniedPage(page)).toHaveCount(0);
      else await expect(deniedPage(page)).toHaveAttribute('data-reason', 'missing-permission', { timeout: 20_000 });
    }
  );

for (const [mode, where] of [
  ['unknown-entity', 'spaceAccess["planning/NotAnEntity"]: no workbench entity or registered page with this key'],
  ['unknown-permission', 'spaceAccess["space-fixture-report"].requires: "approve" is not a permission']
] as const)
  test(
    `所需权限的声明有误（${mode === 'unknown-entity' ? '指向不存在的实体' : '权限名不在六项之内'}）：应用启动即报错并指出是哪一项（AC#6，按 D-30 只在 React 上验收）`,
    { tag: [bilingual.tag, '@local-fixture'] },
    async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      await useFixture(page, mode);
      await page.goto('/login');
      await expect.poll(() => errors.join('\n'), { timeout: 20_000 }).toContain(where);
      // 应用没有带着错误的声明继续运行：登录页没有渲染出来
      await expect(page.getByLabel(t('邮箱'), { exact: true })).toHaveCount(0);
    }
  );
