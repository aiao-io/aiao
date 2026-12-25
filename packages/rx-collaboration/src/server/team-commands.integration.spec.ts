import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { isTeamCommandType } from '../team-commands/families.js';
import { writeReceived } from './command-golden.testing.js';
import {
  assertMergeStorage,
  replayScenarios,
  scenarios,
  withGoldenDeltas,
  type Recording
} from './command-scenarios.testing.js';
import { servicePasswordStatement, serviceRole } from './service-role.js';
import { adminReceiptTypes, teamEntryDeltas } from './team-golden-deltas.testing.js';
import { compositeGoldenContext, handlerFetch } from './team-golden-path.testing.js';
import { startTestDatabase, type TestDatabase } from './test-database.testing.js';

/**
 * ADMIN-US-290 的判据：走平台的十三种命令的金样，在阶段 C 改动任何东西之前经当时的 Admin 引擎录下（阶段 C 构建计划 S0 的 T1），此后不再
 * 重录。录它的引擎与阶段 C 经它发命令的那条执行路径都已删掉（阶段 E2），同一组场景经组合入口重放（E2 构建计划 T22）。
 *
 * 阶段 C 把上传、变更请求的生命周期、预览、审核、撤销阻塞意见、合并、批准并合并、一键合并、自动合并、主干保护与数据模式交给平台引擎
 * 执行，结果与读取视图的形状不变（AC#5～AC#11）。这份金样记下当时的引擎对每个场景的回答，之后同一组场景经新的执行路径必须给出同样的
 * 回答；有意的差异（阶段 C 构建计划 F3 的合并单元与事务标识等）在核对处逐项写明，不重录金样。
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
 * 拒绝矩阵（AC#7～AC#9，构建计划 [G2]）：每个前置条件各一步，另取多个原因同时成立的组合，钉住先报哪一个（所有者 × 已合并 × 已归档 ×
 * 分叉 × 配额 × 版本链的毛病；合并条件两两成对）。组合取的是两条执行路径先后可能不同的那些（构建计划 F5、F6），不是全排列。
 */
const goldenFile = new URL('./team-commands.golden.json', import.meta.url);

let db: TestDatabase;
let service: pg.Pool;
let recorded: Recording;

/** 全部场景只重放一次，各用例核对同一份录下的东西与同一个库。 */
beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-team-commands' });
  const password = randomUUID();
  await db.pool.query(await servicePasswordStatement(password));
  service = new pg.Pool({ ...db.connection, user: serviceRole, password, max: 6 });
  service.on('error', () => undefined);
  const context = compositeGoldenContext(db, service);
  vi.stubGlobal('fetch', handlerFetch(context.handler));
  recorded = await replayScenarios(context, scenarios);
  await writeReceived(recorded);
}, 900_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await service?.end();
  await db?.stop();
});

describe('组合入口上的 13 种命令与金样（ADMIN-US-290 阶段 E2，构建计划 T22）', () => {
  it('全部场景经平台的入口执行，回答与写下的东西与金样相同，差异只有写明的几项', async () => {
    const expected = JSON.parse(await readFile(goldenFile, 'utf8')) as Recording;
    expect(recorded).toEqual(withGoldenDeltas(expected, recorded, teamEntryDeltas));
  });

  it('多出的存储字节确是平台的合并版本带来的', () => assertMergeStorage(db.pool));

  it('走平台的命令一条 Admin 的回执都不写：只有部署登记数据模式的回执照旧在 Admin', async () => {
    expect((await adminReceiptTypes(db.pool)).filter(isTeamCommandType)).toEqual(['schema']);
  });
});
