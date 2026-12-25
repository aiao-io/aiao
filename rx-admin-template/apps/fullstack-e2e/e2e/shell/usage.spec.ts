import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { diffRecords } from '../../../../../packages/rx-collaboration/src/changes.js';
import type { Records } from '../../../../../packages/rx-collaboration/src/model.js';
import { rolePresets } from '../../../../../packages/rx-collaboration/src/roles.js';
import { roleFixture, setQuota, type RoleFixture } from '../fixtures.js';
import { restWrite } from '../support/audit.js';
import {
  accountContext,
  act,
  api,
  bilingual,
  createRecord,
  createTask,
  enterWorkbench,
  exchangeCommit,
  login,
  openView,
  pullBranch,
  pushBranch,
  pushRound,
  rows,
  scope,
  secondTab,
  showSettings,
  spaceSnapshot,
  state,
  syncAction,
  syncGroup,
  t,
  tPattern
} from '../support/index.js';

/**
 * 「用量与配额」页（ADMIN-US-248 AC#4、AC#6、AC#8 的界面部分）。按 D-30 本轮只在 React 上验收（`react` 与 `react-en`）。
 * 页面 `usage-page`，其中的用量分区 `settings-usage`，两项 `settings-usage-item`（`data-item`：`versions`、`storage`，带 `data-near-limit`），
 * 首次载入提示 `settings-usage-history-hint`，读取时间 `settings-usage-read-at`；侧栏设置组第五项 `space-usage`，其上的接近上限标记
 * `menu-settings-near-limit`；通知行 `data-notice-kind="quota-near-limit"`（推送弹窗与「我的修改」页的推送框上不写接近上限的提示，
 * 2026-12-10 用户拍板：推送框简化）；
 * 超限时结果提示与「需要处理」条目里的联系对象 `quota-contact`（带 `data-contact`），条目 `attention-item[data-kind="quota-exceeded"]`
 * （带 `data-scope`）。配额经夹具的 `/__set-quota`（与部署命令 `--set-quota` 同一个入口，执行者是部署身份）调到用量附近。用量取只读投影 `admin_workspaces` 的 `mainline_versions`、`storage_bytes`，配额是覆盖值或命令入口
 * 公开配置里的部署级默认值（没有配置时取部署手册的默认值）。
 */

/** 别人的命令经实时通道到达停在页面上的人：整轮负载下超过默认的 5 秒。 */
const live = { timeout: 20_000 };

test(
  '管理员在设置组第五项「用量与配额」看到主干版本数与存储各自的用量、配额与百分比，写明配额由部署方设置；没有给出配额时显示部署手册的默认值；编辑者侧栏没有这一项、直达显示无权访问页（ADMIN-US-248 AC#4、AC#8）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    await login(page, fixture.accounts.admin);
    await enterWorkbench(page);
    await showSettings(page);
    await expect(page.getByTestId('space-usage')).toContainText(t('用量与配额'), live);
    await page.getByTestId('space-usage').click();
    await expect(page.getByTestId('usage-page')).toBeVisible(live);
    const [workspace] = await rows<{ mainline_versions: string; quota_versions: string | null }>(
      page,
      fixture,
      `admin_workspaces?${scope(space)}&select=mainline_versions,quota_versions`
    );
    expect(workspace.quota_versions).toBeNull();
    const versions = page.locator('[data-testid="settings-usage-item"][data-item="versions"]');
    // 没有覆盖值时生效的是部署级默认值：部署手册写明主干版本数 5 万
    await expect(versions).toContainText(
      t('主干版本数：{v0} / {v1} 个版本（{v2}%）', {
        v0: Number(workspace.mainline_versions),
        v1: 50000,
        v2: Math.floor((Number(workspace.mainline_versions) * 100) / 50000)
      }),
      live
    );
    await expect(versions).toHaveAttribute('data-near-limit', 'false');
    await expect(page.locator('[data-testid="settings-usage-item"][data-item="storage"]')).toBeVisible();
    await expect(page.getByTestId('settings-usage')).toContainText(t('配额由部署方设置；需要提高时联系部署方'));
    await expect(page.getByTestId('settings-usage-read-at')).toBeVisible();

    const editor = await accountContext(browser, baseURL, fixture.accounts.editor);
    await enterWorkbench(editor.page);
    await expect(editor.page.getByTestId('space-usage')).toHaveCount(0);
    await editor.page.goto('/usage');
    await expect(editor.page.getByTestId('space-unavailable')).toHaveAttribute(
      'data-reason',
      'missing-permission',
      live
    );
    await expect(editor.page.getByTestId('usage-page')).toHaveCount(0);
    await editor.context.close();
  }
);

