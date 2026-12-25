import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { diffRecords } from '../../../../../packages/rx-collaboration/src/changes.js';
import { encodeSpaceId } from '../../../../../packages/rx-collaboration/src/client/space-directory.js';
import type { DataRow, Records, Stage } from '../../../../../packages/rx-collaboration/src/model.js';
import { roleFixture, setQuota, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  accountMenu,
  act,
  api,
  bilingual,
  branchChip,
  branchMenuNames,
  createPr,
  createRecord,
  createTask,
  enterWorkbench,
  exchangeCommit,
  expectUnpushed,
  firstOpenOnNewDevice,
  freshOtp,
  holdRealtime,
  insertCategory,
  issueInvitation,
  login,
  mergedElsewhere,
  notificationBell,
  notificationPanel,
  openBranch,
  openView,
  presence,
  presenceOf,
  pullBranch,
  pushBranch,
  pushedElsewhere,
  rows,
  rpc,
  scope,
  secondTab,
  state,
  t,
  tPattern
} from '../support/index.js';

/**
 * 变更请求收件箱、通知铃铛与在线成员（ADMIN-US-265）其余验收的浏览器用例，以及在线位置带所在分支（ADMIN-US-254 AC#2）的其余部分：
 * 按 D-30 本轮只在 React 的中文与英文两个项目上验收（`@bilingual`），用例本身不分端。testid 同 `notification-bell.spec.ts`：铃铛
 * `shell-notifications`（`data-unread`）、面板 `notification-panel`、行 `notification-row`（`data-notice-kind`、`data-unread`）、详情
 * `notification-detail`、筛选 `notification-filter`（`data-filter`）、待我审核的行 `notification-review-row`（`data-pr-id`）；变更请求列表的
 * 分组 `change-request-group`（`data-group`、`data-count`）；在线成员 `presence`（顶栏下拉 `details[data-disclosure-key="presence"]`，
 * 移动端判定下带 `data-compact`）。别人的命令经命令入口发出（与界面上的同一条命令）。本机库页面（`/local/…`）随 ADMIN-US-267 下线，
 * AC#4、AC#8 里与它有关的部分按改写后的 AC 不再断言。
 */

/** 别人的命令经实时通道到达停在页面上的人：整轮负载下超过默认的 5 秒。 */
const live = { timeout: 20_000 };
/** 实时通道中断之后靠控制器每 10 秒的修订号核对补齐：整轮负载下放宽。 */
const caughtUp = { timeout: 45_000 };
/** 需要审核：一个审核阶段，不指定审核人。 */
const reviewStage: Stage = { id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] };
const category = (name: string, description: string): DataRow => ({
  entity: 'AssetCategory',
  fields: { name, description }
});
/** 经命令入口送审的一条变更请求。 */
interface Request {
  readonly id: string;
  readonly title: string;
  readonly candidateId: string;
  readonly source: string;
}
/** 在此刻的主干上建分支、推送一个版本再送审（一步送审，ADMIN-US-262）。 */
async function submitted(page: Page, fixture: RoleFixture, authorId: string, title: string): Promise<Request> {
  const space = fixture.workbench;
  const id = `cr-${randomUUID()}`;
  const { head } = await state(page, fixture, space);
  const source = `commit-${id}`;
  await act(page, space, { type: 'task', id, name: title, expectedHead: head });
  await act(page, space, {
    type: 'upload',
    register: null,
    taskId: id,
    expectedHead: head,
    commits: [exchangeCommit(source, head, authorId, title, insertCategory(`${title}-${id.slice(3, 11)}`))]
  });
  const result = await act(page, space, {
    type: 'submit',
    id,
    taskId: id,
    title,
    description: '',
    expectedSource: source
  });
  return { id, title, candidateId: String(result['candidateId']), source };
}
/** 对一条变更请求的当前合并预览给结论。 */
const conclude = (request: Request, decision: 'approve' | 'request_changes') => ({
  type: 'review',
  prId: request.id,
  candidateId: request.candidateId,
  expectedSource: request.source,
  decision,
  reason: decision === 'approve' ? '' : '请再改一下',
  expectedRevision: 0
});
/** 某个分组按钮。 */
const group = (page: Page, key: 'review' | 'mine' | 'all') =>
  page.locator(`[data-testid="change-request-group"][data-group="${key}"]`);
/** 当前分组列出的变更请求标题（「标题 · 状态」的标题部分），按列出的顺序。 */
/** 列表里各行的标题链接（D-33）：文字是「标题 · 状态」。 */
const listed = (page: Page) => page.locator('ul[data-group] > [data-testid="pull-row"] [data-testid="pull-row-title"]');
/** 面板里某个筛选。 */
const filter = (page: Page, key: 'all' | 'unread' | 'review') =>
  notificationPanel(page).locator(`[data-testid="notification-filter"][data-filter="${key}"]`);
