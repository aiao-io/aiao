import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  assertCapturable,
  capturing,
  golden,
  goldenContext,
  writeReceived,
  type GoldenContext
} from './command-golden.testing.js';
import {
  assertMergeStorage,
  mergeStorageDeltas,
  replayScenarios,
  scenarios,
  withGoldenDeltas,
  type Recording
} from './command-scenarios.testing.js';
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

/** 阶段 C 与金样之间有意的差异只有合并版本的存储用量（{@link mergeStorageDeltas}），核对它确有其事。 */
const assertF3Storage = () => assertMergeStorage(db.pool);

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
    const recorded = await replayScenarios(context, scenarios);
    const withDeltas = (captured: Recording) => withGoldenDeltas(captured, recorded, mergeStorageDeltas);
    await writeReceived(recorded);
    const expected = await golden(goldenFile, recorded);
    expect(recorded).toEqual(capturing ? expected : withDeltas(expected));
    if (!capturing) await assertF3Storage();
  });
});