test('命令入口没有设置配额的命令：管理员直接调用被拒，配额覆盖值不变（ADMIN-US-248 AC#6）', async ({ page }) => {
  const fixture = await roleFixture(page.request);
  const space = fixture.workbench;
  await login(page, fixture.accounts.admin);
  await enterWorkbench(page);
  const response = await api(page, space, { type: 'set_quota', versions: 1, storage: 1 });
  expect(response.status).toBe(409);
  expect(response.body['error']).toBe('invalid');
  const [workspace] = await rows<{ quota_versions: string | null; quota_storage: string | null }>(
    page,
    fixture,
    `admin_workspaces?${scope(space)}&select=quota_versions,quota_storage`
  );
  expect(workspace).toEqual({ quota_versions: null, quota_storage: null });
});

/** 一个账号的页面与用户标识。 */
interface Side {
  page: Page;
  id: string;
}
/** 经命令入口送审的一条变更请求：标识（也是分支标识）、分支头、送审时的合并预览与主干头。 */
interface Request {
  id: string;
  source: string;
  candidateId: string;
  target: string;
}
const category = (name: string): Records => ({ [randomUUID()]: { entity: 'AssetCategory', fields: { name } } });
/** 以一个账号的会话在此刻的主干上建分支、推送一个版本并送审。 */
async function submitted(side: Side, fixture: RoleFixture, title: string): Promise<Request> {
  const space = fixture.workbench;
  const id = `cr-${randomUUID()}`;
  const { head } = await state(side.page, fixture, space);
  const source = `commit-${id}`;
  await act(side.page, space, { type: 'task', id, name: title, expectedHead: head });
  await act(side.page, space, {
    type: 'upload',
    register: null,
    taskId: id,
    expectedHead: head,
    commits: [
      exchangeCommit(
        source,
        head,
        side.id,
        title,
        diffRecords({}, category(title), () => 'assets')
      )
    ]
  });
  const result = await act(side.page, space, {
    type: 'submit',
    id,
    taskId: id,
    title,
    description: '',
    expectedSource: source
  });
  return { id, source, candidateId: String(result['candidateId']), target: head };
}
/** 合并一条变更请求（经命令入口，调用者持有合并权、预览就是送审时那一份）。 */
const merge = (request: Request) => ({
  type: 'merge',
  prId: request.id,
  candidateId: request.candidateId,
  expectedSource: request.source,
  expectedTarget: request.target
});
/** 审核者批准当前合并预览（经命令入口）。 */
const approval = (request: Request) => ({
  type: 'review',
  prId: request.id,
  candidateId: request.candidateId,
  expectedSource: request.source,
  decision: 'approve',
  reason: '',
  expectedRevision: 0
});
/** 工作台此刻的主干版本数、存储与配额覆盖值（只读投影）。 */
async function usageRow(page: Page, fixture: RoleFixture) {
  const [row] = await rows<{ mainline_versions: string; storage_bytes: string; quota_versions: string | null }>(
    page,
    fixture,
    `admin_workspaces?${scope(fixture.workbench)}&select=mainline_versions,storage_bytes,quota_versions`
  );
  return { versions: Number(row.mainline_versions), storage: Number(row.storage_bytes), quota: row.quota_versions };
}
/** 本人收到的「用量接近上限」通知的详情（通知投影只返回本人的）。 */
async function nearLimitNotices(page: Page, fixture: RoleFixture) {
  const found = await rows<{ details: Record<string, unknown> }>(
    page,
    fixture,
    `admin_notifications?${scope(fixture.workbench)}&kind=eq.quota-near-limit&select=details`
  );
  return found.map(notice => notice.details);
}
/** 「我的修改」页需要处理区块里超过配额的条目。 */
const quotaItem = (page: Page) =>
  page.getByTestId('my-changes-attention').locator('[data-testid="attention-item"][data-kind="quota-exceeded"]');
