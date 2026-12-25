import { expect, type Browser, type Locator, type Page } from '@playwright/test';
import {
  testPointsKey,
  type TestWriteExpectation,
  type TestWriteResult
} from '../../../../../packages/rx-collaboration/src/client/test-points.js';
import { roleFixture, type Protection, type RoleFixture } from '../fixtures.js';
import {
  branchChip,
  checkUpdates,
  createTask,
  enterWorkbench,
  mergeToMain,
  pushBranch,
  syncAction
} from './collaboration.js';
import { createRecord, editor, fillField } from './editor.js';
import { insertCategory, mergedElsewhere } from './elsewhere.js';
import { t } from './i18n.js';
import { accountContext, login } from './session.js';

/**
 * 本机一致性保护（ADMIN-US-250）的双标签页助手：同一账号在同一浏览器上下文里开两个标签页，遮罩 `space-gate`、跟随后的常驻提示
 * `space-notice`、测试注入点（拉取落地停住、直接写入）与「另一账号每轮向主干合并一个版本」的合并者会话。
 */

/** 空间遮罩（`data-reason` 为 busy、moved、mirror-dirty、misplaced 等）。 */
export const gate = (page: Page) => page.getByTestId('space-gate');
/** 跟随另一个标签页换了位置之后的常驻提示。 */
export const notice = (page: Page) => page.getByTestId('space-notice');

/** 一个标签页上的分支名：芯片文字的第一段去掉「分支：」前缀；芯片写「主干」时就是「主干」。 */
export async function chipName(page: Page): Promise<string> {
  const text = ((await branchChip(page).innerText()).split(/\s*·\s*|\n/)[0] ?? '').trim();
  const prefix = t('分支：{v0}', { v0: '' });
  return text.startsWith(prefix) ? text.slice(prefix.length) : text;
}

/** 被遮罩挡住：点不到（遮罩之外的内容 inert，点击超时），没有命令发出。 */
export async function blocked(target: Locator) {
  await expect(target.click({ timeout: 1000 })).rejects.toThrow();
}

/**
 * 编辑者进入工作台，建分支「补货」与「调价」（停在「调价」上，上面有一条未推送的修改）。`protection` 是工作台的初始主干保护，
 * `restock` 为 true 时「补货」上也有一条未推送的修改。
 */
export async function oneTab(page: Page, protection: Protection = 'review', restock = false) {
  const fixture = await roleFixture(page.request, 0, protection);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '补货');
  if (restock) await createRecord(page, '资产分类', { 分类名: '补货上的修改' });
  await createTask(page, '调价');
  await createRecord(page, '资产分类', { 分类名: '调价上的修改' });
  return fixture;
}

/** 两个标签页停在同一个空间的同一条分支「调价」上（同 {@link oneTab}）：`other` 是同一浏览器上下文里再开的那一页。 */
export async function twoTabs(page: Page, protection: Protection = 'review', restock = false) {
  const fixture = await oneTab(page, protection, restock);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expect(branchChip(other)).toContainText(t('分支：{v0}', { v0: '调价' }), { timeout: 20_000 });
  return { other, fixture };
}

/** 另一账号（无需审核的合并者）向主干合并 1 个版本：在自己的浏览器上下文里保存、推送并一键合并到主干。 */
export async function mainVersion(browser: Browser, baseURL: string | undefined, fixture: RoleFixture, name: string) {
  const context = await browser.newContext({ baseURL });
  const merger = await context.newPage();
  await login(merger, fixture.accounts.merger);
  await enterWorkbench(merger);
  await createRecord(merger, '资产分类', { 分类名: name });
  await pushBranch(merger);
  await mergeToMain(merger);
  await context.close();
}

/** 合并者的会话：登录一次，之后每次 `next()` 绕过界面向主干合并一个版本（记录名「主干 n」）。 */
export async function mainMerger(browser: Browser, baseURL: string | undefined, fixture: RoleFixture) {
  const side = await accountContext(browser, baseURL, fixture.accounts.merger);
  await enterWorkbench(side.page);
  let count = 0;
  return {
    next: async () => {
      count += 1;
      const name = `主干${count}`;
      await mergedElsewhere(side.page, fixture, fixture.accounts.merger.id, name, insertCategory(name));
      return name;
    },
    close: () => side.context.close()
  };
}

/**
 * 在页面加载之前挂上 `pull-landing` 注入点：拉取开始落地、尚未导入任何版本时停住（落地不切到主干镜像，US-332：库仍在拉取前的位置上），
 * 页面上记一个标记供用例等待；`release` 为 true 时
 * 用例可以经 `globalThis.__releasePullLanding()` 放行，否则一直停着（模拟落地途中被关掉）。
 */
