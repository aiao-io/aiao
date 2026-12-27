import AxeBuilder from '@axe-core/playwright';
import { workspaceRoot } from '@nx/devkit';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { resetE2eState } from './e2e-utils.js';
import { createBranchFromDropdown, divergeBranches } from './working-tree-branches.js';

/**
 * @fileoverview `/working-tree` 面板的 a11y 与 SC-005 归档用例（T128，Vue 端）。
 *
 * @remarks
 * 三端各一份，断言逐条对齐 —— 面板的 `data-testid` 与 ARIA 属性在
 * Angular / React / Vue 上完全同名，**任何一端的差异都必须在这里变成红**，
 * 而不是留给用户去发现（contracts/tri-framework-api.md §4）。Angular 版
 * （2026-09-18 二版重构为 GitHub Desktop 形态：顶部分支栏 + 变更/历史标签页 +
 * 右栏详情）是参考实现，本拷贝逐条移植。契约值不变：live region、
 * 四态 axe 零违规、键盘可达、SC-005 归档。
 *
 * 扫描范围锁在 `[data-testid="working-tree-page"]`：页面外的导航壳由
 * `search.a11y.spec.ts` 那一路覆盖，混进来只会让这份用例因为别处的回归而红。
 * 分支下拉是**内联**渲染（面板 div 内的子节点，见 branch-menu 的 TSDoc——
 * overlay 会把节点追加到 body 末尾，Tab 顺序排在面板之后，键盘走不进去），
 * 因此它在扫描与走查范围里；合并、Switch branch 与 Create a branch 三个模态对话框是 fixed 定位的面板子元素，同样在内。
 *
 * **禁用态只用 `.gd-btn-primary:disabled` 那一套配色**：提交按钮在摘要为空时禁用（GitHub Desktop 的
 * `isSummaryBlank` 同款交互，它的 tooltip 原文 "A commit summary is required to
 * commit"），合并、Switch branch 与 Create a branch 的确认按钮在还不能确认时禁用。daisyUI 的禁用态文字是
 * `base-content/20%`，白底上合成 `#d1d1d1`，对比度 1.52，必然触发 axe 的 `color-contrast`（见
 * `search.a11y.spec.ts` 里记下的同一个坑）；`.gd-btn-primary:disabled` 的配色是专门选过的
 * （白字压 `#6b7280`，≈4.8:1，见 styles.css），两套主题都过 axe。Create a branch 的 Cancel 只在建分支进行中那一瞬置灰，
 * 扫描不落在那一刻。键盘走查前先填摘要让提交按钮回到可用态（disabled 不进 Tab 序列）。
 *
 * 面板不造数据：写 Todo 走 /todo 页（`writeTodo`），和真实用户流一致。
 */

/** 归档文件里的框架名；三端各写各的一份，互不覆盖。 */
const FRAMEWORK = 'vue';

/**
 * SC-005 的归档目录。
 *
 * contracts/benchmark-report.md §5：首次可见状态耗时**不进** benchmark JSON 的
 * `measurements`（浏览器 OPFS / IDB 不承诺相同绝对数字，混进去会让门禁按一个
 * 没人承诺过的数字判定），但三端 E2E **必须记录**它。每轮写入 dist，不覆盖历史归档。
 */
const REPORTS_DIR = join(workspaceRoot, 'dist', 'benchmarks', 'reports');

const PANEL = '[data-testid="working-tree-page"]';

/**
 * 面板里**期望**能用键盘走到的静态控件（「变更」标签页、已启用、工作树干净）。
 *
 * 与旧版面板不同，这里断言的是**超集**而不是精确集合：变更列表的行、历史里的
 * 「恢复」按钮与分支选中后出现的操作按钮数量随数据变化，精确集合会把那些动态控件
 * 数成违规。超集 + 「所有被走到控件都有可见焦点指示」合起来仍是同一强度：
 * 没有任何一个焦点停留处可以没有指示。
 */
const KEYBOARD_REACHABLE = [
  'wt-repo-menu',
  'wt-branch-menu',
  'wt-worktree-menu',
  'wt-refresh-status',
  'wt-tab-changes',
  'wt-tab-history',
  'wt-change-filter',
  'wt-commit-message',
  'wt-commit-description',
  'wt-commit'
] as const;

/** 一个控件聚焦时的焦点指示样式。 */
interface FocusIndicator {
  readonly testId: string;
  readonly outlineStyle: string;
  readonly outlineWidth: string;
  readonly boxShadow: string;
}

/** 相位已落定（不再是 idle / loading）。 */
const SETTLED = /^(success|empty|error)$/;

/**
 * 连按 Tab，收集**落在面板内**、带 `data-testid` 的控件及其聚焦样式。
 *
 * @param wanted - 必须实际走到的目标 testid；收齐就停，不必把整页 Tab 完
 *
 * @remarks
 * 步数上限只是防跑飞：导航壳里的链接数量三端不同，写死步数会让这条用例
 * 一改导航就红，而那与工作树面板无关。
 */
/**
 * 锚住当前焦点后按一下 Tab，等焦点真正离开锚点再返回。
 *
 * keydown 的默认动作（焦点前移）由渲染进程异步落地：全量并行跑时事件循环被拖慢，
 * 按完「立刻」读 activeElement 可能还停在按之前的元素上——walkPanelWithTab 一步白走、
 * 80 步预算烧完也走不到后面的控件，这就是间歇性漏控件的来源。锚点用每一步唯一的
 * `data-walk-anchor` 标记，等它从 activeElement 上消失才确认这一停走完，一步一停。
 */
const pressTabAndWaitForFocusToMove = async (page: Page, step: number): Promise<void> => {
  const anchor = `walk-anchor-${step}`;
  await page.evaluate(token => {
    const active = document.activeElement;
    if (active instanceof Element) active.setAttribute('data-walk-anchor', token);
  }, anchor);
  await page.keyboard.press('Tab');
  await expect
    .poll(
      () =>
        page.evaluate(token => {
          const active = document.activeElement;
          return !(active instanceof Element && active.getAttribute('data-walk-anchor') === token);
        }, anchor),
      { timeout: 5000, message: `第 ${step + 1} 次 Tab 后焦点没有移动` }
    )
    .toBe(true);
};

