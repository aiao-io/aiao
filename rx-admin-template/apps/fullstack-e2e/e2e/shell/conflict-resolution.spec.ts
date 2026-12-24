import { expect, test, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { diffRecords } from '../../../../../packages/rx-collaboration/src/changes.js';
import type { DataRow, Records } from '../../../../../packages/rx-collaboration/src/model.js';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  act,
  bilingual,
  checkUpdates,
  enterWorkbench,
  expectForbidden,
  holdRealtime,
  login,
  logout,
  mergedElsewhere,
  openPr,
  openPrTab,
  pushedElsewhere,
  state,
  t,
  uiLanguage
} from '../support/index.js';

/**
 * 冲突处理面板（ADMIN-US-255 步骤二：AC#3～AC#6、AC#8，AC#9 的三端与双语）的三端用例，中文与英文各一遍（`@bilingual`）。
 *
 * 主干的数据由管理员绕过界面一键合并进去（无需审核的工作台）；分支经命令入口推送，送审之前主干又改了同一批字段，送审生成的合并预览
 * 因此带冲突（与界面上的推送、送审同一条命令）。界面只验变更请求「改动」里的冲突处理：`conflict-open` 打开对话框
 * `conflict-dialog`，面板 `conflict-panel`，每处 `conflict-item`（`data-conflict-key`、`data-conflict-state`），选项
 * `conflict-use-source` / `conflict-use-target` / `conflict-custom`，手动填写 `conflict-custom-input`，批量 `conflict-rest-source` /
 * `conflict-rest-target`，进度 `conflict-progress`，确认 `conflict-confirm`。
 */

const ids = () => randomUUID();
const day = (date: string) => `${date}T00:00:00.000Z`;
const category = (name: string, description?: string): DataRow => ({
  entity: 'AssetCategory',
  fields: description === undefined ? { name } : { name, description }
});
/** 一个账号的页面与用户标识。 */
interface Side {
  page: Page;
  id: string;
}

/**
 * 带冲突的变更请求：管理员把 `main0` 合并进主干；作者在此刻的主干上推送一条分支（`main0` → `branch`）；管理员再把主干改成 `main1`；
 * 作者送审，合并预览带冲突。`branches` 给出时同一个起点上推送几条分支、各自送审（AC#4、AC#8 共用一次主干变化）。
 */
async function conflicted(
  admin: Side,
  author: Side,
  fixture: RoleFixture,
  main0: Records,
  main1: Records,
  branches: readonly { title: string; records: Records }[]
) {
  await mergedElsewhere(
    admin.page,
    fixture,
    admin.id,
    '准备主干',
    diffRecords({}, main0, () => 'assets')
  );
  const pushed = [];
  for (const { title, records } of branches)
    pushed.push({
      title,
      ...(await pushedElsewhere(
        author.page,
        fixture,
        author.id,
        title,
        diffRecords(main0, records, () => 'assets')
      ))
    });
  await mergedElsewhere(
    admin.page,
    fixture,
    admin.id,
    '主干改了同一批字段',
    diffRecords(main0, main1, () => 'assets')
  );
  const requests = [];
  for (const branch of pushed) {
    const id = `cr-${ids()}`;
    const result = await act(author.page, fixture.workbench, {
      type: 'submit',
      id,
      taskId: branch.taskId,
      title: branch.title,
      description: '',
      expectedSource: branch.source
    });
    expect(Number(result['conflictCount']), branch.title).toBeGreaterThan(0);
    requests.push({ id, title: branch.title });
  }
  return requests;
}

/** 管理员的浏览器上下文（准备主干、让主干前进）。 */
async function adminSide(
  browser: Parameters<typeof accountContext>[0],
  baseURL: string | undefined,
  fixture: RoleFixture
) {
  const admin = await accountContext(browser, baseURL, fixture.accounts.admin);
  await enterWorkbench(admin.page);
  return { ...admin, side: { page: admin.page, id: fixture.accounts.admin.id } satisfies Side };
}

const diff = (page: Page) => page.getByTestId('diff-table');
const diffRecord = (page: Page, id: string) =>
  diff(page).locator(`[data-testid="diff-record"][data-record-id="${id}"]`);
