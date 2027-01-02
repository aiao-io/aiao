import {
  CollaborationRepository,
  hostRefusalState,
  parseSchemaManifest,
  servicePasswordStatement,
  serviceRole
} from '@aiao/rx-collaboration/server';
import {
  adminTrunk,
  joinTeam,
  RaceBench,
  registerUsers,
  rolePresets,
  startTestDatabase,
  taskCommit,
  TeamBench,
  withPause,
  type BenchUnit,
  type Identity,
  type PausePoint,
  type TestDatabase
} from '@aiao/rx-collaboration/testing/server';
import { TeamCommitError } from '@aiao/rx-plugin-team/server';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withShop } from './shop-application.testing.js';

/**
 * 商城的两个目录触发器挂在平台的主干记录 `rx_team.records` 上，在装着商城的一次性库上核对：合并的事务里发布；标识不规范与跨工作台的标识冲突
 * 都以 ZA001 拒绝；两个工作台同时认领同一个标识时，后到的一方等到先到的结束再判。平台的引擎与 Admin 的常设扩展在协作包的
 * `team-storage.integration.spec.ts` 里核对，那里不装商城。
 */
let db: TestDatabase;
let service: pg.Pool;

const person = (name: string): Identity => ({ id: randomUUID(), email: `${name}@example.test`, verified: true });
const admin = person('catalog-admin');
const editor = person('catalog-editor');
const reviewer = person('catalog-reviewer');
const merger = person('catalog-merger');

const schema = parseSchemaManifest(
  JSON.parse(await readFile(new URL('../../../../schema/collaboration-schema.json', import.meta.url), 'utf8'))
);

interface Workspace {
  readonly teamId: string;
  readonly appId: string;
}
/** 部署的工作台按团队标识排第一（目录只发布它的商品），另一个工作台在别的团队里。 */
const own: Workspace = { teamId: `aaaa-${randomUUID()}`, appId: 'assets' };
const other: Workspace = { teamId: `zzzz-${randomUUID()}`, appId: 'assets' };

const initialize = (workspace: Workspace, name: string) =>
  new CollaborationRepository(db.pool).initialize({ ...workspace, name, bootstrapKey: randomUUID(), admin, schema });
/** 新工作台：编辑者、审核者与合并者都在。 */
async function open(workspace: Workspace, name: string): Promise<void> {
  await initialize(workspace, name);
  await joinTeam(db.pool, workspace.teamId, admin, editor, rolePresets.editor);
  await joinTeam(db.pool, workspace.teamId, admin, reviewer, rolePresets.reviewer);
  await joinTeam(db.pool, workspace.teamId, admin, merger, rolePresets.merger);
}

const catalogItem = (entityId: string, name: string): BenchUnit => ({
  unitId: randomUUID(),
  transactionId: null,
  namespace: 'catalog',
  entity: 'CatalogItem',
  entityId,
  operation: 'insert',
  patch: { name, category: '耗材', price: 12.5, cost: 3, visibility: 'public' },
  inversePatch: null,
  origin: 'local'
});

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-catalog-triggers', poolSize: 6, installOptions: withShop });
  await registerUsers(db, [admin, editor, reviewer, merger]);
  const password = randomUUID();
  await db.pool.query(await servicePasswordStatement(password));
  service = new pg.Pool({ ...db.connection, user: serviceRole, password, max: 6 });
  service.on('error', () => undefined);
  await open(own, '存储');

  const bench = new TeamBench(service, own);
  await bench.register(editor.id, 'storage-flow', [catalogItem(randomUUID(), '笔记本')]);
  const { candidate } = await bench.submit(editor.id, 'storage-flow', 'draft-storage-flow');
  await bench.approve(reviewer.id, 'draft-storage-flow', candidate.candidateId);
  await bench.merge(merger.id, 'draft-storage-flow', candidate);
}, 180_000);
afterAll(async () => {
  await service?.end();
  await db?.stop();
});

