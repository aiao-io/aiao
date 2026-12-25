import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { diffRecords } from '../../../../../packages/rx-collaboration/src/changes.js';
import type { Records } from '../../../../../packages/rx-collaboration/src/model.js';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  act,
  bilingual,
  enterWorkbench,
  exchangeCommit,
  login,
  mentionMember,
  openPr,
  openPrTab,
  openView,
  rows,
  scope,
  state,
  t
} from '../support/index.js';

/**
 * 在改动上评论与审核、讨论的通知分类（ADMIN-US-263 AC#8，交付阶段第 1 步）的三端用例：三个 Playwright 项目跑同一份文件，中文与英文各一遍。
 * 作者甲是编辑者，乙是审核者，丙是合并者，丁由管理员担任（通知只看收件人是不是有效、持有查看权的成员，与他持有的其余权限无关）。
 * 评论、提及与回复走界面（改动行上的 `change-comment`、评论框 `change-composer`、正文里输入 `@` 选的 `pr-mention-option`）；退回修改、丁的回复与合并经命令入口
 * （与界面上的同一条命令）。通知按收件人经只读投影逐条核对：类别、所在的变更请求与载荷（只有标识）。
 */

/** 一个账号的页面与用户标识。 */
interface Side {
  page: Page;
  id: string;
}
/** 经命令入口送审的一条变更请求：送审时的合并预览、分支头与那一刻的主干头。 */
interface Request {
  id: string;
  title: string;
  candidateId: string;
  source: string;
  target: string;
}

/** 一条资产分类（共同起点里没有它时是新增）。 */
const category = (id: string, name: string, description?: string): Records => ({
  [id]: { entity: 'AssetCategory', fields: description === undefined ? { name } : { name, description } }
});
/** 在此刻的主干上建分支、推送一个版本再送审（服务端在同一事务里生成合并预览）。 */
async function submitted(side: Side, fixture: RoleFixture, title: string, before: Records, after: Records) {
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
        diffRecords(before, after, () => 'assets')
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
  return { id, title, candidateId: String(result['candidateId']), source, target: head } satisfies Request;
}
/** 一条审核结论；`expectedRevision` 是审核者在这条变更请求上已有的结论数。 */
const conclusion = (request: Request, decision: 'approve' | 'request_changes', expectedRevision = 0) => ({
  type: 'review',
  prId: request.id,
  candidateId: request.candidateId,
  expectedSource: request.source,
  decision,
  reason: decision === 'approve' ? '' : '名称再核对一下',
  expectedRevision
});
/** 合并一条变更请求送审时的合并预览。 */
const merging = (request: Request) => ({
  type: 'merge',
  prId: request.id,
  candidateId: request.candidateId,
  expectedSource: request.source,
  expectedTarget: request.target
});
/** 本人收到的通知（通知投影只返回本人的），按写入顺序。 */
const noticesOf = (page: Page, fixture: RoleFixture) =>
  rows<{ kind: string; pr_id: string | null; thread_id: string | null; details: Record<string, unknown> }>(
    page,
    fixture,
    `admin_notifications?${scope(fixture.workbench)}&select=kind,pr_id,thread_id,details&order=seq`
  );
/**
 * 本故事核对的四类（被提及、被退回修改、已合并与订阅的「有新动态」）里落在 `requests` 上的，写成 [类别, 变更请求, 载荷]。只看这几条：
 * 准备主干的那条变更请求在批准、合并时同样给它的订阅者写「有新动态」（丙是它的作者，乙批准之后也是订阅者）。
 */
async function discussionNotices(side: Side, fixture: RoleFixture, requests: readonly Request[]) {
  const kinds = new Set(['mentioned', 'returned', 'merged', 'change-request']);
  const ids = new Set(requests.map(request => request.id));
  return (await noticesOf(side.page, fixture))
    .filter(notice => kinds.has(notice.kind) && notice.pr_id !== null && ids.has(notice.pr_id))
    .map(notice => [notice.kind, notice.pr_id, notice.details]);
}
/** 变更请求列表与页面上「标题 · 待审核」那一项。 */
const reviewing = (title: string) => `${title} · ${t('待审核')}`;
/** 别人的命令经实时通道到达停在页面上的人：整轮负载下超过默认的 5 秒。 */
const live = { timeout: 20_000 };
/** 讨论区里正文含 `text` 的那条讨论。 */
const thread = (page: Page, text: string) =>
  page.getByTestId('pr-discussions').locator('[id^="thread-"]').filter({ hasText: text });