/** 差异表里一个字段行的改前与改后两列。 */
async function values(page: Page, id: string, name: string) {
  const cells = diffRecord(page, id).locator(`[data-testid="diff-field"][data-field="${name}"] td`);
  return [await cells.nth(1).textContent(), await cells.nth(2).textContent()];
}
/** 打开变更请求的改动页签（D-33：冲突处理与差异表在改动页签，合并条件清单在对话页签）。 */
async function openChanges(page: Page, title: string) {
  await openPr(page, new RegExp(`^${title} · `));
  await openPrTab(page, 'files');
}
/** 打开冲突处理（或只读的查看冲突），交回对话框。 */
async function openConflicts(page: Page) {
  await page.getByTestId('conflict-open').click({ timeout: 20_000 });
  const dialog = page.getByTestId('conflict-dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}
const item = (dialog: Locator, key: string) =>
  dialog.locator(`[data-testid="conflict-item"][data-conflict-key="${key}"]`);
/** 合并条件清单上冲突与检查两项（ADMIN-US-263）。 */
const confirmIssues = (page: Page, conflicts: number, checks: number) =>
  page
    .getByTestId('merge-checklist')
    .filter({ has: page.locator(`#merge-condition-conflicts[data-state="${conflicts ? 'unmet' : 'met'}"]`) })
    .filter({ has: page.locator(`#merge-condition-checks[data-state="${checks ? 'unmet' : 'met'}"]`) })
    .filter({ hasText: conflicts ? t('还有 {v0} 处未解决的冲突', { v0: conflicts }) : t('没有未解决的冲突') })
    .filter({ hasText: checks ? t('{v0} 项检查未通过', { v0: checks }) : t('检查全部通过') });
/**
 * 到对话页签核对合并条件清单上冲突与检查两项，核对完回到改动页签（`stay` 为真时留在对话页签）。
 */
async function expectIssues(
  page: Page,
  conflicts: number,
  checks: number,
  options: { timeout?: number; stay?: boolean } = {}
) {
  await openPrTab(page, 'conversation');
  await expect(confirmIssues(page, conflicts, checks)).toBeVisible({ timeout: options.timeout });
  if (!options.stay) await openPrTab(page, 'files');
}
/** 英文界面里残留的中文：去掉用户录入的数据之后，文本里剩下的汉字片段。 */
const untranslated = (text: string, data: readonly string[]) =>
  data.reduce((rest, value) => rest.split(value).join(' '), text).match(/[㐀-鿿]+/g) ?? [];
/** 只用键盘把焦点移到 `target`：按 Tab 直到它获得焦点，至多 20 次。 */
async function tabTo(page: Page, target: Locator) {
  for (let step = 0; step < 20 && !(await target.evaluate(node => node === document.activeElement)); step++)
    await page.keyboard.press('Tab');
  await expect(target).toBeFocused();
}

/** 一条资产在三方的样子：文本（状态）、有范围的数字（购入价）、日期（购入日期）与关联记录（分类）各不相同。 */
function assetConflict() {
  const [office, lab, store, spare, pc] = [ids(), ids(), ids(), ids(), ids()];
  const asset = (fields: Record<string, string | number>): DataRow => ({
    entity: 'Asset',
    fields: { name: '工作站', ...fields }
  });
  const categories: Records = {
    [office]: category('办公'),
    [lab]: category('实验室'),
    [store]: category('仓库'),
    [spare]: category('备用')
  };
  const main0: Records = {
    ...categories,
    [pc]: asset({ status: '在用', purchasePrice: 100, purchaseDate: day('2026-01-05'), categoryId: office })
  };
  const branch: Records = {
    ...categories,
    [pc]: asset({ status: '维修中', purchasePrice: 150, purchaseDate: day('2026-02-01'), categoryId: lab })
  };
  const main1: Records = {
    ...categories,
    [pc]: asset({ status: '闲置', purchasePrice: 200, purchaseDate: day('2026-03-01'), categoryId: store })
  };
  return { pc, main0, branch, main1, data: ['工作站', '在用', '维修中', '闲置', '办公', '实验室', '仓库', '备用'] };
}

test(
  '字段冲突（AC#3）：每处写明记录标题与字段标签、并排三个值；用我的、手动填写超出范围的数（原因写在旁边、确认停用并指向这一处）再改成合法的数、手动选日期、按标题检索另选一条记录；4 处都处理后才能确认，合并预览里的值等于所选与所填，全程不输入 JSON',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const admin = await adminSide(browser, baseURL, fixture);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    const { pc, main0, branch, main1 } = assetConflict();
    const [request] = await conflicted(admin.side, { page, id: fixture.accounts.editor.id }, fixture, main0, main1, [
      { title: '字段冲突用例', records: branch }
    ]);
    await admin.context.close();
    await openChanges(page, request.title);
    const dialog = await openConflicts(page);
    const at = (field: string) => item(dialog, `${pc}/${field}`);
    await expect(dialog.getByTestId('conflict-item')).toHaveCount(4);
    await expect(at('purchasePrice').locator('h3')).toHaveText(`工作站 · ${t('购入价')}`);
    await expect(at('status').locator('[data-side="source"] dt')).toHaveText(t('我的'));
    await expect(at('purchasePrice').getByTestId('conflict-values').locator('dd')).toHaveText(['100', '150', '200']);
    await expect(at('purchaseDate').getByTestId('conflict-values').locator('dd')).toHaveText([
      '2026-01-05',
      '2026-02-01',
      '2026-03-01'
    ]);
    await expect(at('categoryId').getByTestId('conflict-values').locator('dd')).toHaveText(['办公', '实验室', '仓库']);
    await at('status').getByTestId('conflict-use-source').check();
    // 手动填写：数字框，先填超出范围的数
    await at('purchasePrice').getByTestId('conflict-custom').check();
    const price = at('purchasePrice').getByTestId('conflict-custom-input');
    await expect(price).toHaveAttribute('type', 'number');
    await price.fill('-5');
    await expect(at('purchasePrice').getByTestId('conflict-custom-error')).toHaveText(t('必须为非负数'));
    const confirm = dialog.getByTestId('conflict-confirm');
    await expect(confirm).toHaveAttribute('aria-disabled', 'true');
    await expect(dialog.getByTestId('conflict-confirm-reason')).toContainText(t('必须为非负数'));
    await dialog.getByTestId('conflict-goto').click();
    await expect(price).toBeFocused();
    await price.fill('180');
    await expect(at('purchasePrice').getByTestId('conflict-custom-error')).toBeHidden();
    // 日期选择
    await at('purchaseDate').getByTestId('conflict-custom').check();
    const date = at('purchaseDate').getByTestId('conflict-custom-input');
    await expect(date).toHaveAttribute('type', 'date');
    await date.fill('2026-04-15');
    // 按标题检索的记录选择
    await at('categoryId').getByTestId('conflict-custom').check();
    await at('categoryId').getByTestId('conflict-custom-search').fill('备用');
    await at('categoryId').getByTestId('conflict-custom-input').selectOption({ label: '备用' });
    await expect(dialog.getByTestId('conflict-progress')).toHaveText(t('{v0} 处冲突都已处理', { v0: 4 }));
    await expect(confirm).not.toHaveAttribute('aria-disabled');
    const text = (await dialog.textContent()) ?? '';
    for (const hidden of [pc, 'purchasePrice', 'categoryId', '{', '"']) expect(text, hidden).not.toContain(hidden);
    await confirm.click();
    await expect(dialog).toHaveCount(0);
    await expectIssues(page, 0, 0);
    await expect(diff(page)).toBeVisible({ timeout: 20_000 });
    expect(await values(page, pc, 'status')).toEqual(['闲置', '维修中']);
    expect(await values(page, pc, 'purchasePrice')).toEqual(['200', '180']);
    expect(await values(page, pc, 'purchaseDate')).toEqual(['2026-03-01', '2026-04-15']);
    expect(await values(page, pc, 'categoryId')).toEqual(['仓库', '备用']);
  }
);

test(
  '批量（AC#4）：12 处冲突已逐项处理 2 处，两个批量按钮写明其余 10 处；「其余全部用主干的」只填未处理的、已处理的不变，写明 12 处都已处理，改其中一处以最后一次为准，确认结果与逐项选择相同；另一份改点「其余全部用我的」同样只填未处理的',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request, 0, 'none');
    const admin = await adminSide(browser, baseURL, fixture);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    const keys = Array.from({ length: 12 }, () => ids());
    const records = (description: (index: number) => string): Records =>
      Object.fromEntries(keys.map((id, index) => [id, category(`批量分类 ${index + 1}`, description(index))]));
    const branch = records(index => `分支说明 ${index + 1}`);
    const [first, second] = await conflicted(
      admin.side,
      { page, id: fixture.accounts.editor.id },
      fixture,
      records(() => '原说明'),
      records(index => `主干说明 ${index + 1}`),
      [
        { title: '批量用主干的', records: branch },
        { title: '批量用我的', records: branch }
      ]
    );
    await admin.context.close();
    const key = (index: number) => `${keys[index]}/description`;
    // 「其余全部用主干的」
    await openChanges(page, first.title);
    let dialog = await openConflicts(page);
    await expect(dialog.getByTestId('conflict-item')).toHaveCount(12);
    await item(dialog, key(0)).getByTestId('conflict-use-source').check();
    await item(dialog, key(1)).getByTestId('conflict-use-source').check();
    await expect(dialog.getByTestId('conflict-rest-source')).toHaveText(t('其余全部用我的（{v0} 处）', { v0: 10 }));
    await expect(dialog.getByTestId('conflict-rest-target')).toHaveText(t('其余全部用主干的（{v0} 处）', { v0: 10 }));
    await dialog.getByTestId('conflict-rest-target').click();
    await expect(dialog.getByTestId('conflict-progress')).toHaveText(t('{v0} 处冲突都已处理', { v0: 12 }));
    for (const index of [0, 1]) await expect(item(dialog, key(index)).getByTestId('conflict-use-source')).toBeChecked();
    for (const index of [2, 7, 11])
      await expect(item(dialog, key(index)).getByTestId('conflict-use-target')).toBeChecked();
    await item(dialog, key(5)).getByTestId('conflict-use-source').check();
    await dialog.getByTestId('conflict-confirm').click();
    await expect(dialog).toHaveCount(0);
    await expectIssues(page, 0, 0);
    await expect(diff(page)).toBeVisible({ timeout: 20_000 });
    // 与主干相比只有用了分支取值的 3 条不同
    await expect(diff(page).getByTestId('diff-record')).toHaveCount(3);
    for (const index of [0, 1, 5]) await expect(diffRecord(page, keys[index])).toHaveCount(1);
    // 「其余全部用我的」
    await openChanges(page, second.title);
    dialog = await openConflicts(page);
    await item(dialog, key(0)).getByTestId('conflict-use-target').check();
    await item(dialog, key(1)).getByTestId('conflict-use-target').check();
    await dialog.getByTestId('conflict-rest-source').click();
    await expect(dialog.getByTestId('conflict-progress')).toHaveText(t('{v0} 处冲突都已处理', { v0: 12 }));
    for (const index of [0, 1]) await expect(item(dialog, key(index)).getByTestId('conflict-use-target')).toBeChecked();
    await dialog.getByTestId('conflict-confirm').click();
    await expect(dialog).toHaveCount(0);
    await expect(diff(page).getByTestId('diff-record')).toHaveCount(10, { timeout: 20_000 });
    for (const index of [0, 1]) await expect(diffRecord(page, keys[index])).toHaveCount(0);
  }
);