describe('目录触发器挂在 rx_team.records 上（构建计划 C15，T15）', () => {
  it('合并含公开商品的变更请求：公开投影在合并的事务里写进这件商品，标识认领在 catalog_item_ids', async () => {
    const { rows } = await db.pool.query(
      `SELECT p.name, p.price::text AS price, c.team_id
       FROM public.published_catalog_items p
       JOIN admin_private.catalog_item_ids c ON c.entity_id = p.id::text`
    );
    expect(rows).toEqual([{ name: '笔记本', price: '12.50', team_id: own.teamId }]);
  });

  it('商品标识不是规范的小写 UUID：合并以 ZA001 invalid-id 拒绝（扩展把它换成 Admin 的 invalid），主干与公开投影都不动', async () => {
    const bench = new TeamBench(service, own);
    await bench.register(editor.id, 'bad-id', [catalogItem('NOT-A-UUID', '坏标识')]);
    const { candidate } = await bench.submit(editor.id, 'bad-id', 'draft-bad-id');
    await bench.approve(reviewer.id, 'draft-bad-id', candidate.candidateId);
    const before = await bench.head(adminTrunk);
    const refused = await bench.merge(merger.id, 'draft-bad-id', candidate).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(TeamCommitError);
    expect(refused).toMatchObject({
      code: 'invalid',
      message: '商品的记录标识必须是规范的小写 UUID',
      details: { problem: 'ext:invalid', reason: 'invalid-id' }
    });
    expect(await bench.head(adminTrunk)).toBe(before);
  });

  /**
   * 两个工作台的事务写同一个标识的商品：`own` 先写、还没有提交，`other` 接着写，等它排在认领的主键上，再让 `own` 以 `finish` 结束。
   *
   * @returns `other` 那条语句的错误；写成了为 undefined。两个事务都已结束，`other` 的一律回滚
   */
  async function raceForId(id: string, finish: 'COMMIT' | 'ROLLBACK'): Promise<pg.DatabaseError | undefined> {
    const first = await db.pool.connect();
    const second = await db.pool.connect();
    const write = (client: pg.PoolClient, workspace: typeof own) =>
      client.query(
        `INSERT INTO rx_team.records (team_id, app_id, namespace, entity, entity_id, fields)
         VALUES ($1, $2, 'catalog', 'CatalogItem', $3, '{"name":"冲突","category":"耗材","price":1,"visibility":"public"}')`,
        [workspace.teamId, workspace.appId, id]
      );
    try {
      await first.query('BEGIN');
      await second.query('BEGIN');
      await write(first, own);
      const { rows: backend } = await second.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      const late = write(second, other).then(
        () => undefined,
        (error: unknown) => error as pg.DatabaseError
      );
      // 后到的一方看不到对方未提交的认领，只能等
      for (let waiting = false; !waiting;) {
        const { rows } = await db.pool.query<{ waiting: boolean }>(
          "SELECT wait_event_type = 'Lock' AS waiting FROM pg_stat_activity WHERE pid = $1",
          [backend[0].pid]
        );
        waiting = rows[0]?.waiting === true;
      }
      await first.query(finish);
      return await late;
    } finally {
      await first.query('ROLLBACK').catch(() => undefined);
      await second.query('ROLLBACK').catch(() => undefined);
      first.release();
      second.release();
    }
  }
  const claimsOf = async (id: string) =>
    (await db.pool.query('SELECT team_id FROM admin_private.catalog_item_ids WHERE entity_id = $1', [id])).rows;

  it('跨工作台的商品标识冲突：后到的一方等先到的结束。先到的提交，同一条语句就报 id-taken，不用重来；先到的回滚，后到的照常写成', async () => {
    const bench = new TeamBench(service, own);
    await initialize(other, '另一个');
    const id = randomUUID();
    expect(await raceForId(id, 'ROLLBACK')).toBeUndefined();
    expect(await claimsOf(id)).toEqual([]);
    const taken = await raceForId(id, 'COMMIT');
    expect({ code: taken?.code, message: taken?.message, detail: taken?.detail }).toEqual({
      code: hostRefusalState,
      message: '商品的记录标识已被别的工作台占用',
      detail: 'id-taken'
    });
    expect(await claimsOf(id)).toEqual([{ team_id: own.teamId }]);
    // 清掉这条直接写进去的主干记录：删掉主干上的商品释放它的标识
    await db.pool.query('DELETE FROM rx_team.records WHERE team_id = $1 AND entity_id = $2', [own.teamId, id]);
    expect(await claimsOf(id)).toEqual([]);
    expect(await bench.head(adminTrunk)).not.toBeNull();
  });
});