const noticeRows = (page: Page) => notificationPanel(page).getByTestId('notification-row');
const reviewRows = (page: Page) => notificationPanel(page).getByTestId('notification-review-row');
/** 展开铃铛的面板（已展开时不再点）。 */
async function openBell(page: Page) {
  if (!(await notificationPanel(page).isVisible())) await notificationBell(page).click();
  await expect(notificationPanel(page)).toBeVisible();
}
/** 本人通知里未读的条数（通知投影只返回本人的）。 */
async function unreadNotices(page: Page, fixture: RoleFixture): Promise<number> {
  const found = await rows<{ id: string }>(
    page,
    fixture,
    `admin_notifications?${scope(fixture.workbench)}&read=eq.false&select=id`
  );
  return found.length;
}
/** 以一个账号在测试进程里登录 Supabase（另一个会话），直接加入工作台的私有频道，交回频道的最终状态。 */
async function joinChannel(
  request: Parameters<typeof freshOtp>[0],
  fixture: RoleFixture,
  account: RoleFixture['extra'][number]
) {
  const { otp } = await freshOtp(request, account);
  const client = createClient(fixture.supabaseUrl, fixture.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const signedIn = await client.auth.verifyOtp({ email: account.email, token: otp, type: 'email' });
  expect(signedIn.error).toBeNull();
  await client.realtime.setAuth(signedIn.data.session!.access_token);
  const { teamId } = fixture.workbench;
  const channel = client.channel(`rx:team:${teamId}`, { config: { private: true } });
  const status = await new Promise<string>(resolve => {
    const timer = setTimeout(() => resolve('TIMED_OUT'), 15_000);
    channel.subscribe(value => {
      if (value === 'SUBSCRIBED' || value === 'CHANNEL_ERROR' || value === 'TIMED_OUT') {
        clearTimeout(timer);
        resolve(value);
      }
    });
  });
  await client.removeAllChannels();
  return status;
}
/** 新开一个浏览器上下文，登录之前先接管它的实时连接（{@link holdRealtime}），再登录并进入工作台。 */
async function heldContext(
  browser: Browser,
  baseURL: string | undefined,
  account: RoleFixture['accounts']['reviewer']
) {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  const realtime = await holdRealtime(page);
  await login(page, account);
  await enterWorkbench(page);
  return { context, page, realtime };
}
/** 停在「我的修改」页，等这一版应用预取完、工作台标明已可离线使用（离线冷启动要用到的页面代码都已缓存）。 */
async function readyForOffline(page: Page) {
  await openView(page, '我的修改');
  await expect(page.locator('.collaboration')).toHaveAttribute('data-offline-ready', 'true', { timeout: 30_000 });
}
/** 断网、关掉全部标签页后重开 `path`（离线冷启动），等分支芯片出现（位置已确定）。 */
async function reopenOffline(context: BrowserContext, path = '/entities/assets/AssetCategory'): Promise<Page> {
  await context.setOffline(true);
  for (const open of context.pages()) await open.close();
  const page = await context.newPage();
  await page.goto(path);
  await expect(branchChip(page)).toBeVisible(firstOpenOnNewDevice);
  return page;
}

test(
  '待我审核的完整夹具：合并者的「待我审核」恰好 4 条（等我批准的 2 条、退回后有新版本的、只选了「用分支的」的冲突），我已批准的与我手动填写过取值的不在其中；「我发起的」1 条；「全部」按时间倒序列出 10 条，改为需要审核之前一键合并产生的 2 条标为已合并；铃铛的「待我审核」是同样 4 条，点一条到达它（ADMIN-US-265 AC#2，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request, 0, 'none');
    const space = fixture.workbench;
    const { admin, editor, merger, reviewer } = fixture.accounts;
    const suffix = randomUUID().slice(0, 6);
    await login(page, merger);
    await enterWorkbench(page);
    const ding = await accountContext(browser, baseURL, admin);
    await enterWorkbench(ding.page);
    const jia = await accountContext(browser, baseURL, editor);
    await enterWorkbench(jia.page);
    // 无需审核时，另一名合并者（管理员）一键合并两次：先铺底两条分类，之后改它们的说明；中间甲在铺底之上推送两条分支、改同一个字段
    const [first, second] = [randomUUID(), randomUUID()];
    const main0: Records = {
      [first]: category(`冲突甲-${suffix}`, '原说明'),
      [second]: category(`冲突乙-${suffix}`, '原说明')
    };
    const main1: Records = {
      [first]: category(`冲突甲-${suffix}`, '主干说明'),
      [second]: category(`冲突乙-${suffix}`, '主干说明')
    };
    const seedTitle = `一键铺底-${suffix}`;
    await mergedElsewhere(
      ding.page,
      fixture,
      admin.id,
      seedTitle,
      diffRecords({}, main0, () => 'assets')
    );
    const branchOf = async (title: string, id: string) => ({
      title,
      ...(await pushedElsewhere(
        jia.page,
        fixture,
        editor.id,
        title,
        diffRecords(
          main0,
          { ...main0, [id]: category(main0[id]!.fields['name'] as string, '分支说明') },
          () => 'assets'
        )
      ))
    });
    const manual = await branchOf(`手填冲突-${suffix}`, first);
    const chosen = await branchOf(`二选一冲突-${suffix}`, second);
    const mainTitle = `一键改说明-${suffix}`;
    await mergedElsewhere(
      ding.page,
      fixture,
      admin.id,
      mainTitle,
      diffRecords(main0, main1, () => 'assets')
    );
    // 改为需要审核
    const { policy } = await state(ding.page, fixture, space);
    await act(ding.page, space, { type: 'policy', stages: [reviewStage], expectedVersion: policy.version });
    // 两条有冲突的送审；当前合并预览由我（合并者）处理冲突后生成：一条手动填写了取值，另一条只选了「用分支的」
    const conflictPrs = new Map<string, string>();
    for (const [branch, resolution] of [
      [manual, { key: `${first}/description`, choice: 'custom', value: '手填说明' }],
      [chosen, { key: `${second}/description`, choice: 'source' }]
    ] as const) {
      const id = `cr-${randomUUID()}`;
      const result = await act(jia.page, space, {
        type: 'submit',
        id,
        taskId: branch.taskId,
        title: branch.title,
        description: '',
        expectedSource: branch.source
      });
      expect(Number(result['conflictCount']), branch.title).toBeGreaterThan(0);
      const pr = (await state(page, fixture, space)).prs.find(item => item.id === id)!;
      await act(page, space, { type: 'candidate', prId: id, expectedRevision: pr.revision, resolutions: [resolution] });
      conflictPrs.set(branch.title, id);
    }
    // 等我批准的 2 条；我批准过、之后预览没变的 1 条；我退回修改、作者又推送了新版本的 1 条
    const fresh = [
      await submitted(jia.page, fixture, editor.id, `等我批准一-${suffix}`),
      await submitted(jia.page, fixture, editor.id, `等我批准二-${suffix}`)
    ];
    const approved = await submitted(jia.page, fixture, editor.id, `我已批准-${suffix}`);
    await act(page, space, conclude(approved, 'approve'));
    const returned = await submitted(jia.page, fixture, editor.id, `退回后新版本-${suffix}`);
    await act(page, space, conclude(returned, 'request_changes'));
    await act(jia.page, space, {
      type: 'upload',
      register: null,
      taskId: returned.id,
      expectedHead: returned.source,
      commits: [
        exchangeCommit(
          `commit-again-${returned.id}`,
          returned.source,
          editor.id,
          '再改一版',
          insertCategory(`再改一版-${suffix}`)
        )
      ]
    });
    // 我自己发起的 1 条；已合并的 1 条（审核者批准、我合并）
    const mine = await submitted(page, fixture, merger.id, `我发起的-${suffix}`);
    const merged = await submitted(jia.page, fixture, editor.id, `已合并-${suffix}`);
    const reviewerSide = await accountContext(browser, baseURL, reviewer);
    await act(reviewerSide.page, space, conclude(merged, 'approve'));
    await act(page, space, {
      type: 'merge',
      prId: merged.id,
      candidateId: merged.candidateId,
      expectedSource: merged.source,
      expectedTarget: (await state(page, fixture, space)).head
    });
    for (const side of [ding, jia, reviewerSide]) await side.context.close();

    await openView(page, '变更请求');
    const expectedReview = [fresh[0]!.title, fresh[1]!.title, returned.title, chosen.title];
    await expect(group(page, 'review')).toHaveAttribute('data-count', '4', live);
    await group(page, 'review').click();
    await expect(listed(page)).toHaveCount(4);
    const reviewTitles = (await listed(page).allTextContents()).map(text => text.split(' · ')[0]);
    expect([...reviewTitles].sort()).toEqual([...expectedReview].sort());
    // 「我发起的」只有我发起的那条
    await expect(group(page, 'mine')).toHaveAttribute('data-count', '1', live);
    await group(page, 'mine').click();
    await expect(listed(page)).toHaveText([`${mine.title} · ${t('待审核')}`]);
    // 「全部」恰好 10 条、按时间倒序（D-33：列表缺省只列打开的 7 条，已合并的在「已关闭」里），一键合并产生的 2 条标为已合并
    await expect(group(page, 'all')).toHaveAttribute('data-count', '10', live);
    await group(page, 'all').click();
    await expect(listed(page)).toHaveCount(7);
    const titlesOf = async () => (await listed(page).allTextContents()).map(text => text.split(' · ')[0]);
    expect(await titlesOf()).toEqual([
      mine.title,
      returned.title,
      approved.title,
      fresh[1]!.title,
      fresh[0]!.title,
      chosen.title,
      manual.title
    ]);
    await page.locator('[data-testid="pulls-state"][data-state="closed"]').click();
    await expect(page).toHaveURL(/\/pulls\?state=closed$/);
    await expect(listed(page)).toHaveCount(3);
    expect(await titlesOf()).toEqual([merged.title, mainTitle, seedTitle]);
    for (const title of [seedTitle, mainTitle, merged.title])
      await expect(listed(page).filter({ hasText: title })).toHaveText(`${title} · ${t('已合并')}`);
    // 铃铛的「待我审核」：同样 4 条，点一条到达它
    await openBell(page);
    await filter(page, 'review').click();
    await expect(reviewRows(page)).toHaveCount(4);
    const pendingIds = await reviewRows(page).evaluateAll(nodes =>
      nodes.map(node => (node as HTMLElement).dataset['prId'])
    );
    const inboxIds = [fresh[0]!.id, fresh[1]!.id, returned.id, conflictPrs.get(chosen.title)!];
    expect([...pendingIds].sort()).toEqual([...inboxIds].sort());
    await reviewRows(page).filter({ hasText: returned.title }).click();
    await expect(page).toHaveURL(new RegExp(`/pull/${returned.id}$`));
  }
);