test(
  '整条记录的冲突（AC#5）：我删除分类而主干改了它的名称、主干删除资产而我改了它且有 2 条维护记录关联、双方新建了同一标识的记录，都以整条记录呈现；选项只有保留与删除（双方新建是用哪一方的整条），没有手动填写；删除资产的选项旁列出 2 条维护记录；选择后可以确认',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const admin = await adminSide(browser, baseURL, fixture);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    const [office, old, printer, dup, e1, e2] = [ids(), ids(), ids(), ids(), ids(), ids()];
    const printerRow = (status: string): DataRow => ({
      entity: 'Asset',
      fields: { name: '打印机', status, categoryId: office }
    });
    const event = (summary: string, date: string): DataRow => ({
      entity: 'AssetEvent',
      fields: { summary, happenedAt: day(date), assetId: printer }
    });
    const main0: Records = { [office]: category('办公'), [old]: category('旧分类'), [printer]: printerRow('在用') };
    const branch: Records = {
      [office]: category('办公'),
      [printer]: printerRow('维修中'),
      [e1]: event('更换硒鼓', '2026-02-01'),
      [e2]: event('清洁', '2026-02-02'),
      [dup]: category('新分类（我）')
    };
    const main1: Records = {
      [office]: category('办公'),
      [old]: category('旧分类（改名）'),
      [dup]: category('新分类（主干）')
    };
    const [request] = await conflicted(admin.side, { page, id: fixture.accounts.editor.id }, fixture, main0, main1, [
      { title: '整条记录冲突用例', records: branch }
    ]);
    await admin.context.close();
    await openChanges(page, request.title);
    const dialog = await openConflicts(page);
    await expect(dialog.getByTestId('conflict-item')).toHaveCount(3);
    const deleted = item(dialog, `${old}/$record`);
    const changed = item(dialog, `${printer}/$record`);
    const created = item(dialog, `${dup}/$record`);
    await expect(deleted).toHaveAttribute('data-conflict-kind', 'source-deleted');
    await expect(deleted.getByTestId('conflict-record-summary')).toHaveText(t('我删除了这条记录，主干改了下列字段'));
    await expect(deleted.getByTestId('conflict-record-fields')).toContainText('旧分类（改名）');
    await expect(deleted.locator('input[type="radio"]')).toHaveCount(2);
    await expect(deleted.locator('[data-choice="target"] label')).toHaveText(t('保留记录'));
    await expect(deleted.locator('[data-choice="source"] label')).toHaveText(t('删除记录'));
    await expect(dialog.getByTestId('conflict-custom')).toHaveCount(0);
    await expect(changed.getByTestId('conflict-record-summary')).toHaveText(t('主干删除了这条记录，我改了下列字段'));
    await expect(changed.getByTestId('conflict-record-fields')).toContainText('维修中');
    const impact = changed.locator('[data-choice="target"] [data-testid="conflict-impact"]');
    await expect(impact).toContainText(t('删除后仍有 {v0} 条记录关联到它：', { v0: 2 }));
    await expect(impact.locator('li')).toHaveText(['更换硒鼓', '清洁']);
    await expect(created.getByTestId('conflict-record-summary')).toHaveText(t('双方各自新建了这条记录，下列字段不同'));
    await expect(created.locator('[data-choice="source"] label')).toHaveText(t('用我的整条'));
    await expect(created.locator('[data-choice="target"] label')).toHaveText(t('用主干的整条'));
    await deleted.getByTestId('conflict-use-target').check();
    await changed.getByTestId('conflict-use-source').check();
    await created.getByTestId('conflict-use-source').check();
    await dialog.getByTestId('conflict-confirm').click();
    await expect(dialog).toHaveCount(0);
    await expectIssues(page, 0, 0);
    await expect(diff(page)).toBeVisible({ timeout: 20_000 });
    await expect(diffRecord(page, printer)).toHaveAttribute('data-change-kind', 'insert');
    await expect(diffRecord(page, old)).toHaveCount(0);
  }
);

