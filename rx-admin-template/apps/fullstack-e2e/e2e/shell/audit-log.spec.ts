import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { auditActionsOf, auditCategories } from '../../../../../packages/rx-collaboration/src/client/audit-text.js';
import { workbenchPath } from '../../../../../packages/rx-collaboration/src/client/space-directory.js';
import { rolePresets } from '../../../../../packages/rx-collaboration/src/roles.js';
import { roleFixture, setQuota, type RoleFixture } from '../fixtures.js';
import {
  auditDays,
  auditEntries,
  auditEventIds,
  auditFilters,
  auditRows,
  auditTab,
  chooseByKeys,
  entryOf,
  expectNoUntranslatedText,
  filteredAuditIds,
  injectUnregisteredEvent,
  insertLegacyEvents,
  legacyEvent,
  maskedEmail,
  reopenOffline,
  restWrite,
  shortIdOf,
  traceOf,
  traceRow
} from '../support/audit.js';
import {
  accountContext,
  act,
  api,
  bilingual,
  editor,
  enterWorkbench,
  exchangeCommit,
  firstOpenOnNewDevice,
  insertCategory,
  issueInvitation,
  login,
  mergedElsewhere,
  openView,
  prepareConflict,
  pushedElsewhere,
  renameCategory,
  rest,
  rows,
  rpc,
  scope,
  secondTab,
  state,
  syncGroup,
  t,
  uiLanguage
} from '../support/index.js';
import { expectNoRetiredTerms } from '../support/terms.js';
import { chooseItem, selectTrigger } from '../support/ui-sdk.js';

/** 审计页的地址（与 `audit-view.ts` 的 `auditPath()` 同一拼法；不导入视图模块，免得整套用例加载时拉进画布表格依赖）。 */
function auditPath(filter: { category?: string | null; actor?: string | null }): string {
  const query = new URLSearchParams();
  if (filter.category) query.set('category', filter.category);
  if (filter.actor) query.set('actor', filter.actor);
  const search = query.toString();
  return search ? `${workbenchPath('audit')}?${search}` : workbenchPath('audit');
}

/**
 * 审计页（ADMIN-US-259 步骤一：页面与事件文案登记表；步骤二：服务端按类别与操作者筛选、筛选条件进地址、实时按当前筛选重读）的三端用例：
 * 三个 Playwright 项目跑同一份文件，带 `@bilingual` 标签的用例在英文项目里再跑一遍（AC#10）。
 *
 * 入口是侧栏「协作」组的「审计」（`space-audit`），地址 `/audit`。页面 `audit-page`；条目 `audit-entry` 带 `data-action`、`data-category`、
 * `data-registered` 与 `data-event-id`，操作者 `audit-entry-actor` 带 `data-state`，改前与改后 `audit-entry-change`，技术详情
 * `audit-entry-details`（默认收起）；末尾 `audit-load-more` 或 `audit-end`；离线说明 `audit-offline`（`data-reason` 为 `offline` 或
 * `never-loaded`）；页头顶栏里的操作者下拉 `audit-filter-actor` 与窄屏时的类别下拉 `audit-filter-category`（大屏时类别在左侧栏的
 * 快捷切换里，页头不再重复；离线时停用，原因 `audit-filter-reason`），地址里认不出的
 * 筛选 `audit-filter-unknown` 带清除链接 `audit-filter-reset`。呈现照 GitHub 拉取请求的列表与对话时间线：页面是一个 Box `audit-box`，表头行
 * `audit-filters` 里是类别的快捷切换 `audit-category-tab`（`data-category`，当前的带 `aria-current`；大屏时是左侧吸顶的竖排菜单）；条目按天
 * 分组（组头 `audit-day`），左边是按动作着色的徽章 `audit-entry-badge`（`data-tone`、`data-icon`），第二行有类别名 `audit-entry-category`。步骤三（审计详情的白名单、写入时的对象名称与脱敏邮箱、合并追溯）：已离开的
 * 操作者显示写入时记下的脱敏邮箱（`data-state="departed"`）并带「已离开」；合并与一键合并的条目带收起的 `audit-entry-trace`，展开后
 * 各项是 `audit-trace-*`（`data-state` 为 `pending` 或 `loaded`）。
 */

/** 一名成员此刻的授权代次（改权限命令要带它）。 */
async function generationOf(page: Page, fixture: RoleFixture, userId: string) {
  const [row] = await rows<{ generation: number }>(
    page,
    fixture,
    `admin_members?${scope(fixture.workbench)}&user_id=eq.${userId}&select=generation`
  );
  expect(row, `成员 ${userId}`).toBeDefined();
  return row!.generation;
}

/** 打开审计页，等第一页读到（末尾出现「加载更早」或「没有更早的事件」）。 */
async function openAudit(page: Page) {
  await enterWorkbench(page);
  await openView(page, '审计');
  await expect(page.getByTestId('audit-page')).toBeVisible();
  await expect(page.getByTestId('audit-load-more').or(page.getByTestId('audit-end'))).toBeVisible();
}

/** 以页面里的会话绕过界面登记 `count` 条分支（每条一个 `task` 审计事件），十条一批并发。 */
async function manyBranches(page: Page, fixture: RoleFixture, count: number) {
  const { head } = await state(page, fixture, fixture.workbench);
  for (let start = 0; start < count; start += 10)
    await Promise.all(
      Array.from({ length: Math.min(10, count - start) }, (_, index) =>
        act(page, fixture.workbench, {
          type: 'task',
          id: randomUUID(),
          name: `审计用分支 ${start + index + 1}`,
          expectedHead: head
        })
      )
    );
}

test(
  '可读条目（AC#1 步骤一）：只读成员与管理员各自从侧栏进入审计页，看到同一批条目、新的在上；角色调整写明由编辑者改为只读成员，分支改名写明改前与改后，一键合并写明分支，时间可查看完整时间；默认没有 JSON 与内部标识，展开技术详情才列出标识；已退出的操作者显示写入时记下的脱敏邮箱并标为已离开',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request, 0, 'none');
    const { admin, merger, editor: member, viewer } = fixture.accounts;
    // 合并者一键合并一条分支后退出工作台；管理员把编辑者改为只读成员
    const mergerSide = await accountContext(browser, baseURL, merger);
    await enterWorkbench(mergerSide.page);
    await mergedElsewhere(mergerSide.page, fixture, merger.id, '报价调整', insertCategory('报价'));
    const left = await api(mergerSide.page, fixture.workbench, { type: 'leave' });
    expect(left.status, JSON.stringify(left.body)).toBe(200);
    await mergerSide.context.close();
    await login(page, admin);
    await enterWorkbench(page);
    // 管理员推送一条分支后改名（ADMIN-US-253 的改名命令，结果带改前与改后的名称）
    const { taskId } = await pushedElsewhere(page, fixture, admin.id, '报价调整（二）', insertCategory('二季度'));
    await act(page, fixture.workbench, { type: 'rename_task', taskId, name: '三季度报价', expectedRevision: 0 });
    await act(page, fixture.workbench, {
      type: 'member',
      userId: member.id,
      permissions: [...rolePresets.viewer],
      active: true,
      expectedGeneration: await generationOf(page, fixture, member.id)
    });
    await openAudit(page);
    const viewerSide = await accountContext(browser, baseURL, viewer);
    await openAudit(viewerSide.page);
    // 两人看到同一批条目，新的在上：最新的一条是角色调整
    const ids = await auditEventIds(page);
    expect(await auditEventIds(viewerSide.page)).toEqual(ids);
    for (const side of [page, viewerSide.page]) {
      await expect(auditEntries(side).first()).toHaveAttribute('data-action', 'member');
      const role = entryOf(side, 'member').first();
      await expect(role).toHaveAttribute('data-category', 'members');
      await expect(role).toContainText(t('调整了 {v0} 的角色', { v0: member.email }));
      await expect(role.getByTestId('audit-entry-change')).toHaveText(`${t('编辑者')} → ${t('只读成员')}`);
      await expect(role.getByTestId('audit-entry-actor')).toHaveAttribute('data-state', 'member');
      const merged = entryOf(side, 'merge_branch');
      await expect(merged).toHaveAttribute('data-category', 'main');
      await expect(merged).toContainText(t('一键把分支 {v0} 合并到主干', { v0: '报价调整' }));
      // 合并者已退出：显示写入时记下的脱敏邮箱并标为已离开（步骤三）；他的退出条目也一样，完整邮箱不出现
      for (const departed of [merged, entryOf(side, 'leave')]) {
        await expect(departed.getByTestId('audit-entry-actor')).toHaveAttribute('data-state', 'departed');
        await expect(departed.getByTestId('audit-entry-actor')).toHaveText(maskedEmail(merger.email));
        await expect(departed).toContainText(t('已离开'));
      }
      // 两条首次推送，新的在上：管理员的「报价调整（二）」，然后是合并者的「报价调整」
      await expect(entryOf(side, 'upload')).toHaveCount(2);
      await expect(entryOf(side, 'upload')).toContainText([
        t('首次推送了分支 {v0}', { v0: '报价调整（二）' }),
        t('首次推送了分支 {v0}', { v0: '报价调整' })
      ]);
      await expect(entryOf(side, 'leave')).toContainText(t('退出了工作台'));
      const renamed = entryOf(side, 'rename_task');
      await expect(renamed).toHaveAttribute('data-category', 'branches');
      await expect(renamed).toContainText(t('给分支改了名'));
      await expect(renamed.getByTestId('audit-entry-change')).toHaveText('报价调整（二） → 三季度报价');
      await expect(entryOf(side, 'bootstrap')).toHaveAttribute('data-category', 'workbench');
      // 时间：相对时间，悬停给出完整时间
      await expect(role.locator('time')).toHaveAttribute('title', /\d/);
      // 默认没有 JSON 与内部标识；技术详情收起
      const visible = (await auditEntries(side).allInnerTexts()).join('\n');
      expect(visible).not.toMatch(/[{}"]/);
      for (const id of ids) expect(visible).not.toContain(id);
      expect(visible).not.toContain(merger.id);
      expect(visible).not.toContain(merger.email);
      await expect(role.getByTestId('audit-entry-details')).not.toHaveAttribute('open', '');
      await expect(role.getByTestId('audit-entry-details').locator('dl')).toHaveCount(0);
      // 用词与契约 C07「词汇」一致：上面逐条核对了分支、主干、首次推送、退出工作台与角色名的写法，整页再按术语表走查一遍停用说法
      await expectNoRetiredTerms(side, uiLanguage());
    }
    // 一键合并的合并追溯：合并人、主干版本的合并人与他在分支上的版本同样写写入时记下的脱敏邮箱并标「已离开」，不写短标识
    const landed = entryOf(page, 'merge_branch');
    await traceOf(landed).locator('summary').click();
    for (const part of ['merger', 'version', 'branch-versions'])
      await expect(traceRow(landed, part), part).toHaveAttribute('data-state', 'loaded', { timeout: 20_000 });
    for (const part of ['merger', 'version']) {
      await expect(traceRow(landed, part), part).toContainText(maskedEmail(merger.email));
      await expect(traceRow(landed, part), part).toContainText(t('已离开'));
    }
    await expect(traceRow(landed, 'version')).toContainText(`${t('合并人')} ${maskedEmail(merger.email)}`);
    await expect(traceRow(landed, 'branch-versions')).toContainText(`${t('作者')} ${maskedEmail(merger.email)}`);
    const traced = await traceOf(landed).innerText();
    expect(traced).not.toContain(merger.email);
    expect(traced).not.toContain(shortIdOf(merger.id));
    // 展开技术详情才列出事件标识、操作标识与对象标识
    const details = entryOf(page, 'member').first().getByTestId('audit-entry-details');
    await details.locator('summary').click();
    await expect(details.locator('dt')).toContainText([t('事件标识'), t('操作标识'), t('操作者标识'), t('对象标识')]);
    await expect(details).toContainText(ids[0]);
    await expect(details).toContainText(member.id);
    expect(await details.innerText()).not.toMatch(/[{}"]/);
    await viewerSide.context.close();
  }
);

test(
  '未登记的事件（AC#3）：审计页读到一条登记表里没有的事件，显示为未登记的事件并带上动作名，可以展开技术详情；其余条目不受影响、不丢条目',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.admin);
    await enterWorkbench(page);
    const stored = (await auditRows(page, fixture, fixture.workbench)).body as unknown[];
    const injected = await injectUnregisteredEvent(page, 'transfer_branch');
    await openAudit(page);
    await expect(auditEntries(page)).toHaveCount(stored.length + 1);
    const unknown = page.locator(`[data-testid="audit-entry"][data-event-id="${injected.id}"]`);
    await expect(unknown).toHaveAttribute('data-registered', 'false');
    await expect(unknown).not.toHaveAttribute('data-category', /.*/);
    await expect(unknown).toContainText(t('未登记的事件'));
    await expect(unknown.locator('code')).toHaveText('transfer_branch');
    const details = unknown.getByTestId('audit-entry-details');
    await details.locator('summary').click();
    await expect(details).toContainText(injected.id);
    await expect(details).toContainText(injected.operationId);
    // 其余条目照常可读：都已登记，初始化与邀请各有句子
    await expect(page.locator('[data-testid="audit-entry"][data-registered="false"]')).toHaveCount(1);
    await expect(entryOf(page, 'bootstrap')).toContainText(t('初始化了工作台'));
    await expect(entryOf(page, 'invite').first()).toHaveAttribute('data-registered', 'true');
    await expectNoRetiredTerms(page, uiLanguage());
  }
);