const walkPanelWithTab = async (page: Page, wanted: readonly string[]): Promise<Map<string, FocusIndicator>> => {
  const reached = new Map<string, FocusIndicator>();
  for (let step = 0; step < 80 && wanted.some(testId => !reached.has(testId)); step += 1) {
    await pressTabAndWaitForFocusToMove(page, step);
    const focused = await page.evaluate(() => {
      const element = document.activeElement;
      if (!(element instanceof HTMLElement)) return null;
      if (element.closest('[data-testid="working-tree-page"]') === null) return null;
      const testId = element.getAttribute('data-testid');
      if (testId === null) return null;
      // 焦点指示也可以画在祖先上：筛选框的环挂在组合盒子的 :focus-within 上
      // （label 或 .gd-filter-combo），input 自身保持 outline:none（内层蓝框是视觉缺陷）。
      // 自己没环时沿祖先链往上找（最多 3 层），谁的环先出现算谁的。
      const indicator = (node: Element): { outlineStyle: string; outlineWidth: string; boxShadow: string } => {
        const style = getComputedStyle(node);
        const outlineStyle =
          style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0 ? style.outlineStyle : 'none';
        const outlineWidth = outlineStyle === 'none' ? '0px' : style.outlineWidth;
        const boxShadow = style.boxShadow !== 'none' && style.boxShadow !== '' ? style.boxShadow : 'none';
        return { outlineStyle, outlineWidth, boxShadow };
      };
      const own = indicator(element);
      const hasOwn = own.outlineStyle !== 'none' || own.boxShadow !== 'none';
      if (hasOwn) return { testId, ...own };
      let ancestor = element.parentElement;
      for (
        let level = 0;
        level < 3 && ancestor !== null && ancestor.closest('[data-testid="working-tree-page"]') !== null;
        level += 1
      ) {
        const found = indicator(ancestor);
        if (found.outlineStyle !== 'none' || found.boxShadow !== 'none') {
          return { testId, ...found };
        }
        ancestor = ancestor.parentElement;
      }
      return { testId, ...own };
    });
    if (focused === null) continue;
    reached.set(focused.testId, focused);
  }
  return reached;
};

/** 走查收集结果的通用断言：目标控件都在，且每一个都有可见焦点指示。 */
const expectReachedWithIndicator = (reached: Map<string, FocusIndicator>, wanted: readonly string[]): void => {
  expect([...reached.keys()]).toEqual(expect.arrayContaining([...wanted]));
  const withoutIndicator = [...reached.values()].filter(one => !hasVisibleFocusIndicator(one)).map(one => one.testId);
  expect(withoutIndicator).toEqual([]);
};

/**
 * WCAG 2.4.7：键盘焦点必须有可见指示。
 *
 * 只认两种真实机制 —— 画出来的 outline，或者 box-shadow 式的焦点环；
 * 两者都没有就是「焦点在哪儿全靠猜」。
 */
const hasVisibleFocusIndicator = (indicator: FocusIndicator): boolean => {
  const hasOutline = indicator.outlineStyle !== 'none' && Number.parseFloat(indicator.outlineWidth) > 0;
  const hasRing = indicator.boxShadow !== 'none' && indicator.boxShadow !== '';
  return hasOutline || hasRing;
};

const scanPanel = async (page: Page): Promise<void> => {
  const results = await new AxeBuilder({ page }).include(PANEL).analyze();
  expect(results.violations).toEqual([]);
};

/**
 * 打开面板并等到挂载那次 `status()` 落定。
 *
 * 等的是**相位**而不是固定时长：面板挂载就发 `isEnabled()` + `status()`，
 * 而「相位还停在 loading」与「相位是 error」是两种完全不同的事，
 * 用 sleep 等会把前者悄悄读成后者。
 */
const openPanel = async (page: Page): Promise<void> => {
  await resetE2eState(page);
  await page.goto('/working-tree', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('working-tree-page')).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId('wt-status-phase')).toHaveText(SETTLED, { timeout: 20000 });
};

/** 点「初始化仓库」并等到启用态落定（手动路径，需要先跳过启动时的自动启用）。 */
const clickEnable = async (page: Page): Promise<void> => {
  await page.getByTestId('wt-enable').click();
  await expect(page.getByTestId('wt-enabled')).toHaveText('已启用', { timeout: 30000 });
  await expect(page.getByTestId('wt-status-phase')).toHaveText(/^(success|empty)$/, { timeout: 30000 });
};

/**
 * 等自动初始化落定。
 *
 * 空库在应用启动时被 `enableIfEmpty()` 自动启用，页面加载后这里只等、不点；
 * 需要「未启用」初始态的用例用 localStorage 键跳过自动启用后走 {@link clickEnable}。
 */
const waitForAutoEnabled = async (page: Page): Promise<void> => {
  await expect(page.getByTestId('wt-enabled')).toHaveText('已启用', { timeout: 30000 });
  await expect(page.getByTestId('wt-status-phase')).toHaveText(/^(success|empty)$/, { timeout: 30000 });
};

/** 注册「跳过启动时的自动启用」的 init script——手动路径用例的起点。 */
const skipAutoEnable = (page: Page) =>
  page.addInitScript(() => window.localStorage.setItem('rx-e2e-skip-working-tree-auto-enable', '1'));

/**
 * 到 /todo 页写一条 Todo 再回到工作树页；面板不造数据（与功能用例同一叙事）。
 *
 * 必须走页面内的仓库菜单链接做 SPA 导航而不是 `page.goto`：整页刷新后 /todo 上的写入
 * 不经工作树捕获（实测 2026-09-18），工作树会一直显示「干净」。
 */
const writeTodo = async (page: Page, title: string): Promise<void> => {
  await page.getByTestId('wt-repo-menu').click();
  await page.getByTestId('wt-edit-data').click();
  await page.getByTestId('todo-title-input').fill(title);
  await page.getByTestId('todo-add').click();
  await expect(page.getByTestId('todo-row').filter({ hasText: title })).toBeVisible({ timeout: 15000 });
  await page.locator('a[href="/working-tree"]').first().click();
  await expect(page.getByTestId('working-tree-page')).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId('wt-status-clean')).toHaveText('有未提交改动', { timeout: 30000 });
};

