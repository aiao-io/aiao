import { expect, test, type APIRequestContext, type Browser, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { diffRecords } from '../../../../../packages/rx-collaboration/src/changes.js';
import { testPointsKey } from '../../../../../packages/rx-collaboration/src/client/test-points.js';
import type { ChangeSet, Records } from '../../../../../packages/rx-collaboration/src/model.js';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  act,
  bilingual,
  branchChip,
  branchMenuNames,
  checkUpdates,
  countCommands,
  createRecord,
  createTask,
  editRecord,
  enterWorkbench,
  exchangeCommit,
  expectForbidden,
  expectList,
  expectUnpushed,
  freshOtp,
  historyDetail,
  historyList,
  historyRow,
  insertCategory,
  login,
  mergedElsewhere,
  openBranch,
  openVersion,
  openVersionByAddress,
  openView,
  pullBranch,
  pushBranch,
  rows,
  rpc,
  scope,
  secondTab,
  state,
  syncGroup,
  t,
  uiLanguage
} from '../support/index.js';

/**
 * 版本历史与恢复（ADMIN-US-258）的三端用例：三个 Playwright 项目跑同一份文件（AC#11），带 `@bilingual` 的用例中文与英文各一遍。
 *
 * 历史页签的左栏 `history-page` 列待拉取的版本 `my-changes-incoming-row` 与当前分支已有的版本 `history-row`。
 * 点一行或经地址按标识打开（`openVersionByAddress`，从审计等处跳来）：右栏 `history-detail` 是
 * 这个版本的详情——版本头（`history-origin`、`history-records`、`history-not-pulled`、恢复入口 `history-restore` 与停用原因
 * `history-restore-reason`、「查看这个版本的完整数据」`my-changes-full-data` 与完整数据 `my-changes-full`），下面是改动的记录与选中记录的字段
 * 差异——与修改页签是同一份组件（2026-12-11）：清单 `my-changes-list`（树形的文件夹 `my-changes-folder`、行 `my-changes-row`，`data-record-id`）、
 * 详情 `my-changes-record` 里的字段行 `my-changes-field`（`data-field`、`data-changed`）。确认框 `history-restore-confirm`。历史页签的地址是
 * `/my-changes/history`（2026-12-11 起页签用路径），旧地址 `/history` 换成它，按位置看别的分支取消了。
 *
 * 主干的版本由管理员绕过界面合并进去（`mergedElsewhere`，与一键合并同一条命令），分支上的版本经命令入口推送。
 * 单测与集成测试已覆盖、这里不重复的：待拉取组的「继续载入」（`my-changes-history.spec.ts`）、数据模式不认识的版本被拒
 * （`controller.spec.ts` 的提示与 `team-tasks.spec.ts` 的零变化）、记录数读取函数的权限矩阵（`read-projections.integration.spec.ts`）。
 */

/** 资产与分类的命名空间（`diffRecords` 的第三个参数）。 */
const assets = () => 'assets';
/** 历史页签里某个版本的那一行（待拉取的与此设备已有的都算）。 */
const row = historyRow;
/** 此设备已有的版本行。 */
const allRows = (page: Page) => historyList(page).getByTestId('history-row');
const confirmBox = (page: Page) => page.getByTestId('history-restore-confirm');
/** 版本详情里点一条改动的记录，交回它的字段差异；`changed` 时只取改了的字段。 */
async function detailFields(page: Page, recordId: string) {
  const detail = historyDetail(page);
  const record = detail.locator(`[data-testid="my-changes-row"][data-record-id="${recordId}"]`);
  await expect(record).toBeVisible({ timeout: 20_000 });
  await record.click();
  await expect(record).toHaveAttribute('aria-selected', 'true');
  return detail.getByTestId('my-changes-record');
}
const changedField = (diff: Locator, name: string) =>
  diff.locator(`[data-testid="my-changes-field"][data-field="${name}"][data-changed="true"]`);
/** 合并版本在界面上的标题与人物（与 `versionLabel()` 同样拼法；标题是用户内容，不经翻译）。 */
const mergeTitle = (title: string) => t('合并：{v0}', { v0: title });
const person = (role: '合并人' | '作者', email: string) => t('{v0}：{v1}', { v0: t(role), v1: email });
/** 恢复出的新分支的名称：「恢复到」加那个版本的说明。 */
const restoredName = (title: string) => t('恢复到 {v0}', { v0: mergeTitle(title) });
const branchName = (name: string) => t('分支：{v0}', { v0: name });

/** 经地址打开一个已拉取的版本并点「恢复到此版本」，交回确认框。 */
async function openRestore(page: Page, id: string) {
  const detail = await openVersionByAddress(page, id);
  const entry = detail.getByTestId('history-restore');
  await expect(entry).not.toHaveAttribute('aria-disabled', 'true');
  await entry.click();
  await expect(confirmBox(page)).toBeVisible();
  return confirmBox(page);
}

/** 在历史页签对一个主干版本恢复并确认，等位置切到新分支。 */
async function restore(page: Page, id: string, name: string) {
  await openView(page, '历史');
  const dialog = await openRestore(page, id);
  await dialog.getByTestId('history-restore-accept').click();
  await expect(branchChip(page)).toContainText(branchName(name), { timeout: 30_000 });
}

/**
 * 管理员（无需审核的工作台）绕过界面依次合并若干个版本，交回各自合并之后的主干头。每次都新开上下文登录，验证码用过即失效，
 * 所以每次向夹具服务签出新的（`request` 取调用方页面的）。
 */
