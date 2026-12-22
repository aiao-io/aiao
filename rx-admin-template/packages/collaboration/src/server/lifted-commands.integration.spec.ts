import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  assertCapturable,
  capturing,
  golden,
  goldenContext,
  Session,
  workbench,
  writeReceived,
  type GoldenContext,
  type StepRecord
} from './command-golden.testing.js';
import { scenarios } from './command-scenarios.testing.js';
import { CollaborationRepository } from './repository.js';
import { startTestDatabase, type TestDatabase } from './test-database.testing.js';

/**
 * ADMIN-US-290 阶段 C 的判据（构建计划 S0 的 T1）：13 种上移命令的金样，阶段 C 改动任何东西之前经现行的命令入口录下。
 *
 * 阶段 C 把上传、变更请求的生命周期、预览、审核、撤销阻塞意见、合并、批准并合并、一键合并、自动合并、主干保护与数据模式交给平台引擎
 * 执行，命令入口与读取视图的形状不变（AC#5～AC#11）。这份金样记下现行引擎对每个场景的回答，阶段 C 之后同一组场景经新的执行路径必须给出
 * 同样的回答；有意的差异（构建计划 F3 的合并单元与事务标识等）在核对处逐项写明，不重录金样。
 *
 * 金样的场景碰不到、由负责人在 Admin D-45 定下的差异：一，原分支压缩合并之后另存出的分支，推送与合并以 `ancestry` 拒绝并写明出路
 * （`admin-commands.integration.spec.ts`「阶段 C 收尾」）；二，合并结果与反向补丁把之前没有的字段写成 `null`、修改单元里只在反向补丁出现
 * 的字段保留，写明为存储差异（业务表的列本来如此，回放把 `null` 与没有同等看待）；三，只含空白的文本两边都算缺失（平台清单带
 * `blankText: 'empty'`，`team-schema.spec.ts`）。
 *
 * 每一步录下：命令入口的响应（HTTP 状态与正文，拒绝时是 `{error, message, details}`），修订号、审计条数与回执条数的增量，写进审计的
 * 事件，写进通知表的通知，广播（阶段 E1 起在团队频道上，按 `team-broadcast.testing.ts` 解码回金样的形状），以及工作台各投影（`admin_workspaces`、`admin_tasks`、`admin_prs`、`admin_candidates`、
 * `admin_reviews`、`admin_commits`、主干记录 `admin_shared_records()`）与 `admin_changes`、`published_catalog_items` 的变化。标识、
 * 时刻与序号换成占位（`command-golden.testing.ts`）。空的项不录：拒绝的一步只剩响应，即什么都没写。
 *
 * 拒绝矩阵（AC#7～AC#9，构建计划 [G2]）：每个前置条件各一步，另取多个原因同时成立的组合，钉住现行引擎先报哪一个（所有者 × 已合并 ×
 * 已归档 × 分叉 × 配额 × 版本链的毛病；合并条件两两成对）。组合取的是两条执行路径先后可能不同的那些（构建计划 F5、F6），不是全排列。
 *
 * 重录：`ADMIN_CAPTURE_GOLDEN=1 pnpm nx run admin-collaboration:test-integration -- src/server/lifted-commands.integration.spec.ts`，
 * 只在阶段 C 之前的存储上允许（`assertCapturable()`）。
 */
const goldenFile = new URL('./lifted-commands.golden.json', import.meta.url);

let db: TestDatabase;
let context: GoldenContext;

/**
 * 阶段 C 与金样之间有意的差异（构建计划 §15「Engine parity drift」：逐项写明，不重录金样）。每一项给出场景、步骤、录下的位置、金样里的
 * 值与阶段 C 的值；核对时先确认金样在那个位置确实是旧值、新值确实不同，再换成新值整体比对，录下的东西与改过的金样必须完全相同。
 */
interface GoldenDelta {
  /** 场景的标识前缀 */
  readonly scenario: string;
  /** 步骤名（场景里唯一） */
  readonly step: string;
  /** 录下的那一步里的位置 */
  readonly path: readonly (string | number)[];
  readonly golden: unknown;
  readonly now: unknown;
  /** 为什么（引用构建计划或决策） */
  readonly why: string;
}

/** 平台的合并单元各有标识、多于一个单元时共用一个事务标识（构建计划 F3、C13）：每个单元的 `transactionId` 比 Admin 的 `null` 多 34 字节。 */
const transactionIdBytes = JSON.stringify(randomUUID()).length - JSON.stringify(null).length;

