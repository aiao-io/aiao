import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { testPointsKey } from '../../../../../packages/rx-collaboration/src/client/test-points.js';
import { roleFixture } from '../fixtures.js';
import {
  actionIcon,
  bilingual,
  branchChip,
  createRecord,
  directWrite,
  enterWorkbench,
  entityTab,
  expectList,
  field,
  fillField,
  gate,
  heldSave,
  holdNextSave,
  holdPullLanding,
  login,
  mainMerger,
  openBranch,
  recordValue,
  rowOf,
  startPull,
  syncGroup,
  t,
  twoTabs,
  uiLanguage,
  unsavedForm,
  writeExpectation
} from '../support/index.js';

/**
 * 多标签页写入只落在预期的位置（ADMIN-US-250 AC#8、AC#9、AC#16，D-29，契约 C13）：两个标签页共用一个库，乙的写入在落库的同一个事务里
 * 核对写入时预期的分支（含激活次数）与记录基线（根 US-333、US-547）。按可控时序验收：在甲的拉取、切换与「调价」→「补货」→「调价」
 * 往返切换的各个时刻放行乙的写入，再逐分支读实际记录核对落点，不看提示是否出现。三个 Playwright 项目跑同一份文件（AC#15）。
 * 经界面的保存（AC#8）由测试注入点 `save-boundary` 停在落库边界；表单打开时就记下了预期分支，停住期间甲的任何一次激活（含切回同一条分支）
 * 都让放行后的保存被拒。
 */

const branchText = (name: string) => t('分支：{v0}', { v0: name });

/** 页面加载之前在这个浏览器上下文的每一页挂上注入对象（直接写入与预期分支两个口子由控制器放上去）。 */
async function offerTestPoints(page: Page) {
  await page.context().addInitScript(key => {
    if (!Reflect.get(globalThis, key)) Reflect.set(globalThis, key, {});
  }, testPointsKey);
}

/** 一条分支上实际记录的核对：拿到这条分支上的分类名（已排序）。 */
type BranchCheck = (names: string[]) => void;

/**
 * 逐分支读实际记录并核对：在 `page` 上依次停到「调价」「补货」与「主干」，不重新载入——列表就是切换之前那份活查询跟着切换增量改出来的，
 * 插入之后又被另一个标签页改过的记录切走之后同样要离开列表（平台切换时撤回插入的删除带着删除前的整行，不被当成迟到的删除丢掉）。
 * 切换之后列表的查询随后才换成新位置的结果，每条分支的核对都重读到通过为止（上限 15 秒）。
 */
async function landed(page: Page, checks: { pricing: BranchCheck; restock: BranchCheck; trunk: BranchCheck }) {
  const settle = async (check: BranchCheck) => {
    await expect(async () => {
      await entityTab(page, '资产分类');
      const names = await page
        .getByTestId('entity-shell')
        .locator('canvas')
        .first()
        .evaluate(canvas => {
          const table = (canvas as HTMLCanvasElement & { __vtable__?: { records?: { name?: string }[] } }).__vtable__;
          return (table?.records ?? []).map(record => String(record.name)).sort();
        });
      check(names);
    }).toPass({ timeout: 15_000 });
  };
  await openBranch(page, '调价');
  await settle(checks.pricing);
  await openBranch(page, '补货');
  await settle(checks.restock);
  const menu = await branchChip(page);
  await menu.click();
  await page.getByTestId('branch-menu').locator('[data-testid="branch-menu-item"][data-branch-state="trunk"]').click();
  await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
  await settle(checks.trunk);
}

/** 两页都没有起落错位置或本机副本需要修复的遮罩。 */
async function noMisplacedGate(...pages: Page[]) {
  for (const page of pages) {
    await expect(
      page.locator('[data-testid="space-gate"]:is([data-reason*="misplaced"], [data-reason*="mirror"])')
    ).toHaveCount(0);
  }
}