/** 一条讨论的标识（元素标识去掉 `thread-` 前缀）。 */
const threadIdOf = async (page: Page, text: string) =>
  (await thread(page, text).getAttribute('id'))!.slice('thread-'.length);

test(
  '在改动上评论：定位自动带上并以记录显示名与字段标签显示，多名提及与回复提及，被提及、被退回修改、有新动态与已合并通知各到其人且操作者不收（ADMIN-US-263 AC#8）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { admin, editor, reviewer, merger, viewer } = fixture.accounts;
    await login(page, admin);
    await enterWorkbench(page);
    const ding: Side = { page, id: admin.id };
    const jiaSide = await accountContext(browser, baseURL, editor);
    const yiSide = await accountContext(browser, baseURL, reviewer);
    const bingSide = await accountContext(browser, baseURL, merger);
    const viewerSide = await accountContext(browser, baseURL, viewer);
    const jia: Side = { page: jiaSide.page, id: editor.id };
    const yi: Side = { page: yiSide.page, id: reviewer.id };
    const bing: Side = { page: bingSide.page, id: merger.id };
    // 主干上一条分类；甲的变更请求改它的名称与说明两个字段
    const recordId = randomUUID();
    const name = `评论基线-${recordId.slice(0, 8)}`;
    const base = category(recordId, name, '原说明');
    const seed = await submitted(bing, fixture, '登记评论基线', {}, base);
    await act(yi.page, space, conclusion(seed, 'approve'));
    await act(bing.page, space, merging(seed));
    const renamed = `${name}（改）`;
    const request = await submitted(jia, fixture, '改两个字段', base, category(recordId, renamed, '新说明'));
    // 甲另一条已获批准、条件全部满足的变更请求（乙批准时成为它的订阅者）
    const other = await submitted(jia, fixture, '另一条调价', {}, category(randomUUID(), `${name}-另`));
    await act(yi.page, space, conclusion(other, 'approve'));

    // 乙在名称那一行点「评论」：发表时不需要填写任何标识，提及丙、丁
    await enterWorkbench(yi.page);
    await openPr(yi.page, reviewing(request.title));
    // 改动行上的评论在改动页签（D-33）
    await openPrTab(yi.page, 'files');
    const record = yi.page.locator(`[data-record-id="${recordId}"]`);
    await record.locator('[data-testid="change-comment"][data-field="name"]').click();
    let composer = yi.page.getByTestId('change-composer');
    await expect(composer.getByRole('textbox')).toBeFocused();
    await composer.getByRole('textbox').fill('名称请再核对');
    for (const member of [merger, admin]) await mentionMember(composer.getByRole('textbox'), member);
    await composer.getByTestId('pr-comment').click();
    await expect(composer).toHaveCount(0, live);
    // 对整条记录、对整条变更请求各一条
    await record.locator('[data-testid="change-comment"]:not([data-field])').click();
    composer = yi.page.getByTestId('change-composer');
    await composer.getByRole('textbox').fill('整条记录的意见');
    await composer.getByTestId('pr-comment').click();
    await expect(composer).toHaveCount(0, live);
    // 整条变更请求的评论框在对话页签（合并框下面）
    await openPrTab(yi.page, 'conversation');
    const general = yi.page.getByTestId('pr-comment-form');
    await general.getByRole('textbox').fill('整条变更请求的意见');
    await general.getByTestId('pr-comment').click();
    // 三条讨论的定位：记录显示名加字段标签、记录显示名、整条变更请求；点定位回到改动里那一行
    await expect(thread(yi.page, '名称请再核对').getByTestId('thread-anchor')).toHaveText(
      `${renamed} · ${t('名称')}`,
      live
    );
    await expect(thread(yi.page, '整条记录的意见').getByTestId('thread-anchor')).toHaveText(renamed, live);
    await expect(thread(yi.page, '整条变更请求的意见').getByTestId('thread-anchor')).toHaveText(
      t('整条变更请求'),
      live
    );
    await expect(thread(yi.page, '整条变更请求的意见').getByTestId('thread-locate')).toHaveCount(0);
    const fieldThread = await threadIdOf(yi.page, '名称请再核对');
    // 「定位到改动」切到改动页签并高亮那一处
    await thread(yi.page, '名称请再核对').getByTestId('thread-locate').click();
    await expect(yi.page.getByTestId('pr-detail')).toHaveAttribute('data-tab', 'files');
    await expect(record.locator('[data-testid="diff-field"][data-field="name"]')).toHaveAttribute(
      'data-highlighted',
      'true'
    );

    // 丙收到一条被提及，点开落在这条讨论上；回复并提及甲
    await enterWorkbench(bing.page);
    await openView(bing.page, '通知');
    const mentioned = bing.page.locator('[data-notice-kind="mentioned"]');
    await expect(mentioned).toHaveCount(1, live);
    await expect(mentioned).toContainText(request.title);
    await expect(mentioned).toContainText(t('{v0} 在讨论里提及了你', { v0: reviewer.email }));
    // 通知行本身是按钮
    await mentioned.click();
    const landed = thread(bing.page, '名称请再核对');
    await expect(landed).toBeInViewport(live);
    const reply = landed.getByRole('textbox', { name: t('回复'), exact: true });
    await reply.fill('已核对，甲再看一下');
    await mentionMember(reply, editor);
    await landed.getByTestId('pr-reply').click();
    await expect(landed).toContainText('已核对，甲再看一下', live);

    // 乙退回修改（成为订阅者）；之后丁在这条讨论里再回复一次；丙合并甲的另一条
    await act(yi.page, space, conclusion(request, 'request_changes'));
    await act(ding.page, space, { type: 'reply', threadId: fieldThread, body: '丁补充一句', mentions: [] });
    await act(bing.page, space, merging(other));

    // 逐人核对：每一步的操作者自己不收这一步的通知，同一事件对同一人只写一条，载荷只有标识
    const checked = [request, other];
    expect(await discussionNotices(jia, fixture, checked)).toEqual([
      ['change-request', other.id, {}],
      ['change-request', request.id, {}],
      ['change-request', request.id, {}],
      ['change-request', request.id, {}],
      ['mentioned', request.id, { actorId: merger.id }],
      ['returned', request.id, { actorId: reviewer.id }],
      ['change-request', request.id, {}],
      ['merged', other.id, { mergedBy: merger.id }]
    ]);
    expect(await discussionNotices(yi, fixture, checked)).toEqual([
      ['change-request', request.id, {}],
      ['change-request', other.id, {}]
    ]);
    expect(await discussionNotices(bing, fixture, checked)).toEqual([
      ['mentioned', request.id, { actorId: reviewer.id }]
    ]);
    expect(await discussionNotices(ding, fixture, checked)).toEqual([
      ['mentioned', request.id, { actorId: reviewer.id }]
    ]);
    const pointed = (await noticesOf(bing.page, fixture)).filter(notice => notice.kind === 'mentioned');
    expect(pointed.map(notice => notice.thread_id)).toEqual([fieldThread]);
    // 甲的通知页按类别写明操作者：谁退回了修改、谁合并了它（称合并人）
    await enterWorkbench(jia.page);
    await openView(jia.page, '通知');
    await expect(jia.page.locator('[data-notice-kind="returned"]')).toContainText(
      t('{v0} 退回了修改', { v0: reviewer.email }),
      live
    );
    await expect(jia.page.locator('[data-notice-kind="merged"]')).toContainText(
      t('{v0} 合并了这条变更请求', { v0: merger.email })
    );
    await expect(jia.page.locator('[data-notice-kind="mentioned"]')).toContainText(
      t('{v0} 在讨论里提及了你', { v0: merger.email })
    );

    // 没有评论权的成员（只读成员）看不到评论入口
    await enterWorkbench(viewerSide.page);
    await openPr(viewerSide.page, reviewing(request.title));
    await expect(viewerSide.page.getByTestId('pr-discussions')).toBeVisible(live);
    for (const testid of ['pr-comment', 'pr-reply', 'pr-mention'])
      await expect(viewerSide.page.getByTestId(testid), testid).toHaveCount(0);
    await openPrTab(viewerSide.page, 'files');
    await expect(viewerSide.page.getByTestId('pr-changes')).toBeVisible(live);
    await expect(viewerSide.page.getByTestId('change-comment')).toHaveCount(0);
    for (const side of [jiaSide, yiSide, bingSide, viewerSide]) await side.context.close();
  }
);