test(
  '离线（AC#7 第一个场景，AC#10 的键盘）：已加载两页审计后断网，已加载的条目保留，页面写明离线与读取时间，加载更早与筛选停用并写明需要联网、点了不发请求；联网后恢复，条目不重复。只用键盘加载更早与展开技术详情',
  bilingual,
  async ({ page }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.admin);
    await enterWorkbench(page);
    // 夹具已写下初始化与邀请、接受；再登记 100 条分支，审计超过两页
    await manyBranches(page, fixture, 100);
    const total = ((await auditRows(page, fixture, fixture.workbench)).body as unknown[]).length;
    expect(total).toBeGreaterThan(100);
    await openAudit(page);
    await expect(auditEntries(page)).toHaveCount(50);
    // 只用键盘：聚焦「加载更早的事件」按 Enter，读下一页
    const more = page.getByTestId('audit-load-more');
    await more.focus();
    await page.keyboard.press('Enter');
    await expect(auditEntries(page)).toHaveCount(100, { timeout: 15_000 });
    await expect(more).toBeVisible();
    // 只用键盘展开技术详情：聚焦摘要按 Enter
    const summary = auditEntries(page).first().getByTestId('audit-entry-details').locator('summary');
    await summary.focus();
    await page.keyboard.press('Enter');
    await expect(auditEntries(page).first().getByTestId('audit-entry-details').locator('dt').first()).toHaveText(
      t('事件标识')
    );
    const loaded = await auditEventIds(page);
    await page.context().setOffline(true);
    const cloud: string[] = [];
    page.on('request', request => {
      if (/\/rest\/v1\//.test(request.url())) cloud.push(request.url());
    });
    const note = page.getByTestId('audit-offline');
    await expect(note).toHaveAttribute('data-reason', 'offline');
    await expect(note).toContainText(
      t('当前离线：显示的是 {v0} 读到的条目；加载更早的事件与切换筛选需要联网').split('{v0}')[0]!
    );
    expect(await auditEventIds(page)).toEqual(loaded);
    await expect(more).toHaveAttribute('aria-disabled', 'true');
    await expect(more).toHaveAttribute('data-disabled-reason', 'offline');
    await expect(page.getByTestId('audit-load-more-reason')).toHaveText(t('需要联网'));
    // 筛选同样停用并写明需要联网：大屏页头只有操作者下拉，左侧栏里类别的快捷切换同样停用
    await expect(selectTrigger(auditFilters(page).actor)).toBeDisabled();
    await expect(auditFilters(page).actor).toHaveAttribute('data-disabled-reason', 'offline');
    for (const tab of await page.locator('[data-testid="audit-category-tab"]').all())
      await expect(tab).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('audit-filter-reason')).toHaveText(t('需要联网'));
    // 停用的按钮带 aria-disabled，Playwright 不认为它可点：强制点一下，确认什么也不发生
    await more.click({ force: true });
    await expect(auditEntries(page)).toHaveCount(100);
    expect(cloud).toEqual([]);
    await page.context().setOffline(false);
    await expect(note).toHaveCount(0, { timeout: 20_000 });
    await expect(more).not.toHaveAttribute('aria-disabled', 'true');
    await expect(selectTrigger(auditFilters(page).actor)).toBeEnabled();
    await expect(page.locator('[data-testid="audit-category-tab"][aria-disabled]')).toHaveCount(0);
    await more.click();
    await expect(page.getByTestId('audit-end')).toHaveText(t('没有更早的事件'), { timeout: 15_000 });
    const all = await auditEventIds(page);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toHaveLength(total);
    expect(all.slice(0, 100)).toEqual(loaded);
  }
);

test(
  '离线冷启动（AC#7 第二个场景）：此设备进入过工作台、离线关掉全部标签页后直接打开审计地址，页面写明查看审计需要联网，不显示空列表，不发云端请求',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor, '/my-changes');
    await expect(syncGroup(page)).toBeVisible(firstOpenOnNewDevice);
    await expect(page.locator('.collaboration')).toHaveAttribute('data-offline-ready', 'true', { timeout: 30_000 });
    await expect(editor(page)).toHaveCount(0);
    const { page: offline, cloud } = await reopenOffline(page.context(), '/audit');
    const note = offline.getByTestId('audit-offline');
    await expect(note).toHaveAttribute('data-reason', 'never-loaded', { timeout: 20_000 });
    await expect(note).toContainText(t('查看审计需要联网：恢复联网后即可查看'));
    await expect(offline.getByTestId('audit-page')).toBeVisible();
    await expect(auditEntries(offline)).toHaveCount(0);
    await expect(offline.getByTestId('audit-end')).toHaveCount(0);
    expect(cloud).toEqual([]);
    await offline.context().setOffline(false);
  }
);

test(
  '隔离与只读（AC#8）：非成员看到「还不是成员」页、刚被移出的成员看到无权访问页，都没有审计条目；两人以有效会话直接读审计分页为空、审计投影为零行；管理员对审计表的插入、修改与删除全部被拒，审计的条数与内容不变；条目与技术详情里没有邀请令牌、令牌摘要与受邀邮箱',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request, 1);
    const { admin, editor: member } = fixture.accounts;
    const [outsider] = fixture.extra;
    const space = fixture.workbench;
    // 编辑者先进入过工作台（此设备留有副本），随后被管理员移出
    const memberSide = await accountContext(browser, baseURL, member);
    await enterWorkbench(memberSide.page);
    await login(page, admin);
    await enterWorkbench(page);
    // 管理员邀请一个邮箱：令牌摘要与受邀邮箱都不能出现在审计页上
    const invitee = `audit-${randomUUID().slice(0, 8)}@example.test`;
    const tokenHash = `audit-token-${randomUUID()}`;
    await act(page, space, {
      type: 'invite',
      id: randomUUID(),
      email: invitee,
      permissions: [...rolePresets.editor],
      tokenHash,
      expiresAt: Date.now() + 3_600_000,
      expectedVersion: 0
    });
    await act(page, space, {
      type: 'member',
      userId: member.id,
      permissions: [],
      active: false,
      expectedGeneration: await generationOf(page, fixture, member.id)
    });
    const args = { p_team_id: space.teamId, p_app_id: space.appId, p_before: null, p_limit: 10 };
    // 刚被移出的成员：无权访问页，没有审计条目；直接读为空
    await memberSide.page.goto('/audit');
    await expect(memberSide.page.getByTestId('space-unavailable')).toHaveAttribute(
      'data-reason',
      'no-access',
      firstOpenOnNewDevice
    );
    await expect(auditEntries(memberSide.page)).toHaveCount(0);
    await expect(memberSide.page.locator('body')).not.toContainText(space.name);
    expect(await rpc(memberSide.page, fixture, 'admin_audit_page', args)).toEqual({ status: 200, body: null });
    expect(await auditRows(memberSide.page, fixture, space)).toEqual({ status: 200, body: [] });
    await memberSide.context.close();
    // 非成员：「还不是成员」页，没有审计条目；直接读为空
    const outsiderSide = await accountContext(browser, baseURL, outsider, '/audit');
    await expect(outsiderSide.page.getByTestId('space-unavailable')).toHaveAttribute(
      'data-reason',
      'not-member',
      firstOpenOnNewDevice
    );
    await expect(auditEntries(outsiderSide.page)).toHaveCount(0);
    expect(await rpc(outsiderSide.page, fixture, 'admin_audit_page', args)).toEqual({ status: 200, body: null });
    expect(await auditRows(outsiderSide.page, fixture, space)).toEqual({ status: 200, body: [] });
    await outsiderSide.context.close();
    // 管理员对审计表的三种写请求全部被拒，审计不变
    const before = await auditRows(page, fixture, space);
    expect(before.status).toBe(200);
    const [first] = before.body as { id: string; details: Record<string, unknown> }[];
    const writes = [
      restWrite(page, fixture, 'POST', 'admin_audit', {
        team_id: space.teamId,
        app_id: space.appId,
        id: randomUUID(),
        actor_id: admin.id,
        action: 'bootstrap',
        details: {}
      }),
      restWrite(page, fixture, 'PATCH', `admin_audit?${scope(space)}&id=eq.${first!.id}`, { action: 'tampered' }),
      restWrite(page, fixture, 'DELETE', `admin_audit?${scope(space)}`)
    ];
    for (const response of await Promise.all(writes)) {
      expect(response.status, response.text).not.toBeLessThan(400);
      expect(response.status, response.text).toBeLessThan(500);
    }
    expect(await auditRows(page, fixture, space)).toEqual(before);
    // 条目与技术详情里没有邀请令牌、令牌摘要与受邀邮箱
    await openAudit(page);
    const invited = entryOf(page, 'invite').first();
    // 步骤三起邀请条目写明受邀人的脱敏邮箱与角色；完整邮箱仍不出现
    await expect(invited).toContainText(t('邀请了 {v0}，角色为 {v1}', { v0: maskedEmail(invitee), v1: t('编辑者') }));
    for (const entry of await auditEntries(page).all())
      await entry.getByTestId('audit-entry-details').locator('summary').click();
    await expect(auditEntries(page).first().getByTestId('audit-entry-details').locator('dl')).toBeVisible();
    const text = await page.getByTestId('audit-page').innerText();
    expect(text).not.toContain(invitee);
    expect(text).not.toContain(tokenHash);
  }
);