async function mergedVersions(
  request: APIRequestContext,
  browser: Browser,
  baseURL: string | undefined,
  fixture: RoleFixture,
  versions: readonly (readonly [string, ChangeSet[]])[]
): Promise<string[]> {
  const admin = await accountContext(browser, baseURL, await freshOtp(request, fixture.accounts.admin));
  await enterWorkbench(admin.page);
  const heads: string[] = [];
  for (const [name, changes] of versions) {
    await mergedElsewhere(admin.page, fixture, fixture.accounts.admin.id, name, changes);
    heads.push((await state(admin.page, fixture, fixture.workbench)).head);
  }
  await admin.context.close();
  return heads;
}

/** 以 `page` 的会话绕过界面登记一条分支并推送几个首尾相接的版本，交回分支标识与各版本（先推的在前）。 */
async function pushedVersions(
  page: Page,
  fixture: RoleFixture,
  authorId: string,
  name: string,
  versions: readonly (readonly [string, ChangeSet[]])[]
) {
  const space = fixture.workbench;
  const { head } = await state(page, fixture, space);
  const taskId = randomUUID();
  const commits = versions.reduce<ReturnType<typeof exchangeCommit>[]>(
    (chain, [message, changes]) => [
      ...chain,
      exchangeCommit(randomUUID(), chain.at(-1)?.commitId ?? head, authorId, message, changes)
    ],
    []
  );
  await act(page, space, { type: 'upload', register: { name, base: head }, taskId, expectedHead: head, commits });
  return { taskId, versions: commits.map(commit => commit.commitId) };
}

/**
 * 主干上依次合并的三个版本（AC#3、AC#4 的 V1、V2、V3）：V1 新增资产 r（价格 100）与两条分类 k、d；V2 把 r 的价格改成 120 并新增资产 s；
 * V3 把 r 的价格改回 100、改了 r 的名称并删掉分类 d。V1 与 V3 之间的净差异是 3 条记录：r 只有名称，s 为新增，d 为删除。
 * 资产的分类是必填的关联（缺了合并检查不通过），r 与 s 都归在 k 下。
 */
function trunkRecords() {
  const [r, s, k, d] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const v1: Records = {
    [r]: { entity: 'Asset', fields: { name: '工作站', status: '在用', purchasePrice: 100, categoryId: k } },
    [k]: { entity: 'AssetCategory', fields: { name: '办公' } },
    [d]: { entity: 'AssetCategory', fields: { name: '旧分类' } }
  };
  const v2: Records = {
    ...v1,
    [r]: { entity: 'Asset', fields: { ...v1[r]!.fields, purchasePrice: 120 } },
    [s]: { entity: 'Asset', fields: { name: '打印机', status: '闲置', categoryId: k } }
  };
  const v3: Records = { ...v2, [r]: { entity: 'Asset', fields: { ...v1[r]!.fields, name: '图形工作站' } } };
  delete v3[d];
  return { ids: { r, s, k, d }, v1, v2, v3 };
}

/** 无需审核的工作台，主干上已合并「起点」「调价」「改回」三个版本（{@link trunkRecords}）；交回夹具、记录与三个版本。 */
async function trunkOfThree(page: Page, browser: Browser, baseURL: string | undefined) {
  const fixture = await roleFixture(page.request, 0, 'none');
  const records = trunkRecords();
  const [v1, v2, v3] = await mergedVersions(page.request, browser, baseURL, fixture, [
    ['起点', diffRecords({}, records.v1, assets)],
    ['调价', diffRecords(records.v1, records.v2, assets)],
    ['改回', diffRecords(records.v2, records.v3, assets)]
  ]);
  return { fixture, records: records.ids, versions: { v1: v1!, v2: v2!, v3: v3! } };
}

/** 编辑者进入工作台（首次载入即拉取到此刻的主干），在分支 A 上保存 2 项修改、不推送。 */
async function editorOnA(page: Page, fixture: RoleFixture) {
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, 'A');
  await createRecord(page, '资产分类', { 分类名: 'A甲' });
  await createRecord(page, '资产分类', { 分类名: 'A乙' });
  await expectUnpushed(page, 2);
}

/** 恢复用的注入点：`__restoreMode` 为 throw 时抛错一次（之后放行），为 hold 时停住并在页面上记标记，经 `__releaseRestore()` 放行。 */
async function restoreHook(page: Page) {
  await page.addInitScript(key => {
    const hooks = globalThis as unknown as { __restoreMode?: string; __releaseRestore?: () => void };
    Object.assign(globalThis, {
      [key]: {
        'restore-switched': () => {
          const mode = hooks.__restoreMode;
          if (mode === 'throw') {
            hooks.__restoreMode = 'pass';
            return Promise.reject(new Error('注入的本机写入失败'));
          }
          if (mode !== 'hold') return Promise.resolve();
          document.documentElement.dataset['testPoint'] = 'restore-switched';
          return new Promise<void>(resolve => {
            hooks.__releaseRestore = resolve;
          });
        }
      }
    });
  }, testPointsKey);
}
const restoreMode = (page: Page, mode: 'throw' | 'hold') =>
  page.evaluate(value => Object.assign(globalThis, { __restoreMode: value }), mode);