/** 数量的写法（同 `quota-refusal.ts` 的 `quotaAmount()`）：版本数带「个版本」。 */
const versionsText = (count: number) => t('{v0} 个版本', { v0: count });
/** 超过工作台主干版本数配额时的结果文案。 */
const workbenchRefusal = (used: number, quota: number) =>
  t('推送被拒：工作台的{v0}已达配额（已用 {v1}，配额 {v2}）。修改都在此设备，可以导出修改清单', {
    v0: t('主干版本数'),
    v1: versionsText(used),
    v2: versionsText(quota)
  });
/**
 * 等同步按钮成为「推送」：别人的合并经实时通道到达之后同步按钮先是「拉取」（D-26 先拉取），是拉取就先拉取一次，直到按钮是推送。
 */
async function untilPushable(page: Page) {
  await expect
    .poll(async () => {
      if ((await syncAction(page).getAttribute('data-action')) === 'pull') await pullBranch(page);
      return syncAction(page).getAttribute('data-action');
    }, live)
    .toBe('push');
}
/** 一条新分支的上传（绕过界面时用）：登记与上传在同一条命令里。 */
function bypassUpload(who: { id: string }, head: string) {
  const id = `bypass-${randomUUID()}`;
  return {
    type: 'upload',
    register: { name: id, base: head },
    taskId: id,
    expectedHead: head,
    commits: [
      exchangeCommit(
        `commit-${id}`,
        head,
        who.id,
        id,
        diffRecords({}, category(id), () => 'assets')
      )
    ]
  };
}

test(
  '越过 80%（AC#4、AC#9）：甲合并使主干版本数越过配额的 80%，甲、乙各收到一条「用量接近上限」、点开进入用量区，丙不收到；侧栏「用量与配额」带接近上限的文字标记；断网后乙看到上次读到的值；丙的推送照常成功，丙没有设置组',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { admin, merger, editor, reviewer } = fixture.accounts;
    await login(page, admin);
    await enterWorkbench(page);
    const yi = await accountContext(browser, baseURL, merger);
    await enterWorkbench(yi.page);
    const bing = await accountContext(browser, baseURL, editor);
    const reviewerSide = await accountContext(browser, baseURL, reviewer);
    // 乙：合并者升为管理员（持有 manage）
    const [member] = await rows<{ generation: number }>(
      page,
      fixture,
      `admin_members?${scope(space)}&user_id=eq.${merger.id}&select=generation`
    );
    await act(page, space, {
      type: 'member',
      userId: merger.id,
      permissions: [...rolePresets.admin],
      active: true,
      expectedGeneration: member.generation
    });
    // 主干先有至少 3 个版本：配额要同时满足「差 1 个到 80%」与「越线之后仍低于配额」（丙随后照常推送）。铺底的分支由乙写，丙的本人份额
    // （配额的 20%）留给他随后的推送
    const author: Side = { page: yi.page, id: merger.id };
    while ((await usageRow(page, fixture)).versions < 3) {
      const request = await submitted(author, fixture, `铺底-${randomUUID().slice(0, 6)}`);
      await act(page, space, { ...merge(request), type: 'approve_merge', reason: '', expectedRevision: 0 });
    }
    const pending = await submitted(author, fixture, `越线-${randomUUID().slice(0, 6)}`);
    await act(reviewerSide.page, space, approval(pending));
    const used = (await usageRow(page, fixture)).versions;
    const quota = Math.floor((used + 1) / 0.8);
    expect(used < quota * 0.8 && used + 1 >= quota * 0.8 && used + 1 < quota).toBe(true);
    await setQuota(page.request, space, { versions: quota, storage: null });
    // 丙此设备上有 1 条未推送的修改
    await enterWorkbench(bing.page);
    await createTask(bing.page, '越线后推送');
    await createRecord(bing.page, '资产分类', { 分类名: `越线后-${randomUUID().slice(0, 6)}` });

    await act(page, space, merge(pending));
    const notice = { item: 'versions', used: used + 1, quota };
    await expect.poll(() => nearLimitNotices(page, fixture), live).toEqual([notice]);
    await expect.poll(() => nearLimitNotices(yi.page, fixture), live).toEqual([notice]);
    expect(await nearLimitNotices(bing.page, fixture)).toEqual([]);
    // 甲：侧栏标记不刷新就出现；通知行点开进入用量区，那一项标明接近上限
    await showSettings(page);
    const marker = page.getByTestId('space-usage').getByTestId('menu-settings-near-limit');
    await expect(marker).toHaveText(t('接近上限'), live);
    await expect(marker).toHaveAttribute('data-items', 'versions');
    await openView(page, '通知');
    await page.locator('[data-notice-kind="quota-near-limit"]').first().click();
    await expect(page).toHaveURL(/\/usage$/);
    const versions = page.locator('[data-testid="settings-usage-item"][data-item="versions"]');
    await expect(versions).toHaveAttribute('data-near-limit', 'true', live);
    await expect(versions).toContainText(t('接近上限'));
    // 乙：读到一次，断网后再打开用量区显示上次读到的值与时间
    await showSettings(yi.page);
    await yi.page.getByTestId('space-usage').click();
    const yiVersions = yi.page.locator('[data-testid="settings-usage-item"][data-item="versions"]');
    await expect(yiVersions).toHaveAttribute('data-near-limit', 'true', live);
    await yi.context.setOffline(true);
    await openView(yi.page, '通知');
    await showSettings(yi.page);
    await yi.page.getByTestId('space-usage').click();
    await expect(yi.page.getByTestId('settings-usage-read-at')).toHaveText(
      tPattern('当前离线，显示的是上次读到的值（{v0}）', { v0: '.+' }),
      live
    );
    await expect(yiVersions).toHaveAttribute('data-near-limit', 'true');
    await yi.context.setOffline(false);
    // 丙：没有设置组；先拉取（主干前进了），再经顶栏的推送弹窗推送，照常成功
    await expect(bing.page.getByTestId('space-usage')).toHaveCount(0);
    await untilPushable(bing.page);
    // 静默成功改造后推送成功不渲染 sync-result，结果看同步组自身
    await expect(await pushRound(bing.page)).toHaveAttribute('data-kind', 'success');
    await expect(bing.page.getByTestId('sync-result')).toHaveCount(0);
    for (const side of [yi, bing, reviewerSide]) await side.context.close();
  }
);