/** Tab 走查的步号：锚点跨多次走查也不重复。 */
let tabStep = 1000;

/** 连按 Tab，直到焦点落在 `target` 上。 */
const tabTo = async (page: Page, target: Locator): Promise<void> => {
  for (let pressed = 0; pressed < 80; pressed += 1) {
    await pressTabAndWaitForFocusToMove(page, (tabStep += 1));
    if (await target.evaluate(element => element === document.activeElement)) return;
  }
  throw new Error(`按了 80 次 Tab，焦点没有走到 ${target}`);
};

/** 焦点在 `target` 上，而且看得见。 */
const expectFocusVisible = async (target: Locator): Promise<void> => {
  await expect(target).toBeFocused();
  const indicator = await target.evaluate(element => {
    const { outlineStyle, outlineWidth, boxShadow } = getComputedStyle(element);
    return { testId: element.getAttribute('data-testid') ?? '', outlineStyle, outlineWidth, boxShadow };
  });
  expect(hasVisibleFocusIndicator(indicator), `${target} 聚焦时没有可见的焦点指示`).toBe(true);
};

/** 提交全部改动，等播报与状态落定。 */
const commitAll = async (page: Page, message: string): Promise<void> => {
  await page.getByTestId('wt-commit-message').fill(message);
  await page.getByTestId('wt-commit').click();
  await expect(page.getByTestId('wt-commit-live')).toContainText('Committed', { timeout: 30000 });
  await expect(page.getByTestId('wt-status-clean')).toHaveText('干净', { timeout: 30000 });
};

/** 页内的事务闸门，见 {@link installTransactionGate}。 */
interface TransactionGate {
  arm(passes: number): void;
  release(): void;
  isHolding(): boolean;
  idleMs(): number;
}

type GateWindow = Window & { __transactionGate: TransactionGate };

/**
 * 给页面装一道数据库事务的闸门：上闸后先放行指定次数，再把下一次事务拦在开始之前。
 *
 * @remarks
 * 面板每次执行命令前都现读一次状态，两者之间只有一瞬，另一个标签页「正好」在这一瞬写入靠等待时间碰不准。
 * 拦住之后由另一个标签页真的写进去再放行，冲突仍由数据库判定，页面里没有替身。
 * 事务的起点因连接方式而异：经 SharedWorker 共用连接时是取跨标签页的锁（`rx-sqlite-shared-client:`），
 * 经独占 Worker 时是发给它的 `BEGIN`。其余消息一律放行：React 的调度器也走 `MessagePort`。
 */
const installTransactionGate = (page: Page) =>
  page.addInitScript(() => {
    let armed = false;
    let sharesClient = false;
    let holding = false;
    let passesLeft = 0;
    let startedAt = performance.now();
    let waiting: (() => void)[] = [];
    const stopsHere = (): boolean => {
      startedAt = performance.now();
      if (holding) return true;
      if (!armed) return false;
      if (passesLeft > 0) {
        passesLeft -= 1;
        return false;
      }
      armed = false;
      holding = true;
      return true;
    };
    // 只认开事务的那一句：事务里重建触发器的 SQL 也含 BEGIN，停在那里等于占着库文件不放
    const isBegin = (message: unknown): boolean => {
      const sql = (message as { argumentList?: { value?: unknown }[] } | null)?.argumentList?.[0]?.value;
      return typeof sql === 'string' && /^\s*BEGIN\b/.test(sql);
    };

    const postMessage = MessagePort.prototype.postMessage as (...args: unknown[]) => void;
    MessagePort.prototype.postMessage = function (this: MessagePort, ...args: unknown[]): void {
      const send = () => postMessage.apply(this, args);
      if (!sharesClient && isBegin(args[0]) && stopsHere()) waiting.push(send);
      else send();
    };
    const request = navigator.locks.request.bind(navigator.locks) as (...args: unknown[]) => Promise<unknown>;
    const gatedRequest = (...args: unknown[]): Promise<unknown> => {
      if (!String(args[0]).startsWith('rx-sqlite-shared-client:')) return request(...args);
      sharesClient = true;
      if (!stopsHere()) return request(...args);
      return new Promise(resolve => waiting.push(() => resolve(request(...args))));
    };
    navigator.locks.request = gatedRequest as LockManager['request'];

    (window as unknown as GateWindow).__transactionGate = {
      arm: passes => {
        armed = true;
        passesLeft = passes;
      },
      release: () => {
        holding = false;
        const queued = waiting;
        waiting = [];
        for (const run of queued) run();
      },
      isHolding: () => holding,
      idleMs: () => performance.now() - startedAt
    };
  });

/** 页面上一段时间没有再开数据库事务：上一次读写已经走完。 */
const waitForIdleDatabase = async (page: Page): Promise<void> => {
  await expect
    .poll(() => page.evaluate(() => (window as unknown as GateWindow).__transactionGate.idleMs()), { timeout: 30000 })
    .toBeGreaterThan(500);
};

/** 在停在 /todo 页的标签页里写一条 Todo。 */
const addTodoHere = async (page: Page, title: string): Promise<void> => {
  await page.getByTestId('todo-title-input').fill(title);
  await page.getByTestId('todo-add').click();
  await expect(page.getByTestId('todo-row').filter({ hasText: title })).toBeVisible({ timeout: 15000 });
};

/**
 * 发出一条命令，停在它还没执行的那一刻；`meanwhile` 做完再放行。
 *
 * @param reads - 命令执行前还要现读几次状态：提交点下去才读（1 次），放弃与恢复在打开确认框或菜单时已经读过（0 次）
 */
const raceCommand = async (
  page: Page,
  reads: number,
  command: () => Promise<void>,
  meanwhile: () => Promise<void>
): Promise<void> => {
  // 上一条命令的收尾重读走完再上闸，否则放行次数会数到它头上
  await waitForIdleDatabase(page);
  await page.evaluate(count => (window as unknown as GateWindow).__transactionGate.arm(count), reads);
  await command();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as GateWindow).__transactionGate.isHolding()), {
      timeout: 15000,
      message: '命令没有停在闸门前'
    })
    .toBe(true);
  await meanwhile();
  await page.evaluate(() => (window as unknown as GateWindow).__transactionGate.release());
};