test(
  '只读成员看主干历史（AC#1、AC#8）：3 个尚未拉取的合并版本新的在上，每行写「合并：〈标题〉」、合并人、来自哪条分支、时间与改了几条记录并标明尚未拉取；展开有逐字段改动与只读的完整数据，可点到来源分支；对比可用、没有恢复入口。只读成员与审核者绕过界面登记与上传都被拒绝，非成员读不到版本、改动与计数',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request, 1, 'none');
    const space = fixture.workbench;
    const { admin, viewer, reviewer } = fixture.accounts;
    const [r, k, d] = [randomUUID(), randomUUID(), randomUUID()];
    const start: Records = {
      [r]: { entity: 'Asset', fields: { name: '工作站', status: '在用', purchasePrice: 100, categoryId: k } },
      [k]: { entity: 'AssetCategory', fields: { name: '办公' } },
      [d]: { entity: 'AssetCategory', fields: { name: '旧分类' } }
    };
    const priced: Records = {
      ...start,
      [r]: { entity: 'Asset', fields: { ...start[r]!.fields, purchasePrice: 120 } },
      [k]: { entity: 'AssetCategory', fields: { name: '办公', description: '日常办公' } }
    };
    const cleaned: Records = { ...priced };
    delete cleaned[d];
    const renamed: Records = { ...cleaned, [k]: { entity: 'AssetCategory', fields: { name: '办公室' } } };
    await mergedVersions(page.request, browser, baseURL, fixture, [['起点', diffRecords({}, start, assets)]]);
    // 只读成员先进入工作台（拉取到「起点」），之后主干再合并 3 个版本
    await login(page, viewer);
    await enterWorkbench(page);
    const [tiaojia, qingli, gaiming] = await mergedVersions(page.request, browser, baseURL, fixture, [
      ['调价', diffRecords(start, priced, assets)],
      ['清理', diffRecords(priced, cleaned, assets)],
      ['改名', diffRecords(cleaned, renamed, assets)]
    ]);
    await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
    await openView(page, '历史');
    // 待拉取的 3 个合并版本在上、新的在前，各行标明尚未拉取，下面保留已经拉取的起点
    await expect(row(page, gaiming!)).toBeVisible({ timeout: 20_000 });
    expect(
      await historyList(page)
        .getByTestId('my-changes-incoming-row')
        .evaluateAll(nodes => nodes.map(node => node.getAttribute('data-version-id')))
    ).toEqual([gaiming, qingli, tiaojia]);
    await expect(allRows(page)).toHaveCount(1);
    await expect(allRows(page)).toContainText(mergeTitle('起点'));
    const expected = [
      [gaiming!, '改名', 1],
      [qingli!, '清理', 1],
      [tiaojia!, '调价', 2]
    ] as const;
    for (const [id, title, records] of expected) {
      await expect(row(page, id)).toHaveAttribute('data-pulled', 'false');
      await expect(row(page, id).getByTestId('my-changes-incoming-pending')).toHaveText(t('尚未拉取'));
      await expect(row(page, id)).toContainText(mergeTitle(title));
      await expect(row(page, id)).toContainText(person('合并人', admin.email));
      await expect(row(page, id).locator('time')).toHaveCount(1);
      // 点一行：右栏写明来自哪条分支、改了几条记录与尚未拉取到此设备
      const detail = await openVersion(page, id);
      await expect(detail.getByTestId('history-not-pulled')).toHaveText(t('尚未拉取到此设备'));
      await expect(detail.getByTestId('history-origin')).toHaveText(t('来自分支「{v0}」', { v0: title }), {
        timeout: 20_000
      });
      await expect(detail.getByTestId('history-records')).toHaveText(t('改了 {v0} 条记录', { v0: records }), {
        timeout: 20_000
      });
    }
    // 两种界面都没有停用的「直接推送」字样（英文界面查术语表登记的英文停用说法 direct push）；中文界面另查没有英文的版本说明前缀
    const tab = page.getByTestId('my-changes');
    if (uiLanguage() === 'zh') await expect(tab).not.toContainText('Merge');
    await expect(tab).not.toContainText(uiLanguage() === 'zh' ? '直接推送' : /direct push/i);
    // 「调价」：改动的记录与逐字段的改前与改后，完整数据只读；没有改写或删除历史的入口
    await openVersion(page, tiaojia!);
    await expect(changedField(await detailFields(page, r), 'purchasePrice')).toBeVisible();
    await expect(changedField(await detailFields(page, k), 'description')).toBeVisible();
    await historyDetail(page).getByTestId('my-changes-full-data').click();
    const full = historyDetail(page).getByTestId('my-changes-full');
    await expect(full).toContainText('工作站');
    await expect(full.locator('input, textarea, select')).toHaveCount(0);
    await expect(page.getByTestId('history-restore')).toHaveCount(0);
    // 只读成员拉取之后待拉取清空
    await pullBranch(page);
    await expect(historyList(page).getByTestId('my-changes-incoming-row')).toHaveCount(0, { timeout: 20_000 });
    // 只看当前分支：旧的历史页地址带别的分支标识也只落到历史页签，不按位置列出那条分支
    const branch = (await state(page, fixture, space)).tasks.find(task => task.name === '调价')!;
    await page.goto(`/history?branch=${branch.id}`);
    await expect(page).toHaveURL(/\/my-changes\/history$/, { timeout: 20_000 });
    await expect(page.getByTestId('history-position')).toHaveCount(0);
    await expect(allRows(page)).toHaveCount(4);
    await expect(allRows(page).first()).toHaveAttribute('data-version-id', gaiming!);
    await expect(historyDetail(page)).toHaveAttribute('data-version-id', gaiming!);
    // 绕过界面（AC#8）：只读成员与审核者登记分支、上传版本都被拒绝，云端不变
    const probes = async (side: Page, authorId: string) => {
      const { head } = await state(side, fixture, space);
      const id = randomUUID();
      await expectForbidden(side, fixture, space, { type: 'task', id, name: '越权恢复', expectedHead: head });
      await expectForbidden(side, fixture, space, {
        type: 'upload',
        taskId: id,
        register: { name: '越权恢复', base: head },
        expectedHead: head,
        commits: [exchangeCommit(randomUUID(), head, authorId, '越权恢复', insertCategory('越权'))]
      });
    };
    await probes(page, viewer.id);
    const reviewerSide = await accountContext(browser, baseURL, reviewer);
    await enterWorkbench(reviewerSide.page);
    await openView(reviewerSide.page, '历史');
    const seen = await openVersionByAddress(reviewerSide.page, gaiming!);
    await expect(seen.getByTestId('my-changes-row')).toHaveCount(1, { timeout: 20_000 });
    await expect(reviewerSide.page.getByTestId('history-restore')).toHaveCount(0);
    await probes(reviewerSide.page, reviewer.id);
    await reviewerSide.context.close();
    // 不是工作台成员的账号：读不到任何版本、改动或计数
    const outsider = await accountContext(browser, baseURL, fixture.extra[0]!);
    const where = { p_team_id: space.teamId, p_app_id: space.appId };
    expect(await rows(outsider.page, fixture, `admin_commits?${scope(space)}&select=id`)).toEqual([]);
    for (const [fn, args] of [
      ['admin_commit_change_counts', { ...where, p_commit_ids: [tiaojia, qingli, gaiming] }],
      ['admin_commit_changes', { ...where, p_commit_ids: [tiaojia, qingli, gaiming], p_record_ids: null }]
    ] as const) {
      const response = await rpc(outsider.page, fixture, fn, args);
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      expect(response.body).toBeNull();
    }
    await outsider.context.close();
  }
);