test(
  '选择草稿与重新确认（AC#6）：6 处已处理 3 处（1 处手动填写），刷新后都在；主干前进、其中 1 处主干值变了，再打开时写明已变化，另 2 处标待重新确认、那 1 处清空，确认写明还差几处；全部处理后确认时主干又前进使 1 处不再冲突，被拒后面板不关闭、那处移除、其余标待重新确认且所填的值不丢；另一个账号看不到这些选择',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request, 0, 'none');
    const admin = await adminSide(browser, baseURL, fixture);
    const realtime = await holdRealtime(page);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    const keys = Array.from({ length: 6 }, () => ids());
    const records = (description: (index: number) => string): Records =>
      Object.fromEntries(keys.map((id, index) => [id, category(`草稿分类 ${index + 1}`, description(index))]));
    const main1 = records(index => `主干说明 ${index + 1}`);
    const [request] = await conflicted(
      admin.side,
      { page, id: fixture.accounts.editor.id },
      fixture,
      records(() => '原说明'),
      main1,
      [{ title: '草稿用例', records: records(index => `分支说明 ${index + 1}`) }]
    );
    const key = (index: number) => `${keys[index]}/description`;
    await openChanges(page, request.title);
    let dialog = await openConflicts(page);
    await item(dialog, key(0)).getByTestId('conflict-use-source').check();
    await item(dialog, key(1)).getByTestId('conflict-use-target').check();
    await item(dialog, key(2)).getByTestId('conflict-custom').check();
    await item(dialog, key(2)).getByTestId('conflict-custom-input').fill('手填说明');
    await expect(dialog.getByTestId('conflict-progress')).toHaveText(t('已处理 {v0} / {v1} 处', { v0: 3, v1: 6 }));
    // 刷新后重新打开：选择与所填的值都在
    await page.reload();
    await openChanges(page, request.title);
    dialog = await openConflicts(page);
    await expect(dialog.getByTestId('conflict-progress')).toHaveText(t('已处理 {v0} / {v1} 处', { v0: 3, v1: 6 }));
    await expect(item(dialog, key(0)).getByTestId('conflict-use-source')).toBeChecked();
    await expect(item(dialog, key(2)).getByTestId('conflict-custom-input')).toHaveValue('手填说明');
    await dialog.getByTestId('conflict-cancel').click();
    // 主干前进一个版本：第 2 处（已选用主干的）的主干值变了
    const main2 = { ...main1, [keys[1]]: category('草稿分类 2', '主干再改 2') };
    await mergedElsewhere(
      admin.page,
      fixture,
      admin.side.id,
      '主干再改一处',
      diffRecords(main1, main2, () => 'assets')
    );
    // 本页经实时通知或「检查更新」得知主干前进；面板开着时重绘把新的三方内容交给它
    await checkUpdates(page);
    dialog = await openConflicts(page);
    await expect(dialog.getByTestId('conflict-notice')).toHaveAttribute('data-reason', 'changed', { timeout: 20_000 });
    for (const index of [0, 2])
      await expect(item(dialog, key(index))).toHaveAttribute('data-conflict-state', 'recheck');
    await expect(item(dialog, key(1))).toHaveAttribute('data-conflict-state', 'open');
    await expect(item(dialog, key(2)).getByTestId('conflict-custom-input')).toHaveValue('手填说明');
    await expect(dialog.getByTestId('conflict-confirm')).toHaveAttribute('aria-disabled', 'true');
    await expect(dialog.getByTestId('conflict-confirm-reason')).toHaveText(
      t('还差 {v0} 处：{v1} 处未处理，{v2} 处待重新确认', { v0: 6, v1: 4, v2: 2 })
    );
    for (const index of [0, 2]) await item(dialog, key(index)).getByTestId('conflict-reconfirm').click();
    await dialog.getByTestId('conflict-rest-target').click();
    await expect(dialog.getByTestId('conflict-progress')).toHaveText(t('{v0} 处冲突都已处理', { v0: 6 }));
    // 确认的同时主干又前进一个版本（本页还没收到）：第 6 处的主干值改成与分支相同，不再冲突
    realtime.mute();
    const main3 = { ...main2, [keys[5]]: category('草稿分类 6', '分支说明 6') };
    await mergedElsewhere(
      admin.page,
      fixture,
      admin.side.id,
      '主干与分支取值相同',
      diffRecords(main2, main3, () => 'assets')
    );
    await admin.context.close();
    await dialog.getByTestId('conflict-confirm').click();
    await expect(dialog.getByTestId('conflict-notice')).toHaveAttribute('data-reason', 'stale');
    await expect(dialog.getByTestId('conflict-item')).toHaveCount(5, { timeout: 20_000 });
    await expect(item(dialog, key(5))).toHaveCount(0);
    for (const index of [0, 1, 2, 3, 4])
      await expect(item(dialog, key(index))).toHaveAttribute('data-conflict-state', 'recheck');
    await expect(item(dialog, key(2)).getByTestId('conflict-custom-input')).toHaveValue('手填说明');
    await expect(dialog.getByTestId('conflict-confirm-reason')).toHaveText(t('还有 {v0} 处待重新确认', { v0: 5 }));
    realtime.unmute();
    await dialog.getByTestId('conflict-cancel').click();
    // 换另一个账号登录同一浏览器：看不到这些选择
    await logout(page);
    expect(
      await page.evaluate(() =>
        Object.keys(sessionStorage).filter(name => name.startsWith('admin-collaboration-form:conflicts:'))
      )
    ).toEqual([]);
    await login(page, fixture.accounts.merger);
    await openChanges(page, request.title);
    dialog = await openConflicts(page);
    await expect(dialog.getByTestId('conflict-item').first()).toBeVisible();
    await expect(dialog.locator('input[type="radio"]:checked')).toHaveCount(0);
    await expect(dialog.getByTestId('conflict-custom-input')).toHaveCount(0);
  }
);