test(
  '筛选（AC#4，AC#10 的键盘）：选类别「成员与邀请」、操作者选管理员，连续加载更早到末尾——只出现符合条件的条目、不漏不重、每次加载 50 条，到末尾写明没有更早的事件；筛选写在地址里，刷新后保持，另一名成员打开同一地址看到相同的结果',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const { admin, editor: member, viewer } = fixture.accounts;
    const space = fixture.workbench;
    await login(page, admin);
    await enterWorkbench(page);
    // 多个类别、多名操作者：管理员邀请又撤销 55 次（成员与邀请，110 条），每三轮穿插登记两条分支（管理员与编辑者轮流）
    const memberSide = await accountContext(browser, baseURL, member);
    await enterWorkbench(memberSide.page);
    for (let round = 0; round < 55; round++) {
      const id = randomUUID();
      await act(page, space, {
        type: 'invite',
        id,
        email: `audit-filter-${randomUUID().slice(0, 8)}@example.test`,
        permissions: [...rolePresets.viewer],
        tokenHash: `audit-filter-${randomUUID()}`,
        expiresAt: Date.now() + 3_600_000,
        expectedVersion: 0
      });
      await act(page, space, { type: 'revoke_invite', id, expectedVersion: 1 });
      if (round % 3 === 0) await manyBranches(round % 2 ? page : memberSide.page, fixture, 2);
    }
    await memberSide.context.close();
    const filter = { category: 'members', actor: admin.id } as const;
    const expected = await filteredAuditIds(page, fixture, space, {
      actions: auditActionsOf('members'),
      actorId: admin.id
    });
    expect(expected.length).toBeGreaterThan(100);
    expect(((await auditRows(page, fixture, space)).body as unknown[]).length).toBeGreaterThan(120);
    // 升级前写下的订阅与标记通知已读在默认视图与筛选里都不出现：夹具造不出旧行，由集成测试「升级前写下的订阅与标记通知已读不出现」覆盖
    await openAudit(page);
    // 筛选：大屏时类别在左侧栏的快捷切换（点「成员」写进地址，重绘后焦点由挂载方接回当前项），操作者是页头的 ui-sdk 下拉（点开再点
    // 选项）；换了条件按新地址重绘之后焦点仍在同一个操作者下拉的触发按钮上，不再用脚本把焦点放回去
    const { actor } = auditFilters(page);
    const actorTrigger = selectTrigger(actor);
    await auditTab(page, filter.category).click();
    await expect(page).toHaveURL(/[?&]category=members/);
    await expect(auditTab(page, filter.category)).toHaveAttribute('aria-current', 'page');
    await expect(auditTab(page, filter.category)).toBeFocused();
    await actorTrigger.focus();
    await chooseItem(actorTrigger, filter.actor);
    await expect(page).toHaveURL(new RegExp(`${auditPath(filter).replace('?', '\\?')}$`));
    // 焦点留在操作者下拉上时第一页照常显示（重绘不因焦点在下拉上推迟），之后焦点仍在那里
    await expect(auditEntries(page)).toHaveCount(50, { timeout: 15_000 });
    await expect(actorTrigger).toBeFocused();
    // 逐页加载到末尾：每次 50 条，全部符合条件，不重复
    const more = page.getByTestId('audit-load-more');
    for (let shown = 50; shown < expected.length; shown += 50) {
      await more.focus();
      await page.keyboard.press('Enter');
      await expect(auditEntries(page)).toHaveCount(Math.min(shown + 50, expected.length), { timeout: 15_000 });
    }
    await expect(page.getByTestId('audit-end')).toHaveText(t('没有更早的事件'));
    expect(await auditEventIds(page)).toEqual(expected);
    for (const entry of await auditEntries(page).all()) {
      await expect(entry).toHaveAttribute('data-category', 'members');
      await expect(entry.getByTestId('audit-entry-actor')).toHaveText(admin.email);
    }
    // 刷新后保持
    await page.reload();
    await expect(auditEntries(page)).toHaveCount(50, { timeout: 20_000 });
    await expect(auditTab(page, filter.category)).toHaveAttribute('aria-current', 'page');
    await expect(actor).toHaveJSProperty('value', filter.actor);
    expect(await auditEventIds(page)).toEqual(expected.slice(0, 50));
    // 另一名成员（只读成员）打开同一地址：同样的筛选结果
    const viewerSide = await accountContext(browser, baseURL, viewer, auditPath(filter));
    await expect(auditEntries(viewerSide.page)).toHaveCount(50, { timeout: 30_000 });
    await expect(auditTab(viewerSide.page, filter.category)).toHaveAttribute('aria-current', 'page');
    expect(await auditEventIds(viewerSide.page)).toEqual(expected.slice(0, 50));
    await viewerSide.context.close();
  }
);

test(
  '地址里认不出的筛选（AC#4）：类别写错时写明认不出的条件、不显示列表，点「清除筛选」回到全部事件',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.admin, '/audit?category=transfers');
    await enterWorkbench(page);
    const unknown = page.getByTestId('audit-filter-unknown');
    await expect(unknown).toContainText('category=transfers', { timeout: 20_000 });
    await expect(auditEntries(page)).toHaveCount(0);
    await page.getByTestId('audit-filter-reset').click();
    await expect(page).toHaveURL(/\/audit$/);
    await expect(unknown).toHaveCount(0);
    await expect(entryOf(page, 'bootstrap')).toHaveCount(1, { timeout: 15_000 });
    await expectNoRetiredTerms(page, uiLanguage());
  }
);

test(
  '照 GitHub 拉取请求的列表与时间线：条目按天分组、新的在上（刚写下的在「今天」组），左边是按动作着色的徽章（一键合并是紫色的合并图标），第二行有类别名；左侧栏里类别的快捷切换——点「分支」写进地址、当前项跟上、只剩分支类别的条目，点「全部」回到不筛，操作者的筛选保留',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const { admin } = fixture.accounts;
    await login(page, admin);
    await enterWorkbench(page);
    await mergedElsewhere(page, fixture, admin.id, '呈现用的分支', insertCategory('呈现'));
    await openAudit(page);
    // 按天分组：组头是二级标题，第一组是今天
    await expect(auditDays(page).first()).toHaveText(t('今天'));
    await expect(auditDays(page).first()).toHaveJSProperty('tagName', 'H2');
    // 徽章与类别名：一键合并是紫色的合并图标，首次推送是分支蓝
    const merged = entryOf(page, 'merge_branch');
    await expect(merged.getByTestId('audit-entry-badge')).toHaveAttribute('data-tone', 'merged');
    await expect(merged.getByTestId('audit-entry-badge')).toHaveAttribute('data-icon', 'git-merge');
    await expect(merged.getByTestId('audit-entry-category')).toHaveText(t('进入主干'));
    const pushed = entryOf(page, 'upload').first();
    await expect(pushed.getByTestId('audit-entry-badge')).toHaveAttribute('data-tone', 'info');
    await expect(pushed.getByTestId('audit-entry-category')).toHaveText(t('分支'));
    // 快捷切换：当前是「全部」；点「分支」写进地址，当前项跟上
    await expect(auditTab(page, '')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('[data-testid="audit-category-tab"][aria-current]')).toHaveCount(1);
    await auditTab(page, 'branches').click();
    await expect(page).toHaveURL(/[?&]category=branches/);
    await expect(auditTab(page, 'branches')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('[data-testid="audit-entry"]:not([data-category="branches"])')).toHaveCount(0, {
      timeout: 15_000
    });
    await expect(entryOf(page, 'upload').first()).toBeVisible();
    // 选了操作者之后再点「全部」：只去掉类别，操作者保留
    await chooseItem(selectTrigger(auditFilters(page).actor), admin.id);
    await expect(page).toHaveURL(new RegExp(`[?&]actor=${admin.id}`));
    await auditTab(page, '').click();
    await expect(page).toHaveURL(new RegExp(`${auditPath({ actor: admin.id }).replace('?', '\\?')}$`));
    await expect(auditTab(page, '')).toHaveAttribute('aria-current', 'page');
    await expect(auditFilters(page).actor).toHaveJSProperty('value', admin.id);
    await expectNoRetiredTerms(page, uiLanguage());
  }
);