export async function holdPullLanding(page: Page, release: boolean) {
  await page.addInitScript(
    ({ key, release }) => {
      Object.assign(globalThis, {
        [key]: {
          'pull-landing': () =>
            new Promise<void>(resolve => {
              document.documentElement.dataset['testPoint'] = 'pull-landing';
              if (release) Object.assign(globalThis, { __releasePullLanding: resolve });
            })
        }
      });
    },
    { key: testPointsKey, release }
  );
}

/**
 * 经测试注入点在这一页的库里各写一条分类（不经界面、不经遮罩的任何拦截），交回写入前后本页记住的分支与库里的真实位置。带 `expected`
 * （{@link writeExpectation} 取得）时写入在落库边界内核对它（根 US-333），对不上整笔拒绝，`rejected` 是平台错误的名字。
 */
export async function directWrite(
  page: Page,
  names: readonly string[],
  expected?: TestWriteExpectation
): Promise<TestWriteResult> {
  return page.evaluate(
    ({ key, names, expected }) => {
      const points = Reflect.get(globalThis, key) as {
        write(entity: string, records: { name: string }[], expected?: TestWriteExpectation): Promise<TestWriteResult>;
      };
      return points.write(
        'AssetCategory',
        names.map(name => ({ name })),
        expected ?? undefined
      );
    },
    { key: testPointsKey, names: [...names], expected: expected ?? null }
  );
}

/**
 * 经测试注入点 `write-mirror` 往这一页的库的主干镜像上各写一条分类（ADMIN-US-236 AC#1、AC#2，ADMIN-US-250 AC#7），交回记录标识。拉取落地
 * 不再切到主干镜像（US-332），误写由它造出：在拉取停在 `pull-landing` 时调用（本页在独占段里，写入不被当成本页的保存核对、↑N 不重算）；
 * `stay` 为 true 时库留在主干镜像上（随后关掉页面，再进入由位置自检发现），否则回到原位置（放行之后由拉取的自检发现）。
 */
export function mirrorWrite(page: Page, names: readonly string[], stay: boolean): Promise<readonly string[]> {
  return page.evaluate(
    ({ key, names, stay }) => {
      const points = Reflect.get(globalThis, key) as {
        'write-mirror'(entity: string, records: { name: string }[], stay: boolean): Promise<readonly string[]>;
      };
      return points['write-mirror'](
        'AssetCategory',
        names.map(name => ({ name })),
        stay
      );
    },
    { key: testPointsKey, names: [...names], stay }
  );
}

/** 这一页此刻记住的位置作为写入时的预期分支（测试注入点 `expected`，ADMIN-US-250 AC#9）。 */
export async function writeExpectation(page: Page): Promise<TestWriteExpectation> {
  const expected = await page.evaluate(key => {
    const points = Reflect.get(globalThis, key) as { expected(): Promise<TestWriteExpectation | null> };
    return points.expected();
  }, testPointsKey);
  if (!expected) throw new Error('这一页没有打开的分支');
  return expected;
}

/** 点同步按钮的「拉取」（同步按钮还不是拉取时先检查更新），等内核停在 `pull-landing` 注入点上。 */
export async function startPull(page: Page) {
  const action = syncAction(page);
  if ((await action.getAttribute('data-action')) !== 'pull') await checkUpdates(page);
  await expect(action).toHaveAttribute('data-action', 'pull');
  await action.click();
  await expect(page.locator('html')).toHaveAttribute('data-test-point', 'pull-landing');
}

/** 在实体页打开「+ 新增」对话框、填一个字段、不保存：这个标签页有未保存的输入。 */
export async function unsavedForm(page: Page, value: string) {
  await editor(page)
    .getByRole('button', { name: t('+ 新增'), exact: true })
    .click();
  await fillField(page, '分类名', value);
}

/**
 * 让这一页的下一次经界面发起的保存停在落库边界（测试注入点 `save-boundary`，ADMIN-US-250 AC#8）：页面加载之前要先挂好注入对象
 * （`multi-tab-preconditions.spec.ts` 的 `offerTestPoints`）。只停一次：保存走到注入点时页面记一个标记、放出放行函数，之后的保存照常进行。
 * 交回放行函数，等 {@link heldSave} 确认保存确实停住之后再调用。
 */
export async function holdNextSave(page: Page): Promise<() => Promise<void>> {
  await page.evaluate(key => {
    const points = Reflect.get(globalThis, key) as Record<string, unknown>;
    points['save-boundary'] = () =>
      new Promise<void>(resolve => {
        delete points['save-boundary'];
        document.documentElement.dataset['testPoint'] = 'save-boundary';
        Object.assign(globalThis, { __releaseSave: resolve });
      });
  }, testPointsKey);
  return async () => {
    await page.evaluate(() => (globalThis as unknown as { __releaseSave: () => void }).__releaseSave());
  };
}

/** 等这一页的保存停在落库边界（{@link holdNextSave}）。 */
export async function heldSave(page: Page) {
  await expect(page.locator('html')).toHaveAttribute('data-test-point', 'save-boundary');
}
