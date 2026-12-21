import { expect, test, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { roleFixture } from '../fixtures.js';
import {
  accountContext,
  act,
  anotherDevice,
  api,
  bilingual,
  createPr,
  createRecord,
  createTask,
  enterWorkbench,
  exchangeCommit,
  holdRealtime,
  insertCategory,
  login,
  mergedElsewhere,
  openBranch,
  openPr,
  openPrTab,
  openView,
  pullRevision,
  pushBranch,
  pushedElsewhere,
  pushRound,
  renameCategory,
  rows,
  scope,
  state,
  t
} from '../support/index.js';

/**
 * 接替已送审的分支（ADMIN-US-257）在真栈上的服务端断言：按 D-30 本轮只在 React 项目上运行。经界面更新审核中分支的用例在
 * `e2e/shell/branch-update.spec.ts`（「更新入口停用并读出原因」一条：确认框写明变更请求会跟到更新后的分支，更新后变更请求改指接替分支）。
 * 这里只用命令入口：接替登记 `succeed` 改指变更请求、清空合并预览；不是所有者的人调用接替被拒；被接替分支上不能再建变更请求；移交来的分支更新
 * 之后，推送过版本的原所有者仍不能批准（ADMIN-US-254 的两份名单随接替并入）。
 */

test('接替登记改指审核中的变更请求；合并者与管理员替所有者接替被拒；原所有者推送过的版本随名单并入，接替后仍不能批准（AC#1、AC#8，按 D-30 只在 React 上验收）', async ({
  page,
  browser,
  baseURL
}) => {
  test.setTimeout(240_000);
  const fixture = await roleFixture(page.request);
  const editor = fixture.accounts.editor;
  const merger = fixture.accounts.merger;
  // 合并者推送一条分支，移交给编辑者；编辑者接收后送审
  await login(page, merger);
  await enterWorkbench(page);
  const branch = await pushedElsewhere(page, fixture, merger.id, '移交后更新', insertCategory('移交后更新的分类'));
  await act(page, fixture.workbench, {
    type: 'transfer_task',
    taskId: branch.taskId,
    toId: editor.id,
    expectedRevision: 0
  });
  const other = await accountContext(browser, baseURL, editor);
  await act(other.page, fixture.workbench, {
    type: 'answer_transfer',
    taskId: branch.taskId,
    accept: true,
    expectedRevision: 1
  });
  const prId = randomUUID();
  await act(other.page, fixture.workbench, {
    type: 'submit',
    id: prId,
    taskId: branch.taskId,
    title: '移交后更新',
    description: '',
    expectedSource: branch.source
  });
  // 主干前进一个版本（管理员一键合并另一条分支）
  // 夹具的主干保护是需要审核：管理员临时改成无需审核、一键合并后改回
  const admin = await accountContext(browser, baseURL, fixture.accounts.admin);
  const { policy } = await state(admin.page, fixture, fixture.workbench);
  await act(admin.page, fixture.workbench, { type: 'policy', stages: [], expectedVersion: policy.version });
  await mergedElsewhere(admin.page, fixture, fixture.accounts.admin.id, '主干前进', insertCategory('主干前进的分类'));
  await act(admin.page, fixture.workbench, {
    type: 'policy',
    stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }],
    expectedVersion: policy.version + 1
  });
  const head = (await state(page, fixture, fixture.workbench)).head;
  const succession = (id: string) => ({
    type: 'succeed',
    id,
    taskId: branch.taskId,
    expectedHead: branch.source,
    base: head,
    commits: []
  });
  // 不是所有者：合并者（原所有者）与管理员都被拒，变更请求不动
  for (const side of [page, admin.page]) {
    const refused = await api(side, fixture.workbench, succession(randomUUID()));
    expect(refused.status).toBe(403);
  }
  // 所有者接替：变更请求改指接替分支、合并预览清空
  const successorId = randomUUID();
  const result = await act(other.page, fixture.workbench, succession(successorId));
  expect(result).toMatchObject({ prId, succeededFrom: branch.taskId });
  const [pr] = await rows<{ task_id: string; candidate_id: string | null }>(
    page,
    fixture,
    `admin_prs?${scope(fixture.workbench)}&id=eq.${prId}&select=task_id,candidate_id`
  );
  expect(pr).toEqual({ task_id: successorId, candidate_id: null });
  const [successor] = await rows<{ past_owners: string[]; version_authors: string[] }>(
    page,
    fixture,
    `admin_tasks?${scope(fixture.workbench)}&id=eq.${successorId}&select=past_owners,version_authors`
  );
  expect(successor.past_owners).toEqual(expect.arrayContaining([merger.id, editor.id]));
  expect(successor.version_authors).toContain(merger.id);
  // 被接替分支上不能再建变更请求
  const reopened = await api(other.page, fixture.workbench, {
    type: 'pr',
    id: randomUUID(),
    taskId: branch.taskId,
    title: '再来',
    description: '',
    target: 'shared'
  });
  expect(reopened.status).toBe(409);
  // 原所有者（合并者）推送过版本，从未持有接替分支，批准仍被拒
  const approve = await api(page, fixture.workbench, {
    type: 'review',
    prId,
    candidateId: null,
    expectedSource: head,
    decision: 'approve',
    reason: '',
    expectedRevision: 0
  });
  expect(approve.status).toBe(403);
  await other.context.close();
  await admin.context.close();
});