/** 合并让存储用量多出的字节（{@link transactionIdBytes}）：按平台实际存下的合并版本累加，金样里是 Admin 形状的合并版本。 */
const f3Storage = (scenario: string, step: string, golden: string, now: string): GoldenDelta => ({
  scenario,
  step,
  path: ['rows', 'admin_workspaces', 'changed', 0, 'set', 'storage_bytes'],
  golden,
  now,
  why: 'F3/C13: platform merge commits give each unit its own unitId and one shared transactionId when there is more than one unit; storage counts the bytes the platform stores'
});

/** 阶段 C 的全部差异项。 */
const goldenDeltas: readonly GoldenDelta[] = [
  f3Storage('mb', 'one-step merge into the trunk', '1396', '1464'),
  f3Storage('merge', 'merge', '5566', '5634'),
  f3Storage('catalog', 'a merge publishes a public product', '1210', '1278'),
  f3Storage('catalog', 'a merge that makes a product internal unpublishes it', '2319', '2387')
];

/**
 * 金样换上差异项（见 {@link GoldenDelta}）：场景与步骤必须找得到且唯一，金样在那个位置必须是旧值，新旧值必须不同。
 *
 * @param expected - 金样
 * @returns 换过之后的金样（副本）
 */
function withDeltas(expected: Record<string, StepRecord[]>): Record<string, StepRecord[]> {
  const copy = structuredClone(expected);
  for (const delta of goldenDeltas) {
    const keys = Object.keys(copy).filter(key => key.startsWith(`${delta.scenario}: `));
    expect(keys, `delta scenario ${delta.scenario}`).toHaveLength(1);
    const steps = copy[keys[0]].filter(item => item.step === delta.step);
    expect(steps, `delta step ${delta.scenario}/${delta.step}`).toHaveLength(1);
    const parent = delta.path
      .slice(0, -1)
      .reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], steps[0]);
    const last = delta.path.at(-1) as string;
    const holder = parent as Record<string, unknown>;
    expect(holder[last], `golden value of ${delta.scenario}/${delta.step}`).toEqual(delta.golden);
    expect(delta.now).not.toEqual(delta.golden);
    holder[last] = delta.now;
  }
  return copy;
}

/**
 * F3 的存储差异确有其事：差异项多出的字节都是 {@link transactionIdBytes} 的整数倍，且每个差异项所在的工作台主干上确有多个单元共用一个
 * 事务标识、各单元标识不同的合并版本。
 */
async function assertF3Storage(): Promise<void> {
  for (const delta of goldenDeltas) {
    expect((Number(delta.now) - Number(delta.golden)) % transactionIdBytes).toBe(0);
    const { rows } = await db.pool.query<{ units: string; units_ids: string; transactions: string; nulls: string }>(
      `SELECT count(*) AS units, count(DISTINCT c.unit_id) AS units_ids, count(DISTINCT c.transaction_id) AS transactions,
         count(*) FILTER (WHERE c.transaction_id IS NULL) AS nulls
       FROM rx_team.commit_changes c
       JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id
       WHERE t.candidate_id IS NOT NULL AND c.team_id = (SELECT team_id FROM admin_private.workspaces WHERE name = $1)
       GROUP BY c.commit_id HAVING count(*) > 1`,
      [`Golden ${delta.scenario}`]
    );
    expect(rows.length, `multi-unit merges in ${delta.scenario}`).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.units_ids).toBe(row.units);
      expect([row.transactions, row.nulls]).toEqual(['1', '0']);
    }
  }
}

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-lifted-golden' });
  if (capturing) await assertCapturable(db.pool);
  context = goldenContext(db, new CollaborationRepository(db.pool));
}, 120_000);

afterAll(async () => {
  await db?.stop();
});

describe('13 种上移命令的金样（ADMIN-US-290 阶段 C，构建计划 S0 的 T1）', () => {
  it('经命令入口录下的回答与金样相同', { timeout: 900_000 }, async () => {
    const recorded: Record<string, StepRecord[]> = {};
    for (const scenario of scenarios) {
      const bench = await workbench(context, { slug: scenario.slug, ...scenario.bench });
      const session = new Session(context, bench);
      await scenario.run(session);
      recorded[`${scenario.slug}: ${scenario.title}`] = session.steps;
    }
    await writeReceived(recorded);
    const expected = await golden(goldenFile, recorded);
    expect(recorded).toEqual(capturing ? expected : withDeltas(expected));
    if (!capturing) await assertF3Storage();
  });
});