test('短窗口里向下滚动右侧详情和完整数据，左侧历史的位置与选中版本保持不变', async ({ page, browser, baseURL }) => {
  const { fixture, versions } = await trunkOfThree(page, browser, baseURL);
  await login(page, fixture.accounts.viewer);
  await enterWorkbench(page);
  await openView(page, '历史');
  const detail = await openVersion(page, versions.v1);
  await expect(detail.getByTestId('my-changes-field').first()).toBeVisible();
  await page.setViewportSize({ width: 1360, height: 400 });
  const left = page.getByTestId('my-changes-sidebar-list');
  const position = () => left.evaluate(node => [node.getBoundingClientRect().top, node.scrollTop]);
  const before = await position();
  const scrollRight = async (target: Locator) => {
    await target.hover();
    await page.mouse.wheel(0, 800);
    await page.waitForTimeout(200);
    await page.mouse.wheel(0, 800);
    await page.waitForTimeout(200);
    expect(await position()).toEqual(before);
    await expect(row(page, versions.v1)).toHaveAttribute('data-selected', 'true');
  };
  await scrollRight(detail.getByTestId('my-changes-record'));
  await detail.getByTestId('my-changes-full-data').click();
  const full = detail.getByTestId('my-changes-full');
  await scrollRight(full);
  expect(await full.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
});

test('当前分支的历史按新到旧显示，点一行查看逐字段改动，其他分支的提交不混入列表', async ({
  page,
  browser,
  baseURL
}) => {
  test.slow();
  const fixture = await roleFixture(page.request, 0, 'none');
  const { editor, merger } = fixture.accounts;
  await login(page, editor);
  await enterWorkbench(page);
  const q = randomUUID();
  const first: Records = { [q]: { entity: 'AssetCategory', fields: { name: 'q甲', description: '甲说明' } } };
  const second: Records = { [q]: { entity: 'AssetCategory', fields: { name: 'q甲', description: '乙说明' } } };
  const third: Records = { [q]: { entity: 'AssetCategory', fields: { name: 'q乙', description: '甲说明' } } };
  const x = await pushedVersions(page, fixture, editor.id, 'X', [
    ['X 第一版', diffRecords({}, first, assets)],
    ['X 第二版', diffRecords(first, second, assets)],
    ['X 第三版', diffRecords(second, third, assets)]
  ]);
  const colleague = await accountContext(browser, baseURL, merger);
  await enterWorkbench(colleague.page);
  const p = await pushedVersions(colleague.page, fixture, merger.id, 'P', [
    ['P 第一版', insertCategory('P甲')],
    ['P 第二版', insertCategory('P乙')]
  ]);
  await mergedElsewhere(colleague.page, fixture, merger.id, 'M', insertCategory('M甲'));
  await colleague.context.close();
  await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
  // 切到 X（此设备没有它时先取回）：历史只看当前分支
  await openBranch(page, 'X');
  await openView(page, '历史');
  await expect(allRows(page)).toHaveCount(3);
  expect(await allRows(page).evaluateAll(rows => rows.map(row => row.dataset['versionId']))).toEqual(
    [...x.versions].reverse()
  );
  for (const id of p.versions) await expect(row(page, id)).toHaveCount(0);
  const detail = await openVersion(page, x.versions[1]!);
  await expect(detail.getByTestId('history-records')).toHaveText(t('改了 {v0} 条记录', { v0: 1 }), { timeout: 20_000 });
  await expect(changedField(await detailFields(page, q), 'description')).toBeVisible();
  await expect(detail.getByTestId('history-outside')).toHaveCount(0);
  await expect(detail.getByTestId('history-restore')).toHaveAttribute('data-disabled-reason', 'branch-version');
  // 带同事分支标识的旧地址：落到当前分支（X）的历史页签，没有位置选择器
  await page.goto(`/history?branch=${p.taskId}`);
  await expect(page).toHaveURL(/\/my-changes\/history$/, { timeout: 20_000 });
  await expect(page.getByTestId('history-position')).toHaveCount(0);
  await expect(allRows(page)).toHaveCount(3);
  await expect(allRows(page).first()).toHaveAttribute('data-version-id', x.versions[2]!);
});

test(
  '恢复（AC#4、AC#5）：本机分支继承主干的 V3 到 V1；最新版本的恢复入口停用；对 V1 恢复先取消零变化，确认后切到「恢复到 合并：起点」、仅在此设备、↑3、数据等于 V1；切回 A 两项修改都在，主干不变。主干再前进 1 个版本后，那一行标明尚未拉取、恢复入口提示先拉取，确认框写明落后 1 个版本',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const { fixture, versions } = await trunkOfThree(page, browser, baseURL);
    const { v1, v3 } = versions;
    await editorOnA(page, fixture);
    await openView(page, '历史');
    await expect(allRows(page)).toHaveCount(3);
    await expect(allRows(page).first()).toHaveAttribute('data-version-id', v3);
    await expect(historyDetail(page)).toHaveAttribute('data-version-id', v3);
    await expectUnpushed(page, 2);
    await expect(branchChip(page)).toContainText(branchName('A'));
    // 最新版本：经地址打开，恢复入口停用并读出原因
    const head = await openVersionByAddress(page, v3);
    const latest = head.getByTestId('history-restore');
    await expect(latest).toHaveAttribute('aria-disabled', 'true');
    await expect(latest).toHaveAttribute('data-disabled-reason', 'latest');
    await expect(head.getByTestId('history-restore-reason')).toHaveText(
      t('这就是此设备主干的最新版本，没有需要恢复的改动')
    );
    // 对 V1 恢复：确认框写明后果；先取消，零变化
    const name = restoredName('起点');
    const before = await state(page, fixture, fixture.workbench);
    let dialog = await openRestore(page, v1);
    await expect(dialog.getByTestId('history-restore-name')).toHaveText(
      t('会新建一条分支「{v0}」，数据恢复成这个版本时的样子', { v0: name })
    );
    await expect(dialog.getByTestId('history-restore-undo')).toHaveText(
      t('会撤销这个版本之后 {v0} 个版本带来的改动', { v0: 2 })
    );
    await expect(dialog.getByTestId('history-restore-keep')).toHaveText(t('不改动主干与当前分支，历史一行不少'));
    await expect(dialog.getByTestId('history-restore-push')).toHaveText(
      t('不会自动推送：恢复出的修改推送并合并后才进入主干')
    );
    await expect(dialog.getByTestId('history-restore-behind')).toHaveCount(0);
    await dialog.getByTestId('history-restore-cancel').click();
    await expect(confirmBox(page)).toHaveCount(0);
    await expect(branchChip(page)).toContainText(branchName('A'));
    await expectUnpushed(page, 2);
    // 确认：位置切到新分支，仅在此设备，↑3，结果提示写明新分支名、3 项修改与下一步是推送
    dialog = await openRestore(page, v1);
    await dialog.getByTestId('history-restore-accept').click();
    await expect(branchChip(page)).toContainText(branchName(name), { timeout: 30_000 });
    await expect(branchChip(page)).toContainText(t('仅在此设备'));
    await expect(
      page.getByText(t('已恢复到新分支「{v0}」：{v1} 项修改，下一步是推送', { v0: name, v1: 3 }), { exact: true })
    ).toBeVisible();
    await expectUnpushed(page, 3);
    await expectList(page, '资产', 'name', ['工作站']);
    await expectList(page, '资产分类', 'name', ['办公', '旧分类']);
    await openView(page, '我的修改');
    await expect(page.getByTestId('my-changes').getByTestId('my-changes-row')).toHaveCount(3);
    // 切回 A：两项修改都在；主干头与云端的分支没有变化
    await openBranch(page, 'A');
    await expectUnpushed(page, 2);
    await expectList(page, '资产分类', 'name', ['办公', 'A甲', 'A乙']);
    const after = await state(page, fixture, fixture.workbench);
    expect(after.head).toBe(before.head);
    expect(after.tasks).toEqual(before.tasks);
    // 主干再前进 1 个版本：那一行标明尚未拉取、恢复入口提示先拉取；确认框写明落后 1 个版本并给出先拉取
    const [v4] = await mergedVersions(page.request, browser, baseURL, fixture, [['新增', insertCategory('新增分类')]]);
    await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
    await openView(page, '历史');
    await expect(row(page, v4!)).toHaveAttribute('data-pulled', 'false', { timeout: 20_000 });
    await expect(row(page, v4!).getByTestId('my-changes-incoming-pending')).toHaveText(t('尚未拉取'));
    const ahead = await openVersion(page, v4!);
    await expect(ahead.getByTestId('history-not-pulled')).toHaveText(t('尚未拉取到此设备'));
    await expect(ahead.getByTestId('history-restore')).toHaveAttribute('data-disabled-reason', 'not-pulled');
    await expect(ahead.getByTestId('history-restore-reason')).toHaveText(t('这个版本尚未拉取到此设备：先拉取再恢复'));
    await expect(ahead.getByTestId('history-pull')).toBeVisible();
    dialog = await openRestore(page, v1);
    await expect(dialog.getByTestId('history-restore-behind')).toContainText(
      t('此设备的主干落后云端 {v0} 个版本：恢复以此设备的主干为准', { v0: 1 })
    );
    await expect(dialog.getByTestId('history-restore-pull')).toBeVisible();
    await expect(dialog.getByTestId('history-restore-undo')).toHaveText(
      t('会撤销这个版本之后 {v0} 个版本带来的改动', { v0: 2 })
    );
    await dialog.getByTestId('history-restore-cancel').click();
    await expect(branchChip(page)).toContainText(branchName('A'));
    await expectUnpushed(page, 2);
  }
);