test(
  '接替留痕：更新时保留自己的值记一处「覆盖了主干的更新」，漏掉原分支的一处、多出一处记进「与更新前相比」；审核者在改动上看到标注、被覆盖的主干值与「合并：标题」，只看带标注的可用键盘切换；带自己的原起点或比对结果的接替被拒（AC#2、AC#4 的真栈部分，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(300_000);
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { admin: adminAccount, editor, reviewer } = fixture.accounts;
    const suffix = randomUUID().slice(0, 6);
    const owner = await accountContext(browser, baseURL, editor);
    const admin = await accountContext(browser, baseURL, adminAccount);
    const { policy } = await state(admin.page, fixture, space);
    // 夹具的主干保护是需要审核：管理员临时改成无需审核、一键合并两次后改回
    await act(admin.page, space, { type: 'policy', stages: [], expectedVersion: policy.version });
    const catId = randomUUID();
    const seed = `留痕原名-${suffix}`;
    await mergedElsewhere(admin.page, fixture, adminAccount.id, `留痕种子-${suffix}`, insertCategory(seed, catId));
    const title = `留痕分支-${suffix}`;
    const branch = await pushedElsewhere(owner.page, fixture, editor.id, title, [
      ...renameCategory(catId, seed, '我的取值'),
      ...insertCategory('仅分支的分类')
    ]);
    const renamed = `主干改名-${suffix}`;
    await mergedElsewhere(admin.page, fixture, adminAccount.id, renamed, renameCategory(catId, seed, '主干的取值'));
    await act(admin.page, space, {
      type: 'policy',
      stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }],
      expectedVersion: policy.version + 1
    });
    const prId = randomUUID();
    await act(owner.page, space, {
      type: 'submit',
      id: prId,
      taskId: branch.taskId,
      title,
      description: '',
      expectedSource: branch.source
    });
    const head = (await state(owner.page, fixture, space)).head;
    const replay = exchangeCommit(randomUUID(), head, editor.id, title, [
      ...renameCategory(catId, '主干的取值', '我的取值'),
      ...insertCategory('更新时新增的分类')
    ]);
    const succession = {
      type: 'succeed',
      id: randomUUID(),
      taskId: branch.taskId,
      expectedHead: branch.source,
      base: head,
      commits: [replay]
    };
    // 绕过界面带上自己声明的原起点、自己算的比对结果：按多余属性拒绝，分支与变更请求不变
    for (const extra of [{ originBase: head }, { comparison: { added: 0, missing: 0, changed: 0 } }]) {
      const refused = await api(owner.page, space, { ...succession, ...extra });
      expect(refused.body['error']).toBe('invalid');
    }
    const result = await act(owner.page, space, succession);
    expect(result).toMatchObject({ prId, overrides: 1, mismatches: 2 });
    const [comparison] = await rows<{ counts: Record<string, number>; overrides: number }>(
      owner.page,
      fixture,
      `admin_task_comparisons?${scope(space)}&task_id=eq.${succession.id}&select=counts,overrides`
    );
    expect(comparison).toEqual({ counts: { added: 1, missing: 1, changed: 0 }, overrides: 1 });
    const [pr] = await rows<{ revision: number }>(
      owner.page,
      fixture,
      `admin_prs?${scope(space)}&id=eq.${prId}&select=revision`
    );
    await act(owner.page, space, { type: 'candidate', prId, expectedRevision: pr.revision, resolutions: [] });

    await login(page, reviewer);
    await openPr(page, `${title} · ${t('待审核')}`);
    await openPrTab(page, 'files');
    const changes = page.getByTestId('pr-changes');
    const override = changes.locator('[data-testid="diff-flag"][data-flag="overrides-main"]');
    await expect(override).toHaveCount(1, { timeout: 30_000 });
    await expect(override).toContainText('主干的取值');
    await expect(override).toContainText(t('合并：{v0}', { v0: renamed }));
    await expect(override).not.toContainText(`Merge ${renamed}`);
    await expect(changes.locator('[data-testid="diff-flag"][data-flag="added-on-update"]')).toHaveCount(1);
    const summary = changes.getByTestId('update-compare-summary');
    await expect(summary).toHaveAttribute('data-state', 'differs');
    await expect(summary).toContainText(
      t('与更新前相比：更新时新增 {v0} 处、消失 {v1} 处、取值不同 {v2} 处', { v0: 1, v1: 1, v2: 0 })
    );
    await expect(summary.getByTestId('update-compare-missing')).toHaveCount(1);
    await expect(summary.getByTestId('update-compare-missing')).toContainText('仅分支的分类');
    const filter = changes.getByTestId('diff-flag-filter');
    await expect(filter).toHaveAttribute('aria-pressed', 'false');
    await filter.focus();
    await page.keyboard.press('Enter');
    await expect(changes.getByTestId('diff-flag-filter')).toHaveAttribute('aria-pressed', 'true');
    await expect(changes.getByTestId('diff-record')).toHaveCount(2);
    await owner.context.close();
    await admin.context.close();
  }
);

