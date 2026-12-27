import { roleFixture } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test } from '@playwright/test';
import {
  accountContext,
  act,
  createRecord,
  enterWorkbench,
  expectList,
  expectUnpushed,
  login,
  mergeToMain,
  pullBranch,
  pushBranch,
  rpc,
  state,
  syncGroup
} from '../support/index.js';

/**
 * 拉取的读取权限（ADMIN-US-230 AC#8）：只读成员能拉取、不产生修改；被移出空间的账号与不属于这个空间的账号绕过界面直接调用
 * 版本下发与历史的读取函数，什么都读不到。三个 Playwright 项目跑同一份文件。
 */

test('只读成员拉取成功、不产生修改；被移出的成员与不属于这个空间的账号直接调用版本下发与历史，读不到任何版本、计数或分支头（AC#8）', async ({
  page,
  browser,
  baseURL,
  request
}) => {
  const fixture = await roleFixture(request, 1, 'none');
  const space = fixture.workbench;
  const { admin, merger, viewer, reviewer } = fixture.accounts;
  // 只读成员先进入工作台、完成首次载入（之后的合并才是待拉取的版本）
  const viewerSide = await accountContext(browser, baseURL, viewer);
  await enterWorkbench(viewerSide.page);
  // 合并者合并一个版本
  await login(page, merger);
  await enterWorkbench(page);
  await createRecord(page, '资产分类', { 分类名: '只读成员拉取' });
  await pushBranch(page);
  // 无需审核、合并者：一键合并到主干（ADMIN-US-262 步骤四），一条命令建变更请求、生成合并预览并合并
  await mergeToMain(page);
  // 只读成员：拉取成功，看到新数据，没有修改
  await expect(syncGroup(viewerSide.page).getByTestId('sync-pullable-count')).toHaveText('1', { timeout: 30_000 });
  await pullBranch(viewerSide.page);
  await expectList(viewerSide.page, '资产分类', 'name', ['只读成员拉取']);
  await expectUnpushed(viewerSide.page, 0);
  await viewerSide.context.close();
  // 被移出空间的成员（审核者）与不属于这个空间的账号；移除成员要成员管理权限，由管理员来做（合并者没有 manage）
  const reviewerSide = await accountContext(browser, baseURL, reviewer);
  const adminSide = await accountContext(browser, baseURL, admin);
  await act(adminSide.page, space, {
    type: 'member',
    userId: reviewer.id,
    permissions: [],
    active: false,
    expectedGeneration: 1
  });
  const outsider = await accountContext(browser, baseURL, fixture.extra[0]!);
  const scope = { p_team_id: space.teamId, p_app_id: space.appId };
  const { head } = await state(page, fixture, space);
  for (const side of [reviewerSide.page, outsider.page]) {
    // 读不到的账号两个只读函数都返回 NULL（与 deployed-rls 的断言相同）：没有版本、计数或分支头
    expect(
      await rpc(side, fixture, 'rx_team_commit_page', { ...scope, p_ref: 'shared', p_after: null, p_limit: 100 })
    ).toEqual({ status: 200, body: null });
    expect(
      await rpc(side, fixture, 'admin_commit_history', { ...scope, p_from: head, p_until: null, p_limit: 100 })
    ).toEqual({ status: 200, body: null });
  }
  await reviewerSide.context.close();
  await adminSide.context.close();
  await outsider.context.close();
});