test(
  '每一步的通知：需要审核时送审、提及、退回修改、新版本与合并之后，对应的人不刷新即在铃铛看到一条按类别区分的新通知、未读数加一，没给过结论的合并者收不到新版本，每条点开都到达这条变更请求；无需审核时请求合并只给有合并权的成员；操作者自己不收到这一步的通知，通知里没有记录内容（ADMIN-US-265 AC#3，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { admin, editor, reviewer, merger, viewer } = fixture.accounts;
    await login(page, editor);
    await enterWorkbench(page);
    const yi = await accountContext(browser, baseURL, reviewer);
    await enterWorkbench(yi.page);
    const bing = await accountContext(browser, baseURL, merger);
    await enterWorkbench(bing.page);
    const people = { jia: page, yi: yi.page, bing: bing.page };
    for (const side of Object.values(people)) {
      await expect(notificationBell(side)).toHaveAttribute('data-unread', '0', live);
      await openBell(side);
    }
    const ofKind = (side: Page, kind: string) => notificationPanel(side).locator(`[data-notice-kind="${kind}"]`);
    const kindOnServer = async (side: Page, kind: string) =>
      (await rows(side, fixture, `admin_notifications?${scope(space)}&kind=eq.${kind}&select=id`)).length;
    /**
     * 一步之后：收件人各多一条这一类的通知，铃铛不刷新跟上（行数与服务端相同、徽标等于服务端的未读数）；操作者的未读数不变。
     * 起点取服务端的计数，不取此刻铃铛上的数：上一步给订阅者的通用通知可能还在实时通道上。
     */
    async function step(work: () => Promise<unknown>, kind: string, receivers: Page[], operator: Page) {
      const kinds = new Map<Page, number>();
      for (const side of receivers) kinds.set(side, await kindOnServer(side, kind));
      const operatorBefore = await unreadNotices(operator, fixture);
      await work();
      for (const side of receivers) {
        await expect.poll(() => kindOnServer(side, kind), live).toBe(kinds.get(side)! + 1);
        await expect(ofKind(side, kind)).toHaveCount(kinds.get(side)! + 1, live);
        await expect
          .poll(
            async () =>
              (await notificationBell(side).getAttribute('data-unread')) === String(await unreadNotices(side, fixture)),
            live
          )
          .toBe(true);
      }
      expect(await unreadNotices(operator, fixture)).toBe(operatorBefore);
    }
    // 甲送审：乙与丙各收到被请求审核
    const title = `每一步-${randomUUID().slice(0, 6)}`;
    let request: Request | undefined;
    await step(
      async () => (request = await submitted(page, fixture, editor.id, title)),
      'review-requested',
      [people.yi, people.bing],
      people.jia
    );
    const pr = request!;
    // 乙在讨论里提及丙：丙收到被提及
    const threadId = randomUUID();
    await step(
      () =>
        act(people.yi, space, {
          type: 'thread',
          id: threadId,
          prId: pr.id,
          candidateId: null,
          recordId: null,
          field: null,
          body: '请看一下',
          required: false,
          mentions: [merger.id]
        }),
      'mentioned',
      [people.bing],
      people.yi
    );
    // 乙退回修改：甲收到被退回修改
    await step(() => act(people.yi, space, conclude(pr, 'request_changes')), 'returned', [people.jia], people.yi);
    // 甲再推送一个新版本：乙收到有新版本，没有给过结论的丙收不到
    const again = `commit-again-${pr.id}`;
    await step(
      () =>
        act(people.jia, space, {
          type: 'upload',
          register: null,
          taskId: pr.id,
          expectedHead: pr.source,
          commits: [exchangeCommit(again, pr.source, editor.id, '再改一版', insertCategory(`再改一版-${pr.id}`))]
        }),
      'new-version',
      [people.yi],
      people.jia
    );
    await expect(ofKind(people.bing, 'new-version')).toHaveCount(0);
    // 乙批准新的合并预览、丙合并：甲收到已合并，写明合并人
    const current = (await state(people.bing, fixture, space)).prs.find(item => item.id === pr.id)!;
    const approved = { ...pr, candidateId: String(current.candidateId), source: again };
    // 乙之前退回过一次：他在这条上的结论修订号是 1
    await act(people.yi, space, { ...conclude(approved, 'approve'), expectedRevision: 1 });
    await step(
      async () =>
        act(people.bing, space, {
          type: 'merge',
          prId: pr.id,
          candidateId: approved.candidateId,
          expectedSource: again,
          expectedTarget: (await state(people.bing, fixture, space)).head
        }),
      'merged',
      [people.jia],
      people.bing
    );
    await expect(ofKind(people.jia, 'merged')).toContainText(merger.email.toLowerCase());
    // 每条点开都到达这条变更请求
    await ofKind(people.yi, 'review-requested').click();
    await expect(people.yi).toHaveURL(new RegExp(`/pull/${pr.id}$`));
    await ofKind(people.bing, 'mentioned').click();
    await expect(people.bing).toHaveURL(new RegExp(`/pull/${pr.id}\\?thread=${threadId}$`));
    await ofKind(people.jia, 'returned').click();
    await expect(people.jia).toHaveURL(new RegExp(`/pull/${pr.id}$`));
    await openBell(people.jia);
    await ofKind(people.jia, 'merged').click();
    await expect(people.jia).toHaveURL(new RegExp(`/pull/${pr.id}$`));
    // 通知里没有记录内容：载荷只有标识、原因码与操作者
    const recordName = `${title}-${pr.id.slice(3, 11)}`;
    const mine = await rows<{ details: unknown }>(
      people.jia,
      fixture,
      `admin_notifications?${scope(space)}&select=details`
    );
    expect(JSON.stringify(mine)).not.toContain(recordName);
    // 无需审核：只读成员改为另一名编辑者；甲请求合并，丙收到被请求合并，另一名编辑者与审核者收不到
    const adminSide = await accountContext(browser, baseURL, admin);
    const { policy } = await state(adminSide.page, fixture, space);
    await act(adminSide.page, space, { type: 'policy', stages: [], expectedVersion: policy.version });
    const [membership] = await rows<{ generation: number }>(
      adminSide.page,
      fixture,
      `admin_members?${scope(space)}&user_id=eq.${viewer.id}&select=generation`
    );
    await act(adminSide.page, space, {
      type: 'member',
      userId: viewer.id,
      permissions: fixture.permissions.editor,
      active: true,
      expectedGeneration: membership!.generation
    });
    await adminSide.context.close();
    const other = await accountContext(browser, baseURL, viewer);
    await enterWorkbench(other.page);
    await openBell(people.bing);
    await step(
      () => submitted(people.jia, fixture, editor.id, `请求合并-${randomUUID().slice(0, 6)}`),
      'merge-requested',
      [people.bing],
      people.jia
    );
    for (const side of [other.page, people.yi]) {
      const asked = await rows(side, fixture, `admin_notifications?${scope(space)}&kind=eq.merge-requested&select=id`);
      expect(asked).toEqual([]);
    }
    for (const side of [yi, bing, other]) await side.context.close();
  }
);

