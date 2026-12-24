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
  mergedElsewhere,
  openPr,
  openPrTab,
  state,
  t
} from '../support/index.js';

/**
 * 看得懂的差异（ADMIN-US-255 步骤一：AC#1、AC#2 的浏览器部分、AC#7）的三端用例，中文与英文各一遍（AC#9）。
 *
 * 主干的数据由管理员绕过界面合并进去；编辑者经命令入口推送一条分支并送审（与界面上的送审同一条命令），界面只验变更请求里的差异表与
 * 检查定位。差异表是 `diff-table`：顶部条数 `diff-summary`，实体分组 `diff-entity`（`data-entity`），记录 `diff-record`
 * （`data-record-id`、`data-change-kind`），字段行 `diff-field`（`data-field`，被定位时 `data-highlighted`），翻页 `diff-page`；
 * 检查定位的按钮是 `diff-check`。
 */

const ids = () => randomUUID();
const diff = (page: Page) => page.getByTestId('diff-table');
const record = (page: Page, id: string) => diff(page).locator(`[data-testid="diff-record"][data-record-id="${id}"]`);
const field = (page: Page, id: string, name: string) =>
  record(page, id).locator(`[data-testid="diff-field"][data-field="${name}"]`);
/**
 * 一个字段行的改前与改后两列的取值。落在这个字段上的检查结果就地写在改后一格里（`diff-check-issue`，ADMIN-US-263 AC#1），
 * 不算在取值内，由用例另行断言。
 */
async function values(page: Page, id: string, name: string) {
  const cells = field(page, id, name).locator('td');
  const value = (index: number) =>
    cells.nth(index).evaluate(cell => {
      const copy = cell.cloneNode(true) as HTMLElement;
      for (const note of copy.querySelectorAll('[data-testid="diff-check-issue"]')) note.remove();
      return copy.textContent;
    });
  return [await value(1), await value(2)];
}

/** 管理员绕过界面把 `records` 合并进主干（无需审核的工作台，一键合并）。 */
async function mainWith(
  page: Page,
  browser: Parameters<typeof accountContext>[0],
  baseURL: string | undefined,
  fixture: RoleFixture,
  records: Records
) {
  const admin = await accountContext(browser, baseURL, fixture.accounts.admin);
  await enterWorkbench(admin.page);
  await mergedElsewhere(
    admin.page,
    fixture,
    fixture.accounts.admin.id,
    '准备主干',
    diffRecords({}, records, () => 'assets')
  );
  await admin.context.close();
}

/** 编辑者经命令入口在此刻的主干上建分支、推送一个版本（`before` → `after`）并送审；交回标题。 */
async function submitted(page: Page, fixture: RoleFixture, title: string, before: Records, after: Records) {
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
    commits: [
      exchangeCommit(
        source,
        head,
        fixture.accounts.editor.id,
        title,
        diffRecords(before, after, () => 'assets')
      )
    ]
  });
  const result = await act(page, space, {
    type: 'submit',
    id,
    taskId: id,
    title,
    description: '',
    expectedSource: source
  });
  return { title, checkCount: Number(result['checkCount']) };
}

/** 打开变更请求的改动页签（D-33），等差异表出现。 */
async function openChanges(page: Page, title: string) {
  await openPr(page, new RegExp(`^${title} · `));
  await openPrTab(page, 'files');
  await expect(diff(page)).toBeVisible({ timeout: 20_000 });
}