test(
  '只读呈现与绕过（AC#8）：审核者在未处理的甲、已全部处理（含手动填写）的乙里都看得到三个值与各处的选择，没有任何改值入口并写明谁可以处理；审核者与无关的编辑者直接发送冲突选择都被服务端拒绝、甲不变；有合并权的成员可以处理，分支一侧写作「分支的」',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request, 0, 'none');
    const space = fixture.workbench;
    const admin = await adminSide(browser, baseURL, fixture);
    const [a0, a1, b0, b1, b2] = [ids(), ids(), ids(), ids(), ids()];
    const all = [a0, a1, b0, b1, b2];
    const records = (description: (id: string) => string): Records =>
      Object.fromEntries(all.map((id, index) => [id, category(`只读分类 ${index + 1}`, description(id))]));
    const changed = (subset: readonly string[]) => records(id => (subset.includes(id) ? `分支说明 ${id}` : '原说明'));
    // 两条分支的作者是管理员（分支所有者）；审核者、编辑者与合并者都不是作者
    const [jia, yi] = await conflicted(
      admin.side,
      admin.side,
      fixture,
      records(() => '原说明'),
      records(id => `主干说明 ${id}`),
      [
        { title: '只读甲', records: changed([a0, a1]) },
        { title: '只读乙', records: changed([b0, b1, b2]) }
      ]
    );
    const yiRevision = (await state(admin.page, fixture, space)).prs.find(pr => pr.id === yi.id)!.revision;
    await act(admin.page, space, {
      type: 'candidate',
      prId: yi.id,
      expectedRevision: yiRevision,
      resolutions: [
        { key: `${b0}/description`, choice: 'source' },
        { key: `${b1}/description`, choice: 'target' },
        { key: `${b2}/description`, choice: 'custom', value: '手填说明' }
      ]
    });
    await admin.context.close();
    await login(page, fixture.accounts.reviewer);
    await openChanges(page, jia.title);
    await expect(page.getByTestId('conflict-open')).toHaveText(t('查看冲突'), { timeout: 20_000 });
    let dialog = await openConflicts(page);
    await expect(dialog.getByTestId('conflict-readonly-note')).toHaveText(
      t('只有分支所有者与有合并权的成员可以处理冲突；这里只显示三方的取值与各处的选择')
    );
    await expect(dialog.getByTestId('conflict-choice')).toHaveText([t('尚未处理'), t('尚未处理')]);
    await expect(item(dialog, `${a0}/description`).getByTestId('conflict-values').locator('dd')).toHaveText([
      '原说明',
      `分支说明 ${a0}`,
      `主干说明 ${a0}`
    ]);
    await expect(dialog.locator('input, select')).toHaveCount(0);
    for (const testid of ['conflict-rest-source', 'conflict-rest-target', 'conflict-confirm'])
      await expect(dialog.getByTestId(testid)).toHaveCount(0);
    await dialog.getByTestId('conflict-cancel').click();
    await openChanges(page, yi.title);
    dialog = await openConflicts(page);
    await expect(item(dialog, `${b0}/description`).getByTestId('conflict-choice')).toHaveText(
      t('选择：{v0}', { v0: t('用分支的') })
    );
    await expect(item(dialog, `${b1}/description`).getByTestId('conflict-choice')).toHaveText(
      t('选择：{v0}', { v0: t('用主干的') })
    );
    await expect(item(dialog, `${b2}/description`).getByTestId('conflict-choice')).toHaveText(
      t('选择：手动填写，取值 {v0}', { v0: '手填说明' })
    );
    await expect(dialog.locator('input, select')).toHaveCount(0);
    await dialog.getByTestId('conflict-cancel').click();
    // 绕过界面直接发送冲突选择：审核者与无关的编辑者都被拒，甲的合并预览与变更请求不变
    const jiaRevision = (await state(page, fixture, space)).prs.find(pr => pr.id === jia.id)!.revision;
    const bypass = {
      type: 'candidate',
      prId: jia.id,
      expectedRevision: jiaRevision,
      resolutions: [{ key: `${a0}/description`, choice: 'source' }]
    };
    await expectForbidden(page, fixture, space, bypass);
    const editor = await accountContext(browser, baseURL, fixture.accounts.editor);
    await enterWorkbench(editor.page);
    await expectForbidden(editor.page, fixture, space, bypass);
    await editor.context.close();
    // 有合并权、不是作者：可以处理，分支一侧写作「分支的」
    const merger = await accountContext(browser, baseURL, fixture.accounts.merger);
    await openChanges(merger.page, jia.title);
    await expect(merger.page.getByTestId('conflict-open')).toHaveText(t('处理冲突'), { timeout: 20_000 });
    dialog = await openConflicts(merger.page);
    const first = item(dialog, `${a0}/description`);
    await expect(first.locator('[data-side="source"] dt')).toHaveText(t('分支的'));
    await expect(first.locator('[data-choice="source"] label')).toHaveText(t('用分支的'));
    await first.getByTestId('conflict-use-source').check();
    await expect(first).toHaveAttribute('data-conflict-state', 'resolved');
    await merger.context.close();
  }
);