test('再恢复一次（AC#9）：第二条恢复分支的名称末尾加序号；在它上面另改 1 项、保存并推送照常成功，恢复的修改与新改的都在云端；第一条放弃全部修改后回到「主干」，不再出现在分支菜单里', async ({
  page,
  browser,
  baseURL
}) => {
  test.slow();
  const { fixture, versions } = await trunkOfThree(page, browser, baseURL);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  const name = restoredName('起点');
  await restore(page, versions.v1, name);
  await expectUnpushed(page, 3);
  const second = `${name} 2`;
  await restore(page, versions.v1, second);
  await expectUnpushed(page, 3);
  expect((await branchMenuNames(page)).filter(item => item.startsWith(name)).sort()).toEqual([name, second].sort());
  // 恢复之后继续编辑：另改 1 项并保存，推送照常可用
  await editRecord(page, '资产分类', ['name', '办公'], { 分类名: ['办公', '办公室'] });
  await expectUnpushed(page, 4);
  await pushBranch(page);
  const pushed = (await state(page, fixture, fixture.workbench)).tasks.find(task => task.name === second);
  expect(pushed).toBeDefined();
  await expect(branchChip(page)).not.toContainText(t('仅在此设备'));
  // 第一条放弃全部修改：回到「主干」，这条分支不再出现
  await openBranch(page, name);
  await expectUnpushed(page, 3);
  await openView(page, '我的修改');
  await page.getByTestId('my-changes').getByTestId('my-changes-discard').click();
  await page.getByTestId('my-changes-discard-dialog').getByTestId('my-changes-discard-confirm').click();
  await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk', { timeout: 20_000 });
  expect(await branchMenuNames(page)).not.toContain(name);
});