/** 在同一个浏览器里再开一个标签页，连同一个库，停在工作树页。 */
const openSecondTab = async (page: Page): Promise<Page> => {
  const key = '__aiao_e2e_db_name__';
  const dbName = await page.evaluate(
    name => window.sessionStorage.getItem(name) ?? window.localStorage.getItem(name),
    key
  );
  if (dbName === null) throw new Error('读不出当前页面的库名');
  const other = await page.context().newPage();
  await other.addInitScript(
    ({ name, value }) => {
      window.sessionStorage.setItem(name, value);
      window.localStorage.setItem(name, value);
    },
    { name: key, value: dbName }
  );
  await other.goto('/working-tree', { waitUntil: 'domcontentloaded' });
  await waitForAutoEnabled(other);
  return other;
};

const CONFLICT = 'Concurrent conflict: the working tree changed. Retry.';

test.describe('Working Tree Page A11y', () => {
  test('状态变化对读屏可感知：状态胶囊与结果区都挂了 live region', async ({ page }) => {
    await openPanel(page);
    await waitForAutoEnabled(page);

    // `commit()` / `restore()` 期间不得静默（§4 loading 一栏）：这几块是相位变化的落点，
    // 没有 live region 的话读屏用户拿到的就是「点了按钮，什么都没发生」。
    await expect(page.getByTestId('wt-status')).toHaveAttribute('role', 'status');
    await expect(page.getByTestId('wt-status')).toHaveAttribute('aria-live', 'polite');
    // 提交成功的播报是 sr-only 的（GitHub Desktop 同款 "Committed Just now - …"）：
    // 眼睛看不到，读屏必须能听到。
    await expect(page.getByTestId('wt-commit-live')).toHaveAttribute('role', 'status');
    await expect(page.getByTestId('wt-commit-live')).toHaveAttribute('aria-live', 'polite');
    await expect(page.getByTestId('wt-commit-live')).toHaveAttribute('aria-atomic', 'true');
    await expect(page.getByTestId('wt-enabled')).toHaveAttribute('role', 'status');
    await expect(page.getByTestId('wt-diff-result')).toHaveAttribute('aria-live', 'polite');

    // 提交历史的结果区在「历史」标签页里：切过去才能断言。
    await page.getByTestId('wt-tab-history').click();
    await expect(page.getByTestId('wt-commits-result')).toHaveAttribute('aria-live', 'polite');
  });

  test('未启用 / 已启用 / 有未提交改动 / 已提交 / 历史页五态都没有 axe 违规', async ({ page }) => {
    // 跳过启动时的自动启用，留住「未启用」这一态：有内容的库（或这里跳过自动启用的
    // 空库）冷启动时挂载那次 `status()` 撞上 WorkingTreeCapabilityDisabledError。
    await skipAutoEnable(page);
    await openPanel(page);

    await expect(page.getByTestId('wt-status-phase')).toHaveText('error');
    await scanPanel(page);

    await clickEnable(page);
    await scanPanel(page);

    await writeTodo(page, 'axe demo');
    await page.getByTestId('wt-refresh-status').click();
    await expect(page.getByTestId('wt-diff-phase')).toHaveText('success', { timeout: 30000 });
    await scanPanel(page);

    // 摘要为空时提交按钮是禁用的（GitHub Desktop 的 isSummaryBlank 同款），
    // 「已提交」态需要一条真实的信息。禁用态配色专为 axe 选过，这一态扫描的就是它。
    await page.getByTestId('wt-commit-message').fill('demo commit');
    await page.getByTestId('wt-commit').click();
    await expect
      .poll(() => page.getByTestId('wt-commit-live').textContent(), { timeout: 30000 })
      .toContain('Committed');
    await expect(page.getByTestId('wt-status-clean')).toHaveText('干净', { timeout: 30000 });
    await scanPanel(page);

    // 历史标签页（含提交行与详情区）也要零违规。
    await page.getByTestId('wt-tab-history').click();
    await expect(page.getByTestId('wt-commits-phase')).toHaveText('success', { timeout: 30000 });
    await scanPanel(page);
  });

  test('面板里的每个控件都能用键盘走到，且焦点可见', async ({ page }) => {
    // 跳过自动启用：初始化态只有「初始化仓库」与「刷新状态」两个控件这一断言
    // 以「未启用」为起点，而自动启用后的面板是另一套控件树。
    await skipAutoEnable(page);
    await openPanel(page);

    // 初始化态只有「初始化仓库」与「刷新状态」两个控件。
    const initReached = await walkPanelWithTab(page, ['wt-enable', 'wt-refresh-status']);
    expect(initReached.has('wt-enable'), '初始化态应该能走到 wt-enable').toBe(true);
    expectReachedWithIndicator(initReached, ['wt-enable', 'wt-refresh-status']);
    const initWithoutIndicator = [...initReached.values()]
      .filter(one => !hasVisibleFocusIndicator(one))
      .map(one => one.testId);
    expect(initWithoutIndicator).toEqual([]);

    await clickEnable(page);

    // 提交按钮在摘要为空时禁用（GitHub Desktop 同款），disabled 不进 Tab 序列——
    // 先填摘要让按钮回到可用态，键盘才走得到 wt-commit。
    await page.getByTestId('wt-commit-message').fill('a11y walk');

    // 超集断言（见 KEYBOARD_REACHABLE 的注释）：所有静态控件都必须走到，
    // 每一个被走到的控件（含动态出现的）都必须有可见焦点指示。
    const reached = await walkPanelWithTab(page, KEYBOARD_REACHABLE);
    expectReachedWithIndicator(reached, KEYBOARD_REACHABLE);

    // 分支下拉是内联渲染的：打开后，新建按钮、分支行与底部的合并入口也在 Tab 序列里。
    // 等它可见再走查——响应式渲染在下一帧，点完立刻 Tab 会打在渲染前的 DOM 上。
    await page.getByTestId('wt-branch-menu').click();
    await expect(page.getByTestId('wt-branch-menu-popup')).toBeVisible({ timeout: 10000 });
    // 触屏行尾的 ⋯ 也会被走查收集，但必须走到指定的底部合并入口才结束。
    const menuReached = await walkPanelWithTab(page, ['wt-branch-create', 'wt-branch-item', 'wt-branch-merge-into']);
    expectReachedWithIndicator(menuReached, ['wt-branch-create', 'wt-branch-item', 'wt-branch-merge-into']);
    await page.keyboard.press('Escape');

    // 建一条分支：「Create a branch」对话框，建完切过去（GitHub Desktop 同款）。点行是立即切换，右键菜单提供
    // 复制分支名、新检出位检出与删除。后两项只给未被检出的分支，所以右键 main；三项都要能键盘走到且焦点可见。
    await page.getByTestId('wt-branch-menu').click();
    await expect(page.getByTestId('wt-branch-menu-popup')).toBeVisible({ timeout: 10000 });
    await page.getByTestId('wt-branch-create').click();
    await page.getByTestId('wt-create-branch-name').fill('feature/a11y');
    await expect(page.getByTestId('wt-create-branch-confirm')).toBeEnabled({ timeout: 30000 });
    await page.getByTestId('wt-create-branch-confirm').click();
    await expect(page.getByTestId('wt-status-branch')).toHaveText('feature/a11y', { timeout: 30000 });
    await page.getByTestId('wt-branch-menu').click();
    await expect(page.getByTestId('wt-branch-menu-popup')).toBeVisible({ timeout: 10000 });
    await page.locator('[data-testid="wt-branch-item"][data-branch-id="main"]').click({ button: 'right' });
    await expect(page.getByTestId('wt-branch-menu-copy')).toBeVisible({ timeout: 10000 });
    // 打开即聚焦第一项；菜单项之间用方向键走（Tab 关闭菜单）。先按一下 Home，让焦点环按键盘操作显示
    await page.keyboard.press('Home');
    await expectFocusVisible(page.getByTestId('wt-branch-menu-copy'));
    await page.keyboard.press('ArrowDown');
    await expectFocusVisible(page.getByTestId('wt-branch-menu-worktree'));
    await page.keyboard.press('ArrowDown');
    await expectFocusVisible(page.getByTestId('wt-branch-menu-delete'));
    await page.keyboard.press('Escape');

    // 变更列表的行（数据来自 /todo 页的一条 Todo）要能被走到。
    // 先点筛选框把焦点锚在列表区：导航回来时焦点在 body，Tab 会先停在分支栏上，
    // 先锚定列表前面的控件，再等列表渲染出来后走查——
    // diff 是异步读，立刻 Tab 会打在空列表上。
    await writeTodo(page, 'a11y todo');
    await page.getByTestId('wt-refresh-status').click();
    await expect(page.getByTestId('wt-diff-phase')).toHaveText('success', { timeout: 30000 });
    await expect(page.getByTestId('wt-diff-item').first()).toBeVisible({ timeout: 10000 });
    await page.getByTestId('wt-change-filter').click();
    const diffReached = await walkPanelWithTab(page, ['wt-diff-item']);
    expectReachedWithIndicator(diffReached, ['wt-diff-item']);

    // 提交后，历史列表的行要能被走到。行上没有恢复按钮（GitHub Desktop 同款），
    // 恢复在右键菜单里，而菜单项本身是 keyboard 可达的真按钮。
    await page.getByTestId('wt-commit-message').fill('a11y commit');
    await page.getByTestId('wt-commit').click();
    await expect
      .poll(() => page.getByTestId('wt-commit-live').textContent(), { timeout: 30000 })
      .toContain('Committed');
    await page.getByTestId('wt-tab-history').click();
    await expect(page.getByTestId('wt-commits-phase')).toHaveText('success', { timeout: 30000 });
    await expect(page.getByTestId('wt-commit-item').first()).toBeVisible({ timeout: 10000 });
    await page.getByTestId('wt-compare-select').focus();
    await expect(page.getByTestId('wt-compare-select')).toBeFocused();
    const historyReached = await walkPanelWithTab(page, ['wt-commit-item']);
    expectReachedWithIndicator(historyReached, ['wt-commit-item']);
  });

  test('分支下拉：非模态 dialog 结构，列表与「Create a branch」对话框打开时 axe 零违规', async ({ page }) => {
    await openPanel(page);
    await waitForAutoEnabled(page);

    const trigger = page.getByTestId('wt-branch-menu');
    await expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    await expect(trigger).toHaveAttribute('aria-controls', 'wt-branch-menu-popup');
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await trigger.click();
    const popup = page.getByTestId('wt-branch-menu-popup');
    await expect(popup).toBeVisible({ timeout: 10000 });
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    // 列表弹层里还有筛选框与新建按钮，`role="menu"` 只许装菜单项（axe aria-required-children）：
    // 它是非模态 dialog，id 对上触发按钮的 aria-controls。
    await expect(popup).toHaveAttribute('role', 'dialog');
    await expect(popup).toHaveAttribute('id', 'wt-branch-menu-popup');
    await expect(popup).toHaveAttribute('aria-label', 'Branch list');
    await expect(popup).not.toHaveAttribute('aria-modal');
    // 行是 <ul>/<li> 里的普通按钮：没有 role；当前分支那一行带 aria-current="true"。
    const current = page.locator('[data-testid="wt-branch-item"][data-branch-id="main"]');
    await expect(current).not.toHaveAttribute('role');
    await expect(current).toHaveAttribute('aria-current', 'true');
    await scanPanel(page);

    // New branch 收起下拉、打开模态对话框；焦点进名字框，Escape 关闭
    await page.getByTestId('wt-branch-create').click();
    const dialog = page.getByTestId('wt-create-branch-dialog');
    await expect(dialog).toHaveAttribute('role', 'dialog');
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await expect(page.getByTestId('wt-create-branch-name')).toBeFocused();
    await expect(page.getByTestId('wt-create-branch-confirm')).toBeDisabled();
    await scanPanel(page);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });

  test('合并对话框（选来源、预览与覆盖说明）、History 的分支对比与 Switch branch 对话框：axe 零违规，焦点进对话框，Escape 关闭', async ({
    page
  }) => {
    await openPanel(page);
    await waitForAutoEnabled(page);
    await divergeBranches(page, {
      branch: 'feature/axe',
      base: 'axe-base',
      onBranch: 'axe-feature',
      onMain: 'axe-main'
    });

    // 合并入口在分支下拉底部；预览里要有一行覆盖说明：它用的是警示色，对比度也在扫描范围里
    await page.getByTestId('wt-branch-menu').click();
    await page.getByTestId('wt-branch-merge-into').click();
    const mergeDialog = page.getByTestId('wt-merge-dialog');
    await expect(mergeDialog).toBeFocused();
    await expect(mergeDialog).toHaveAccessibleName('Merge into main');
    await scanPanel(page);
    await page.locator('[data-testid="wt-merge-branch-item"][data-branch-id="feature/axe"]').click();
    await expect(page.getByTestId('wt-branch-diff-conflict')).toBeVisible({ timeout: 30000 });
    await scanPanel(page);
    await page.keyboard.press('Escape');
    await expect(mergeDialog).toHaveCount(0);

    // History 顶部的对比：原生下拉有可读名；差异列表是可聚焦的滚动区，Tab 走得进去
    await page.getByTestId('wt-tab-history').click();
    const compareSelect = page.getByTestId('wt-compare-select');
    await expect(compareSelect).toHaveAccessibleName('Select branch to compare');
    await compareSelect.selectOption('feature/axe');
    await expect(page.getByTestId('wt-compare-summary')).toBeVisible({ timeout: 30000 });
    await scanPanel(page);
    await compareSelect.focus();
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('wt-compare-clear')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('region', { name: 'Differences between main and feature/axe' })).toBeFocused();
    await page.getByTestId('wt-compare-clear').click();
    await expect(page.getByTestId('wt-compare-view')).toHaveCount(0);

    // 带着未提交改动点别的分支：Switch branch 对话框
    await writeTodo(page, 'axe-switch-draft');
    await page.getByTestId('wt-branch-menu').click();
    await page.locator('[data-testid="wt-branch-item"][data-branch-id="feature/axe"]').click();
    const switchDialog = page.getByTestId('wt-switch-dialog');
    await expect(switchDialog).toBeFocused({ timeout: 10000 });
    await expect(switchDialog).toHaveAccessibleName('Switch branch');
    await scanPanel(page);
    await page.keyboard.press('Escape');
    await expect(switchDialog).toHaveCount(0);
  });

  test('只用键盘恢复一个提交，再放弃改动：右键菜单与确认框都接住焦点，关闭后焦点回到原行', async ({ page }) => {
    await openPanel(page);
    await waitForAutoEnabled(page);
    await writeTodo(page, 'keyboard-first');
    await commitAll(page, 'keyboard first');
    await writeTodo(page, 'keyboard-second');
    await commitAll(page, 'keyboard second');

    // ── 恢复：从工具栏起步，全程只按键 ──
    await page.getByTestId('wt-refresh-status').focus();
    await tabTo(page, page.getByTestId('wt-tab-history'));
    await page.keyboard.press('Enter');
    const commitRow = page.getByTestId('wt-commit-item').filter({ hasText: 'keyboard first' });
    await expect(commitRow).toBeVisible({ timeout: 30000 });
    await tabTo(page, commitRow);
    await expectFocusVisible(commitRow);

    const menu = page.getByRole('menu', { name: 'Context menu' });
    await page.keyboard.press('Shift+F10');
    await expect(menu).toBeVisible();
    await expectFocusVisible(page.getByTestId('wt-restore'));
    await scanPanel(page);
    await page.keyboard.press('ArrowDown');
    await expectFocusVisible(page.getByTestId('wt-commit-create-branch'));
    await page.keyboard.press('Home');
    await expect(page.getByTestId('wt-restore')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expectFocusVisible(commitRow);

    await page.keyboard.press('Shift+F10');
    await expect(page.getByTestId('wt-restore')).toBeFocused();
    await page.keyboard.press('Enter');
    // 恢复没有可见的成功提示，读屏靠常驻的状态播报区
    const live = page.getByTestId('wt-status');
    await expect(live).toContainText('恢复中', { timeout: 30000 });
    await expect(live).toContainText('有未提交改动');
    await expect(live).toHaveRole('status');
    await expect(commitRow).toBeFocused();

    // ── 放弃：切回「变更」，从一行上打开菜单，在确认框里确认 ──
    await page.getByTestId('wt-refresh-status').focus();
    await tabTo(page, page.getByTestId('wt-tab-changes'));
    await page.keyboard.press('Enter');
    const banner = page.getByTestId('wt-restore-session');
    await expect(banner).toHaveRole('status');
    await expect(banner).toContainText('Restore session in progress');
    const diffRow = page.getByTestId('wt-diff-item').first();
    await expect(diffRow).toBeVisible({ timeout: 30000 });
    await tabTo(page, diffRow);

    const confirm = page.getByTestId('wt-confirm-dialog');
    await page.keyboard.press('Shift+F10');
    await expectFocusVisible(page.getByTestId('wt-discard'));
    await page.keyboard.press('Enter');
    await expect(confirm).toBeFocused();
    await expect(confirm).toHaveRole('alertdialog');
    await expect(confirm).toHaveAccessibleName('Discard changes');
    await expect(confirm).toHaveAccessibleDescription(/cannot be undone/);
    await scanPanel(page);
    await page.keyboard.press('Escape');
    await expect(confirm).toHaveCount(0);
    await expectFocusVisible(diffRow);
    await expect(page.getByTestId('wt-status-clean')).toHaveText('有未提交改动');

    await page.keyboard.press('Shift+F10');
    await expect(page.getByTestId('wt-discard')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(confirm).toBeFocused();
    await tabTo(page, page.getByTestId('wt-confirm-ok'));
    await expectFocusVisible(page.getByTestId('wt-confirm-ok'));
    await page.keyboard.press('Enter');
    await expect(live).toContainText('干净', { timeout: 30000 });
    await expect(live).not.toContainText('恢复中');
    await expect(banner).toHaveCount(0);
    // 原行没了，焦点落到「变更」标签页上，不掉到 body
    await expectFocusVisible(page.getByTestId('wt-tab-changes'));
  });

  test('确认框或恢复菜单开着时这条分支又有新写入：确认被拒，新改动不丢', async ({ page }) => {
    await installTransactionGate(page);
    await openPanel(page);
    await waitForAutoEnabled(page);
    await writeTodo(page, 'stale-base');
    await commitAll(page, 'stale base');
    await writeTodo(page, 'stale-draft');

    const other = await openSecondTab(page);
    await other.getByTestId('wt-repo-menu').click();
    await other.getByTestId('wt-edit-data').click();
    const alert = page.getByRole('alert').filter({ hasText: CONFLICT });
    const count = page.getByTestId('wt-status-entry-count');

    await page.getByTestId('wt-diff-item').first().click({ button: 'right' });
    await page.getByTestId('wt-discard').click();
    await expect(page.getByTestId('wt-confirm-dialog')).toContainText(
      'all 1 uncommitted changes in the working tree of "main"'
    );
    await addTodoHere(other, 'stale-other-1');
    await page.getByTestId('wt-confirm-ok').click();
    await expect(alert).toBeVisible({ timeout: 30000 });
    await expect(count).toHaveText('2', { timeout: 30000 });
    await expect(alert).toHaveCount(0, { timeout: 10000 });

    await page.getByTestId('wt-tab-history').click();
    await page.getByTestId('wt-commit-item').filter({ hasText: 'stale base' }).click({ button: 'right' });
    await expect(page.getByTestId('wt-restore')).toBeVisible();
    await waitForIdleDatabase(page);
    await addTodoHere(other, 'stale-other-2');
    await page.getByTestId('wt-restore').click();
    await expect(alert).toBeVisible({ timeout: 30000 });
    await expect(count).toHaveText('3', { timeout: 30000 });
    await other.close();
  });

  test('确认框开着时别的标签页切走了分支：另一条分支的草稿不丢，并说出现在停在哪条分支上', async ({ page }) => {
    await openPanel(page);
    await waitForAutoEnabled(page);
    await writeTodo(page, 'main-draft');
    const other = await openSecondTab(page);

    await page.getByTestId('wt-diff-item').first().click({ button: 'right' });
    await page.getByTestId('wt-discard').click();
    await expect(page.getByTestId('wt-confirm-dialog')).toContainText('the working tree of "main"');

    // 另一个标签页：带着草稿建分支（改动留在 main），在新分支上再写两条
    await other.getByTestId('wt-branch-menu').click();
    await other.getByTestId('wt-branch-create').click();
    await other.getByTestId('wt-create-branch-name').fill('feature/stale');
    await other.getByTestId('wt-create-branch-confirm').click();
    await other.getByTestId('wt-switch-confirm').click();
    await expect(other.getByTestId('wt-status-branch')).toHaveText('feature/stale', { timeout: 30000 });
    await other.getByTestId('wt-repo-menu').click();
    await other.getByTestId('wt-edit-data').click();
    await addTodoHere(other, 'feature-draft-1');
    await addTodoHere(other, 'feature-draft-2');

    await page.getByTestId('wt-confirm-ok').click();
    await expect(page.getByRole('alert')).toContainText('You are now on "feature/stale"', { timeout: 30000 });
    await expect(page.getByTestId('wt-status-branch')).toHaveText('feature/stale', { timeout: 30000 });
    await expect(page.getByTestId('wt-status-entry-count')).toHaveText('2', { timeout: 30000 });
    await other.close();
  });

  test('菜单里按 Tab 关闭菜单、焦点回原行；菜单开着时在别的行再开一次，焦点跟着走', async ({ page }) => {
    await openPanel(page);
    await waitForAutoEnabled(page);
    await writeTodo(page, 'tab-first');
    await writeTodo(page, 'tab-second');
    const rows = page.getByTestId('wt-diff-item');
    await expect(rows).toHaveCount(2, { timeout: 30000 });
    const menu = page.getByRole('menu', { name: 'Context menu' });
    const discard = page.getByTestId('wt-discard');

    await rows.nth(0).focus();
    for (const key of ['Tab', 'Shift+Tab']) {
      await page.keyboard.press('Shift+F10');
      await expect(discard).toBeFocused();
      await page.keyboard.press(key);
      await expect(menu).toHaveCount(0);
      await expect(rows.nth(0)).toBeFocused();
    }

    await page.keyboard.press('Shift+F10');
    await expect(discard).toBeFocused();
    // 菜单还开着，焦点被移到另一行（读屏的浏览光标会这样做）
    await rows.nth(1).focus();
    await page.keyboard.press('Shift+F10');
    await expect(discard).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(rows.nth(1)).toBeFocused();
  });

  test('另一个标签页抢先写入：提交、放弃、恢复撞上冲突都有 alert 播报，随后重试成功', async ({ page }) => {
    await installTransactionGate(page);
    await openPanel(page);
    await waitForAutoEnabled(page);
    await writeTodo(page, 'conflict-base');
    await commitAll(page, 'conflict base');
    await writeTodo(page, 'conflict-draft');

    // 另一个标签页停在 /todo：从工作树页点过去，写入才经工作树捕获
    const other = await openSecondTab(page);
    await other.getByTestId('wt-repo-menu').click();
    await other.getByTestId('wt-edit-data').click();
    const writeElsewhere = async (title: string): Promise<void> => {
      await other.getByTestId('todo-title-input').fill(title);
      await other.getByTestId('todo-add').click();
      await expect(other.getByTestId('todo-row').filter({ hasText: title })).toBeVisible({ timeout: 15000 });
    };
    const alert = page.getByRole('alert').filter({ hasText: CONFLICT });
    const live = page.getByTestId('wt-status');

    await page.getByTestId('wt-commit-message').fill('conflict commit');
    await raceCommand(
      page,
      1,
      () => page.getByTestId('wt-commit').click(),
      () => writeElsewhere('conflict-other-1')
    );
    await expect(alert).toBeVisible({ timeout: 30000 });
    await expect(page.getByTestId('wt-commit-message')).toHaveValue('conflict commit');
    // 播报之后状态重读，读数里有另一个标签页写的那条
    await expect(page.getByTestId('wt-status-entry-count')).toHaveText('2', { timeout: 30000 });
    await expect(alert).toHaveCount(0, { timeout: 10000 });

    await page.getByTestId('wt-diff-item').first().click({ button: 'right' });
    await page.getByTestId('wt-discard').click();
    await expect(page.getByTestId('wt-confirm-dialog')).toContainText('all 2 uncommitted changes');
    await raceCommand(
      page,
      0,
      () => page.getByTestId('wt-confirm-ok').click(),
      () => writeElsewhere('conflict-other-2')
    );
    await expect(alert).toBeVisible({ timeout: 30000 });
    await expect(page.getByTestId('wt-status-entry-count')).toHaveText('3', { timeout: 30000 });
    await expect(alert).toHaveCount(0, { timeout: 10000 });

    await page.getByTestId('wt-tab-history').click();
    const commitRow = page.getByTestId('wt-commit-item').filter({ hasText: 'conflict base' });
    await commitRow.click({ button: 'right' });
    await raceCommand(
      page,
      0,
      () => page.getByTestId('wt-restore').click(),
      () => writeElsewhere('conflict-other-3')
    );
    await expect(alert).toBeVisible({ timeout: 30000 });
    await expect(page.getByTestId('wt-status-entry-count')).toHaveText('4', { timeout: 30000 });

    await page.getByTestId('wt-tab-changes').click();
    await page.getByTestId('wt-commit').click();
    await expect(page.getByTestId('wt-commit-live')).toContainText('Committed', { timeout: 30000 });
    await expect(live).toContainText('干净', { timeout: 30000 });
    await other.close();
  });

  test('另一个标签页切走了分支：命令被拒时播报现在停在哪条分支上', async ({ page }) => {
    await installTransactionGate(page);
    await openPanel(page);
    await waitForAutoEnabled(page);
    await writeTodo(page, 'expired-base');
    await commitAll(page, 'expired base');
    const other = await openSecondTab(page);

    await page.getByTestId('wt-tab-history').click();
    await page.getByTestId('wt-commit-item').filter({ hasText: 'expired base' }).click({ button: 'right' });
    await raceCommand(
      page,
      0,
      () => page.getByTestId('wt-restore').click(),
      () => createBranchFromDropdown(other, 'feature/elsewhere')
    );
    await expect(
      page
        .getByRole('alert')
        .filter({ hasText: 'The branch was switched in another tab. You are now on "feature/elsewhere".' })
    ).toBeVisible({ timeout: 30000 });
    await expect(page.getByTestId('wt-status')).toContainText('feature/elsewhere', { timeout: 30000 });
    await expect(page.getByTestId('wt-status-restore')).toHaveCount(0);
    await other.close();
  });

  test('恢复之后数据又变了：恢复会话分叉，状态播报区与警示条都说出来', async ({ page }) => {
    await openPanel(page);
    await waitForAutoEnabled(page);
    await writeTodo(page, 'diverge-first');
    await commitAll(page, 'diverge first');
    await writeTodo(page, 'diverge-second');
    await commitAll(page, 'diverge second');
    await page.getByTestId('wt-tab-history').click();
    await page.getByTestId('wt-commit-item').filter({ hasText: 'diverge first' }).click({ button: 'right' });
    await page.getByTestId('wt-restore').click();
    await expect(page.getByTestId('wt-status')).toContainText('恢复中', { timeout: 30000 });

    await writeTodo(page, 'diverge-after');
    await expect(page.getByTestId('wt-status')).toContainText('会话分叉', { timeout: 30000 });
    await expect(page.getByTestId('wt-status')).toHaveAttribute('aria-live', 'polite');
    const banner = page.getByTestId('wt-restore-session');
    await expect(banner).toHaveRole('status');
    await expect(banner).toContainText('The restore session has diverged from the working tree');
    await scanPanel(page);
  });

  test('记录首次可见状态耗时并归档（SC-005）', async ({ page }) => {
    await openPanel(page);

    const raw = await page.getByTestId('wt-first-visible-ms').textContent();
    const text = raw?.trim() ?? '';
    // 读不出来直接红，不折成 0：`0 ms` 恰好是这条指标最想看到的数字，
    // 用它兜底等于让「面板没渲染」伪装成「快到测不出来」。空串要在 `Number()` 之前单独拦掉——
    // `Number('')` 就是 0，而 0 是有限数：元素挂上了、一个字都没渲染的那一刻，
    // 下面那条 `Number.isFinite` 照样绿，归档的还是一份「0 ms」的假成绩。
    expect(text, `读不出首次可见状态耗时：${JSON.stringify(raw)}`).not.toBe('');
    const firstVisibleMs = Number(text);
    expect(Number.isFinite(firstVisibleMs), `首次可见状态耗时不是数字：${JSON.stringify(raw)}`).toBe(true);
    expect(firstVisibleMs).toBeGreaterThanOrEqual(0);

    const firstPhase = (await page.getByTestId('wt-status-phase').textContent())?.trim() ?? '';

    await mkdir(REPORTS_DIR, { recursive: true });
    await writeFile(
      join(REPORTS_DIR, `working-tree-ui-first-visible-${FRAMEWORK}.json`),
      `${JSON.stringify(
        {
          // 空库在应用启动时已被自动启用，第一个可见状态因此通常是 `success` / `empty`；
          // 一并记下来，免得后来人把这个数字读成「读一次 status 要多久」。
          firstPhase,
          firstVisibleMs,
          framework: FRAMEWORK,
          metric: 'working-tree-panel-first-visible-state',
          note: 'SC-005：浏览器不承诺绝对数字，本指标不进 benchmark JSON 的 measurements，单独归档',
          recordedAt: new Date().toISOString(),
          route: '/working-tree'
        },
        null,
        2
      )}\n`,
      'utf8'
    );
  });
});