test(
  '实时（AC#6）：甲开着两个审计页，一个默认视图、一个筛选为「分支」；乙给分支改名、丙发表一条评论，甲不刷新——默认视图里两条都出现在顶部、各一次，「分支」只出现改名这一条',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const { admin, editor: member, reviewer } = fixture.accounts;
    const space = fixture.workbench;
    // 乙（编辑者）推送一条分支并为它建变更请求，丙（审核者）稍后在上面发表评论
    const memberSide = await accountContext(browser, baseURL, member);
    await enterWorkbench(memberSide.page);
    const { taskId } = await pushedElsewhere(memberSide.page, fixture, member.id, '报价调整', insertCategory('报价'));
    const prId = randomUUID();
    await act(memberSide.page, space, {
      type: 'pr',
      id: prId,
      taskId,
      title: '报价调整',
      description: '',
      target: 'shared'
    });
    const reviewerSide = await accountContext(browser, baseURL, reviewer);
    await enterWorkbench(reviewerSide.page);
    // 甲（管理员）开着两个审计页
    await login(page, admin);
    await openAudit(page);
    const branchesPage = await secondTab(page, auditPath({ category: 'branches', actor: null }));
    await expect(auditTab(branchesPage, 'branches')).toHaveAttribute('aria-current', 'page', { timeout: 30_000 });
    await expect(branchesPage.getByTestId('audit-load-more').or(branchesPage.getByTestId('audit-end'))).toBeVisible();
    const defaultBefore = await auditEventIds(page);
    const branchesBefore = await auditEventIds(branchesPage);
    // 乙改名、丙评论
    await act(memberSide.page, space, { type: 'rename_task', taskId, name: '三季度报价', expectedRevision: 0 });
    await act(reviewerSide.page, space, {
      type: 'thread',
      id: randomUUID(),
      prId,
      candidateId: null,
      recordId: null,
      field: null,
      body: '请再核对一下报价',
      required: false,
      mentions: []
    });
    // 默认视图：顶部是评论与改名，各一次，此前的条目原样接在后面
    await expect(auditEntries(page).first()).toHaveAttribute('data-action', 'thread', { timeout: 20_000 });
    await expect(auditEntries(page).nth(1)).toHaveAttribute('data-action', 'rename_task');
    const defaultAfter = await auditEventIds(page);
    expect(new Set(defaultAfter).size).toBe(defaultAfter.length);
    expect(defaultAfter.slice(2, 2 + defaultBefore.length)).toEqual(defaultBefore.slice(0, defaultAfter.length - 2));
    await expect(entryOf(page, 'rename_task')).toHaveCount(1);
    await expect(entryOf(page, 'thread')).toHaveCount(1);
    // 「分支」：只多了改名这一条，没有评论
    await expect(auditEntries(branchesPage).first()).toHaveAttribute('data-action', 'rename_task', { timeout: 20_000 });
    const branchesAfter = await auditEventIds(branchesPage);
    expect(branchesAfter.slice(1)).toEqual(branchesBefore.slice(0, branchesAfter.length - 1));
    await expect(entryOf(branchesPage, 'thread')).toHaveCount(0);
    for (const entry of await auditEntries(branchesPage).all())
      await expect(entry).toHaveAttribute('data-category', 'branches');
    await branchesPage.close();
    await memberSide.context.close();
    await reviewerSide.context.close();
  }
);

test(
  '停用词走查（AC#10）：审计页上初始化、邀请、角色调整、分支与合并的条目，中文与英文都没有停用说法',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const { admin, editor: member } = fixture.accounts;
    await login(page, admin);
    await enterWorkbench(page);
    await mergedElsewhere(page, fixture, admin.id, '走查的分支', insertCategory('走查'));
    await act(page, fixture.workbench, {
      type: 'member',
      userId: member.id,
      permissions: [...rolePresets.reviewer],
      active: true,
      expectedGeneration: await generationOf(page, fixture, member.id)
    });
    await openAudit(page);
    await expect(entryOf(page, 'merge_branch')).toBeVisible();
    await expectNoRetiredTerms(page, uiLanguage());
    const details = entryOf(page, 'merge_branch').getByTestId('audit-entry-details');
    await details.locator('summary').click();
    await expect(details.locator('dl')).toBeVisible();
    await expectNoRetiredTerms(page, uiLanguage());
  }
);

test(
  '键盘与未翻译文字（AC#10）：审计页整页（含展开的技术详情与合并追溯、筛选后的列表）没有未翻译的文字；只用键盘在筛选下拉里（空格展开、方向键移动、回车选定）换类别与操作者、再换回全部，换了之后焦点仍在同一个下拉上，加载更早、展开技术详情与合并追溯也只用键盘',
  bilingual,
  async ({ page }) => {
    test.slow();
    const fixture = await roleFixture(page.request, 0, 'none');
    const { admin, editor: member } = fixture.accounts;
    await login(page, admin);
    await enterWorkbench(page);
    // 先登记 50 条分支，使审计超过一页（加载更早有东西可读）；之后的合并、改名、角色调整与邀请都在第一页
    await manyBranches(page, fixture, 50);
    await mergedElsewhere(page, fixture, admin.id, '走查的分支', insertCategory('走查'));
    const { taskId } = await pushedElsewhere(page, fixture, admin.id, '键盘用分支', insertCategory('键盘'));
    await act(page, fixture.workbench, {
      type: 'rename_task',
      taskId,
      name: '键盘用分支（改名）',
      expectedRevision: 0
    });
    await act(page, fixture.workbench, {
      type: 'member',
      userId: member.id,
      permissions: [...rolePresets.reviewer],
      active: true,
      expectedGeneration: await generationOf(page, fixture, member.id)
    });
    const invite = await issueInvitation(page, fixture.workbench, 'audit-keys@example.test', { role: 'viewer' });
    await act(page, fixture.workbench, { type: 'revoke_invite', id: invite.id, expectedVersion: 1 });
    await openAudit(page);
    await expect(auditEntries(page)).toHaveCount(50);
    await expectNoUntranslatedText(page, uiLanguage());
    // 只用键盘：加载更早
    await page.getByTestId('audit-load-more').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('audit-end')).toHaveText(t('没有更早的事件'), { timeout: 15_000 });
    // 只用键盘展开每一条的技术详情与合并追溯
    for (const entry of await auditEntries(page).all()) {
      await entry.getByTestId('audit-entry-details').locator('summary').focus();
      await page.keyboard.press('Enter');
      await expect(entry.getByTestId('audit-entry-details').locator('dl')).toBeVisible();
    }
    const traced = entryOf(page, 'merge_branch').getByTestId('audit-entry-trace');
    await traced.locator('summary').focus();
    await page.keyboard.press('Enter');
    for (const part of ['merger', 'version', 'branch-versions'])
      await expect(traceRow(entryOf(page, 'merge_branch'), part), part).toHaveAttribute('data-state', 'loaded', {
        timeout: 20_000
      });
    await expectNoUntranslatedText(page, uiLanguage());
    // 只用键盘换筛选：类别在左侧栏的快捷切换（聚焦「分支」按 Enter 写进地址，重绘后焦点由挂载方接回当前项），操作者下拉走到管理员，再回到「全部」
    const { actor } = auditFilters(page);
    await auditTab(page, 'branches').focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/[?&]category=branches/);
    await expect(page.locator('[data-testid="audit-entry"]:not([data-category="branches"])')).toHaveCount(0, {
      timeout: 15_000
    });
    await expect(entryOf(page, 'rename_task')).toHaveCount(1);
    await selectTrigger(actor).focus();
    await chooseByKeys(page, actor, 'actor', admin.id);
    await expect(auditEntries(page).first()).toBeVisible();
    for (const entry of await auditEntries(page).all()) {
      await expect(entry).toHaveAttribute('data-category', 'branches');
      await expect(entry.getByTestId('audit-entry-actor')).toHaveText(admin.email);
    }
    await expectNoUntranslatedText(page, uiLanguage());
    await chooseByKeys(page, actor, 'actor', '');
    await auditTab(page, '').focus();
    await page.keyboard.press('Enter');
    await expect(entryOf(page, 'bootstrap')).toHaveCount(1, { timeout: 15_000 });
    await expectNoUntranslatedText(page, uiLanguage());
  }
);

/** 某名审核者在一条变更请求上的审核修订号（他自己的结论与撤销他的阻塞意见都算），下一次结论要带它。 */
async function reviewRevisionOf(page: Page, fixture: RoleFixture, prId: string, reviewerId: string) {
  const reviews = await rows<{
    reviewer_id: string;
    decision: string;
    dismissed_reviewer_id: string | null;
    revision: number;
  }>(
    page,
    fixture,
    `admin_reviews?${scope(fixture.workbench)}&pr_id=eq.${prId}&select=reviewer_id,decision,dismissed_reviewer_id,revision`
  );
  return reviews
    .filter(review =>
      review.decision === 'dismiss' ? review.dismissed_reviewer_id === reviewerId : review.reviewer_id === reviewerId
    )
    .reduce((revision, review) => Math.max(revision, review.revision), 0);
}