test('两个标签页（AC#6）：恢复写入本机时失败，回到恢复前的分支、不留下新分支、提示可重试；再恢复一次，恢复期间另一个标签页显示进行中，结束后不刷新即跟到新分支，↑N 相同', async ({
  page,
  browser,
  baseURL
}) => {
  test.slow();
  await restoreHook(page);
  const { fixture, versions } = await trunkOfThree(page, browser, baseURL);
  await editorOnA(page, fixture);
  const other = await secondTab(page, '/');
  await enterWorkbench(other);
  await expect(branchChip(other)).toContainText(branchName('A'));
  const name = restoredName('起点');
  // 被拒绝：注入点抛错一次
  await restoreMode(page, 'throw');
  await openView(page, '历史');
  const dialog = await openRestore(page, versions.v1);
  await dialog.getByTestId('history-restore-accept').click();
  await expect(page.getByText(t('操作没有完成：发生了未预期的错误，可以再试一次'))).toBeVisible({ timeout: 20_000 });
  await expect(branchChip(page)).toContainText(branchName('A'));
  await expectUnpushed(page, 2);
  expect((await branchMenuNames(page)).some(item => item.startsWith(name))).toBe(false);
  // 重试：停在注入点时另一个标签页显示进行中，放行后两个标签页都在新分支上
  await restoreMode(page, 'hold');
  await openView(page, '历史');
  const again = await openRestore(page, versions.v1);
  await again.getByTestId('history-restore-accept').click();
  await expect(page.locator('html')).toHaveAttribute('data-test-point', 'restore-switched', { timeout: 20_000 });
  await expect(other.getByTestId('space-gate')).toHaveAttribute('data-reason', 'busy', { timeout: 10_000 });
  await page.evaluate(() => (globalThis as unknown as { __releaseRestore: () => void }).__releaseRestore());
  await expect(branchChip(page)).toContainText(branchName(name), { timeout: 30_000 });
  await expectUnpushed(page, 3);
  await expect(branchChip(other)).toContainText(branchName(name), { timeout: 20_000 });
  await expectUnpushed(other, 3);
  await expect(other.getByTestId('space-gate')).toHaveCount(0);
});

test('恢复途中关闭标签页（AC#10）：注入点停在新分支已建好并切过去、尚未登记进本机记录的那一步，关页后重开，位置回到 A、两项修改都在，分支菜单里没有那条未完成的恢复分支；随后可以重新恢复', async ({
  page,
  browser,
  baseURL
}) => {
  test.slow();
  await restoreHook(page);
  const { fixture, versions } = await trunkOfThree(page, browser, baseURL);
  await editorOnA(page, fixture);
  await restoreMode(page, 'hold');
  await openView(page, '历史');
  const dialog = await openRestore(page, versions.v1);
  await dialog.getByTestId('history-restore-accept').click();
  await expect(page.locator('html')).toHaveAttribute('data-test-point', 'restore-switched', { timeout: 20_000 });
  // 关闭页面，在同一浏览器上下文里重新打开（同一登录会话、同一本机库，不带注入点）
  const context = page.context();
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto('/');
  await enterWorkbench(reopened);
  await expect(branchChip(reopened)).toContainText(branchName('A'), { timeout: 20_000 });
  await expectUnpushed(reopened, 2);
  await expectList(reopened, '资产分类', 'name', ['办公', 'A甲', 'A乙']);
  const name = restoredName('起点');
  expect((await branchMenuNames(reopened)).some(item => item.startsWith(name))).toBe(false);
  await openView(reopened, '我的修改');
  await expect(reopened.getByTestId('my-changes').getByTestId('my-changes-row')).toHaveCount(2);
  // 重新恢复：结果同 AC#4
  await restore(reopened, versions.v1, name);
  await expectUnpushed(reopened, 3);
  await expectList(reopened, '资产', 'name', ['工作站']);
});