test(
  '主干版本数已达配额（AC#5、AC#9）：丙的推送被拒，结果写明哪一项、用量与配额并列出管理员，云端不新增分支，修改仍计入 ↑N，「需要处理」有一条可导出修改清单、另一个标签页不刷新即出现；评论与拉取照常；合并照常、用量区显示超过 100%；甲被拒时写明联系部署方、不列名单；部署方提高配额留审计，丙不刷新即可再推送、条目消失',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { admin, merger, editor, reviewer } = fixture.accounts;
    await login(page, admin);
    await enterWorkbench(page);
    const bing = await accountContext(browser, baseURL, editor);
    const mergerSide = await accountContext(browser, baseURL, merger);
    const reviewerSide = await accountContext(browser, baseURL, reviewer);
    // 铺底与待合并的分支由合并者写：丙与甲的本人份额（配额的 20%）留给他们随后的推送，被拒的是工作台的主干版本数
    const author: Side = { page: mergerSide.page, id: merger.id };
    const first = await submitted(author, fixture, `铺底-${randomUUID().slice(0, 6)}`);
    await act(page, space, { ...merge(first), type: 'approve_merge', reason: '', expectedRevision: 0 });
    const pending = await submitted(author, fixture, `待合并-${randomUUID().slice(0, 6)}`);
    await act(reviewerSide.page, space, approval(pending));
    const used = (await usageRow(page, fixture)).versions;
    await setQuota(page.request, space, { versions: used, storage: null });

    // 丙：3 条未推送的修改，同一浏览器另开一个标签页
    await enterWorkbench(bing.page);
    await createTask(bing.page, '超过配额');
    for (const name of ['甲', '乙', '丙']) await createRecord(bing.page, '资产分类', { 分类名: `超额-${name}` });
    const tab = await secondTab(bing.page);
    await enterWorkbench(tab);
    // 丙登录在铺底的合并之前：先拉取到最新的主干，推送被拒的才是这 3 条修改
    await untilPushable(bing.page);
    const cloudBefore = await spaceSnapshot(page, fixture, space);
    const result = await pushRound(bing.page);
    await expect(result).toHaveAttribute('data-kind', 'failure');
    await expect(result).toContainText(workbenchRefusal(used, used));
    const contact = result.getByTestId('quota-contact');
    await expect(contact).toHaveAttribute('data-contact', 'admins');
    await expect(contact).toContainText(admin.email);
    // 云端没有新增分支、版本或变更请求
    expect(await spaceSnapshot(page, fixture, space)).toEqual(cloudBefore);
    await expect(syncGroup(bing.page).getByTestId('sync-pushable-count')).toHaveText('3');
    await openView(bing.page, '我的修改');
    const item = quotaItem(bing.page);
    await expect(item).toHaveAttribute('data-scope', 'workbench', live);
    await expect(item).toContainText(workbenchRefusal(used, used));
    await expect(item.locator('[data-testid="attention-action"][data-action="export"]')).toBeVisible();
    await expect(item.getByTestId('quota-contact')).toHaveAttribute('data-contact', 'admins');
    await openView(tab, '我的修改');
    await expect(quotaItem(tab)).toHaveAttribute('data-scope', 'workbench', live);
    // 评论照常（拉取在合并之后）
    await act(bing.page, space, {
      type: 'thread',
      id: `thread-${pending.id}`,
      prId: pending.id,
      candidateId: null,
      recordId: null,
      field: null,
      body: '配额满了也能评论',
      required: false,
      mentions: []
    });
    // 合并照常（不判定配额），丙拉取照常，用量区如实显示超过 100%
    await act(page, space, merge(pending));
    await pullBranch(bing.page);
    await expect.poll(async () => (await usageRow(page, fixture)).versions).toBe(used + 1);
    await showSettings(page);
    await page.getByTestId('space-usage').click();
    await expect(page.locator('[data-testid="settings-usage-item"][data-item="versions"]')).toContainText(
      t('主干版本数：{v0} / {v1} 个版本（{v2}%）', {
        v0: used + 1,
        v1: used,
        v2: Math.floor(((used + 1) * 100) / used)
      }),
      live
    );
    // 甲（持有 manage）同样被拒：写明配额由部署方设置、请联系部署方，不列管理员名单
    await pullBranch(page);
    await createTask(page, '管理员的修改');
    await createRecord(page, '资产分类', { 分类名: `管理员-${randomUUID().slice(0, 6)}` });
    await untilPushable(page);
    const refused = await pushRound(page);
    await expect(refused).toHaveAttribute('data-kind', 'failure');
    const deployer = refused.getByTestId('quota-contact');
    await expect(deployer).toHaveAttribute('data-contact', 'deployer');
    await expect(deployer).toHaveText(t('配额由部署方设置，请联系部署方提高'));
    // 部署方提高配额：审计的执行者是部署身份；丙不刷新，条目消失、推送成功
    await setQuota(page.request, space, { versions: used + 10, storage: null });
    const audit = await rows<{ actor_id: string }>(
      page,
      fixture,
      `admin_audit_events?${scope(space)}&action=eq.set_quota&select=actor_id`
    );
    expect(audit.length).toBeGreaterThanOrEqual(2);
    expect(audit.every(event => event.actor_id.startsWith('deploy:'))).toBe(true);
    await expect(quotaItem(bing.page)).toHaveCount(0, live);
    // 主干在合并之后前进过：顶栏先是拉取时先拉取（D-26），再推送
    await untilPushable(bing.page);
    await pushBranch(bing.page);
    await expect(quotaItem(tab)).toHaveCount(0, live);
    for (const side of [bing, mergerSide, reviewerSide]) await side.context.close();
  }
);