test(
  '连续两次更新：变更请求指向最新的分支，第一次保留的值在新的合并预览里仍标「覆盖了主干的更新」；审核者从变更请求打开「更新前的历史」逐级回看两次更新之前的版本；审计有两条接替记录，各写明改指、两个处数，技术详情带原分支与新旧起点（AC#3，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(300_000);
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { admin: adminAccount, editor, reviewer } = fixture.accounts;
    const suffix = randomUUID().slice(0, 6);
    const owner = await accountContext(browser, baseURL, editor);
    const admin = await accountContext(browser, baseURL, adminAccount);
    /** 管理员把主干保护改成无需审核、一键合并一条分支、再改回需要审核。 */
    const advanceMain = async (title: string, changes: Parameters<typeof mergedElsewhere>[4]) => {
      const { policy } = await state(admin.page, fixture, space);
      await act(admin.page, space, { type: 'policy', stages: [], expectedVersion: policy.version });
      await mergedElsewhere(admin.page, fixture, adminAccount.id, title, changes);
      await act(admin.page, space, {
        type: 'policy',
        stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }],
        expectedVersion: policy.version + 1
      });
    };
    const catId = randomUUID();
    const seed = `两次更新原名-${suffix}`;
    await advanceMain(`两次更新种子-${suffix}`, insertCategory(seed, catId));
    const title = `两次更新分支-${suffix}`;
    const branch = await pushedElsewhere(owner.page, fixture, editor.id, title, [
      ...renameCategory(catId, seed, '我的取值')
    ]);
    await advanceMain(`两次更新主干改名-${suffix}`, renameCategory(catId, seed, '主干的取值'));
    const prId = randomUUID();
    await act(owner.page, space, {
      type: 'submit',
      id: prId,
      taskId: branch.taskId,
      title,
      description: '',
      expectedSource: branch.source
    });
    // 第一次更新：保留自己的值
    const firstBase = (await state(owner.page, fixture, space)).head;
    const firstReplay = exchangeCommit(randomUUID(), firstBase, editor.id, '第一次更新', [
      ...renameCategory(catId, '主干的取值', '我的取值')
    ]);
    const first = { id: randomUUID(), base: firstBase, head: firstReplay.commitId };
    expect(
      await act(owner.page, space, {
        type: 'succeed',
        id: first.id,
        taskId: branch.taskId,
        expectedHead: branch.source,
        base: firstBase,
        commits: [firstReplay]
      })
    ).toMatchObject({ prId, overrides: 1, mismatches: 0 });
    // 主干又前进（与这条分支不冲突），第二次更新
    await advanceMain(`两次更新无关的分类-${suffix}`, insertCategory(`无关的分类-${suffix}`));
    const secondBase = (await state(owner.page, fixture, space)).head;
    const secondReplay = exchangeCommit(randomUUID(), secondBase, editor.id, '第二次更新', [
      ...renameCategory(catId, '主干的取值', '我的取值')
    ]);
    const second = randomUUID();
    expect(
      await act(owner.page, space, {
        type: 'succeed',
        id: second,
        taskId: first.id,
        expectedHead: first.head,
        base: secondBase,
        commits: [secondReplay]
      })
    ).toMatchObject({ prId, overrides: 1, mismatches: 0, previousBase: firstBase });
    const [pr] = await rows<{ task_id: string; revision: number }>(
      owner.page,
      fixture,
      `admin_prs?${scope(space)}&id=eq.${prId}&select=task_id,revision`
    );
    expect(pr.task_id).toBe(second);
    await act(owner.page, space, { type: 'candidate', prId, expectedRevision: pr.revision, resolutions: [] });

    await login(page, reviewer);
    await openPr(page, `${title} · ${t('待审核')}`);
    // 第一次更新时保留的那处，在新的合并预览里仍标覆盖了主干的更新
    await openPrTab(page, 'files');
    const override = page.getByTestId('pr-changes').locator('[data-testid="diff-flag"][data-flag="overrides-main"]');
    await expect(override).toHaveCount(1, { timeout: 30_000 });
    await expect(override).toContainText('主干的取值');
    // 从变更请求的版本页签打开「更新前的历史」：先是第一次更新出来的分支，「更早」翻到最初的分支
    await openPrTab(page, 'commits');
    await page.getByTestId('pr-prior-history').click();
    const dialog = page.getByTestId('prior-history-dialog');
    await expect(dialog).toHaveAttribute('data-task-id', first.id);
    const versions = dialog.getByTestId('prior-history-list').getByTestId('history-row');
    await expect(versions).toHaveCount(1, { timeout: 30_000 });
    await expect(versions.first()).toContainText('第一次更新');
    await expect(versions.first()).toContainText(editor.email);
    await expect(versions.first().locator('time')).toHaveAttribute('datetime', /T/);
    await dialog.getByTestId('prior-history-earlier').click();
    await expect(dialog).toHaveAttribute('data-task-id', branch.taskId);
    await expect(versions).toHaveCount(1, { timeout: 30_000 });
    await expect(versions.first()).toContainText(title);
    await expect(dialog.getByTestId('prior-history-earlier')).toHaveCount(0);
    for (const testid of ['history-select', 'history-compare', 'history-restore'])
      await expect(dialog.getByTestId(testid)).toHaveCount(0);
    await dialog.getByTestId('prior-history-close').click();

    // 管理员看审计：两条接替记录，各写明变更请求改指与两个处数；技术详情带原分支与新旧起点
    await admin.page.goto('/audit?category=branches');
    await expect(admin.page.getByTestId('audit-load-more').or(admin.page.getByTestId('audit-end'))).toBeVisible();
    const succeeded = admin.page
      .locator('[data-testid="audit-entry"][data-action="succeed"]')
      .filter({ hasText: title });
    await expect(succeeded).toHaveCount(2);
    for (const index of [0, 1]) {
      const entry = succeeded.nth(index);
      await expect(entry).toContainText(
        t('更新了分支 {v0}，变更请求 {v1} 随之改指到更新后的这条分支', { v0: title, v1: title })
      );
      await expect(entry.getByTestId('audit-entry-actor')).toHaveText(editor.email);
      await expect(entry.getByTestId('audit-entry-overrides')).toContainText(
        t('覆盖了主干的更新 {v0} 处，与更新前不一致 {v1} 处', { v0: 1, v1: 0 })
      );
      await entry.getByTestId('audit-entry-details').locator('summary').click();
    }
    // 新的在上：第二次更新的原分支是第一次更新出来的那条，起点从第一次的新起点换到第二次的
    const details = (index: number) => succeeded.nth(index).getByTestId('audit-entry-details');
    for (const id of [second, first.id, firstBase, secondBase]) await expect(details(0)).toContainText(id);
    for (const id of [first.id, branch.taskId, firstBase]) await expect(details(1)).toContainText(id);
    await owner.context.close();
    await admin.context.close();
  }
);