test(
  '成员与邀请（AC#2 步骤三）：邀请的创建、撤销与拒绝写明受邀人的脱敏邮箱与角色，接受写明以什么角色加入，退出与移出写明是谁离开（移出另写明操作者）；只读成员与管理员看到的一样，完整邮箱不出现；逐个类别筛选，每条都归在所选类别下，没有只显示内部动作名的条目',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request, 2);
    const { admin, editor: member, merger, viewer } = fixture.accounts;
    const [declining, revoked] = fixture.extra;
    const space = fixture.workbench;
    await login(page, admin);
    await enterWorkbench(page);
    // 管理员邀请一人为审核者后撤销；邀请另一人为只读成员，由他本人拒绝
    const revokedInvite = await issueInvitation(page, space, revoked.email, { role: 'reviewer' });
    await act(page, space, { type: 'revoke_invite', id: revokedInvite.id, expectedVersion: 1 });
    const declinedInvite = await issueInvitation(page, space, declining.email, { role: 'viewer' });
    const guest = await accountContext(browser, baseURL, declining);
    await act(guest.page, space, { type: 'decline_invite', id: declinedInvite.id, tokenHash: declinedInvite.token });
    await guest.context.close();
    // 编辑者自己退出，管理员把合并者移出
    const memberSide = await accountContext(browser, baseURL, member);
    await enterWorkbench(memberSide.page);
    await act(memberSide.page, space, { type: 'leave' });
    await memberSide.context.close();
    await act(page, space, {
      type: 'member',
      userId: merger.id,
      permissions: [],
      active: false,
      expectedGeneration: await generationOf(page, fixture, merger.id)
    });
    await openAudit(page);
    const viewerSide = await accountContext(browser, baseURL, viewer);
    await openAudit(viewerSide.page);
    expect(await auditEventIds(viewerSide.page)).toEqual(await auditEventIds(page));
    for (const side of [page, viewerSide.page]) {
      // 邀请的创建（新的在上）：受邀人的脱敏邮箱与角色
      await expect(entryOf(side, 'invite')).toContainText([
        t('邀请了 {v0}，角色为 {v1}', { v0: maskedEmail(declining.email), v1: t('只读成员') }),
        t('邀请了 {v0}，角色为 {v1}', { v0: maskedEmail(revoked.email), v1: t('审核者') })
      ]);
      await expect(entryOf(side, 'revoke_invite')).toContainText(
        t('撤销了对 {v0} 的邀请，角色为 {v1}', { v0: maskedEmail(revoked.email), v1: t('审核者') })
      );
      // 拒绝的人从来不是成员：操作者处是受邀人写入时的脱敏邮箱
      const declined = entryOf(side, 'decline_invite');
      await expect(declined.getByTestId('audit-entry-actor')).toHaveAttribute('data-state', 'invitee');
      await expect(declined.getByTestId('audit-entry-actor')).toHaveText(maskedEmail(declining.email));
      await expect(declined).toContainText(t('拒绝了邀请，角色为 {v0}', { v0: t('只读成员') }));
      // 接受：夹具里只读成员接受了邀请，写明以什么角色加入
      await expect(
        entryOf(side, 'accept_invite').filter({
          has: side.getByTestId('audit-entry-actor').getByText(viewer.email, { exact: true })
        })
      ).toContainText(t('接受邀请，以 {v0} 加入了工作台', { v0: t('只读成员') }));
      // 退出：操作者就是离开的人（已离开，显示脱敏邮箱）
      const left = entryOf(side, 'leave');
      await expect(left.getByTestId('audit-entry-actor')).toHaveAttribute('data-state', 'departed');
      await expect(left.getByTestId('audit-entry-actor')).toHaveText(maskedEmail(member.email));
      await expect(left).toContainText(t('退出了工作台'));
      // 移出：操作者是管理员，句子里是被移出者写入时的脱敏邮箱
      const removed = entryOf(side, 'member').first();
      await expect(removed.getByTestId('audit-entry-actor')).toHaveText(admin.email);
      await expect(removed).toContainText(t('把 {v0} 移出了工作台', { v0: maskedEmail(merger.email) }));
      const text = await side.getByTestId('audit-page').innerText();
      for (const email of [declining.email, revoked.email, member.email, merger.email])
        expect(text).not.toContain(email.toLowerCase());
    }
    await viewerSide.context.close();
    // 逐个类别筛选（左侧栏的快捷切换）：每条都归在所选类别下、都已登记（没有只显示内部动作名的条目）
    for (const key of auditCategories) {
      await auditTab(page, key).click();
      await expect(page).toHaveURL(new RegExp(`[?&]category=${key}`));
      await expect(page.getByTestId('audit-load-more').or(page.getByTestId('audit-end'))).toBeVisible({
        timeout: 15_000
      });
      // 换了条件之后旧列表会先留一会儿：按「没有别的类别的条目」等到新结果
      await expect(page.locator(`[data-testid="audit-entry"]:not([data-category="${key}"])`)).toHaveCount(0, {
        timeout: 15_000
      });
      await expect(page.locator('[data-testid="audit-entry"][data-registered="false"]')).toHaveCount(0);
      if (key === 'workbench' || key === 'members') await expect(auditEntries(page)).not.toHaveCount(0);
    }
    await expectNoRetiredTerms(page, uiLanguage());
  }
);

/** 一条分支此刻的状态修订号（改名、归档、恢复与删除要带它）。 */
async function branchRevisionOf(page: Page, fixture: RoleFixture, taskId: string) {
  const [row] = await rows<{ state_revision: number }>(
    page,
    fixture,
    `admin_tasks?${scope(fixture.workbench)}&id=eq.${taskId}&select=state_revision`
  );
  expect(row, `分支 ${taskId}`).toBeDefined();
  return row!.state_revision;
}

test(
  '主干保护、分支状态与审核（AC#2）：主干保护由需要审核改为多级审批写明改前与改后的档；分支的归档、恢复与删除写明分支名；送审、退回修改（写明理由）、撤销阻塞意见（写明审核者与理由）与批准写明变更请求；逐个类别筛选，这些条目都归在所选类别下、都是可读的句子而不是内部动作名',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const { admin, editor: author, reviewer } = fixture.accounts;
    const space = fixture.workbench;
    await login(page, admin);
    await enterWorkbench(page);
    const authorSide = await accountContext(browser, baseURL, author);
    await enterWorkbench(authorSide.page);
    // 作者推送一条分支，归档、恢复后删除（ADMIN-US-253 的三条状态命令，只有所有者能发）
    const shelved = '审计用的旧分支';
    const { taskId } = await pushedElsewhere(authorSide.page, fixture, author.id, shelved, insertCategory('旧分支'));
    for (const type of ['archive_task', 'restore_task', 'delete_task'] as const)
      await act(authorSide.page, space, {
        type,
        taskId,
        expectedRevision: await branchRevisionOf(authorSide.page, fixture, taskId)
      });
    // 作者推送另一条分支并送审；审核者退回修改，管理员撤销这条阻塞意见，审核者随后批准
    const title = '审计用的送审';
    const submitted = await pushedElsewhere(authorSide.page, fixture, author.id, title, insertCategory('送审'));
    const prId = randomUUID();
    const receipt = await act(authorSide.page, space, {
      type: 'submit',
      id: prId,
      taskId: submitted.taskId,
      title,
      description: '',
      expectedSource: submitted.source
    });
    await authorSide.context.close();
    const reviewerSide = await accountContext(browser, baseURL, reviewer);
    await enterWorkbench(reviewerSide.page);
    const verdict = async (decision: 'approve' | 'request_changes', reason: string) =>
      act(reviewerSide.page, space, {
        type: 'review',
        prId,
        candidateId: String(receipt['candidateId']),
        expectedSource: submitted.source,
        decision,
        reason,
        expectedRevision: await reviewRevisionOf(page, fixture, prId, reviewer.id)
      });
    await verdict('request_changes', '数量要再核对');
    await act(page, space, {
      type: 'dismiss',
      prId,
      reviewerId: reviewer.id,
      reason: '已与作者核对数量',
      expectedRevision: await reviewRevisionOf(page, fixture, prId, reviewer.id)
    });
    await verdict('approve', '');
    await reviewerSide.context.close();
    // 管理员把主干保护由需要审核（夹具的初始档）改为多级审批
    const { policy } = await state(page, fixture, space);
    await act(page, space, {
      type: 'policy',
      stages: [
        { id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] },
        { id: 'second', name: '复核', minimum: 1, reviewers: [], after: ['review'] }
      ],
      expectedVersion: policy.version
    });

    await openAudit(page);
    // 主干保护变更：工作台类别，写明改前与改后的档
    const protection = entryOf(page, 'policy');
    await expect(protection).toHaveCount(1);
    await expect(protection).toHaveAttribute('data-category', 'workbench');
    const change = `${t('需要审核')} → ${t('多级审批')}`;
    await expect(protection.getByTestId('audit-entry-change')).toHaveText(change);
    await expect(protection).toContainText(t('{v0}：{v1}', { v0: t('修改了主干保护'), v1: change }));
    await expect(protection.getByTestId('audit-entry-actor')).toHaveText(admin.email);
    // 分支的归档、恢复与删除：分支类别，写明分支名，操作者是所有者
    const expected = {
      archive_task: { category: 'branches', text: t('归档了分支 {v0}', { v0: shelved }), actor: author.email },
      restore_task: { category: 'branches', text: t('恢复了分支 {v0}', { v0: shelved }), actor: author.email },
      delete_task: { category: 'branches', text: t('删除了分支 {v0}', { v0: shelved }), actor: author.email },
      // 送审与撤销阻塞意见：变更请求与审核类别
      submit: { category: 'requests', text: t('送审了变更请求 {v0}', { v0: title }), actor: author.email },
      dismiss: {
        category: 'requests',
        text: t('撤销了 {v1} 在变更请求 {v0} 上的阻塞意见，理由：{v2}', {
          v0: title,
          v1: reviewer.email,
          v2: '已与作者核对数量'
        }),
        actor: admin.email
      }
    } as const;
    for (const [action, entry] of Object.entries(expected)) {
      const shown = entryOf(page, action);
      await expect(shown, action).toHaveCount(1);
      await expect(shown, action).toHaveAttribute('data-registered', 'true');
      await expect(shown, action).toHaveAttribute('data-category', entry.category);
      await expect(shown, action).toContainText(entry.text);
      await expect(shown.getByTestId('audit-entry-actor'), action).toHaveText(entry.actor);
    }
    // 审核结论（新的在上）：先批准，再是退回修改（写明理由），都由审核者给出
    const reviews = entryOf(page, 'review');
    await expect(reviews).toHaveCount(2);
    await expect(reviews).toContainText([
      t('批准了变更请求 {v0}', { v0: title }),
      t('把变更请求 {v0} 退回修改，理由：{v1}', { v0: title, v1: '数量要再核对' })
    ]);
    for (const review of await reviews.all()) {
      await expect(review).toHaveAttribute('data-category', 'requests');
      await expect(review.getByTestId('audit-entry-actor')).toHaveText(reviewer.email);
    }
    // 没有一条只显示内部动作名（未登记的事件才把动作名放在 code 里）
    for (const action of [...Object.keys(expected), 'policy', 'review'])
      await expect(entryOf(page, action).locator('code'), action).toHaveCount(0);
    await expect(page.locator('[data-testid="audit-entry"][data-registered="false"]')).toHaveCount(0);
    // 逐个类别筛选（左侧栏的快捷切换）：这些条目都在所选类别下出现，列表里没有别的类别的条目
    const within = {
      workbench: ['policy', 'bootstrap'],
      branches: ['archive_task', 'restore_task', 'delete_task'],
      requests: ['submit', 'review', 'dismiss']
    } as const;
    for (const [key, actions] of Object.entries(within)) {
      await auditTab(page, key).click();
      await expect(page).toHaveURL(new RegExp(`[?&]category=${key}`));
      await expect(page.locator(`[data-testid="audit-entry"]:not([data-category="${key}"])`)).toHaveCount(0, {
        timeout: 15_000
      });
      for (const action of actions) await expect(entryOf(page, action).first(), `${key} ${action}`).toBeVisible();
    }
    await expect(entryOf(page, 'review')).toHaveCount(2);
    await expect(entryOf(page, 'dismiss')).toContainText(expected.dismiss.text);
    await expectNoRetiredTerms(page, uiLanguage());
  }
);