test(
  '工作台里另一名成员再送审一条：停在概览页时铃铛的「待我审核」不刷新由 2 条变为 3 条；顶栏与账号菜单里没有空间切换器；旧地址 /s/<原空间标识>/pulls 转到 /pulls，「待我审核」分组同样 3 条；断网后铃铛的「待我审核」显示上次读到的 3 条并写明读取时间（ADMIN-US-265 AC#4，本机库页面随 ADMIN-US-267 下线，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { editor, merger } = fixture.accounts;
    const jia = await accountContext(browser, baseURL, editor);
    await enterWorkbench(jia.page);
    await submitted(jia.page, fixture, editor.id, '概览上的第一条');
    await submitted(jia.page, fixture, editor.id, '概览上的第二条');
    await login(page, merger, '/dashboard');
    await enterWorkbench(page);
    await expect(page).toHaveURL(/\/dashboard$/);
    // 没有空间切换器，也没有按空间显示的待我审核数（D-25）
    await expect(page.getByTestId('space-switcher')).toHaveCount(0);
    await accountMenu(page).click();
    await expect(page.getByTestId('space-switcher')).toHaveCount(0);
    await expect(page.locator('[data-pending-review]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await openBell(page);
    await filter(page, 'review').click();
    await expect(reviewRows(page)).toHaveCount(2, live);
    // 另一名成员再送审一条、请求我审核：不刷新即跟上
    const third = await submitted(jia.page, fixture, editor.id, '概览上的第三条');
    await expect(reviewRows(page)).toHaveCount(3, live);
    await expect(reviewRows(page).filter({ hasText: third.title })).toHaveCount(1);
    await jia.context.close();
    // 旧地址转到变更请求页，「待我审核」分组同样 3 条
    await page.goto(`/s/${encodeSpaceId(space)}/pulls`);
    await expect(page).toHaveURL(/\/pulls$/);
    await expect(group(page, 'review')).toHaveAttribute('data-count', '3', live);
    // 断网：显示上次读到的 3 条并写明读取时间
    await page.context().setOffline(true);
    try {
      await openBell(page);
      await filter(page, 'review').click();
      await expect(reviewRows(page)).toHaveCount(3);
      await expect(notificationPanel(page).getByText(tPattern('读取于 {v0}', { v0: '.+' }))).toBeVisible();
    } finally {
      await page.context().setOffline(false);
    }
  }
);

test(
  '只对工作台成员：非成员读不到通知行、待我审核读取函数返回空，加入实时频道被拒；只读成员的待我审核为空，用审核者那条通知的标识标为已读被服务端拒绝、审核者的未读数不变；审核者被移出后打开那条通知原来的地址得到无权访问页，页面与标题不出现工作台名、变更请求标题（ADMIN-US-265 AC#6，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL, request }) => {
    test.slow();
    const fixture = await roleFixture(page.request, 1);
    const space = fixture.workbench;
    const { admin, editor, reviewer, viewer } = fixture.accounts;
    const [stranger] = fixture.extra;
    await login(page, admin);
    await enterWorkbench(page);
    const jia = await accountContext(browser, baseURL, editor);
    await enterWorkbench(jia.page);
    const pending = await submitted(jia.page, fixture, editor.id, `只给成员看的-${randomUUID().slice(0, 6)}`);
    await jia.context.close();
    const yi = await accountContext(browser, baseURL, reviewer);
    await enterWorkbench(yi.page);
    await expect(notificationBell(yi.page)).toHaveAttribute('data-unread', '1', live);
    const [notice] = await rows<{ id: string }>(
      yi.page,
      fixture,
      `admin_notifications?${scope(space)}&read=eq.false&select=id`
    );
    // 非成员：投影与读取函数都读不到，频道加入被拒
    const outsider = await accountContext(browser, baseURL, stranger!);
    await expect(outsider.page.getByTestId('space-unavailable')).toHaveAttribute('data-reason', 'not-member', live);
    expect(await rows(outsider.page, fixture, `admin_notifications?${scope(space)}&select=id`)).toEqual([]);
    const inbox = { p_team_id: space.teamId, p_app_id: space.appId };
    expect((await rpc(outsider.page, fixture, 'admin_review_inbox', inbox)).body).toBeNull();
    await outsider.context.close();
    expect(await joinChannel(request, fixture, stranger!)).toBe('CHANNEL_ERROR');
    // 只读成员：待我审核为空；用审核者那条通知的标识标为已读被拒，审核者的未读数不变
    const reader = await accountContext(browser, baseURL, viewer);
    await enterWorkbench(reader.page);
    expect((await rpc(reader.page, fixture, 'admin_review_inbox', inbox)).body).toEqual([]);
    const refused = await api(reader.page, space, { type: 'read_notice', id: notice!.id });
    expect(refused.status, JSON.stringify(refused.body)).toBe(409);
    expect(refused.body['error']).toBe('not_found');
    await reader.context.close();
    expect(await unreadNotices(yi.page, fixture)).toBe(1);
    await expect(notificationBell(yi.page)).toHaveAttribute('data-unread', '1');
    // 审核者被移出：打开那条通知原来的地址得到无权访问页，不出现工作台名与变更请求标题
    const [membership] = await rows<{ generation: number }>(
      page,
      fixture,
      `admin_members?${scope(space)}&user_id=eq.${reviewer.id}&select=generation`
    );
    await act(page, space, {
      type: 'member',
      userId: reviewer.id,
      permissions: [],
      active: false,
      expectedGeneration: membership!.generation
    });
    await expect(yi.page.getByTestId('space-unavailable')).toHaveAttribute('data-reason', 'no-access', live);
    await yi.page.goto(`/pull/${pending.id}`);
    await expect(yi.page.getByTestId('space-unavailable')).toHaveAttribute('data-reason', 'no-access', live);
    await expect(yi.page.locator('body')).not.toContainText(pending.title);
    await expect(yi.page.locator('body')).not.toContainText(space.name);
    expect(await yi.page.title()).not.toContain(space.name);
    expect(await yi.page.title()).not.toContain(pending.title);
    await yi.context.close();
  }
);