test(
  '本人的分支用量份额（AC#7、AC#9）：丙推到份额后再推被拒，结果写明已达本人份额、联系管理员，「需要处理」有一条范围为 member 的条目、修改仍计入 ↑N；绕过界面的上传同样被拒、云端不新增分支；丁照常推送',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { admin, merger, editor } = fixture.accounts;
    await login(page, editor);
    await enterWorkbench(page);
    // 主干版本数配额 5、份额 20%：每人至多 1 个分支版本；工作台本身远未到配额
    expect((await usageRow(page, fixture)).versions).toBeLessThan(4);
    await setQuota(page.request, space, { versions: 5, storage: null });
    await createTask(page, '份额');
    await createRecord(page, '资产分类', { 分类名: `份额-${randomUUID().slice(0, 6)}` });
    await pushBranch(page);
    await createRecord(page, '资产分类', { 分类名: `超份额-${randomUUID().slice(0, 6)}` });
    const result = await pushRound(page);
    await expect(result).toHaveAttribute('data-kind', 'failure');
    await expect(result).toContainText(
      t('推送被拒：已达你在工作台的分支用量份额（{v0}：已用 {v1}，份额 {v2}）。修改都在此设备，可以导出修改清单', {
        v0: t('分支版本数'),
        v1: versionsText(1),
        v2: versionsText(1)
      })
    );
    await expect(result.getByTestId('quota-contact')).toContainText(admin.email);
    await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveText('1');
    await openView(page, '我的修改');
    await expect(quotaItem(page)).toHaveAttribute('data-scope', 'member', live);
    await expect(quotaItem(page).locator('[data-testid="attention-action"][data-action="export"]')).toBeVisible();
    // 绕过界面：以丙的会话直接上传一条新分支，同样以超过份额拒绝，云端没有新增分支
    const { head, tasks } = await state(page, fixture, space);
    const bypass = await api(page, space, bypassUpload(editor, head));
    expect(bypass.status).toBe(409);
    expect(bypass.body).toMatchObject({ error: 'limit', details: { item: 'member-versions', quota: 1 } });
    expect((await state(page, fixture, space)).tasks.length).toBe(tasks.length);
    // 丁（合并者，远低于份额）照常推送
    const ding = await accountContext(browser, baseURL, merger);
    await enterWorkbench(ding.page);
    await createTask(ding.page, '丁的分支');
    await createRecord(ding.page, '资产分类', { 分类名: `丁-${randomUUID().slice(0, 6)}` });
    await pushBranch(ding.page);
    await ding.context.close();
  }
);