test(
  '更新前合并预览上的讨论：评论与已解决的必须处理讨论仍在原处、标为历史位置，展开看到更新前那份预览里的值；必须处理的讨论因结果变化重新打开、合并条件写明未满足；新评论定位到新的合并预览（AC#6，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(300_000);
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { admin: adminAccount, editor, reviewer } = fixture.accounts;
    const suffix = randomUUID().slice(0, 6);
    const owner = await accountContext(browser, baseURL, editor);
    const admin = await accountContext(browser, baseURL, adminAccount);
    const advanceMain = async (title: string, changes: Parameters<typeof mergedElsewhere>[4]) => {
      const { policy } = await state(admin.page, fixture, space);
      await act(admin.page, space, { type: 'policy', stages: [], expectedVersion: policy.version });
      await mergedElsewhere(admin.page, fixture, adminAccount.id, title, changes);
      await act(admin.page, space, {
        type: 'policy',
        stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }],
        expectedVersion: policy.version + 1
      });
    };
    const catId = randomUUID();
    const seed = `讨论原名-${suffix}`;
    await advanceMain(`讨论种子-${suffix}`, insertCategory(seed, catId));
    const title = `讨论分支-${suffix}`;
    const only = `讨论仅分支-${suffix}`;
    const branch = await pushedElsewhere(owner.page, fixture, editor.id, title, [
      ...renameCategory(catId, seed, '更新前的取值'),
      ...insertCategory(only)
    ]);
    const prId = randomUUID();
    await act(owner.page, space, {
      type: 'submit',
      id: prId,
      taskId: branch.taskId,
      title,
      description: '',
      expectedSource: branch.source
    });
    const prRow = async () =>
      (
        await rows<{ candidate_id: string; revision: number }>(
          owner.page,
          fixture,
          `admin_prs?${scope(space)}&id=eq.${prId}&select=candidate_id,revision`
        )
      )[0];
    const before = (await prRow()).candidate_id;
    const thread = (id: string, candidateId: string, required: boolean, body: string) =>
      act(admin.page, space, {
        type: 'thread',
        id,
        prId,
        candidateId,
        recordId: catId,
        field: 'name',
        body,
        required,
        mentions: []
      });
    const [comment, required, fresh] = [randomUUID(), randomUUID(), randomUUID()];
    await thread(comment, before, false, '这个名称要再核对');
    await thread(required, before, true, '名称必须与台账一致');
    await act(admin.page, space, { type: 'resolve_thread', threadId: required, resolved: true, expectedRevision: 0 });
    // 主干把同一字段改成别的值；作者更新时用主干的，接替分支不再改这个字段
    await advanceMain(`讨论主干改名-${suffix}`, renameCategory(catId, seed, '主干的取值'));
    const head = (await state(owner.page, fixture, space)).head;
    await act(owner.page, space, {
      type: 'succeed',
      id: randomUUID(),
      taskId: branch.taskId,
      expectedHead: branch.source,
      base: head,
      commits: [exchangeCommit(randomUUID(), head, editor.id, title, insertCategory(only))]
    });
    const regenerated = await act(owner.page, space, {
      type: 'candidate',
      prId,
      expectedRevision: (await prRow()).revision,
      resolutions: []
    });
    expect(regenerated['reopenedThreads']).toEqual([required]);
    const after = (await prRow()).candidate_id;
    expect(after).not.toBe(before);

    await login(page, reviewer);
    await openPr(page, `${title} · ${t('待审核')}`);
    const commentBox = page.locator(`#thread-${comment}`);
    await expect(commentBox).toHaveAttribute('data-position', 'history', { timeout: 30_000 });
    await expect(commentBox).toContainText(t('历史位置'));
    await commentBox.locator('summary', { hasText: t('查看评论锚定版本') }).click();
    await expect(commentBox.getByTestId('thread-anchored-value')).toHaveText('更新前的取值', { timeout: 30_000 });
    const requiredBox = page.locator(`#thread-${required}`);
    await expect(requiredBox).toHaveAttribute('data-position', 'history');
    await expect(requiredBox).toHaveAttribute('data-resolved', 'false');
    await expect(requiredBox).toContainText(t('未解决'));
    await requiredBox.locator('summary', { hasText: t('查看评论锚定版本') }).click();
    await expect(requiredBox.getByTestId('thread-anchored-value')).toHaveText('更新前的取值', { timeout: 30_000 });
    await expect(page.locator('[data-testid="merge-condition"][data-condition="threads"]')).toHaveAttribute(
      'data-state',
      'unmet'
    );
    // 对同一字段发一条新评论：定位到新的合并预览
    await thread(fresh, after, false, '更新后再看一次');
    const freshBox = page.locator(`#thread-${fresh}`);
    await expect(freshBox).toHaveAttribute('data-position', 'current', { timeout: 30_000 });
    await expect(freshBox).toContainText(t('当前版本'));
    await freshBox.locator('summary', { hasText: t('查看评论锚定版本') }).click();
    await expect(freshBox.getByTestId('thread-anchored-value')).toHaveText('主干的取值', { timeout: 30_000 });
    await owner.context.close();
    await admin.context.close();
  }
);