test(
  '离线、漏收与冷启动：实时连接中断期间到达的 2 条通知在恢复之后不需任何点击补齐，徽标数等于「未读」筛选的行数；断网时铃铛写明离线与读取时间，点一条未读通知可以打开目标页、不标为已读也不排队；离线冷启动时铃铛不显示数字、面板写明联网后显示通知（ADMIN-US-265 AC#7，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const { editor, reviewer } = fixture.accounts;
    await login(page, editor);
    await enterWorkbench(page);
    const yi = await heldContext(browser, baseURL, reviewer);
    const bell = notificationBell(yi.page);
    await submitted(page, fixture, editor.id, '漏收之前的一条');
    await expect(bell).toHaveAttribute('data-unread', '1', live);
    await openBell(yi.page);
    // 实时连接中断（页面仍在线，周期核对也读不到新的修订号）：期间给我的 2 条
    yi.realtime.mute({ pinWorkspaceRow: true });
    const missed = [
      await submitted(page, fixture, editor.id, '漏收的第一条'),
      await submitted(page, fixture, editor.id, '漏收的第二条')
    ];
    await expect(bell).toHaveAttribute('data-unread', '1');
    // 恢复：不需任何点击，未读数与列表补齐那 2 条
    yi.realtime.unmute();
    await expect(bell).toHaveAttribute('data-unread', '3', caughtUp);
    // 未读数的变化经不打断的读屏区域读出（AC#9）
    const announcer = yi.page.getByTestId('notification-live');
    await expect(announcer).toHaveAttribute('aria-live', 'polite');
    await expect(announcer).toHaveText(t('{v0} 条未读通知', { v0: 3 }));
    await filter(yi.page, 'unread').click();
    await expect(noticeRows(yi.page)).toHaveCount(3);
    for (const request of missed) await expect(notificationPanel(yi.page)).toContainText(request.title);
    // 断网：显示断网前读到的列表并写明离线与读取时间；点一条未读通知打开目标页，但不标为已读、不排队
    await yi.context.setOffline(true);
    const offlineNote = notificationPanel(yi.page).getByText(tPattern('离线：显示的是 {v0} 读到的通知', { v0: '.+' }));
    await expect(offlineNote).toBeVisible(live);
    await noticeRows(yi.page).filter({ hasText: missed[0]!.title }).click();
    await expect(yi.page).toHaveURL(new RegExp(`/pull/${missed[0]!.id}`));
    await expect(bell).toHaveAttribute('data-unread', '3');
    await yi.context.setOffline(false);
    await openBell(yi.page);
    await expect(offlineNote).toHaveCount(0, live);
    expect(await unreadNotices(yi.page, fixture)).toBe(3);
    await expect(bell).toHaveAttribute('data-unread', '3');
    // 离线冷启动：铃铛不显示数字，面板写明联网后显示通知
    await readyForOffline(yi.page);
    const cold = await reopenOffline(yi.context);
    try {
      await expect(notificationBell(cold)).toHaveAttribute('data-unread', '');
      await notificationBell(cold).click();
      await expect(notificationPanel(cold)).toContainText(t('联网后显示通知'));
    } finally {
      await yi.context.setOffline(false);
    }
    await yi.context.close();
  }
);

