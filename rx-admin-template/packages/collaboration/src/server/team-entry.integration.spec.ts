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

/** 金样由 `lifted-commands.integration.spec.ts` 录下；这里只读，录制金样的环境变量对它不起作用。 */
const goldenFile = new URL('./lifted-commands.golden.json', import.meta.url);

let db: TestDatabase;
let service: pg.Pool;
let recorded: Recording;

/** 全部场景只重放一次，各用例核对同一份录下的东西与同一个库。 */
beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-team-entry' });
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