test(
  '差异表（AC#1、AC#2）：按实体分组、组标题写实体与条数，每条记录以标题呈现并标明新增、修改或删除；只动 1 个业务字段的只列这 1 个，修改时间不算；顶部条数与各组之和相等；文本、数字、日期、关联、清空与删除的写法；表内不出现记录标识、字段的内部名与 JSON',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const [office, old, pc, printer, ev] = [ids(), ids(), ids(), ids(), ids()];
    const main: Records = {
      [office]: { entity: 'AssetCategory', fields: { name: '办公', description: '日常办公' } },
      [old]: { entity: 'AssetCategory', fields: { name: '旧分类' } },
      [pc]: {
        entity: 'Asset',
        fields: {
          name: '工作站',
          status: '在用',
          purchasePrice: 100,
          purchaseDate: '2026-01-05T00:00:00.000Z',
          categoryId: office,
          updatedAt: '2026-01-05T00:00:00.000Z'
        }
      },
      // 资产的分类是必填的关联，缺了准备主干时合并检查就不通过
      [printer]: { entity: 'Asset', fields: { name: '打印机', status: '闲置', categoryId: office } },
      [ev]: {
        entity: 'AssetEvent',
        fields: { summary: '安装系统', happenedAt: '2026-02-01T00:00:00.000Z', cost: 50, assetId: printer }
      }
    };
    await mainWith(page, browser, baseURL, fixture, main);
    const fresh = ids();
    const branch: Records = {
      ...main,
      [fresh]: { entity: 'AssetCategory', fields: { name: '新分类' } },
      [office]: { entity: 'AssetCategory', fields: { name: '办公', description: null } },
      [pc]: {
        entity: 'Asset',
        fields: { ...main[pc]!.fields, purchasePrice: 120, updatedAt: '2026-03-01T00:00:00.000Z' }
      },
      [ev]: {
        entity: 'AssetEvent',
        fields: { ...main[ev]!.fields, happenedAt: '2026-03-15T00:00:00.000Z', assetId: pc }
      }
    };
    delete branch[old];
    delete branch[printer];
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    const { title } = await submitted(page, fixture, '差异表用例', main, branch);
    await openChanges(page, title);
    const summary = diff(page).getByTestId('diff-summary');
    await expect(summary).toHaveText(t('新增 {v0} 条 · 修改 {v1} 条 · 删除 {v2} 条', { v0: 1, v1: 3, v2: 2 }));
    const groups = diff(page).getByTestId('diff-entity');
    await expect(groups).toHaveCount(3);
    expect(await groups.evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset['entity']))).toEqual([
      'AssetCategory',
      'Asset',
      'AssetEvent'
    ]);
    // 组标题的条数与各组之和相等：3 + 2 + 1 = 新增 1、修改 3、删除 2
    for (const [entity, count] of [
      ['AssetCategory', 3],
      ['Asset', 2],
      ['AssetEvent', 1]
    ] as const)
      await expect(diff(page).locator(`[data-testid="diff-entity"][data-entity="${entity}"] h3`)).toContainText(
        String(count)
      );
    const kinds = { [fresh]: 'insert', [office]: 'update', [old]: 'delete', [pc]: 'update', [printer]: 'delete' };
    for (const [id, kind] of Object.entries(kinds))
      await expect(record(page, id)).toHaveAttribute('data-change-kind', kind);
    await expect(record(page, pc).getByTestId('diff-record-title')).toHaveText('工作站');
    // 只动了购入价：只列这 1 个字段，修改时间不算
    await expect(record(page, pc).getByTestId('diff-field')).toHaveCount(1);
    expect(await values(page, pc, 'purchasePrice')).toEqual(['100', '120']);
    // 清空的字段写「—」，删除的记录另一侧写「（不存在）」
    expect(await values(page, office, 'description')).toEqual(['日常办公', '—']);
    expect(await values(page, printer, 'name')).toEqual(['打印机', t('（不存在）')]);
    expect(await values(page, fresh, 'name')).toEqual([t('（不存在）'), '新分类']);
    // 只记日期的字段只写年月日；关联写对方的记录标题
    expect(await values(page, ev, 'happenedAt')).toEqual(['2026-02-01', '2026-03-15']);
    expect(await values(page, ev, 'assetId')).toEqual(['打印机', '工作站']);
    const text = (await diff(page).textContent()) ?? '';
    for (const hidden of [office, old, pc, printer, ev, fresh, 'purchasePrice', 'categoryId', 'assetId', '{', '"'])
      expect(text, hidden).not.toContain(hidden);
  }
);