test('离线（AC#7）：离线前已打开历史页，离线后待拉取组写明离线前检查到的结果；经地址按标识打开已读过的版本照常可读，没读过的版本读不到详情；恢复照常完成、不发命令，联网后不自动推送。离线冷启动后打开历史页写明离线、不用空列表表示没有历史', async ({
  page,
  browser,
  baseURL
}) => {
  test.slow();
  const { fixture, versions } = await trunkOfThree(page, browser, baseURL);
  const { v1, v2 } = versions;
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await expect(page.locator('.collaboration')).toHaveAttribute('data-offline-ready', 'true', { timeout: 30_000 });
  await openView(page, '历史');
  // 离线前经地址读过 V1 的详情（改了几条记录与改动）
  const seen = await openVersionByAddress(page, v1);
  await expect(seen.getByTestId('history-records')).toHaveText(t('改了 {v0} 条记录', { v0: 3 }), { timeout: 20_000 });
  await expect(seen.getByTestId('my-changes-row')).toHaveCount(3, { timeout: 20_000 });
  const commands = countCommands(page.context());
  await page.context().setOffline(true);
  await expect(page.getByTestId('my-changes-incoming')).toContainText(t('当前离线：显示的是离线前检查到的结果'));
  // 已读过的 V1 照常可读；没读过的 V2 读不到详情（不显示空详情）
  const read = await openVersionByAddress(page, v1);
  await expect(read.getByTestId('my-changes-row')).toHaveCount(3);
  await page.evaluate(version => {
    window.history.replaceState(null, '', `/my-changes/history?version=${encodeURIComponent(version)}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, v2);
  await expect(historyDetail(page).getByTestId('history-needs-online')).toHaveText(t('需要联网才能读取这个版本的改动'));
  // 恢复照常完成：结果是一条仅在此设备的分支，不发命令
  const name = restoredName('起点');
  const dialog = await openRestore(page, v1);
  await dialog.getByTestId('history-restore-accept').click();
  await expect(branchChip(page)).toContainText(branchName(name), { timeout: 30_000 });
  await expect(branchChip(page)).toContainText(t('仅在此设备'));
  await expectUnpushed(page, 3);
  expect(commands()).toBe(0);
  // 恢复联网后不自动推送
  await page.context().setOffline(false);
  await page.waitForTimeout(2000);
  await expectUnpushed(page, 3);
  expect(commands()).toBe(0);
  // 离线冷启动后第一次打开历史（旧地址落到「我的修改」页的历史页签）：待拉取组写明离线，没有行
  const context = page.context();
  await context.setOffline(true);
  for (const open of context.pages()) await open.close();
  const cold = await context.newPage();
  await cold.goto('/history');
  await expect(cold).toHaveURL(/\/my-changes\/history$/, { timeout: 20_000 });
  await expect(cold.getByTestId('my-changes-incoming')).toContainText(t('当前离线：显示的是离线前检查到的结果'), {
    timeout: 20_000
  });
  await expect(cold.getByTestId('history-row')).toHaveCount(0);
  await context.setOffline(false);
});

test(
  '「我的修改」页的历史页签（AC#12）：待拉取的版本单列在当前分支的历史上方；点待拉取的本分支一行右栏是逐字段改动、只读且恢复入口停用（写明原因），点待拉取的主干版本写明尚未拉取与先拉取，地址不离开本页；拉取后主干两个版本落地、待拉取里不再出现，X 的云端新版本与本机未推送修改成真分叉、进「需要处理」且未推送的 1 项不受影响；切回主干显示拉取后的历史',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request, 0, 'none');
    const space = fixture.workbench;
    const { editor } = fixture.accounts;
    await mergedVersions(page.request, browser, baseURL, fixture, [['起点', insertCategory('起点分类')]]);
    await login(page, editor);
    await enterWorkbench(page);
    await createTask(page, 'X');
    await createRecord(page, '资产分类', { 分类名: 'X甲' });
    await pushBranch(page, 'X 第一版');
    await createRecord(page, '资产分类', { 分类名: 'X乙' });
    await pushBranch(page, 'X 第二版');
    await createRecord(page, '资产分类', { 分类名: 'X丙' });
    await expectUnpushed(page, 1);
    // X 在另一台设备上多了 1 个版本（绕过界面推送），主干另有 2 个新版本
    const x = (await state(page, fixture, space)).tasks.find(task => task.name === 'X')!;
    const elsewhere = exchangeCommit(
      randomUUID(),
      x.head,
      editor.id,
      '另一台设备上的版本',
      insertCategory('另一台设备的')
    );
    await act(page, space, {
      type: 'upload',
      register: null,
      taskId: x.id,
      expectedHead: x.head,
      commits: [elsewhere]
    });
    const [, m2] = await mergedVersions(page.request, browser, baseURL, fixture, [
      ['主干甲', insertCategory('主干甲')],
      ['主干乙', insertCategory('主干乙')]
    ]);
    await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
    const mine = page.getByTestId('my-changes');
    const historyTab = async () => {
      await openView(page, '我的修改');
      await mine.locator('[data-testid="my-changes-tab"][data-tab="history"]').click();
      await expect(page.getByTestId('history-page')).toBeVisible();
    };
    await historyTab();
    const incoming = mine.getByTestId('my-changes-incoming-row');
    await expect(incoming).toHaveCount(3, { timeout: 30_000 });
    await expect(mine.locator('[data-testid="my-changes-incoming-row"][data-group="main"]')).toHaveCount(2);
    await expect(mine.locator('[data-testid="my-changes-incoming-row"][data-group="branch"]')).toHaveCount(1);
    await expect(mine.getByTestId('my-changes-incoming-pending')).toHaveCount(3);
    await expect(allRows(page)).toHaveCount(3);
    await expect(allRows(page).first()).toContainText('X 第二版');
    await expect(allRows(page).last()).toContainText(mergeTitle('起点'));
    // 点待拉取的本分支一行：右栏是逐字段改动，只读；分支上的版本恢复入口停用并写明原因
    const branchDetail = await openVersion(page, elsewhere.commitId);
    await expect(branchDetail.getByTestId('my-changes-row')).toHaveCount(1, { timeout: 20_000 });
    await expect(branchDetail.locator('input, textarea, select')).toHaveCount(0);
    await expect(branchDetail.getByTestId('history-restore')).toHaveAttribute('data-disabled-reason', 'branch-version');
    await expect(branchDetail.getByTestId('history-restore-reason')).toHaveText(
      t('分支上的版本不能恢复：只能恢复到主干上的版本')
    );
    // 点一个待拉取的主干版本：右栏写明尚未拉取到此设备，恢复入口提示先拉取（历史并进本页之后不再跳到别的页面）
    const incomingDetail = await openVersion(page, m2!);
    await expect(incomingDetail.getByTestId('history-not-pulled')).toHaveText(t('尚未拉取到此设备'));
    await expect(incomingDetail.getByTestId('my-changes-row')).toHaveCount(1, { timeout: 20_000 });
    await expect(incomingDetail.getByTestId('history-restore')).toHaveAttribute('data-disabled-reason', 'not-pulled');
    await expect(page).toHaveURL(/\/my-changes\/history$/);
    // 回到页签拉取：主干两个版本落地；X 的云端新版本与本机的未推送修改成真分叉（ADMIN-US-232），分支版本暂不落地、
    // 进「需要处理」，本机的 1 项修改不受影响
    await historyTab();
    await pullBranch(page);
    await expect(mine.locator('[data-testid="my-changes-incoming-row"][data-group="main"]')).toHaveCount(0);
    // 分叉的分支版本留在待拉取里，需要处理写明两条出路
    await expect(mine.locator('[data-testid="my-changes-incoming-row"][data-group="branch"]')).toHaveCount(1);
    await expect(mine.getByTestId('my-changes-incoming-pending')).toHaveCount(1);
    const attention = mine.getByTestId('attention-item');
    await expect(attention).toHaveCount(1);
    await expect(attention).toHaveAttribute('data-kind', 'diverged');
    await expect(attention.locator('[data-testid="attention-action"][data-action="fork"]')).toBeVisible();
    await expect(attention.locator('[data-testid="attention-action"][data-action="discard-follow"]')).toBeVisible();
    await expectUnpushed(page, 1);
    // 切回主干，只列此设备的主干历史。
    await branchChip(page).click();
    await page
      .getByTestId('branch-menu')
      .getByTestId('branch-menu-item')
      .filter({ hasText: new RegExp(`^${t('主干')}$`) })
      .click();
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
    await historyTab();
    await expect(allRows(page)).toHaveCount(3);
    await expect(allRows(page).first()).toHaveAttribute('data-version-id', m2!);
    await expect(mine.getByTestId('my-changes-incoming-row')).toHaveCount(0);
  }
);

test(
  '「我的修改」页的历史页签，没有分叉时拉取（AC#12 的无分叉情形）：待拉取一组的数字等于 ↓N（主干 2 个、本分支 1 个）；拉取完成后待拉取清空、不写「已是最新」，需要处理没有条目',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request, 0, 'none');
    const space = fixture.workbench;
    const { editor } = fixture.accounts;
    await mergedVersions(page.request, browser, baseURL, fixture, [['起点', insertCategory('起点分类')]]);
    await login(page, editor);
    await enterWorkbench(page);
    await createTask(page, 'X');
    await createRecord(page, '资产分类', { 分类名: 'X甲' });
    await pushBranch(page, 'X 第一版');
    await createRecord(page, '资产分类', { 分类名: 'X乙' });
    await pushBranch(page, 'X 第二版');
    await expectUnpushed(page, 0);
    // X 在另一台设备上多了 1 个版本（绕过界面推送），主干另有 2 个新版本；本机没有未推送修改，拉取不分叉
    const x = (await state(page, fixture, space)).tasks.find(task => task.name === 'X')!;
    const elsewhere = randomUUID();
    await act(page, space, {
      type: 'upload',
      register: null,
      taskId: x.id,
      expectedHead: x.head,
      commits: [exchangeCommit(elsewhere, x.head, editor.id, '另一台设备上的版本', insertCategory('另一台设备的'))]
    });
    await mergedVersions(page.request, browser, baseURL, fixture, [
      ['主干甲', insertCategory('主干甲')],
      ['主干乙', insertCategory('主干乙')]
    ]);
    await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
    const mine = page.getByTestId('my-changes');
    await openView(page, '我的修改');
    await mine.locator('[data-testid="my-changes-tab"][data-tab="history"]').click();
    await expect(page.getByTestId('history-page')).toBeVisible();
    await expect(mine.getByTestId('my-changes-incoming-row')).toHaveCount(3, { timeout: 30_000 });
    await expect(mine.getByTestId('my-changes-incoming-count')).toHaveText('3');
    await expect(syncGroup(page).getByTestId('sync-pullable-count')).toHaveText('3');
    await pullBranch(page);
    await expect(mine.getByTestId('my-changes-up-to-date')).toHaveCount(0);
    await expect(mine.getByTestId('my-changes-incoming-row')).toHaveCount(0);
    await expect(mine.getByTestId('my-changes-incoming-count')).toHaveCount(0);
    await expect(mine.getByTestId('attention-item')).toHaveCount(0);
    await expect(allRows(page)).toHaveCount(4);
    await expect(allRows(page).first()).toHaveAttribute('data-version-id', elsewhere);
    await expect(row(page, elsewhere)).toHaveAttribute('data-pulled', 'true');
  }
);