test('乙在受控时刻直接写入、带写入时预期的「调价」：甲开始之前与甲的拉取落地期间（落地不切换，US-332）都写进「调价」；切到「补货」之后、往返切回「调价」之后都被写入前置条件拒绝、什么都不写；各分支与主干上只有成功的那两条，没有落错位置的遮罩（AC#9）', async ({
  page,
  browser,
  baseURL
}) => {
  await offerTestPoints(page);
  await holdPullLanding(page, true);
  const { other, fixture } = await twoTabs(page, 'none');
  const merger = await mainMerger(browser, baseURL, fixture);
  const expected = await writeExpectation(other);
  // 甲开始操作之前
  const before = await directWrite(other, ['写入一'], expected);
  expect(before.rejected).toBeNull();
  // 甲的拉取落地期间：落地导入非激活的主干镜像，库一直停在「调价」上，激活次数不变，写入照常写进「调价」
  await merger.next();
  const syncRound = Number(await page.getByTestId('workbench-sync-group').getAttribute('data-sync-round'));
  await startPull(page);
  const duringPull = await directWrite(other, ['写入二'], expected);
  expect(duringPull.rejected).toBeNull();
  await page.evaluate(() => (globalThis as unknown as { __releasePullLanding: () => void }).__releasePullLanding());
  await expect(page.getByTestId('workbench-sync-group')).toHaveAttribute('data-sync-round', String(syncRound + 1), {
    timeout: 30_000
  });
  // 甲切到「补货」之后：乙没有未保存的输入，跟随完（关库重开、停到「补货」）再写——跟随途中库正在重开，写入按还没打开分支被拒，不是本条要验的
  await openBranch(page, '补货');
  await expect(branchChip(other)).toContainText(branchText('补货'), { timeout: 20_000 });
  const afterSwitch = await directWrite(other, ['写入三'], expected);
  expect(afterSwitch.rejected).toBe('StaleActiveBranchError');
  // 甲往返切回「调价」之后：当前分支看似没变，激活次数变了
  await openBranch(page, '调价');
  await expect(branchChip(other)).toContainText(branchText('调价'), { timeout: 20_000 });
  const afterRoundTrip = await directWrite(other, ['写入四'], expected);
  expect(afterRoundTrip.rejected).toBe('StaleActiveBranchError');
  await merger.close();
  await noMisplacedGate(page, other);
  await other.close();
  const written = ['写入一', '写入二'];
  const rejected = ['写入三', '写入四'];
  const absent = (names: string[], missing: readonly string[]) => {
    for (const name of missing) expect(names).not.toContain(name);
  };
  await landed(page, {
    pricing: names => expect(names).toEqual([...written, '调价上的修改']),
    restock: names => absent(names, [...written, ...rejected]),
    trunk: names => absent(names, [...written, ...rejected])
  });
});

/**
 * 乙点了保存之后的结局：保存成功（对话框关闭）或被拒（对话框还在、输入保留、写明原因）。保存可能在点下之后立刻完成、对话框随即关闭，
 * 不先断言对话框还在。
 */
async function saveOutcome(page: Page, value: string): Promise<'saved' | 'rejected'> {
  const dialog = page.getByRole('tab', { name: t('基本信息'), exact: true });
  const errors = page.getByTestId('entity-detail-errors');
  await expect(async () => {
    const open = await dialog.count();
    const failed = await errors.count();
    expect(open === 0 || failed > 0).toBe(true);
  }).toPass({ timeout: 15_000 });
  if (!(await dialog.count())) return 'saved';
  await expect(field(page, '分类名').locator('input')).toHaveValue(value);
  return 'rejected';
}

/** 乙在实体表单里点保存，交回它的结局（{@link saveOutcome}）。 */
async function saveForm(page: Page, value: string): Promise<'saved' | 'rejected'> {
  await page.getByRole('button', { name: t('保存'), exact: true }).click();
  return saveOutcome(page, value);
}

/** 预期分支不符时表单写明的原因：同一条分支被切走又切回（激活次数变了），或此刻已在另一条分支上（`@aiao/rx-model` 的词条）。 */
const rejectedBecause = {
  switched: /在编辑期间被切换过|was switched while you were editing/,
  changed: /提交时预期的分支是|you started on branch/
} as const;

/**
 * AC#8 里乙被拒的两轮：甲在乙的保存停住期间完成的操作，以及乙被拒时表单写明的原因。拉取那一轮不在这里：落地导入非激活的主干镜像、不切换
 * （US-332），「调价」的激活次数不变，放行后保存成功（见下一条用例）。
 */
const rounds = [
  { round: 'switch', title: '切到「补货」', record: '乙在切走时的', reason: rejectedBecause.changed },
  {
    round: 'round-trip',
    title: '「调价」→「补货」→「调价」往返切换',
    record: '乙在往返时的',
    reason: rejectedBecause.switched
  }
] as const;

