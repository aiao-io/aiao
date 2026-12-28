import { roleFixture, type Role } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import {
  accountContext,
  accountMenu,
  act,
  api,
  currentAccount,
  enterWorkbench,
  failNextCommands,
  login,
  logout,
  rows,
  scope,
  secondTab,
  spaceSnapshot,
  whileOffline
} from '../support/index.js';

const roles: Role[] = ['admin', 'merger', 'editor', 'reviewer', 'viewer'];

test('角色夹具：五个角色账号都是一个工作台的有效成员、权限与预设一致，主干保护按参数为需要审核或无需审核；追加账号不属于任何工作台，七个账号都能用验证码登录（ADMIN-US-225 AC#1，D-25：一个工作台，两种进入主干的流程靠切换主干保护）', async ({
  page,
  request
}) => {
  const fixture = await roleFixture(request, 2);
  expect(Object.keys(fixture.accounts).sort()).toEqual([...roles].sort());
  expect(fixture.extra).toHaveLength(2);
  expect(fixture.protection).toBe('review');
  const none = await roleFixture(request, 0, 'none');
  expect(none.protection).toBe('none');
  await login(page, fixture.accounts.admin);
  const members = await rows<{ user_id: string; permissions: string[] }>(
    page,
    fixture,
    `admin_members?${scope(fixture.workbench)}&select=user_id,permissions`
  );
  expect(Object.fromEntries(members.map(member => [member.user_id, [...member.permissions].sort()]))).toEqual(
    Object.fromEntries(roles.map(role => [fixture.accounts[role].id, [...fixture.permissions[role]].sort()]))
  );
  const [review] = await rows<{ policy_stages: unknown[] }>(
    page,
    fixture,
    `admin_workspaces?${scope(fixture.workbench)}&select=policy_stages`
  );
  expect(review.policy_stages).toHaveLength(1);
  await enterWorkbench(page);
  await logout(page);
  await login(page, none.accounts.admin);
  const [direct] = await rows<{ policy_stages: unknown[] }>(
    page,
    none,
    `admin_workspaces?${scope(none.workbench)}&select=policy_stages`
  );
  expect(direct.policy_stages).toHaveLength(0);
  await logout(page);
  for (const role of roles.filter(item => item !== 'admin')) {
    await login(page, fixture.accounts[role]);
    await enterWorkbench(page);
    await logout(page);
  }
  for (const outsider of fixture.extra) {
    await login(page, outsider);
    await expect(page.getByTestId('space-unavailable')).toHaveAttribute('data-reason', 'not-member');
    await expect(page.getByText('登录不会自动成为管理员', { exact: false })).toBeVisible();
    await expect(page.locator('body')).not.toContainText(fixture.workbench.name);
    await logout(page);
  }
});

test('共享助手：双账号各自的上下文、同账号第二标签页、断网与恢复、命令入口返回 503（ADMIN-US-225 AC#3）', async ({
  page,
  browser,
  baseURL,
  request
}) => {
  const fixture = await roleFixture(request);
  const space = fixture.workbench;
  const { editor, reviewer } = fixture.accounts;
  await login(page, editor);
  const other = await accountContext(browser, baseURL, reviewer);
  // 两个上下文各是自己的账号
  await expect(accountMenu(page)).toContainText(editor.email);
  await expect(accountMenu(other.page)).toContainText(reviewer.email);
  expect(await currentAccount(page)).toEqual({ id: editor.id, email: editor.email });
  expect(await currentAccount(other.page)).toEqual({ id: reviewer.id, email: reviewer.email });
  await other.context.close();
  // 同一账号的第二个标签页：不经登录页即进入同一个工作台
  await enterWorkbench(page);
  const tab = await secondTab(page, '/');
  await expect(accountMenu(tab)).toContainText(editor.email);
  expect(tab.url()).not.toContain('/login');
  await enterWorkbench(tab);
  await expect(tab.getByTestId('branch-chip')).toBeVisible();
  await tab.close();
  const branch = () => ({ type: 'task', id: randomUUID(), name: '助手自检', expectedHead: '' });
  const before = await spaceSnapshot(page, fixture, space);
  const command = async () => api(page, space, { ...branch(), expectedHead: before.head });
  // 断网：命令发不出去，空间状态不变；恢复后不重新登录即可再发一条命令并成功
  await whileOffline(page, async () => {
    await expect(command()).rejects.toThrow();
  });
  expect(await spaceSnapshot(page, fixture, space)).toEqual(before);
  await act(page, space, { ...branch(), expectedHead: before.head });
  const afterOnline = await spaceSnapshot(page, fixture, space);
  expect(afterOnline.branches).toHaveLength(before.branches.length + 1);
  // 命令入口对下一条命令返回 503：这条失败、空间状态不变，紧接着的下一条照常成功
  await failNextCommands(page, { count: 1, status: 503 });
  const unavailable = await api(page, space, { ...branch(), expectedHead: afterOnline.head });
  expect(unavailable.status).toBe(503);
  expect(unavailable.body['error']).toBe('unavailable');
  expect(await spaceSnapshot(page, fixture, space)).toEqual(afterOnline);
  await act(page, space, { ...branch(), expectedHead: afterOnline.head });
  expect((await spaceSnapshot(page, fixture, space)).branches).toHaveLength(afterOnline.branches.length + 1);
});