test('绕过界面（AC#6）：已达配额时编辑者的上传以超过配额拒绝、只读成员的以没有编辑权拒绝；管理员直接改写工作区行与版本行上的配额与用量被拒；非成员读不到工作台的用量', async ({
  page,
  browser,
  baseURL
}) => {
  test.slow();
  const fixture = await roleFixture(page.request, 1);
  const space = fixture.workbench;
  const { admin, merger, editor, viewer } = fixture.accounts;
  await login(page, admin);
  await enterWorkbench(page);
  const editorSide = await accountContext(browser, baseURL, editor);
  const viewerSide = await accountContext(browser, baseURL, viewer);
  const mergerSide = await accountContext(browser, baseURL, merger);
  // 主干先有 1 个版本，再把配额设成正好用满
  // 铺底的分支由合并者写：编辑者的本人份额不先用掉，绕过界面的上传被拒在工作台的主干版本数上
  const first = await submitted({ page: mergerSide.page, id: merger.id }, fixture, `铺底-${randomUUID().slice(0, 6)}`);
  await act(page, space, { ...merge(first), type: 'approve_merge', reason: '', expectedRevision: 0 });
  await setQuota(page.request, space, { versions: (await usageRow(page, fixture)).versions, storage: null });
  const before = await usageRow(page, fixture);
  const { head, tasks } = await state(page, fixture, space);
  const refused = await api(editorSide.page, space, bypassUpload(editor, head));
  expect(refused.status).toBe(409);
  expect(refused.body).toMatchObject({ error: 'limit', details: { item: 'versions', quota: before.versions } });
  const forbidden = await api(viewerSide.page, space, bypassUpload(viewer, head));
  expect(forbidden.status).toBe(403);
  expect(forbidden.body['error']).toBe('forbidden');
  expect((await state(page, fixture, space)).tasks.length).toBe(tasks.length);
  // 管理员直接改写：工作区投影上的配额覆盖值、版本行上的用量
  for (const [path, body] of [
    [`admin_workspaces?${scope(space)}`, { quota_versions: 1_000_000 }],
    [`admin_workspace_versions?${scope(space)}`, { mainline_versions: 0, storage_bytes: 0 }]
  ] as const) {
    const response = await restWrite(page, fixture, 'PATCH', path, body);
    expect(response.status >= 400 || response.text === '[]', `${path}: ${response.status} ${response.text}`).toBe(true);
  }
  expect(await usageRow(page, fixture)).toEqual(before);
  // 非成员：投影与版本行都读不到
  const outsider = await accountContext(browser, baseURL, fixture.extra[0]!);
  expect(await rows(outsider.page, fixture, `admin_workspaces?${scope(space)}&select=mainline_versions`)).toEqual([]);
  expect(
    await rows(outsider.page, fixture, `admin_workspace_versions?${scope(space)}&select=mainline_versions`)
  ).toEqual([]);
  for (const side of [editorSide, viewerSide, mergerSide, outsider]) await side.context.close();
});
