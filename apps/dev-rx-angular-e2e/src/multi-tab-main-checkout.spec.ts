import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures.js';

/**
 * @fileoverview US-325：多标签页共用主检出位的浏览器级证据。
 *
 * @remarks
 * 同一浏览器上下文的两个标签页各开一个 AiaoRx，以 sqlite-wasm 主线程 + IndexedDB 连同一个库，停在同一条分支上：
 * 甲在两条分支之间连续切换 200 次，乙持续保存。承载页是 `/multi-tab?db=…`（`apps/dev-rx-angular/src/app/rx/multi-tab-harness.ts`），
 * 测试 API 挂在 `window.__multiTab`，形状按页内那份另写在下面（e2e 项目不引用应用源码）。
 *
 * 每条保存按变更日志里新建它的那一行定位：落在哪条分支上。写错分支 = 落的分支不是乙保存时认为的那条；
 * 丢失 = 保存返回成功却不在任何分支上；拒绝 = 保存抛错。端口 8200 下应用强制 IndexedDB，承载页另开主线程连接。
 */

const ROUNDS = 200;
const BRANCHES = ['mt-left', 'mt-right'] as const;

interface SaveRecord {
  readonly title: string;
  readonly believed: string;
  readonly error: string | null;
}

interface SwitchReport {
  readonly switched: number;
  readonly errors: readonly string[];
  readonly finalBranch: string;
}

interface Harness {
  readonly ready: Promise<void>;
  setup(branches: readonly string[]): Promise<void>;
  switchRounds(branches: readonly string[], rounds: number, coordinated: boolean): Promise<SwitchReport>;
  saveUntilStopped(coordinated: boolean): Promise<readonly SaveRecord[]>;
  locate(titles: readonly string[]): Promise<Record<string, readonly string[]>>;
  believedBranch(): string | null;
  currentBranch(): Promise<string>;
}

type HarnessWindow = Window & { __multiTab: Harness };

/** 打开一个承载页，等它连上库。 */
const openTab = async (context: BrowserContext, dbName: string): Promise<Page> => {
  const page = await context.newPage();
  await page.goto(`/multi-tab?db=${dbName}`);
  await expect(page.getByTestId('multi-tab-state')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
  return page;
};

interface Outcome {
  readonly saves: readonly SaveRecord[];
  readonly switches: SwitchReport;
  readonly wrongBranch: readonly SaveRecord[];
  readonly lost: readonly SaveRecord[];
  readonly rejected: readonly SaveRecord[];
  readonly lockedErrors: readonly string[];
  readonly believedAfter: string | null;
}

/** 甲切 200 次、乙同时持续保存，按变更日志定位每一条保存。 */
const runRounds = async (context: BrowserContext, coordinated: boolean): Promise<Outcome> => {
  const dbName = `mt_${coordinated ? 'c' : 'u'}_${Date.now()}`;
  const switcher = await openTab(context, dbName);
  await switcher.evaluate(branches => (window as unknown as HarnessWindow).__multiTab.setup(branches), [...BRANCHES]);
  const saver = await openTab(context, dbName);

  const [saves, switches] = await Promise.all([
    saver.evaluate(flag => (window as unknown as HarnessWindow).__multiTab.saveUntilStopped(flag), coordinated),
    switcher.evaluate(
      ({ branches, rounds, flag }) =>
        (window as unknown as HarnessWindow).__multiTab.switchRounds(branches, rounds, flag),
      { branches: [...BRANCHES], rounds: ROUNDS, flag: coordinated }
    )
  ]);
  const located = await switcher.evaluate(
    titles => (window as unknown as HarnessWindow).__multiTab.locate(titles),
    saves.map(save => save.title)
  );
  // 乙不刷新即读到甲最后切到的分支：协调时由广播后重读得到
  await saver.waitForTimeout(200);
  const believedAfter = await saver.evaluate(() => (window as unknown as HarnessWindow).__multiTab.believedBranch());
  const succeeded = saves.filter(save => save.error === null);
  const lockedErrors = [...switches.errors, ...saves.flatMap(save => (save.error ? [save.error] : []))].filter(error =>
    error.includes('database is locked')
  );
  return {
    saves,
    switches,
    wrongBranch: succeeded.filter(save => located[save.title].length > 0 && located[save.title][0] !== save.believed),
    lost: succeeded.filter(save => located[save.title].length === 0),
    rejected: saves.filter(save => save.error !== null),
    lockedErrors,
    believedAfter
  };
};

const summaryOf = (outcome: Outcome) => ({
  saves: outcome.saves.length,
  switched: outcome.switches.switched,
  switchErrors: outcome.switches.errors.length,
  wrongBranch: outcome.wrongBranch.length,
  lost: outcome.lost.length,
  rejected: outcome.rejected.length,
  lockedErrors: outcome.lockedErrors.length,
  rejections: [...new Set(outcome.rejected.map(save => save.error))].slice(0, 5)
});

test.describe('多标签页共用主检出位（US-325）', () => {
  test.describe.configure({ mode: 'serial', timeout: 300_000 });

  test('AC#1 加上协调（Web Locks 互斥加广播后重读）：零写错分支、零丢失、零拒绝，乙不刷新即读到甲切换后的分支', async ({
    context
  }, testInfo) => {
    const outcome = await runRounds(context, true);
    await testInfo.attach('coordinated.json', { body: JSON.stringify(summaryOf(outcome), null, 2) });
    console.log('US-325 加上协调：', JSON.stringify(summaryOf(outcome)));

    expect(outcome.switches.switched).toBe(ROUNDS);
    expect(outcome.switches.errors).toEqual([]);
    expect(outcome.saves.length).toBeGreaterThan(0);
    expect(outcome.wrongBranch).toEqual([]);
    expect(outcome.lost).toEqual([]);
    expect(outcome.rejected).toEqual([]);
    expect(outcome.believedAfter).toBe(outcome.switches.finalBranch);
  });

  test('AC#2、AC#3 不加协调：记下现象；没有返回成功却不在任何分支上的保存，存储不报 database is locked', async ({
    context
  }, testInfo) => {
    const outcome = await runRounds(context, false);
    const summary = summaryOf(outcome);
    await testInfo.attach('uncoordinated.json', { body: JSON.stringify(summary, null, 2) });
    console.log('US-325 不加协调：', JSON.stringify(summary));

    // 文档写明的边界：平台不广播激活分支变化，乙不知道甲切过分支，写错分支是不加协调的已知代价——只记数，不断言为零
    expect(outcome.believedAfter).toBeNull();
    expect(outcome.switches.switched + outcome.switches.errors.length).toBe(ROUNDS);
    // US-323：切换进行中的写入不静默丢失；US-241：两条连接争写锁时等待而不是报错
    expect(outcome.lost).toEqual([]);
    expect(outcome.lockedErrors).toEqual([]);
  });
});