test(
  '合并追溯（AC#5）：一条变更请求经冲突选择、一次退回修改被撤销、两人批准后合并；审计里「合并到主干」的条目带收起的合并追溯，展开后列出变更请求、合并预览、逐项的冲突选择（记录显示名，不写取值）、批准人、被撤销的阻塞意见及理由、主干保护修订与档、合并人，主干版本写作「合并：〈标题〉」只标合并人并可跳到历史页的那个版本，来源分支上的版本标作者；没有直接推送的写法',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { admin, editor: author, merger, reviewer } = fixture.accounts;
    await login(page, admin);
    await enterWorkbench(page);
    const authorSide = await accountContext(browser, baseURL, author);
    const mergerSide = await accountContext(browser, baseURL, merger);
    const reviewerSide = await accountContext(browser, baseURL, reviewer);
    // 冲突基线：作者的变更请求停在待审核，与主干在「状态」上有一处冲突
    const baseline = await prepareConflict(
      {
        editor: { page: authorSide.page, id: author.id },
        merger: { page: mergerSide.page, id: merger.id },
        reviewer: { page: reviewerSide.page, id: reviewer.id }
      },
      fixture,
      space,
      randomUUID()
    );
    const prId = baseline.pr.id;
    const pr = (await state(page, fixture, space)).prs.find(item => item.id === prId)!;
    // 合并者按分支的取值处理冲突，生成合并预览
    const candidate = await act(mergerSide.page, space, {
      type: 'candidate',
      prId,
      expectedRevision: pr.revision,
      resolutions: [{ key: `${baseline.recordId}/status`, choice: 'source' }]
    });
    const candidateId = String(candidate['candidateId']);
    const verdict = (decision: 'approve' | 'request_changes', reason: string, expectedRevision: number) => ({
      type: 'review',
      prId,
      candidateId,
      expectedSource: baseline.pr.source,
      decision,
      reason,
      expectedRevision
    });
    // 审核者先批准、随后退回修改，管理员撤销这条阻塞意见并写明理由（审核者没有再批准，他那条批准不算）；之后管理员与合并者各自批准
    await act(reviewerSide.page, space, verdict('approve', '', 0));
    await act(
      reviewerSide.page,
      space,
      verdict('request_changes', '价格要再核对', await reviewRevisionOf(page, fixture, prId, reviewer.id))
    );
    await act(page, space, {
      type: 'dismiss',
      prId,
      reviewerId: reviewer.id,
      reason: '已与作者核对',
      expectedRevision: await reviewRevisionOf(page, fixture, prId, reviewer.id)
    });
    await act(page, space, verdict('approve', '', await reviewRevisionOf(page, fixture, prId, admin.id)));
    await act(mergerSide.page, space, verdict('approve', '', await reviewRevisionOf(page, fixture, prId, merger.id)));
    const before = await state(page, fixture, space);
    await act(mergerSide.page, space, {
      type: 'merge',
      prId,
      candidateId,
      expectedSource: baseline.pr.source,
      expectedTarget: before.head
    });
    const after = await state(page, fixture, space);
    for (const side of [authorSide, mergerSide, reviewerSide]) await side.context.close();

    await openAudit(page);
    const merged = entryOf(page, 'merge').filter({ hasText: baseline.pr.title });
    await expect(merged).toHaveCount(1);
    await expect(merged).toContainText(t('把变更请求 {v0} 合并到主干', { v0: baseline.pr.title }));
    // 默认收起、什么都不读；别的条目没有合并追溯
    const trace = traceOf(merged);
    await expect(trace).not.toHaveAttribute('open', '');
    await expect(trace.locator('dl')).toHaveCount(0);
    await expect(entryOf(page, 'review').first().getByTestId('audit-entry-trace')).toHaveCount(0);
    await expect(entryOf(page, 'dismiss').getByTestId('audit-entry-trace')).toHaveCount(0);
    // 只用键盘展开
    await trace.locator('summary').focus();
    await page.keyboard.press('Enter');
    const live = { timeout: 20_000 };
    for (const part of [
      'request',
      'preview',
      'resolutions',
      'approvers',
      'dismissed',
      'policy',
      'merger',
      'version',
      'branch-versions'
    ])
      await expect(traceRow(merged, part), part).toHaveAttribute('data-state', 'loaded', live);
    // 卡片页头（照 GitHub 详情页头）：「合并：〈标题〉」加紫色的「已合并」胶囊，一句话写明谁把哪条分支合并进了主干
    const head = traceOf(merged).getByTestId('audit-trace-head');
    await expect(head.getByRole('heading')).toHaveText(t('合并：{v0}', { v0: baseline.pr.title }));
    await expect(head.getByTestId('audit-trace-merged')).toHaveText(t('已合并'));
    await expect(head).toContainText(merger.email);
    await expect(head.getByTestId('audit-trace-branch')).toBeVisible();
    // 变更请求：标题链到变更请求页
    const request = traceRow(merged, 'request').getByRole('link');
    await expect(request).toHaveText(baseline.pr.title);
    await expect(request).toHaveAttribute('href', `/pull/${prId}`);
    // 卡片底部两个链接：打开变更请求、在历史里查看这个主干版本
    await expect(traceOf(merged).getByTestId('audit-trace-open-request')).toHaveAttribute('href', `/pull/${prId}`);
    await expect(traceOf(merged).getByTestId('audit-trace-open-version')).toHaveAttribute(
      'href',
      new RegExp(`version=${after.head}$`)
    );
    // 合并预览：由合并者生成
    await expect(traceRow(merged, 'preview')).toContainText(merger.email);
    // 冲突选择：记录用显示名，写明用了分支的取值，不写取值本身
    const resolutions = traceRow(merged, 'resolutions');
    await expect(resolutions.locator('li')).toHaveCount(1);
    await expect(resolutions).toContainText(String(baseline.values.merger.fields['name']));
    await expect(resolutions).toContainText(t('用分支的'));
    for (const value of [baseline.values.editor.fields['status'], baseline.values.merger.fields['status']])
      await expect(resolutions).not.toContainText(String(value));
    // 批准人：合并时计入的管理员与合并者；先批准后退回修改（阻塞意见被撤销）的审核者不算，作者不能批准
    const approvers = traceRow(merged, 'approvers');
    await expect(approvers).toContainText(admin.email);
    await expect(approvers).toContainText(merger.email);
    await expect(approvers).not.toContainText(reviewer.email);
    await expect(approvers).not.toContainText(author.email);
    // 被撤销的阻塞意见：谁撤销了谁的、理由
    await expect(traceRow(merged, 'dismissed')).toContainText(
      t('{v0} 撤销了 {v1} 的阻塞意见，理由：{v2}', { v0: admin.email, v1: reviewer.email, v2: '已与作者核对' })
    );
    // 主干保护：合并时的修订号与档
    await expect(traceRow(merged, 'policy')).toHaveText(
      t('修订 {v0}，{v1}', { v0: after.policy.version, v1: t('需要审核') })
    );
    await expect(traceRow(merged, 'merger')).toHaveText(merger.email);
    // 主干版本：「合并：〈标题〉」只标合并人；来源分支上的版本标作者，两者分开
    const version = traceRow(merged, 'version');
    await expect(version).toContainText(t('合并：{v0}', { v0: baseline.pr.title }));
    await expect(version).toContainText(`${t('合并人')} ${merger.email}`);
    await expect(version).not.toContainText(t('作者'));
    await expect(version).not.toContainText(author.email);
    const branchVersions = traceRow(merged, 'branch-versions');
    await expect(branchVersions).toContainText(`${baseline.pr.title} · ${t('作者')} ${author.email}`);
    await expect(branchVersions).not.toContainText(t('合并人'));
    // 没有直接推送的条目与写法
    expect(await page.getByTestId('audit-page').innerText()).not.toMatch(/直接推送|direct push/i);
    await expectNoRetiredTerms(page, uiLanguage());
    // 跳到历史里的那个主干版本（历史并进了「我的修改」的历史页签）：选中并定位到那一行，右边是它的详情
    await version.getByRole('link').click();
    await expect(page).toHaveURL(new RegExp(`/my-changes/history\\?version=${after.head}$`));
    // 这个版本此设备可能还没拉取（在待拉取一组里）：两种行都算
    const row = page.locator(
      `[data-testid="history-row"][data-version-id="${after.head}"], [data-testid="my-changes-incoming-row"][data-version-id="${after.head}"]`
    );
    await expect(row).toHaveAttribute('data-located', 'true', live);
    await expect(page.getByTestId('history-detail')).toHaveAttribute('data-version-id', after.head, live);
  }
);