/** 同一账号的另一台设备在同一条分支上推了一个版本（保存一条分类），本机还没检查到它。 */
async function pushFromAnotherDevice(browser: Browser, page: Page, baseURL: string | undefined, branch: string) {
  const other = await anotherDevice(browser, page, baseURL);
  const device = await other.newPage();
  await device.goto('/');
  await enterWorkbench(device);
  await openBranch(device, branch);
  await createRecord(device, '资产分类', { 分类名: '另一台设备的' });
  await pushBranch(device);
  await other.close();
}

test(
  '审核中的分支分叉后「另存为新分支」：原变更请求仍指向原分支、来源版本不变，原分支不是已被接替；新分支没有变更请求，为它新建的是另一条变更请求，不继承原来的讨论与审核历史（AC#7，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(300_000);
    const realtime = await holdRealtime(page);
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '审核中的原分支');
    await createRecord(page, '资产分类', { 分类名: '起点' });
    await pushBranch(page);
    const original = (await state(page, fixture, space)).tasks.find(task => task.name === '审核中的原分支')!;
    const prId = randomUUID();
    const submitted = await act(page, space, {
      type: 'submit',
      id: prId,
      taskId: original.id,
      title: '审核中的原分支',
      description: '',
      expectedSource: original.head
    });
    // 原变更请求上有一条讨论与一个批准
    const reviewer = await accountContext(browser, baseURL, fixture.accounts.reviewer);
    await act(reviewer.page, space, {
      type: 'thread',
      id: randomUUID(),
      prId,
      candidateId: null,
      recordId: null,
      field: null,
      body: '原分支上的讨论',
      required: false,
      mentions: []
    });
    await act(reviewer.page, space, {
      type: 'review',
      prId,
      candidateId: submitted['candidateId'],
      expectedSource: original.head,
      decision: 'approve',
      reason: '',
      expectedRevision: 0
    });
    // 分叉：另一台设备推了一个版本，本机还没检查到时又保存并推送
    realtime.mute({ pinWorkspaceRow: true });
    await pushFromAnotherDevice(browser, page, baseURL, '审核中的原分支');
    await createRecord(page, '资产分类', { 分类名: '本机的' });
    await pushRound(page);
    realtime.unmute();
    const cloudHead = (
      await rows<{ head: string }>(page, fixture, `admin_tasks?${scope(space)}&id=eq.${original.id}&select=head`)
    )[0]!.head;
    await openView(page, '我的修改');
    const diverged = page.locator('[data-testid="attention-item"][data-kind="diverged"]');
    await expect(diverged).toHaveAttribute('data-branch-id', original.id, { timeout: 30_000 });
    await diverged.locator('[data-testid="attention-action"][data-action="fork"]').click();
    const dialog = page.getByTestId('attention-fork-dialog');
    await dialog.getByTestId('attention-fork-name').fill('另存的新分支');
    await dialog.getByTestId('attention-fork-confirm').click();
    await expect(page.getByTestId('my-changes').getByTestId('attention-result')).toHaveAttribute(
      'data-kind',
      'success',
      { timeout: 30_000 }
    );

    // 原变更请求仍指向原分支，来源版本不变；原分支不是已被接替
    const [pr] = await rows<{ task_id: string }>(
      page,
      fixture,
      `admin_prs?${scope(space)}&id=eq.${prId}&select=task_id`
    );
    expect(pr.task_id).toBe(original.id);
    const [kept] = await rows<{ head: string; succeeded_by: string | null }>(
      page,
      fixture,
      `admin_tasks?${scope(space)}&id=eq.${original.id}&select=head,succeeded_by`
    );
    expect(kept).toEqual({ head: cloudHead, succeeded_by: null });
    // 新分支没有变更请求
    const [forked] = await rows<{ id: string; origin_task_id: string }>(
      page,
      fixture,
      `admin_tasks?${scope(space)}&name=eq.${encodeURIComponent('另存的新分支')}&select=id,origin_task_id`
    );
    expect(forked.origin_task_id).toBe(original.id);
    expect(await rows(page, fixture, `admin_prs?${scope(space)}&task_id=eq.${forked.id}&select=id`)).toEqual([]);
    // 为新分支送审：另一条变更请求，不继承原来的讨论与审核历史
    await createPr(page);
    const [fresh] = await rows<{ id: string }>(
      page,
      fixture,
      `admin_prs?${scope(space)}&task_id=eq.${forked.id}&select=id`
    );
    expect(fresh.id).not.toBe(prId);
    expect(await rows(page, fixture, `admin_threads?${scope(space)}&pr_id=eq.${fresh.id}&select=id`)).toEqual([]);
    expect(await rows(page, fixture, `admin_reviews?${scope(space)}&pr_id=eq.${fresh.id}&select=id`)).toEqual([]);
    expect(await rows(page, fixture, `admin_threads?${scope(space)}&pr_id=eq.${prId}&select=id`)).toHaveLength(1);
    await reviewer.context.close();
  }
);