test(
  '多标签页：同一账号两个工作台标签页，在一个里点开一条通知，另一个不刷新未读数同步减一，没有重复计数；我的变更请求被合并时这台设备在该分支上还有未推送修改：拉取前后这次合并都只在「需要处理」里，铃铛的未读数与列表不含它，条目关闭后也不算作未读（ADMIN-US-265 AC#8，本机库标签页随 ADMIN-US-267 下线，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request, 0, 'none');
    const space = fixture.workbench;
    const { editor, merger } = fixture.accounts;
    // 两个标签页：合并者在工作台的两个页面上，各有 2 条未读（同事请求合并）
    const ding = await accountContext(browser, baseURL, merger);
    await enterWorkbench(ding.page);
    const other = await secondTab(ding.page, '/dashboard');
    await enterWorkbench(other);
    await login(page, editor);
    await enterWorkbench(page);
    const asked = [
      await submitted(page, fixture, editor.id, '多标签页的第一条'),
      await submitted(page, fixture, editor.id, '多标签页的第二条')
    ];
    for (const tab of [ding.page, other]) await expect(notificationBell(tab)).toHaveAttribute('data-unread', '2', live);
    await openBell(ding.page);
    await noticeRows(ding.page).filter({ hasText: asked[0]!.title }).click();
    await expect(ding.page).toHaveURL(new RegExp(`/pull/${asked[0]!.id}$`));
    await expect(notificationBell(ding.page)).toHaveAttribute('data-unread', '1', live);
    await expect(notificationBell(other)).toHaveAttribute('data-unread', '1', live);
    await other.reload();
    await enterWorkbench(other);
    await expect(notificationBell(other)).toHaveAttribute('data-unread', '1', live);
    // 另一情形：作者的分支被合并时此设备在该分支上还有未推送修改
    await createTask(page, '合并时还有修改');
    await createRecord(page, '资产分类', { 分类名: '已推送的' });
    await pushBranch(page);
    await createPr(page);
    await createRecord(page, '资产分类', { 分类名: '未推送的' });
    await expectUnpushed(page, 1);
    const before = await state(ding.page, fixture, space);
    const pr = before.prs.find(item => item.title === '合并时还有修改')!;
    const candidate = await act(ding.page, space, {
      type: 'candidate',
      prId: pr.id,
      expectedRevision: pr.revision,
      resolutions: []
    });
    await act(ding.page, space, {
      type: 'merge',
      prId: pr.id,
      candidateId: candidate['candidateId'],
      expectedSource: before.tasks.find(item => item.id === pr.taskId)!.head,
      expectedTarget: before.head
    });
    await ding.context.close();
    const gate = page.getByTestId('space-gate');
    await expect(gate).toHaveAttribute('data-reason', 'merged', { timeout: 30_000 });
    await gate.getByTestId('merged-gate-continue').click();
    const mergedItem = page.getByTestId('my-changes').locator('[data-testid="attention-item"][data-kind="merged"]');
    const bell = notificationBell(page);
    // 拉取之前：只在「需要处理」里，铃铛不含它（这次合并的通知已写给作者）
    const mergedNotices = async () =>
      (await rows<{ kind: string }>(page, fixture, `admin_notifications?${scope(space)}&kind=eq.merged&select=kind`))
        .length;
    await expect.poll(mergedNotices, live).toBe(1);
    await openView(page, '我的修改');
    await expect(mergedItem).toBeVisible(live);
    await expect(bell).toHaveAttribute('data-unread', '0');
    await openBell(page);
    await expect(notificationPanel(page).locator('[data-notice-kind="merged"]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    // 拉取之后：仍只在「需要处理」里
    await pullBranch(page);
    await openView(page, '我的修改');
    await expect(mergedItem).toHaveAttribute('data-subkind', 'moved', live);
    await expect(bell).toHaveAttribute('data-unread', '0');
    await openBell(page);
    await expect(notificationPanel(page).locator('[data-notice-kind="merged"]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    // 条目关闭之后也不算作未读
    await mergedItem.locator('[data-testid="attention-action"][data-action="dismiss"]').click();
    await expect(mergedItem).toHaveCount(0);
    await expect(bell).toHaveAttribute('data-unread', '0');
    await page.reload();
    await enterWorkbench(page);
    await expect(bell).toHaveAttribute('data-unread', '0', live);
  }
);

test(
  '三类管理通知：另一名管理员把主干保护由无需审核改为需要审核、丁的一份邀请被拒绝、工作台用量越过配额的 80%；丁各收到一条、点开分别进入「主干保护」「邀请记录」「用量与配额」页并标为已读；编辑者戊只收到主干保护变更一条，点开在面板里展开调整人、原档与新档，地址不变（ADMIN-US-265 AC#10，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request, 1, 'none');
    const space = fixture.workbench;
    const { admin, editor, merger } = fixture.accounts;
    const [invitee] = fixture.extra;
    await login(page, admin);
    await enterWorkbench(page);
    const wu = await accountContext(browser, baseURL, editor);
    await enterWorkbench(wu.page);
    // 另一名管理员：合并者升为管理员
    const [membership] = await rows<{ generation: number }>(
      page,
      fixture,
      `admin_members?${scope(space)}&user_id=eq.${merger.id}&select=generation`
    );
    await act(page, space, {
      type: 'member',
      userId: merger.id,
      permissions: fixture.permissions.admin,
      active: true,
      expectedGeneration: membership!.generation
    });
    const other = await accountContext(browser, baseURL, merger);
    await enterWorkbench(other.page);
    // 用量：主干先有 3 个以上版本，配额定在「再合并 1 个就越过 80%、仍低于配额」
    const versions = async () =>
      Number(
        (
          await rows<{ mainline_versions: string }>(
            page,
            fixture,
            `admin_workspaces?${scope(space)}&select=mainline_versions`
          )
        )[0]!.mainline_versions
      );
    while ((await versions()) < 3)
      await mergedElsewhere(other.page, fixture, merger.id, '铺底', insertCategory(`铺底-${randomUUID().slice(0, 8)}`));
    const used = await versions();
    const quota = Math.floor((used + 1) / 0.8);
    expect(used < quota * 0.8 && used + 1 >= quota * 0.8 && used + 1 < quota).toBe(true);
    await setQuota(page.request, space, { versions: quota, storage: null });
    // 越线的这一次由丁合并：铺底都记在另一名管理员名下，个人份额（配额的 20%）留给丁
    await mergedElsewhere(page, fixture, admin.id, '越线', insertCategory(`越线-${randomUUID().slice(0, 8)}`));
    // 丁发出的一份邀请被受邀人拒绝
    const invitation = await issueInvitation(page, space, invitee!.email);
    const guest = await accountContext(browser, baseURL, invitee!);
    await act(guest.page, space, { type: 'decline_invite', id: invitation.id, tokenHash: invitation.token });
    await guest.context.close();
    // 另一名管理员把主干保护由无需审核改为需要审核
    const { policy } = await state(other.page, fixture, space);
    await act(other.page, space, { type: 'policy', stages: [reviewStage], expectedVersion: policy.version });
    await other.context.close();

    // 丁：三条，各按登记表进入对应的页并标为已读
    const bell = notificationBell(page);
    await expect(bell).toHaveAttribute('data-unread', '3', live);
    await openBell(page);
    await expect(noticeRows(page)).toHaveCount(3);
    const destinations = [
      ['protection', /\/protection$/, '2'],
      ['invite-declined', /\/invitations$/, '1'],
      ['quota-near-limit', /\/usage$/, '0']
    ] as const;
    for (const [kind, url, left] of destinations) {
      await openBell(page);
      const row = notificationPanel(page).locator(`[data-notice-kind="${kind}"]`);
      await expect(row).toHaveCount(1);
      await expect(row).toHaveAttribute('data-unread', 'true');
      await row.click();
      await expect(page).toHaveURL(url);
      await expect(bell).toHaveAttribute('data-unread', left, live);
    }
    // 戊：只有主干保护变更一条，点开在面板里展开调整人、原档与新档，地址不变
    const wuBell = notificationBell(wu.page);
    await expect(wuBell).toHaveAttribute('data-unread', '1', live);
    await openBell(wu.page);
    await expect(noticeRows(wu.page)).toHaveCount(1);
    const before = wu.page.url();
    await notificationPanel(wu.page).locator('[data-notice-kind="protection"]').click();
    const detail = notificationPanel(wu.page).getByTestId('notification-detail');
    await expect(detail).toContainText(merger.email.toLowerCase());
    await expect(detail).toContainText(t('无需审核'));
    await expect(detail).toContainText(t('需要审核'));
    expect(wu.page.url()).toBe(before);
    await expect(wu.page.getByTestId('space-unavailable')).toHaveCount(0);
    await expect(wuBell).toHaveAttribute('data-unread', '0', live);
    await wu.context.close();
  }
);

test(
  '在线人数在同步按钮右侧，窄屏只写人数，名单保留在线位置且隐藏仅在同事设备上的分支名（ADMIN-US-254 AC#2，ADMIN-US-265 AC#5，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const { admin, editor, merger, reviewer } = fixture.accounts;
    await page.setViewportSize({ width: 1280, height: 900 });
    await login(page, admin);
    await enterWorkbench(page);
    const jia = await accountContext(browser, baseURL, editor);
    await enterWorkbench(jia.page);
    const p = await pushedElsewhere(jia.page, fixture, editor.id, '甲的已推送分支', insertCategory('甲的分类'));
    await openBranch(jia.page, '甲的已推送分支');
    // 丙在一条仅在其设备的分支上
    const bing = await accountContext(browser, baseURL, merger);
    await enterWorkbench(bing.page);
    await createTask(bing.page, '丙的本机分支');
    // 庚刚进入，在主干位置
    const geng = await accountContext(browser, baseURL, reviewer);
    await enterWorkbench(geng.page);
    await openView(page, '变更请求');
    const topbar = page.getByTestId('admin-header');
    const header = topbar.locator('details[data-disclosure-key="presence"]');
    await expect(header).toHaveAttribute('data-count', '4', live);
    await header.locator('summary').click();
    await expect(presenceOf(page, editor.id)).toHaveAttribute('data-branch-id', p.taskId, live);
    await expect(presenceOf(page, merger.id)).toBeVisible();
    await expect(presenceOf(page, merger.id)).not.toHaveAttribute('data-branch-id', /.*/);
    await expect(presenceOf(page, merger.id)).not.toContainText('丙的本机分支');
    await expect(presenceOf(page, merger.id)).toContainText(t('在线'));
    await expect(presenceOf(page, reviewer.id)).toContainText(t('在线'));
    await expect(presenceOf(page, reviewer.id)).not.toHaveAttribute('data-branch-id', /.*/);
    // 位置只是提示：名单行上没有操作入口，我的分支里没有甲的分支
    await expect(presence(page).locator('a, button, input, select')).toHaveCount(0);
    expect(await branchMenuNames(page)).not.toContain('甲的已推送分支');
    await expect(page.locator('.collaboration').getByRole('heading', { name: t('工作台'), exact: true })).toHaveCount(
      0
    );
    await expect(page.locator('details[data-disclosure-key="presence"]')).toHaveCount(1);
    await expect(notificationBell(page)).toBeVisible();
    await expect(header).not.toHaveAttribute('data-compact', 'true');
    const syncBox = (await topbar.getByTestId('sync-action').boundingBox())!;
    const countBox = (await header.locator('summary').boundingBox())!;
    expect(countBox.x).toBeGreaterThanOrEqual(syncBox.x + syncBox.width);
    await page.setViewportSize({ width: 760, height: 900 });
    await expect(header).toHaveAttribute('data-compact', 'true', live);
    await expect(header.locator('summary')).toHaveText(t('{v0} 人在线', { v0: 4 }));
    await expect(page.locator('details[data-disclosure-key="presence"]')).toHaveCount(1);
    await expect(notificationBell(page)).toBeVisible();
    if (!(await presence(page).isVisible())) await header.locator('summary').click();
    await expect(presence(page).locator('li[data-user-id]')).toHaveCount(4);
    await expect(presenceOf(page, editor.id)).toHaveAttribute('data-branch-id', p.taskId);
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(presence(page)).toBeVisible();
    const panel = (await presence(page).boundingBox())!;
    expect(panel.x).toBeGreaterThanOrEqual(0);
    expect(panel.x + panel.width).toBeLessThanOrEqual(375);
    await header.locator('summary').press('Escape');
    await expect(presence(page)).toBeHidden();
    for (const side of [jia, bing, geng]) await side.context.close();
  }
);