describe('并发与锁顺序：平台的命令入口挂着常设扩展，在真正的 PostgreSQL 上（阶段 E2 构建计划 §3.6、§6.2，T23）', () => {
  /** 新工作台上的两个命令入口。 */
  async function raceBench(name: string): Promise<RaceBench> {
    const partition = { teamId: `race-${name}-${randomUUID()}`, appId: 'assets' };
    await open(partition, name);
    return new RaceBench(service, partition);
  }

  /** 引用此刻的头。 */
  async function headOf({ partition }: RaceBench, ref: string): Promise<string> {
    const { rows } = await db.pool.query<{ head: string }>(
      'SELECT head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = $3',
      [partition.teamId, partition.appId, ref]
    );
    return rows[0].head;
  }

  /** 编辑者登记一条新增这件商品的分支并送审，审核者批准；分支与变更请求同名，交回合并的命令（不发）。 */
  async function approved(bench: RaceBench, item: BenchUnit) {
    const id = 'pr';
    const base = await headOf(bench, adminTrunk);
    const commit = taskCommit({
      id: randomUUID(),
      parent: base,
      authorId: editor.id,
      message: '改动',
      changes: [item as Parameters<typeof taskCommit>[0]['changes'][number]]
    });
    const register = { name: id, base, originBase: null };
    await bench.platform(editor, { type: 'upload', taskId: id, expectedHead: base, commits: [commit], register });
    const expectedSource = commit.commitId;
    await bench.platform(editor, { type: 'submit', id, taskId: id, title: id, description: '', expectedSource });
    const { rows } = await db.pool.query<{ candidate_id: string }>(
      'SELECT candidate_id FROM admin_private.pull_meta WHERE team_id = $1 AND app_id = $2 AND pull_id = $3',
      [bench.partition.teamId, bench.partition.appId, id]
    );
    const seen = { prId: id, candidateId: rows[0].candidate_id, expectedSource } as const;
    await bench.platform(reviewer, { type: 'review', ...seen, decision: 'approve', reason: '', expectedRevision: 0 });
    return { type: 'merge', ...seen, expectedTarget: await headOf(bench, adminTrunk) } as const;
  }

  /** 停在合并写审计的那一刻：这时除了版本行，命令要取的锁都在手里。 */
  const atMergeAudit = ({ partition }: RaceBench): PausePoint => ({
    at: 'BEFORE INSERT ON public.admin_audit',
    when: `NEW.team_id = '${partition.teamId}' AND NEW.action = 'merge'`
  });

  it('两个工作台同时合并同一个商品标识：后到的等在标识的唯一索引上，对方提交之后当场以 invalid、id-taken 被拒，不用重来，主干不动', async () => {
    const [leading, trailing] = [await raceBench('catalog-leading'), await raceBench('catalog-trailing')];
    const id = randomUUID();
    const claim = await approved(leading, catalogItem(id, '先到的扳手'));
    const late = await approved(trailing, catalogItem(id, '后到的扳手'));
    const request = await trailing.prepare(merger, late);
    const before = trailing.attempts.length;
    const race = await withPause(db.pool, atMergeAudit(leading), async pause => {
      const first = leading.platform(merger, claim);
      const holder = await pause.parked(first);
      const second = trailing.send(merger, request);
      const waitedFor = await pause.waiting(second, holder);
      await pause.release();
      await Promise.allSettled([first, second]);
      return { waitedFor, leading: first, trailing: second };
    });
    // 等的是还没提交的那个事务：唯一索引上没有可以锁的行
    expect(race.waitedFor).toBe('transactionid');
    await expect(race.leading).resolves.toMatchObject({ prId: 'pr' });
    await expect(race.trailing).rejects.toMatchObject({
      code: 'invalid',
      message: '商品的记录标识已被别的工作台占用',
      details: { reason: 'id-taken' }
    });
    expect(trailing.attempts.length - before).toBe(1);
    expect(await headOf(trailing, adminTrunk)).toBe(late.expectedTarget);
    const { rows } = await db.pool.query('SELECT team_id FROM admin_private.catalog_item_ids WHERE entity_id = $1', [
      id
    ]);
    expect(rows).toEqual([{ team_id: leading.partition.teamId }]);
  });
});