test(
  '只用键盘完成全部选择（AC#9）：读屏读出记录标题与字段标签（单选组的名称）、三个值（说明）与当前选择；键盘选用我的、用方向键切到手动填写并输入、确认；英文界面没有未翻译的文字',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const admin = await adminSide(browser, baseURL, fixture);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    const { pc, main0, branch, main1, data } = assetConflict();
    const [request] = await conflicted(admin.side, { page, id: fixture.accounts.editor.id }, fixture, main0, main1, [
      { title: '键盘用例', records: branch }
    ]);
    await admin.context.close();
    await openChanges(page, request.title);
    const open = page.getByTestId('conflict-open');
    await expect(open).toBeVisible({ timeout: 20_000 });
    await open.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByTestId('conflict-dialog');
    await expect(dialog).toBeVisible();
    const at = (field: string) => item(dialog, `${pc}/${field}`);
    const group = dialog.getByRole('radiogroup', { name: `工作站 · ${t('状态')}`, exact: true });
    await expect(group).toHaveAccessibleDescription(/在用.*维修中.*闲置/);
    // 状态：用我的
    await tabTo(page, at('status').getByTestId('conflict-use-source'));
    await page.keyboard.press('Space');
    await expect(at('status').getByTestId('conflict-use-source')).toBeChecked();
    await expect(at('status').getByTestId('conflict-use-source')).toBeFocused();
    // 购入价：方向键切到手动填写，Tab 到输入框改成 120
    await tabTo(page, at('purchasePrice').getByTestId('conflict-use-source'));
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(at('purchasePrice').getByTestId('conflict-custom')).toBeChecked();
    await tabTo(page, at('purchasePrice').getByTestId('conflict-custom-input'));
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('120');
    // 购入日期与分类：用主干的（进组后方向键移到第二项）
    for (const field of ['purchaseDate', 'categoryId']) {
      await tabTo(page, at(field).getByTestId('conflict-use-source'));
      await page.keyboard.press('ArrowRight');
      await expect(at(field).getByTestId('conflict-use-target')).toBeChecked();
    }
    await expect(dialog.getByTestId('conflict-progress')).toHaveText(t('{v0} 处冲突都已处理', { v0: 4 }));
    if (uiLanguage() === 'en')
      expect(untranslated(await dialog.innerText(), [...data, '2026-01-05', '2026-02-01', '2026-03-01'])).toEqual([]);
    await tabTo(page, dialog.getByTestId('conflict-confirm'));
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expectIssues(page, 0, 0);
    await expect(diff(page)).toBeVisible({ timeout: 20_000 });
    expect(await values(page, pc, 'status')).toEqual(['闲置', '维修中']);
    expect(await values(page, pc, 'purchasePrice')).toEqual(['200', '120']);
    // 购入日期与分类用了主干的：与主干相同，不算改动
    for (const field of ['purchaseDate', 'categoryId'])
      await expect(diffRecord(page, pc).locator(`[data-testid="diff-field"][data-field="${field}"]`)).toHaveCount(0);
  }
);