for (const { round, title, record, reason } of rounds) {
  test(`乙的表单在甲${title}之前打开，保存停在落库边界期间甲${title}完成：放行后保存被拒，表单与输入原样保留并写明原因；各分支与主干上都没有这条记录，没有落错位置的遮罩（AC#8）`, async ({
    page
  }) => {
    test.slow();
    await offerTestPoints(page);
    const { other } = await twoTabs(page, 'none');
    await unsavedForm(other, record);
    // 表单打开时已记下预期分支「调价」（含激活次数）；乙点保存，保存停在落库边界
    const release = await holdNextSave(other);
    await other.getByRole('button', { name: t('保存'), exact: true }).click();
    await heldSave(other);
    await openBranch(page, '补货');
    // 乙有未保存的输入、不跟随：起 moved 遮罩
    await expect(gate(other)).toHaveAttribute('data-reason', 'moved', { timeout: 20_000 });
    if (round === 'round-trip') {
      // 甲切回「调价」：乙的位置看似没变，遮罩自动撤下；激活次数却变了
      await openBranch(page, '调价');
      await expect(gate(other)).toHaveCount(0, { timeout: 30_000 });
    }
    await release();
    expect(await saveOutcome(other, record)).toBe('rejected');
    await expect(other.getByTestId('entity-detail-errors')).toContainText(reason);
    await noMisplacedGate(page, other);
    await other.close();
    await landed(page, {
      pricing: names => expect(names).not.toContain(record),
      restock: names => expect(names).not.toContain(record),
      trunk: names => expect(names).not.toContain(record)
    });
  });
}

test('乙的表单在甲拉取之前打开，保存停在落库边界期间甲拉取完成：落地导入非激活的主干镜像、不切换（US-332），「调价」的激活次数不变，放行后保存成功，这条记录只在「调价」上，「补货」与主干上都没有，没有落错位置的遮罩（AC#8）', async ({
  page,
  browser,
  baseURL
}) => {
  test.slow();
  await offerTestPoints(page);
  const { other, fixture } = await twoTabs(page, 'none');
  const record = '乙在拉取时的';
  await unsavedForm(other, record);
  // 表单打开时已记下预期分支「调价」（含激活次数）；乙点保存，保存停在落库边界
  const release = await holdNextSave(other);
  await other.getByRole('button', { name: t('保存'), exact: true }).click();
  await heldSave(other);
  const merger = await mainMerger(browser, baseURL, fixture);
  await merger.next();
  await merger.close();
  await startPullAndFinish(page);
  // 甲的独占段在乙这边走完：乙的位置没变，遮罩撤下、落后数归零
  await expect(gate(other)).toHaveCount(0, { timeout: 30_000 });
  await expect(syncGroup(other).getByTestId('sync-pullable-count')).toHaveCount(0, { timeout: 30_000 });
  await release();
  expect(await saveOutcome(other, record)).toBe('saved');
  await noMisplacedGate(page, other);
  await other.close();
  await landed(page, {
    pricing: names => expect(names).toContain(record),
    restock: names => expect(names).not.toContain(record),
    trunk: names => expect(names).not.toContain(record)
  });
});

test('对照：乙的保存先于甲的拉取与往返切换落库，只落在「调价」上；之后甲拉取、「调价」→「补货」→「调价」往返切换，「补货」与主干上都没有这条记录，没有落错位置的遮罩（AC#8 的对照一轮）', async ({
  page,
  browser,
  baseURL
}) => {
  test.slow();
  await offerTestPoints(page);
  const { other, fixture } = await twoTabs(page, 'none');
  const name = '乙先落库的';
  await unsavedForm(other, name);
  expect(await saveForm(other, name)).toBe('saved');
  const merger = await mainMerger(browser, baseURL, fixture);
  await merger.next();
  await merger.close();
  await startPullAndFinish(page);
  await openBranch(page, '补货');
  await openBranch(page, '调价');
  await noMisplacedGate(page, other);
  await other.close();
  await landed(page, {
    pricing: names => expect(names).toContain(name),
    restock: names => expect(names).not.toContain(name),
    trunk: names => expect(names).not.toContain(name)
  });
});

test('只读成员两个标签页：甲连续三次拉取主干新版本，两页的 ↑N 全程为 0，没有本机副本需要修复或落错位置的遮罩（AC#8 的只读成员一条）', async ({
  page,
  browser,
  baseURL
}) => {
  test.slow();
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.viewer);
  await enterWorkbench(page);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expect(syncGroup(other)).toBeVisible({ timeout: 20_000 });
  const merger = await mainMerger(browser, baseURL, fixture);
  for (let round = 0; round < 3; round += 1) {
    await merger.next();
    await startPullAndFinish(page);
    for (const tab of [page, other]) {
      await expect(syncGroup(tab).getByTestId('sync-pushable-count')).toHaveCount(0);
      await expect(syncGroup(tab).getByTestId('sync-pullable-count')).toHaveCount(0, { timeout: 30_000 });
    }
    await noMisplacedGate(page, other);
  }
  await merger.close();
  await other.close();
});

/** 点拉取并等它结束（不挂注入点）。 */
async function startPullAndFinish(page: Page) {
  const action = page.getByTestId('workbench-sync-group').getByTestId('sync-action');
  await expect(action).toHaveAttribute('data-action', 'pull', { timeout: 30_000 });
  const round = Number(await page.getByTestId('workbench-sync-group').getAttribute('data-sync-round'));
  await action.click();
  await expect(page.getByTestId('workbench-sync-group')).toHaveAttribute('data-sync-round', String(round + 1), {
    timeout: 30_000
  });
}