test(
  '超过 500 条记录时分页（AC#1）：600 条新增每页 500 条，写明当前范围与总数，条数按全部计；翻到下一页是其余 100 条',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const many: Records = Object.fromEntries(
      Array.from({ length: 600 }, (_, index) => [
        ids(),
        { entity: 'AssetCategory', fields: { name: `批量分类 ${index + 1}` } }
      ])
    );
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    const { title } = await submitted(page, fixture, '六百条新增', {}, many);
    await openChanges(page, title);
    await expect(diff(page).getByTestId('diff-summary')).toHaveText(
      t('新增 {v0} 条 · 修改 {v1} 条 · 删除 {v2} 条', { v0: 600, v1: 0, v2: 0 })
    );
    await expect(diff(page).getByTestId('diff-record')).toHaveCount(500);
    const pager = diff(page).getByTestId('diff-page');
    await expect(pager).toContainText(t('第 {v0}–{v1} 条，共 {v2} 条', { v0: 1, v1: 500, v2: 600 }));
    await pager.getByRole('button', { name: t('下一页'), exact: true }).click();
    await expect(diff(page).getByTestId('diff-record')).toHaveCount(100);
    await expect(pager).toContainText(t('第 {v0}–{v1} 条，共 {v2} 条', { v0: 501, v1: 600, v2: 600 }));
    await expect(diff(page).locator('[data-testid="diff-entity"] h3')).toContainText('600');
  }
);

test(
  '检查不通过的定位（AC#7）：每条写成记录标题、字段标签加业务语言的原因与下一步，不出现记录标识；点击后差异表高亮那条记录的那个字段，没有改动的记录也照样定位',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    // 同名的记录里按标识排在第一的不报唯一（checks.ts）：kept 的标识排在 dup 之前，唯一检查才落在新增的 dup 上
    const [kept, dup] = [ids(), ids()].sort();
    const [printer, ev] = [ids(), ids()];
    const main: Records = {
      [kept]: { entity: 'AssetCategory', fields: { name: '甲类' } },
      // 资产的分类是必填的关联，缺了准备主干时合并检查就不通过
      [printer]: { entity: 'Asset', fields: { name: '打印机', categoryId: kept } },
      [ev]: {
        entity: 'AssetEvent',
        fields: { summary: '保养', happenedAt: '2026-02-01T00:00:00.000Z', assetId: printer }
      }
    };
    await mainWith(page, browser, baseURL, fixture, main);
    const branch: Records = { ...main, [dup]: { entity: 'AssetCategory', fields: { name: '甲类' } } };
    delete branch[printer];
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    const { title, checkCount } = await submitted(page, fixture, '检查定位用例', main, branch);
    expect(checkCount).toBe(2);
    await openPr(page, new RegExp(`^${title} · `));
    const checks = page.locator('[data-testid="preview-issue"][data-issue="check"]');
    await expect(checks).toHaveCount(2, { timeout: 20_000 });
    const unique = checks.filter({ hasText: t('名称必须唯一') });
    const relation = checks.filter({ hasText: t('关联记录不存在') });
    await expect(unique).toContainText('甲类');
    await expect(relation).toContainText('保养');
    for (const check of [unique, relation]) {
      await expect(check).toContainText(t('出路：{v0}', { v0: t('分支所有者到实体页修改、推送后重新生成合并预览') }));
      for (const id of [kept, dup, printer, ev]) await expect(check).not.toContainText(id);
    }
    // 「在改动里查看」切到改动页签并高亮那一处（D-33）；回到对话页签再点另一条
    await unique.getByTestId('diff-check').click();
    await expect(page.getByTestId('pr-detail')).toHaveAttribute('data-tab', 'files');
    await expect(field(page, dup, 'name')).toHaveAttribute('data-highlighted', 'true');
    await expect(field(page, dup, 'name').getByTestId('diff-check-issue')).toHaveText(t('名称必须唯一'));
    await openPrTab(page, 'conversation');
    await relation.getByTestId('diff-check').click();
    // 维护记录本身没改：照样列出、标未改动，关联字段被高亮，改后一侧写已删除的记录，原因就地写在它后面（ADMIN-US-263 AC#1）
    await expect(record(page, ev)).toHaveAttribute('data-change-kind', 'unchanged');
    await expect(field(page, ev, 'assetId')).toHaveAttribute('data-highlighted', 'true');
    expect(await values(page, ev, 'assetId')).toEqual(['打印机', t('（已删除的记录）')]);
    await expect(field(page, ev, 'assetId').getByTestId('diff-check-issue')).toHaveText(t('关联记录不存在'));
  }
);