test(
  '检查落在冲突选择上（AC#7）：手动填写的名称与另一条分类重名，确认后检查不通过，检查项写明出路并有「重新处理这处冲突」；点它重新打开冲突处理、定位到那一处，改成不重名后重新确认，检查全部通过',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const admin = await adminSide(browser, baseURL, fixture);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    // 同名的记录里按标识排在第一的不报唯一：kept 排在 renamed 之前，重名检查才落在被改名的那条上
    const [kept, renamed] = [ids(), ids()].sort();
    const withName = (name: string): Records => ({
      [kept]: category('重名类'),
      [renamed]: category(name)
    });
    const [request] = await conflicted(
      admin.side,
      { page, id: fixture.accounts.editor.id },
      fixture,
      withName('原名'),
      withName('主干改名'),
      [{ title: '检查落在冲突选择上', records: withName('我改名') }]
    );
    await admin.context.close();
    await openChanges(page, request.title);

    // 手动填写成与另一条分类重名的名称，确认
    const dialog = await openConflicts(page);
    const at = item(dialog, `${renamed}/name`);
    await at.getByTestId('conflict-custom').check();
    await at.getByTestId('conflict-custom-input').fill('重名类');
    await dialog.getByTestId('conflict-confirm').click();
    await expect(dialog).toHaveCount(0);
    await expectIssues(page, 0, 1, { timeout: 20_000, stay: true });

    // 检查项落在这处冲突选择上：写明重名、出路是重新处理这处冲突，并有定位与重新处理两个动作
    const check = page
      .locator('[data-testid="preview-issue"][data-issue="check"]')
      .filter({ hasText: t('名称必须唯一') });
    await expect(check).toHaveCount(1);
    await expect(check).toContainText(
      t('出路：{v0}', { v0: t('分支所有者或有合并权的成员重新处理这处冲突，按所选重新生成合并预览') })
    );
    await expect(check).not.toContainText(renamed);
    await expect(check.getByTestId('diff-check')).toBeVisible();
    const reopen = check.getByTestId('diff-check-conflict');
    await expect(reopen).toHaveAttribute('data-conflict-key', `${renamed}/name`);

    // 重新处理：打开冲突处理，定位到那一处，上次的手填值还在
    await reopen.click();
    await expect(dialog).toBeVisible();
    await expect(at.getByTestId('conflict-custom')).toBeChecked();
    await expect(at.getByTestId('conflict-custom-input')).toHaveValue('重名类');
    await expect(at.getByTestId('conflict-custom')).toBeFocused();
    await at.getByTestId('conflict-custom-input').fill('不重名的新名称');
    await dialog.getByTestId('conflict-confirm').click();
    await expect(dialog).toHaveCount(0);
    await expectIssues(page, 0, 0, { timeout: 20_000 });
    expect(await values(page, renamed, 'name')).toEqual(['主干改名', '不重名的新名称']);
  }
);