/** 打开列表里某条分类的详情（编辑者是编辑方式），不保存。 */
async function openCategory(page: Page, name: string) {
  await entityTab(page, '资产分类');
  const view = await actionIcon(page, 'view-action', await rowOf(page, '资产分类', 'name', name));
  await page.mouse.click(view.x, view.y);
  await expect(page.getByRole('tab', { name: t('基本信息'), exact: true })).toBeVisible();
  // 记录是异步灌进表单的：先等原值出现再改，否则填的值会被随后灌进来的原值盖掉
  await expect(field(page, '分类名').locator('input')).toHaveValue(name);
}

test(
  '同一分支上两个标签页并行编辑：不同记录各自保存成功；同一记录的不同字段都保留；同一字段改成不同的值时后保存的被拒、输入保留，表单并排给出原值、当前值与我的修改，选定后保存成功；这些记录都只在「调价」上（AC#16）',
  bilingual,
  async ({ page }) => {
    test.slow();
    await offerTestPoints(page);
    const { other } = await twoTabs(page, 'none');
    for (const [name, note] of [
      ['R1', '一'],
      ['R2', '二'],
      ['R3', '三'],
      ['R4', '5']
    ] as const)
      await createRecord(page, '资产分类', { 分类名: name, 说明: note });
    await expectList(other, '资产分类', 'name', ['R1', 'R2', 'R3', 'R4', '调价上的修改']);
    // （一）不同记录
    await openCategory(page, 'R1');
    await openCategory(other, 'R2');
    await fillField(page, '说明', '甲改的一');
    await fillField(other, '说明', '乙改的二');
    expect(await saveForm(page, 'R1')).toBe('saved');
    expect(await saveForm(other, 'R2')).toBe('saved');
    // （二）同一记录的不同字段
    await openCategory(page, 'R3');
    await openCategory(other, 'R3');
    await fillField(page, '说明', '甲改的三');
    await fillField(other, '分类名', 'R3 乙改名');
    expect(await saveForm(page, 'R3')).toBe('saved');
    expect(await saveForm(other, 'R3 乙改名')).toBe('saved');
    await expect(other.getByTestId('entity-detail-conflict')).toHaveCount(0);
    // （三）同一字段改成不同的值
    await openCategory(page, 'R4');
    await openCategory(other, 'R4');
    await fillField(page, '说明', '10');
    await fillField(other, '说明', '20');
    expect(await saveForm(page, 'R4')).toBe('saved');
    await other.getByRole('button', { name: t('保存'), exact: true }).click();
    const conflict = other.getByTestId('entity-detail-conflict');
    await expect(conflict).toBeVisible();
    const conflictField = conflict.getByRole('group', { name: t('说明'), exact: true });
    await expect(conflictField.getByTestId('entity-detail-conflict-original')).toHaveText('5');
    await expect(conflictField.getByTestId('entity-detail-conflict-current')).toHaveText('10');
    await expect(conflictField.getByTestId('entity-detail-conflict-mine')).toHaveText('20');
    await expect(field(other, '说明').getByRole('textbox')).toHaveValue('20');
    const terms = uiLanguage() === 'zh' ? ['原值', '当前值', '我的修改'] : ['Original', 'Current', 'Mine'];
    await expect(conflictField.locator('dt')).toHaveText(terms);
    const keepCurrent = conflictField.getByRole('radio', { name: t('保留当前值'), exact: true });
    const useMine = conflictField.getByRole('radio', { name: t('使用我的修改'), exact: true });
    const save = other.getByRole('button', { name: t('保存'), exact: true });
    await expect(keepCurrent).toBeFocused();
    await expect(save).toBeDisabled();
    const report = await new AxeBuilder({ page: other }).include('[data-testid="entity-detail-conflict"]').analyze();
    expect(report.violations.map(violation => violation.id)).toEqual([]);
    await other.keyboard.press('ArrowRight');
    await expect(useMine).toBeFocused();
    await expect(useMine).toBeChecked();
    await expect(save).toBeEnabled();
    await save.click();
    await expect(other.getByRole('tab', { name: t('基本信息'), exact: true })).toHaveCount(0);
    await other.close();
    expect(await recordValue(page, '资产分类', ['name', 'R4'], '说明')).toBe('20');
    const saved = ['R1', 'R2', 'R3 乙改名', 'R4'];
    const none = (names: string[]) => {
      for (const name of saved) expect(names).not.toContain(name);
    };
    await landed(page, {
      pricing: names => expect(names).toEqual([...saved, '调价上的修改'].sort()),
      restock: none,
      trunk: none
    });
  }
);