test(
  '评论正文与脱敏邮箱（AC#9）：编辑者发表一条评论、另发表一条后删除，订阅变更请求并把一条通知标为已读；管理员邀请 jane 后撤销——只读成员与管理员看到评论类条目写明谁在哪条变更请求里发表或删除了评论，条目、技术详情与读取函数、投影、热表三处都没有正文；订阅与标记通知已读没有条目；邀请条目对两人都显示 j***@example.test，读取结果里没有完整邮箱与令牌；管理员在「邀请记录」页看得到完整邮箱',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const { admin, editor: member, reviewer, viewer } = fixture.accounts;
    const space = fixture.workbench;
    const memberSide = await accountContext(browser, baseURL, member);
    await enterWorkbench(memberSide.page);
    const title = '审计里的讨论';
    const { taskId } = await pushedElsewhere(memberSide.page, fixture, member.id, title, insertCategory('讨论'));
    const prId = randomUUID();
    await act(memberSide.page, space, { type: 'pr', id: prId, taskId, title, description: '', target: 'shared' });
    // 编辑者发表一条评论，另回复一条后删除
    const kept = `保留的评论-${randomUUID().slice(0, 8)}`;
    const removed = `删掉的评论-${randomUUID().slice(0, 8)}`;
    const threadId = randomUUID();
    await act(memberSide.page, space, {
      type: 'thread',
      id: threadId,
      prId,
      candidateId: null,
      recordId: null,
      field: null,
      body: kept,
      required: false,
      mentions: []
    });
    const reply = await act(memberSide.page, space, { type: 'reply', threadId, body: removed, mentions: [] });
    await act(memberSide.page, space, {
      type: 'edit_comment',
      threadId,
      commentId: reply['commentId'],
      body: '',
      deleted: true,
      expectedRevision: 0
    });
    // 审核者在同一条讨论里提及编辑者；编辑者把这条通知标为已读，并订阅这条变更请求
    const mentioned = `提及的评论-${randomUUID().slice(0, 8)}`;
    const reviewerSide = await accountContext(browser, baseURL, reviewer);
    await enterWorkbench(reviewerSide.page);
    await act(reviewerSide.page, space, { type: 'reply', threadId, body: mentioned, mentions: [member.id] });
    await reviewerSide.context.close();
    const [notice] = await rows<{ id: string }>(
      memberSide.page,
      fixture,
      `admin_notifications?${scope(space)}&kind=eq.mentioned&thread_id=eq.${threadId}&select=id`
    );
    expect(notice, '被提及的通知').toBeDefined();
    await act(memberSide.page, space, { type: 'read_notice', id: notice!.id });
    await act(memberSide.page, space, { type: 'subscribe', prId, subscribed: true });
    await memberSide.context.close();
    // 管理员邀请 jane 为只读成员后撤销
    await login(page, admin);
    await enterWorkbench(page);
    const jane = `jane-${randomUUID().slice(0, 8)}@example.test`;
    const invitation = await issueInvitation(page, space, jane, { role: 'viewer' });
    await act(page, space, { type: 'revoke_invite', id: invitation.id, expectedVersion: 1 });
    const secrets = [kept, removed, mentioned, jane, invitation.token];

    await openAudit(page);
    const viewerSide = await accountContext(browser, baseURL, viewer);
    await openAudit(viewerSide.page);
    for (const side of [page, viewerSide.page]) {
      // 评论类条目：谁在哪条变更请求里发表了评论、回复、删除了评论
      const thread = entryOf(side, 'thread');
      await expect(thread).toHaveCount(1);
      await expect(thread.getByTestId('audit-entry-actor')).toHaveText(member.email);
      await expect(thread).toContainText(t('在变更请求 {v0} 里发表了评论', { v0: title }));
      const replies = entryOf(side, 'reply');
      await expect(replies).toHaveCount(2);
      await expect(replies.filter({ hasText: t('在变更请求 {v0} 里回复了一条讨论', { v0: title }) })).toHaveCount(2);
      const deleted = entryOf(side, 'edit_comment');
      await expect(deleted.getByTestId('audit-entry-actor')).toHaveText(member.email);
      await expect(deleted).toContainText(t('在变更请求 {v0} 里删除了一条评论', { v0: title }));
      // 订阅与标记通知已读没有条目
      await expect(entryOf(side, 'subscribe')).toHaveCount(0);
      await expect(entryOf(side, 'read_notice')).toHaveCount(0);
      // 邀请与撤销：对两人都只显示脱敏邮箱
      await expect(entryOf(side, 'invite').first()).toContainText(
        t('邀请了 {v0}，角色为 {v1}', { v0: 'j***@example.test', v1: t('只读成员') })
      );
      await expect(entryOf(side, 'revoke_invite')).toContainText(
        t('撤销了对 {v0} 的邀请，角色为 {v1}', { v0: 'j***@example.test', v1: t('只读成员') })
      );
      // 展开全部技术详情：条目与技术详情里都没有正文、完整邮箱与令牌
      for (const entry of await auditEntries(side).all())
        await entry.getByTestId('audit-entry-details').locator('summary').click();
      await expect(entryOf(side, 'thread').getByTestId('audit-entry-details').locator('dl')).toBeVisible();
      const text = await side.getByTestId('audit-page').innerText();
      for (const secret of secrets) expect(text).not.toContain(secret);
    }
    // 只读成员以有效会话绕过界面：读取函数、投影与热表三处都没有正文、完整邮箱与令牌，也没有订阅与标记通知已读
    const page1 = await rpc(viewerSide.page, fixture, 'admin_audit_page', {
      p_team_id: space.teamId,
      p_app_id: space.appId,
      p_before: null,
      p_limit: 100
    });
    const projection = await auditRows(viewerSide.page, fixture, space);
    const hot = await rest(viewerSide.page, fixture, `admin_audit?${scope(space)}&select=action,details&order=seq`);
    for (const [name, read] of [
      ['admin_audit_page', page1],
      ['admin_audit_events', projection],
      ['admin_audit', hot]
    ] as const) {
      expect(read.status, name).toBe(200);
      const raw = JSON.stringify(read.body);
      for (const secret of secrets) expect(raw, name).not.toContain(secret);
      expect(raw, name).toContain('j***@example.test');
      expect(raw, name).toContain(threadId);
      expect(raw, name).not.toMatch(/"action":\s*"(subscribe|read_notice)"/);
    }
    await viewerSide.context.close();
    // 管理员在「邀请记录」页看得到完整邮箱
    await openView(page, '邀请记录');
    await expect(page.locator(`tr[data-invitation-id="${invitation.id}"]`)).toContainText(jane, { timeout: 20_000 });
  }
);

test(
  '升级前写入的条目（AC#1）：服务端身份插入的旧形状条目（没有称呼记录）显示为「已离开的成员」加短标识，不写裸标识、不标「已离开」徽标，技术详情另列操作者标识',
  { tag: [bilingual.tag, '@local-fixture'] },
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    const ghost = randomUUID();
    const old = legacyEvent(
      'task',
      ghost,
      { type: 'task', id: randomUUID(), name: '旧版分支', expectedHead: 'old' },
      0
    );
    await insertLegacyEvents(page.request, fixture.workbench, [old]);
    await login(page, fixture.accounts.admin);
    await openAudit(page);
    const entry = page.locator(`[data-testid="audit-entry"][data-event-id="${old.id}"]`);
    await expect(entry).toHaveAttribute('data-registered', 'true');
    const actor = entry.getByTestId('audit-entry-actor');
    await expect(actor).toHaveAttribute('data-state', 'departed-unknown');
    await expect(actor).toHaveText(t('已离开的成员 {v0}', { v0: shortIdOf(ghost) }));
    await expect(entry).toContainText(t('新建了分支 {v0}', { v0: '旧版分支' }));
    await expect(entry.getByText(t('已离开'), { exact: true })).toHaveCount(0);
    expect(await entry.innerText()).not.toContain(ghost);
    const details = entry.getByTestId('audit-entry-details');
    await details.locator('summary').click();
    await expect(details).toContainText(ghost);
    await expectNoRetiredTerms(page, uiLanguage());
  }
);

test(
  '升级前写下的订阅与标记通知已读（AC#4）：服务端身份插入的旧行在默认视图、按操作者筛选、读取函数（含点名要这两种动作）、投影与热表直读里都没有（插入成功由夹具回报的行数证明）',
  { tag: [bilingual.tag, '@local-fixture'] },
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    const { admin, viewer } = fixture.accounts;
    const space = fixture.workbench;
    const stale = [
      legacyEvent('subscribe', admin.id, { type: 'subscribe', prId: randomUUID(), subscribed: true }, 0),
      legacyEvent('read_notice', viewer.id, { type: 'read_notice', id: randomUUID() }, 1),
      legacyEvent('subscribe', admin.id, { type: 'subscribe', prId: randomUUID(), subscribed: false }, 2)
    ];
    // 夹具以服务端身份写进热表，回报写入的行数：行确实在热表里（登录成员直接读不到它们，不能靠读热表证明插入成功）
    expect(await insertLegacyEvents(page.request, space, stale)).toBe(stale.length);
    const ids = stale.map(item => item.id);
    await login(page, admin);
    await enterWorkbench(page);
    // 热表直读同口径：热表的行级策略 admin_audit_read 同样排除订阅与标记通知已读（迁移 202612100259，故事「步骤三的威胁分析」第 5 条），
    // 管理员以有效会话直接读热表也读不到这三行；热表里其余的行照常读得到（不是整张表都读不到）
    const hot = await rest(page, fixture, `admin_audit?${scope(space)}&id=in.(${ids.join(',')})&select=id,action`);
    expect(hot.status).toBe(200);
    expect(hot.body).toEqual([]);
    const others = await rest(page, fixture, `admin_audit?${scope(space)}&select=id,action&limit=1`);
    expect(others.status).toBe(200);
    expect((others.body as unknown[]).length).toBeGreaterThan(0);
    // 默认视图：没有这两类，其余条目与投影一致
    await openAudit(page);
    await expect(entryOf(page, 'subscribe')).toHaveCount(0);
    await expect(entryOf(page, 'read_notice')).toHaveCount(0);
    const shown = await auditEventIds(page);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.length).toBeLessThan(50);
    expect(shown).toEqual(await filteredAuditIds(page, fixture, space, {}));
    for (const id of ids) expect(shown).not.toContain(id);
    // 按操作者筛选：管理员写下的订阅同样不出现
    await chooseItem(selectTrigger(auditFilters(page).actor), admin.id);
    await expect(page).toHaveURL(new RegExp(`[?&]actor=${admin.id}`));
    const byActor = await filteredAuditIds(page, fixture, space, { actorId: admin.id });
    expect(byActor.length).toBeGreaterThan(0);
    await expect.poll(() => auditEventIds(page), { timeout: 15_000 }).toEqual(byActor);
    for (const id of ids) expect(byActor).not.toContain(id);
    // 读取函数：不带筛选、按操作者、点名要这两种动作，都读不到旧行；投影同样没有
    for (const extra of [{}, { p_actor_id: admin.id }, { p_actions: ['subscribe', 'read_notice'] }]) {
      const read = await rpc(page, fixture, 'admin_audit_page', {
        p_team_id: space.teamId,
        p_app_id: space.appId,
        p_before: null,
        p_limit: 100,
        ...extra
      });
      expect(read.status, JSON.stringify(extra)).toBe(200);
      const raw = JSON.stringify(read.body);
      for (const id of ids) expect(raw, JSON.stringify(extra)).not.toContain(id);
    }
    const projection = JSON.stringify((await auditRows(page, fixture, space)).body);
    for (const id of ids) expect(projection).not.toContain(id);
    await expectNoRetiredTerms(page, uiLanguage());
  }
);

