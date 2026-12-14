import { expect, test, type Page } from '@playwright/test';
import {
  bilingual,
  branchChip,
  createRecord,
  editor,
  entityTab,
  expectList,
  expectUnpushed,
  gate,
  listRecords,
  mainMerger,
  oneTab,
  openBranch,
  pullBranch,
  pushBranch,
  t,
  twoTabs
} from '../support/index.js';

/**
 * 撤销边界（ADMIN-US-250 AC#10、AC#11）：推送成功、拉取落地与切换分支之后，此前的保存不能再撤销（撤销按钮不可用、快捷键不改变数据），
 * 在发起的标签页与旁观的标签页上都一样；刷新页面之后、另一个标签页一直开着时也一样。三个 Playwright 项目跑同一份文件，中文与英文各一遍。
 */

/** 实体页的撤销按钮（可访问名称是「撤销 (Ctrl+Z) n」，rxdb-model 的词条）。 */
const undoButton = (page: Page) =>
  editor(page).getByRole('button', { name: t('撤销 (Ctrl+Z) {p0}').split('{p0}')[0]!.trim() });

/** 实体页列表里分类的名称（排序后）。 */
async function names(page: Page): Promise<string[]> {
  return ((await listRecords(page, ['name'])) ?? []).map(record => String(record['name'])).sort();
}

/**
 * 实体页列表已载入：画布上的表格读到了记录，或显示了空态。刚刷新时表格还没挂上、或挂上了还在加载，这时读到的空列表不是真实数据，
 * 拿它当基准会把随后载入的记录误判成快捷键改了数据。
 */
async function expectListLoaded(page: Page) {
  const empty = editor(page).getByTestId('entity-empty-state');
  await expect
    .poll(async () => ((await listRecords(page, ['name'])) ?? []).length > 0 || (await empty.isVisible()), {
      timeout: 15_000
    })
    .toBe(true);
}

/** 撤销按钮不可用，焦点在实体页上按撤销快捷键也不改变任何数据、不改变 ↑N。 */
async function expectNoUndo(page: Page) {
  await entityTab(page, '资产分类');
  await expect(undoButton(page)).toBeDisabled();
  await expectListLoaded(page);
  const before = await names(page);
  const unpushed = await branchChip(page).innerText();
  await editor(page)
    .getByRole('button', { name: t('+ 新增'), exact: true })
    .focus();
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(500);
  expect(await names(page)).toEqual(before);
  await expect(branchChip(page)).toHaveText(unpushed);
}

/** 两个标签页各保存一条记录：各自的撤销栈里都有可撤销的保存。 */
async function saveOnBoth(page: Page, other: Page, label: string) {
  await createRecord(page, '资产分类', { 分类名: `甲${label}` });
  await createRecord(other, '资产分类', { 分类名: `乙${label}` });
  await expect(undoButton(page)).toBeEnabled();
  await expect(undoButton(other)).toBeEnabled();
}

test(
  '推送、拉取与切走再切回各完成一次：每次完成后甲、乙两页的撤销按钮都不可用、快捷键不改变数据，拉取到的版本不进待推送、↑N 不因撤销增加；之后新保存的那条可以撤销，撤销后 ↑N 减一（AC#10）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(300_000);
    const { other, fixture } = await twoTabs(page, 'none');
    const merger = await mainMerger(browser, baseURL, fixture);
    // 推送
    await saveOnBoth(page, other, '一');
    await pushBranch(page);
    await expect(gate(other)).toHaveCount(0, { timeout: 30_000 });
    await expectUnpushed(other, 0);
    for (const tab of [page, other]) await expectNoUndo(tab);
    // 拉取（主干有 1 个新版本）：拉到的版本不出现在待推送里
    await saveOnBoth(page, other, '二');
    await merger.next();
    await pullBranch(page);
    await expect(gate(other)).toHaveCount(0, { timeout: 30_000 });
    await expectUnpushed(page, 2);
    for (const tab of [page, other]) {
      await expectNoUndo(tab);
      await expectUnpushed(tab, 2);
    }
    // 切走再切回
    await openBranch(page, '补货');
    await openBranch(page, '调价');
    await expect(gate(other)).toHaveCount(0, { timeout: 30_000 });
    await expect(branchChip(other)).toContainText(t('分支：{v0}', { v0: '调价' }), { timeout: 30_000 });
    // 先等两页的 ↑N 都随切回读到 2：另一页的芯片先换分支名、后补数字，在这之前读下的芯片文字不是切回后的状态
    for (const tab of [page, other]) {
      await expectUnpushed(tab, 2);
      await expectNoUndo(tab);
    }
    // 新保存的那 1 条可以撤销
    await createRecord(page, '资产分类', { 分类名: '甲新的' });
    await expectUnpushed(page, 3);
    await expect(undoButton(page)).toBeEnabled();
    await undoButton(page).click();
    await expectUnpushed(page, 2);
    await expectList(
      page,
      '资产分类',
      'name',
      (await names(page)).filter(name => name !== '甲新的')
    );
    await merger.close();
  }
);

test(
  '推送、拉取与切换各完成一次之后刷新页面：撤销都不可用、快捷键不改变数据；另一个标签页一直开着时再做一次，刷新任一页同样如此（AC#11）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(300_000);
    const fixture = await oneTab(page, 'none');
    const merger = await mainMerger(browser, baseURL, fixture);
    const boundaries = async (label: string) => {
      await createRecord(page, '资产分类', { 分类名: `甲${label}` });
      await pushBranch(page);
      await merger.next();
      await pullBranch(page);
      await openBranch(page, '补货');
      await openBranch(page, '调价');
    };
    // 只有一个标签页
    await boundaries('一');
    await page.reload();
    await expect(branchChip(page)).toBeVisible({ timeout: 20_000 });
    await expectNoUndo(page);
    // 另一个标签页一直开着
    const other = await page.context().newPage();
    await other.goto(page.url());
    await expect(branchChip(other)).toBeVisible({ timeout: 20_000 });
    await boundaries('二');
    await page.reload();
    await expect(branchChip(page)).toBeVisible({ timeout: 20_000 });
    await expectNoUndo(page);
    await expect(gate(other)).toHaveCount(0, { timeout: 30_000 });
    await expectNoUndo(other);
    await other.reload();
    await expect(branchChip(other)).toBeVisible({ timeout: 20_000 });
    await expectNoUndo(other);
    await merger.close();
  }
);
