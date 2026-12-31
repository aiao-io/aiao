import { fixtures } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test } from '@playwright/test';
import { enterWorkbench, entityTab, listRecords } from './support/index.js';

/**
 * 回滚后的冒烟（ADMIN-US-217 AC#8 预演）：回滚脚本把三端与函数切回上一个发布之后，在每个部署出的前端上以团队管理员登录、
 * 进入回滚演练的工作台，资产分类的实体页里同时有回滚前、新版本在线期间与回滚之后合并的记录——主干不因回滚丢失，旧版本照常读写。
 * 团队与期望的记录由 `deploy/scripts/rollback-drill.mjs` 经环境变量给出（`ADMIN_E2E_SMOKE_TEAM`、`ADMIN_E2E_SMOKE_EMAIL`、
 * `ADMIN_E2E_SMOKE_EXPECT`，后者以逗号分隔），验证码经夹具服务签出；没有这些变量时跳过。项目 `smoke-<端>`。
 */
const team = process.env['ADMIN_E2E_SMOKE_TEAM'];
const email = process.env['ADMIN_E2E_SMOKE_EMAIL'];
const expected = (process.env['ADMIN_E2E_SMOKE_EXPECT'] ?? '').split(',').filter(Boolean);

test('回滚之后：登录、进入空间，实体页里主干上回滚前后合并的记录都在（ADMIN-US-217 AC#8）', async ({
  page,
  request
}) => {
  test.skip(!team || !email || expected.length === 0, '只在回滚演练里运行');
  const { otp } = (await (await request.get(`${fixtures}/__otp?email=${encodeURIComponent(email!)}`)).json()) as {
    otp: string;
  };
  await page.goto(`/login?redirect=${encodeURIComponent('/')}`);
  await page.getByLabel('邮箱', { exact: true }).fill(email!);
  await page.getByLabel('验证码', { exact: true }).fill(otp);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByTestId('account-menu')).toBeVisible();
  // 进入工作台（ADMIN-US-237，D-25：一个部署一个工作台，登录后直接进入）：此设备首次进入时载入主干，之后在实体页里读主干上的记录
  await enterWorkbench(page);
  // 演练合并的记录都是资产分类（`rollback-drill.mjs` 的 `merge()`）。列表挂上时先以空数组出现、查询结果随后才到：停在同一个实体页上
  // 重读到记录齐全为止，不在实体之间来回切——每切一次列表都重新挂上，读到的总是查询结果到达之前的空数组
  await entityTab(page, '资产分类');
  await expect(async () => {
    await entityTab(page, '资产分类');
    const names = ((await listRecords(page, ['name'])) ?? []).map(record => String(record['name']));
    for (const name of expected) expect(names).toContain(name);
  }).toPass({ timeout: 90_000 });
});