test(
  '升级前写下、带评论正文的讨论事件（AC#9）：服务端身份插入旧形状的发起讨论、回复与编辑评论后按迁移清除存量正文；只读成员与管理员看到条目、技术详情里都没有正文，只读成员经读取函数、投影与热表读到的也没有',
  { tag: [bilingual.tag, '@local-fixture'] },
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const { admin, editor: member, viewer } = fixture.accounts;
    const space = fixture.workbench;
    const [first, second, third] = ['旧评论甲', '旧回复乙', '旧编辑丙'].map(
      label => `${label}-${randomUUID().slice(0, 8)}`
    );
    const prId = randomUUID();
    const threadId = randomUUID();
    const old = [
      legacyEvent(
        'thread',
        member.id,
        {
          type: 'thread',
          id: threadId,
          prId,
          candidateId: null,
          recordId: null,
          field: null,
          body: first,
          required: false,
          mentions: []
        },
        0
      ),
      legacyEvent('reply', member.id, { type: 'reply', threadId, body: second, mentions: [] }, 1),
      legacyEvent(
        'edit_comment',
        member.id,
        { type: 'edit_comment', threadId, commentId: randomUUID(), body: third, deleted: false, expectedRevision: 0 },
        2
      )
    ];
    await insertLegacyEvents(page.request, space, old);
    const secrets = [first!, second!, third!];
    await login(page, admin);
    await openAudit(page);
    const viewerSide = await accountContext(browser, baseURL, viewer);
    await openAudit(viewerSide.page);
    for (const side of [page, viewerSide.page]) {
      for (const event of old) {
        const entry = side.locator(`[data-testid="audit-entry"][data-event-id="${event.id}"]`);
        await expect(entry).toHaveAttribute('data-registered', 'true');
        await expect(entry).toHaveAttribute('data-category', 'discussion');
        await expect(entry.getByTestId('audit-entry-actor')).toHaveText(member.email);
        await entry.getByTestId('audit-entry-details').locator('summary').click();
        await expect(entry.getByTestId('audit-entry-details').locator('dl')).toBeVisible();
      }
      // 升级前写下的回复与编辑没有快照、详情里也没有变更请求标识之外的名称：只写做了什么
      await expect(side.locator(`[data-event-id="${old[1]!.id}"]`)).toContainText(t('回复了一条讨论'));
      await expect(side.locator(`[data-event-id="${old[2]!.id}"]`)).toContainText(t('编辑了一条评论'));
      const text = await side.getByTestId('audit-page').innerText();
      for (const secret of secrets) expect(text).not.toContain(secret);
    }
    // 只读成员以有效会话绕过界面：读取函数、投影与热表三处都读不到正文，旧事件本身还在
    const page1 = await rpc(viewerSide.page, fixture, 'admin_audit_page', {
      p_team_id: space.teamId,
      p_app_id: space.appId,
      p_before: null,
      p_limit: 100
    });
    const projection = await auditRows(viewerSide.page, fixture, space);
    const hot = await rest(viewerSide.page, fixture, `admin_audit?${scope(space)}&select=id,action,details&order=seq`);
    for (const [name, read] of [
      ['admin_audit_page', page1],
      ['admin_audit_events', projection],
      ['admin_audit', hot]
    ] as const) {
      expect(read.status, name).toBe(200);
      const raw = JSON.stringify(read.body);
      for (const secret of secrets) expect(raw, name).not.toContain(secret);
      for (const event of old) expect(raw, name).toContain(event.id);
    }
    await viewerSide.context.close();
  }
);

/** 打开审计页的某个类别，等第一页读到。 */
async function openAuditCategory(page: Page, category: string) {
  await page.goto(auditPath({ category }));
  await expect(page.getByTestId('audit-page')).toBeVisible();
  await expect(page.getByTestId('audit-load-more').or(page.getByTestId('audit-end'))).toBeVisible();
}

test(
  '移交、设置配额与接替（AC#2 收尾）：移交的发起、拒绝、接收与撤回各一条可读句子，写明分支、原所有者与接收方；部署方设置配额写明版本数与存储配额的改前与改后，执行者是部署方；接替写明变更请求改指到更新后的分支，并逐处列出覆盖了主干的更新所在的记录（显示名）与字段（标签）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(300_000);
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { admin, editor: owner, merger } = fixture.accounts;
    const suffix = randomUUID().slice(0, 6);
    const ownerSide = await accountContext(browser, baseURL, owner);
    const mergerSide = await accountContext(browser, baseURL, merger);
    await login(page, admin);

    // 部署方设置两次配额：先给两项都设覆盖值，再把版本数改回部署默认值
    const storage = 2 * 1024 ** 3;
    await setQuota(page.request, space, { versions: 50_000, storage });
    await setQuota(page.request, space, { versions: null, storage });

    // 移交：所有者发起、接收方拒绝；再发起、接收方接收；新所有者发起交回、随后撤回
    const moved = `移交审计-${suffix}`;
    const transferred = await pushedElsewhere(ownerSide.page, fixture, owner.id, moved, insertCategory(moved));
    const revision = () => branchRevisionOf(page, fixture, transferred.taskId);
    const transfer = async (side: Page, toId: string) =>
      act(side, space, { type: 'transfer_task', taskId: transferred.taskId, toId, expectedRevision: await revision() });
    const answer = async (accept: boolean) =>
      act(mergerSide.page, space, {
        type: 'answer_transfer',
        taskId: transferred.taskId,
        accept,
        expectedRevision: await revision()
      });
    await transfer(ownerSide.page, merger.id);
    await answer(false);
    await transfer(ownerSide.page, merger.id);
    await answer(true);
    await transfer(mergerSide.page, owner.id);
    await act(mergerSide.page, space, {
      type: 'cancel_transfer',
      taskId: transferred.taskId,
      expectedRevision: await revision()
    });

    // 接替并覆盖了主干的更新：分支把分类改成「我的取值」，主干之后改成「主干的取值」；作者更新时保留自己的值，变更请求随之改指
    const { policy } = await state(page, fixture, space);
    await act(page, space, { type: 'policy', stages: [], expectedVersion: policy.version });
    const catId = randomUUID();
    const seed = `审计留痕原名-${suffix}`;
    await mergedElsewhere(page, fixture, admin.id, `审计留痕种子-${suffix}`, insertCategory(seed, catId));
    const title = `审计留痕分支-${suffix}`;
    const branch = await pushedElsewhere(
      ownerSide.page,
      fixture,
      owner.id,
      title,
      renameCategory(catId, seed, '我的取值')
    );
    await mergedElsewhere(page, fixture, admin.id, `审计主干改名-${suffix}`, renameCategory(catId, seed, '主干的取值'));
    await act(page, space, {
      type: 'policy',
      stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }],
      expectedVersion: policy.version + 1
    });
    const prId = randomUUID();
    await act(ownerSide.page, space, {
      type: 'submit',
      id: prId,
      taskId: branch.taskId,
      title,
      description: '',
      expectedSource: branch.source
    });
    const head = (await state(page, fixture, space)).head;
    const result = await act(ownerSide.page, space, {
      type: 'succeed',
      id: randomUUID(),
      taskId: branch.taskId,
      expectedHead: branch.source,
      base: head,
      commits: [exchangeCommit(randomUUID(), head, owner.id, title, renameCategory(catId, '主干的取值', '我的取值'))]
    });
    expect(result).toMatchObject({ prId, overrides: 1 });
    for (const side of [ownerSide, mergerSide]) await side.context.close();

    await openAuditCategory(page, 'branches');
    const offered = entryOf(page, 'transfer_task').filter({ hasText: moved });
    await expect(offered).toHaveCount(3);
    const offeredTo = (person: string) =>
      offered.filter({ hasText: t('发起把分支 {v0} 移交给 {v1}', { v0: moved, v1: person }) });
    await expect(offeredTo(merger.email)).toHaveCount(2);
    await expect(offeredTo(owner.email)).toHaveCount(1);
    const answered = entryOf(page, 'answer_transfer').filter({ hasText: moved });
    await expect(answered.filter({ hasText: t('拒绝了分支 {v0} 的移交', { v0: moved }) })).toHaveCount(1);
    await expect(
      answered.filter({ hasText: t('接收了 {v1} 移交的分支 {v0}', { v0: moved, v1: owner.email }) })
    ).toHaveCount(1);
    await expect(entryOf(page, 'cancel_transfer').filter({ hasText: moved })).toContainText(
      t('撤回了分支 {v0} 的移交', { v0: moved })
    );
    const succeeded = entryOf(page, 'succeed').filter({ hasText: title });
    await expect(succeeded).toHaveCount(1);
    await expect(succeeded).toContainText(
      t('更新了分支 {v0}，变更请求 {v1} 随之改指到更新后的这条分支', { v0: title, v1: title })
    );
    const overrides = succeeded.getByTestId('audit-entry-overrides');
    await expect(overrides).toContainText(t('覆盖了主干的更新 {v0} 处，与更新前不一致 {v1} 处', { v0: 1, v1: 0 }));
    await expect(overrides.getByTestId('audit-entry-override')).toHaveText([`我的取值 · ${t('名称')}`]);
    await expect(overrides).not.toContainText('主干的取值');
    for (const action of ['transfer_task', 'answer_transfer', 'cancel_transfer', 'succeed'])
      await expect(entryOf(page, action).first()).toHaveAttribute('data-registered', 'true');

    await openAuditCategory(page, 'workbench');
    const quotas = entryOf(page, 'set_quota');
    await expect(quotas).toHaveCount(2);
    const template = '设置了工作台的配额：版本数 {v0} → {v1}，存储配额 {v2} → {v3}';
    const fallback = t('部署默认值');
    await expect(quotas.first()).toContainText(
      t(template, { v0: '50,000', v1: fallback, v2: '2.0 GiB', v3: '2.0 GiB' })
    );
    await expect(quotas.nth(1)).toContainText(t(template, { v0: fallback, v1: '50,000', v2: fallback, v3: '2.0 GiB' }));
    for (const entry of [quotas.first(), quotas.nth(1)]) {
      await expect(entry.getByTestId('audit-entry-actor')).toHaveAttribute('data-state', 'deploy');
      await expect(entry.getByTestId('audit-entry-actor')).toHaveText(t('部署方'));
    }
    await expectNoRetiredTerms(page, uiLanguage());
  }
);