test(
  '接替没有让任何原本不能批准的人变得可以批准：合并者、管理员与只有审核权的审核者在分支页没有切换（因此没有「更新分支」），各自的接替登记被拒、来源不变；作者更新并重新生成合并预览后批准自己的变更请求被拒，重新打开原分支上已关闭的旧变更请求被拒；合并者仍可以在合并预览里处理冲突；移交来的那条分支更新之后，原所有者没有批准入口、直接调用被拒（AC#8 收尾，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(360_000);
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { admin: adminAccount, editor, merger, reviewer } = fixture.accounts;
    const suffix = randomUUID().slice(0, 6);
    const admin = await accountContext(browser, baseURL, adminAccount);
    // 我（编辑者）同时持有审核权
    const [member] = await rows<{ generation: number }>(
      admin.page,
      fixture,
      `admin_members?${scope(space)}&user_id=eq.${editor.id}&select=generation`
    );
    await act(admin.page, space, {
      type: 'member',
      userId: editor.id,
      permissions: [...new Set([...fixture.permissions.editor, 'review'])],
      active: true,
      expectedGeneration: member.generation
    });
    const { policy } = await state(admin.page, fixture, space);
    await act(admin.page, space, { type: 'policy', stages: [], expectedVersion: policy.version });
    const catId = randomUUID();
    await mergedElsewhere(admin.page, fixture, adminAccount.id, `资格种子-${suffix}`, insertCategory('C0', catId));
    const protect = async () =>
      act(admin.page, space, {
        type: 'policy',
        stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }],
        expectedVersion: (await state(admin.page, fixture, space)).policy.version
      });
    const unprotect = async () =>
      act(admin.page, space, {
        type: 'policy',
        stages: [],
        expectedVersion: (await state(admin.page, fixture, space)).policy.version
      });
    await protect();

    // 我的分支：先有一条已关闭的旧变更请求，再送审一条
    const me = await accountContext(browser, baseURL, editor);
    const title = `资格分支-${suffix}`;
    const branch = await pushedElsewhere(me.page, fixture, editor.id, title, renameCategory(catId, 'C0', '我的C'));
    const oldPr = randomUUID();
    await act(me.page, space, {
      type: 'pr',
      id: oldPr,
      taskId: branch.taskId,
      title,
      description: '',
      target: 'shared'
    });
    await act(me.page, space, {
      type: 'pr_state',
      prId: oldPr,
      status: 'review',
      expectedRevision: await pullRevision(me.page, space, oldPr)
    });
    await act(me.page, space, {
      type: 'pr_state',
      prId: oldPr,
      status: 'closed',
      expectedRevision: await pullRevision(me.page, space, oldPr)
    });
    const prId = randomUUID();
    await act(me.page, space, {
      type: 'submit',
      id: prId,
      taskId: branch.taskId,
      title,
      description: '',
      expectedSource: branch.source
    });
    // 另一条：合并者推送过版本并送审，随后移交给我
    await login(page, merger);
    await enterWorkbench(page);
    const handed = await pushedElsewhere(
      page,
      fixture,
      merger.id,
      `移交来的-${suffix}`,
      insertCategory(`移交来的-${suffix}`)
    );
    const handedPr = randomUUID();
    await act(page, space, {
      type: 'submit',
      id: handedPr,
      taskId: handed.taskId,
      title: `移交来的-${suffix}`,
      description: '',
      expectedSource: handed.source
    });
    await act(page, space, { type: 'transfer_task', taskId: handed.taskId, toId: editor.id, expectedRevision: 0 });
    await act(me.page, space, { type: 'answer_transfer', taskId: handed.taskId, accept: true, expectedRevision: 1 });
    // 主干前进一个版本（与两条分支都不冲突）
    await unprotect();
    await mergedElsewhere(
      admin.page,
      fixture,
      adminAccount.id,
      `主干前进-${suffix}`,
      insertCategory(`主干前进-${suffix}`)
    );
    await protect();
    const head = (await state(me.page, fixture, space)).head;
    const succession = (taskId: string, expectedHead: string, changes: ReturnType<typeof insertCategory>) => ({
      type: 'succeed',
      id: randomUUID(),
      taskId,
      expectedHead,
      base: head,
      commits: [exchangeCommit(randomUUID(), head, editor.id, title, changes)]
    });

    // 合并者、管理员与审核者：分支页里这条分支只读（没有切换，也就没有「更新分支」），接替登记被拒、来源不变
    const reviewerSide = await accountContext(browser, baseURL, reviewer);
    for (const side of [page, admin.page, reviewerSide.page]) {
      await enterWorkbench(side);
      await side.getByTestId('space-branches').first().click();
      const row = side
        .getByTestId('branches-team')
        .getByTestId('branch-row')
        .filter({ has: side.locator('[data-user-content]', { hasText: new RegExp(`^${title}$`) }) });
      await expect(row).toHaveCount(1, { timeout: 30_000 });
      await expect(row.getByTestId('branch-row-switch')).toHaveCount(0);
      const refused = await api(
        side,
        space,
        succession(branch.taskId, branch.source, renameCategory(catId, 'C0', '我的C'))
      );
      expect(refused.status, JSON.stringify(refused.body)).toBe(403);
    }
    const [unchanged] = await rows<{ task_id: string }>(
      me.page,
      fixture,
      `admin_prs?${scope(space)}&id=eq.${prId}&select=task_id`
    );
    expect(unchanged.task_id).toBe(branch.taskId);

    // 我更新分支并重新生成合并预览，再绕过界面批准自己的变更请求：被拒
    const mine = succession(branch.taskId, branch.source, renameCategory(catId, 'C0', '我的C'));
    await act(me.page, space, mine);
    const prRow = async (id: string) =>
      (
        await rows<{ task_id: string; revision: number; status: string; candidate_id: string | null }>(
          me.page,
          fixture,
          `admin_prs?${scope(space)}&id=eq.${id}&select=task_id,revision,status,candidate_id`
        )
      )[0]!;
    const regenerated = await act(me.page, space, {
      type: 'candidate',
      prId,
      expectedRevision: (await prRow(prId)).revision,
      resolutions: []
    });
    const ownApprove = await api(me.page, space, {
      type: 'review',
      prId,
      candidateId: regenerated['candidateId'],
      expectedSource: mine.commits[0]!.commitId,
      decision: 'approve',
      reason: '',
      expectedRevision: 0
    });
    expect(ownApprove.status, JSON.stringify(ownApprove.body)).toBe(403);
    // 重新打开原分支上已关闭的旧变更请求：被拒，原分支上没有进行中的变更请求
    const reopen = await api(me.page, space, {
      type: 'pr_state',
      prId: oldPr,
      status: 'review',
      expectedRevision: (await prRow(oldPr)).revision
    });
    expect(reopen.status, JSON.stringify(reopen.body)).toBe(409);
    expect((await prRow(oldPr)).status).toBe('closed');
    expect(
      await rows(me.page, fixture, `admin_prs?${scope(space)}&task_id=eq.${branch.taskId}&status=eq.review&select=id`)
    ).toEqual([]);

    // 主干在同一字段上又前进：合并者仍可以在合并预览里处理冲突
    await unprotect();
    await mergedElsewhere(
      admin.page,
      fixture,
      adminAccount.id,
      `主干改C-${suffix}`,
      renameCategory(catId, 'C0', '主干的C')
    );
    await protect();
    const resolved = await api(page, space, {
      type: 'candidate',
      prId,
      expectedRevision: (await prRow(prId)).revision,
      resolutions: [{ key: `${catId}/name`, choice: 'target' }]
    });
    expect(resolved.status, JSON.stringify(resolved.body)).toBe(200);

    // 移交来的那条分支：我更新并重新生成合并预览；原所有者（合并者）没有批准入口，直接调用被拒
    const handedNext = succession(handed.taskId, handed.source, insertCategory(`移交来的-${suffix}`));
    handedNext.base = (await state(me.page, fixture, space)).head;
    handedNext.commits = [
      exchangeCommit(
        randomUUID(),
        handedNext.base,
        editor.id,
        `移交来的-${suffix}`,
        insertCategory(`移交来的-${suffix}`)
      )
    ];
    await act(me.page, space, handedNext);
    const handedCandidate = await act(me.page, space, {
      type: 'candidate',
      prId: handedPr,
      expectedRevision: (await prRow(handedPr)).revision,
      resolutions: []
    });
    await openPr(page, `移交来的-${suffix} · ${t('待审核')}`);
    await expect(page.getByTestId('pr-review-ineligible')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('pr-approve')).toHaveCount(0);
    const formerOwner = await api(page, space, {
      type: 'review',
      prId: handedPr,
      candidateId: handedCandidate['candidateId'],
      expectedSource: handedNext.commits[0]!.commitId,
      decision: 'approve',
      reason: '',
      expectedRevision: 0
    });
    expect(formerOwner.status, JSON.stringify(formerOwner.body)).toBe(403);
    for (const side of [admin, me, reviewerSide]) await side.context.close();
  }
);

