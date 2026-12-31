import {
  act,
  commandRoutes,
  commandTypeOf,
  fixtures,
  roleFixture,
  rows,
  scope,
  type Account,
  type Permission,
  type RoleFixture
} from '@aiao/rx-collaboration/testing/e2e';
import { expect, test, type Page } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  addCategory,
  branchChip,
  categories,
  createBranch,
  enter,
  enterAs,
  firstOpen,
  openBranch,
  push,
  pushedNames,
  settled,
  startPush,
  submitForReview,
  syncAction,
  syncGroup
} from './support.js';

/** 权限由服务端说了算：页面知不知道自己已经没有权限，结果都一样。 */

/** 管理员在自己的页面里改一名成员的权限。 */
async function setPermissions(admin: Page, fixture: RoleFixture, member: Account, permissions: readonly Permission[]) {
  const [membership] = await rows<{ generation: number }>(
    admin,
    fixture,
    `admin_members?${scope(fixture.workbench)}&user_id=eq.${member.id}&select=generation`
  );
  await act(admin, fixture.workbench, {
    type: 'member',
    userId: member.id,
    permissions,
    active: true,
    expectedGeneration: membership?.generation
  });
}

test('推送途中被改成只读成员：服务端拒收，未推送的修改留在本机，恢复编辑权后推得上去', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request);
  const { admin: adminAccount, editor } = fixture.accounts;
  const admin = await enterAs(browser, baseURL, adminAccount);
  await enter(page, editor);
  await createBranch(page, '降权');
  await addCategory(page, '先推送的');
  await push(page);
  await addCategory(page, '还没推送的');

  // 页面发出上传时还是编辑者，请求到服务端之前被降权
  let refused = 0;
  await page.route(commandRoutes, async route => {
    if (commandTypeOf(route.request()) !== 'upload') return route.fallback();
    await setPermissions(admin, fixture, editor, ['read']);
    const response = await route.fetch();
    refused = response.status();
    await route.fulfill({ response });
  });
  await startPush(page);
  await expect(syncGroup(page)).toHaveAttribute('data-kind', 'failure', settled);
  expect(refused).toBe(403);
  await page.unroute(commandRoutes);
  expect(await pushedNames(admin, fixture, '降权')).toEqual(['先推送的']);

  // 不刷新就停用写入口与推送，仍停在这条分支上，修改还在
  await expect(page.getByTestId('space-entities')).toHaveAttribute('inert', '', settled);
  await expect(syncAction(page)).toHaveAttribute('aria-disabled', 'true', settled);
  await expect(categories(page)).toHaveText([/先推送的/, /还没推送的/]);
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveText('1');

  // 重新打开页面：没有编辑权的人停在主干上，自己以前的分支留在本机，恢复编辑权之后打开它接着推送
  await page.reload();
  await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk', firstOpen);
  await expect(categories(page)).toHaveCount(0);
  await setPermissions(admin, fixture, editor, ['read', 'edit', 'comment']);
  await expect(page.getByTestId('space-entities')).not.toHaveAttribute('inert', '', settled);
  await openBranch(page, '降权');
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveText('1', settled);
  await expect(categories(page)).toHaveText([/先推送的/, /还没推送的/]);
  await push(page);
  expect(await pushedNames(admin, fixture, '降权')).toEqual(['先推送的', '还没推送的']);
  await admin.context().close();
});

/** 测试进程里的一个登录会话：不经页面，直接用公开 key 与账号自己的令牌。 */
async function signIn(fixture: RoleFixture, account: Account): Promise<SupabaseClient> {
  const client = createClient(fixture.supabaseUrl, fixture.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const { error } = await client.auth.verifyOtp({ email: account.email, token: account.otp, type: 'email' });
  if (error) throw error;
  return client;
}

/** 这个会话经 PostgREST 能读的、按团队划分的全部关系：取自接口自己的说明，以后新加的投影自动算进来。 */
async function teamRelations(fixture: RoleFixture, client: SupabaseClient): Promise<string[]> {
  const { data } = await client.auth.getSession();
  const response = await fetch(`${fixture.supabaseUrl}/rest/v1/`, {
    headers: { apikey: fixture.supabaseKey, authorization: `Bearer ${data.session?.access_token}` }
  });
  const { definitions } = (await response.json()) as { definitions: Record<string, { properties: object }> };
  return Object.keys(definitions).filter(name => 'team_id' in definitions[name]!.properties);
}

/** 几个读取函数：读不到这个团队的账号得到 NULL。 */
const readFunctions = {
  admin_shared_records: { p_record_ids: null },
  admin_audit_page: { p_before: null, p_limit: 10 },
  rx_team_commit_page: { p_ref: 'shared', p_after: null, p_limit: 10 }
};

/** 这个会话在这个工作台上读得到的东西：有行的关系与答出内容的读取函数。 */
async function readable(client: SupabaseClient, fixture: RoleFixture, relations: readonly string[]): Promise<string[]> {
  const { teamId, appId } = fixture.workbench;
  const seen: string[] = [];
  for (const relation of relations) {
    const { data, error } = await client.from(relation).select('team_id').eq('team_id', teamId);
    expect(error, relation).toBeNull();
    if (data?.length) seen.push(relation);
  }
  for (const [name, args] of Object.entries(readFunctions)) {
    const { data, error } = await client.rpc(name, { p_team_id: teamId, p_app_id: appId, ...args });
    expect(error, name).toBeNull();
    if (data !== null) seen.push(name);
  }
  return seen;
}

/** 加入团队的私有频道，返回服务端的第一个答复。 */
async function join(client: SupabaseClient, teamId: string): Promise<string> {
  const joined = Promise.withResolvers<string>();
  client.channel(`rx:team:${teamId}`, { config: { private: true } }).subscribe(status => joined.resolve(status));
  const status = await joined.promise;
  await client.removeAllChannels();
  return status;
}

test('不是成员的账号、邮箱没有验证的成员：经 PostgREST 什么都读不到，也加不进实时频道', async ({ page }) => {
  const fixture = await roleFixture(page.request, 1);
  const { teamId } = fixture.workbench;
  await enter(page, fixture.accounts.editor);
  await createBranch(page, '有内容可读');
  await addCategory(page, '办公家具');
  await push(page);
  await submitForReview(page, '补录办公家具');

  const member = await signIn(fixture, fixture.accounts.viewer);
  const outsider = await signIn(fixture, fixture.extra[0]!);
  const relations = await teamRelations(fixture, member);
  // 同一个会话在邮箱还算已验证时读得到、加得进：后面的「读不到」才说明问题
  expect(await readable(member, fixture, relations)).toEqual(
    expect.arrayContaining([
      ...['admin_workspaces', 'admin_members', 'admin_commits', 'admin_tasks', 'admin_prs', 'rx_team_refs'],
      ...Object.keys(readFunctions)
    ])
  );
  expect(await join(member, teamId)).toBe('SUBSCRIBED');

  const { id } = fixture.accounts.viewer;
  const response = await page.request.get(`${fixtures}/__email-confirmed?userId=${id}&confirmed=0`);
  expect(response.ok(), await response.text()).toBe(true);
  for (const client of [outsider, member]) {
    expect(await readable(client, fixture, relations)).toEqual([]);
    expect(await join(client, teamId)).toBe('CHANNEL_ERROR');
  }
});