test(
  '绕过界面上传的接替版本比更新前少 1 处修改、另有 1 处没有冲突的字段取值不同：审核者看到「消失 1 处、取值不同 1 处」，消失的那处列出记录标题、字段标签与更新前的值，取值不同的那处标出并显示更新前的值（AC#4 丙，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(240_000);
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { admin: adminAccount, editor, reviewer } = fixture.accounts;
    const suffix = randomUUID().slice(0, 6);
    const admin = await accountContext(browser, baseURL, adminAccount);
    const { policy } = await state(admin.page, fixture, space);
    await act(admin.page, space, { type: 'policy', stages: [], expectedVersion: policy.version });
    const [kept, dropped] = [randomUUID(), randomUUID()];
    const names = { kept: `留下的分类-${suffix}`, dropped: `漏掉的分类-${suffix}` };
    await mergedElsewhere(admin.page, fixture, adminAccount.id, `丙的种子-${suffix}`, [
      ...insertCategory(names.kept, kept),
      ...insertCategory(names.dropped, dropped)
    ]);
    const owner = await accountContext(browser, baseURL, editor);
    const title = `丙的分支-${suffix}`;
    const describe = (id: string, from: string | null, to: string) => [
      {
        namespace: 'assets',
        entity: 'AssetCategory',
        entityId: id,
        operation: 'update' as const,
        patch: { description: to },
        inversePatch: { description: from }
      }
    ];
    const branch = await pushedElsewhere(owner.page, fixture, editor.id, title, [
      ...describe(kept, null, '更新前的说明'),
      ...describe(dropped, null, '漏掉的说明')
    ]);
    // 主干前进一个版本（不碰这两条分类）
    await mergedElsewhere(
      admin.page,
      fixture,
      adminAccount.id,
      `丙的主干-${suffix}`,
      insertCategory(`丙的主干-${suffix}`)
    );
    await act(admin.page, space, {
      type: 'policy',
      stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }],
      expectedVersion: policy.version + 1
    });
    const prId = randomUUID();
    await act(owner.page, space, {
      type: 'submit',
      id: prId,
      taskId: branch.taskId,
      title,
      description: '',
      expectedSource: branch.source
    });
    // 绕过界面的接替版本：漏掉一处、另一处取值不同
    const head = (await state(owner.page, fixture, space)).head;
    const successorId = randomUUID();
    const result = await act(owner.page, space, {
      type: 'succeed',
      id: successorId,
      taskId: branch.taskId,
      expectedHead: branch.source,
      base: head,
      commits: [exchangeCommit(randomUUID(), head, editor.id, title, describe(kept, null, '更新后的说明'))]
    });
    expect(result).toMatchObject({ prId, mismatches: 2 });
    const [pr] = await rows<{ revision: number }>(
      owner.page,
      fixture,
      `admin_prs?${scope(space)}&id=eq.${prId}&select=revision`
    );
    await act(owner.page, space, { type: 'candidate', prId, expectedRevision: pr.revision, resolutions: [] });

    await login(page, reviewer);
    await openPr(page, `${title} · ${t('待审核')}`);
    await openPrTab(page, 'files');
    const changes = page.getByTestId('pr-changes');
    const summary = changes.getByTestId('update-compare-summary');
    await expect(summary).toHaveAttribute('data-state', 'differs', { timeout: 30_000 });
    await expect(summary).toContainText(
      t('与更新前相比：更新时新增 {v0} 处、消失 {v1} 处、取值不同 {v2} 处', { v0: 0, v1: 1, v2: 1 })
    );
    const missing = summary.getByTestId('update-compare-missing');
    await expect(missing).toHaveCount(1);
    await expect(missing).toHaveAttribute('data-record-id', dropped);
    for (const text of [names.dropped, '漏掉的说明']) await expect(missing).toContainText(text);
    const changed = changes.locator('[data-testid="diff-flag"][data-flag="changed-on-update"]');
    await expect(changed).toHaveCount(1);
    await expect(changed).toHaveText(t('取值与更新前不同：更新前「{v0}」', { v0: '更新前的说明' }));
    await owner.context.close();
    await admin.context.close();
  }
);
