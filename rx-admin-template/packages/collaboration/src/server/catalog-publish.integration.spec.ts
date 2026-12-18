import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diffRecords } from '../changes.js';
import { taskCommit } from '../commit.testing.js';
import {
  CollaborationError,
  type Command,
  type DataRow,
  type Identity,
  type Records,
  type SchemaManifest,
  type Value
} from '../model.js';
import { rolePresets } from '../roles.js';
import { parseSchemaManifest } from '../schema.js';
import { rerunProductMigrations } from './install.js';
import { readMigrations } from './migrate.js';
import { CollaborationRepository } from './repository.js';
import { installOn, registerUsers, startTestDatabase, type TestDatabase } from './test-database.testing.js';

/**
 * ADMIN-US-282：商品仅经变更请求进主干，公开商品随合并发布到只读的公开投影（迁移 202612130282）。合并都经协作引擎以真实命令执行。
 * 部署的工作台是按团队标识与应用标识排序的第一个工作区（`deployed`，团队标识以 0 开头）；`second` 是第二个工作台（夹具，团队标识以 f 开头）。
 */
let db: TestDatabase;
let repository: CollaborationRepository;
let schema: SchemaManifest;

const person = (name: string): Identity => ({ id: randomUUID(), email: `${name}@example.test`, verified: true });
const admin = person('catalog-admin');
const editor = person('catalog-editor');
const reviewer = person('catalog-reviewer');
const merger = person('catalog-merger');
const viewer = person('catalog-viewer');
const outsider = person('catalog-outsider');
const deployed = { teamId: `0${randomUUID().slice(1)}`, appId: 'assets' };
const second = { teamId: `f${randomUUID().slice(1)}`, appId: 'assets' };
type Workspace = typeof deployed;

const catalogDiff = (before: Records, after: Records) => diffRecords(before, after, () => 'catalog');
const item = (fields: Record<string, Value>): DataRow => ({ entity: 'CatalogItem', fields });

const op = (
  actor: Identity,
  data: Record<string, unknown>,
  workspace: Workspace = deployed,
  operationId: string = randomUUID()
) => repository.operation(actor, workspace.teamId, workspace.appId, { operationId, ...data } as Command);
const failure = (work: Promise<unknown>) =>
  work.then(
    () => undefined,
    (error: unknown) => error as Error
  );

/** 主干记录与主干头。 */
async function mainline(workspace: Workspace): Promise<{ records: Records; head: string }> {
  const { rows } = await db.pool.query<{ record_id: string; entity: string; fields: Record<string, Value> }>(
    'SELECT record_id, entity, fields FROM public.shared_records WHERE team_id = $1 AND app_id = $2',
    [workspace.teamId, workspace.appId]
  );
  const head = await db.pool.query<{ head: string }>(
    "SELECT head FROM admin_private.refs WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'",
    [workspace.teamId, workspace.appId]
  );
  return {
    records: Object.fromEntries(rows.map(row => [row.record_id, { entity: row.entity, fields: row.fields }])),
    head: head.rows[0].head
  };
}
/** 公开投影的全部行（含时间戳）。 */
const projection = async () =>
  (
    await db.pool.query<{ id: string; name: string; category: string; price: string; updatedAt: Date }>(
      'SELECT id::text, name, category, price::text, "updatedAt" FROM public.published_catalog_items ORDER BY id'
    )
  ).rows;
/** public 分区的日志（不含更新时间）。 */
const publicLogs = async () =>
  (
    await db.pool.query<{ id: number; type: string; entityId: string; afterData: unknown }>(
      `SELECT id, type, "entityId", "afterData" FROM public.rx_change WHERE bucket = 'public' ORDER BY id`
    )
  ).rows;
const notifications = async () =>
  Number(
    (await db.pool.query("SELECT count(*) AS n FROM realtime.messages WHERE topic LIKE 'rx:changes:bucket:public%'"))
      .rows[0].n
  );
/** public 分区通知的内容（只带元数据：命名空间、实体、记录标识、类型、分支、推送方、时间与分区）。 */
const noticePayloads = async () =>
  (
    await db.pool.query<{ payload: { changes: Record<string, unknown>[] } }>(
      "SELECT payload FROM realtime.messages WHERE topic = 'rx:changes:bucket:public' AND extension = 'broadcast'"
    )
  ).rows.flatMap(row => row.payload.changes);
/** 以某个身份读 public 分区的快照（平台的分区快照入口），结果是 JSON 文本。 */
const publicSnapshot = async (who: Identity | 'anon') => {
  const outcome = await as(
    who,
    "SELECT public.rx_pull_bucket_snapshot('public', 'PublishedCatalogItem', 'public')::text AS snapshot"
  );
  if (outcome.error) throw new Error(outcome.error);
  return String(outcome.rows?.[0]['snapshot']);
};

/**
 * 在分支上改主干商品、送审、生成候选：返回合并需要的三个标识。`edit` 拿到主干记录的副本，返回改后的记录。
 */
async function prepare(actor: Identity, workspace: Workspace, edit: (records: Records) => Records) {
  const id = `t-${randomUUID().slice(0, 8)}`;
  const { records, head } = await mainline(workspace);
  const after = edit(structuredClone(records));
  await op(actor, { type: 'task', id, name: id, expectedHead: head }, workspace);
  await op(
    actor,
    {
      type: 'upload',
      register: null,
      taskId: id,
      expectedHead: head,
      commits: [
        taskCommit({
          id: `${id}-c1`,
          parent: head,
          authorId: actor.id,
          message: id,
          changes: catalogDiff(records, after)
        })
      ]
    },
    workspace
  );
  await op(actor, { type: 'pr', id, taskId: id, title: id, description: '', target: 'shared' }, workspace);
  await op(actor, { type: 'pr_state', prId: id, status: 'review', expectedRevision: 0 }, workspace);
  const candidate = await op(actor, { type: 'candidate', prId: id, expectedRevision: 1, resolutions: [] }, workspace);
  return {
    prId: id,
    candidateId: candidate['candidateId'] as string,
    expectedSource: `${id}-c1`,
    expectedTarget: head
  };
}
const merge = (
  actor: Identity,
  workspace: Workspace,
  prepared: Awaited<ReturnType<typeof prepare>>,
  operationId?: string
) => op(actor, { type: 'merge', ...prepared }, workspace, operationId);
/** 改主干并以管理员合并（无需审核）。 */
const change = async (workspace: Workspace, edit: (records: Records) => Records) =>
  merge(admin, workspace, await prepare(admin, workspace, edit));

/** 以 PostgREST 的方式扮演登录用户或访客执行一段 SQL，错误变成消息。 */
async function as(who: Identity | 'anon', sql: string, values: unknown[] = []) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    if (who === 'anon') await client.query('SET LOCAL ROLE anon');
    else {
      await client.query('SET LOCAL ROLE authenticated');
      await client.query(
        "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
        [JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }), who.id]
      );
    }
    try {
      const result = await client.query(sql, values);
      return { rows: result.rows, count: result.rowCount };
    } catch (error) {
      return { error: (error as Error).message };
    }
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    client.release();
  }
}

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-catalog-publish', poolSize: 8 });
  await registerUsers(db, [admin, editor, reviewer, merger, viewer, outsider]);
  schema = parseSchemaManifest(
    JSON.parse(await readFile(new URL('../../../../schema/collaboration-schema.json', import.meta.url), 'utf8'))
  );
  repository = new CollaborationRepository(db.pool);
  for (const workspace of [deployed, second])
    await repository.initialize({
      ...workspace,
      name: workspace.teamId.slice(0, 1),
      bootstrapKey: randomUUID(),
      admin,
      schema
    });
  // 部署的工作台起始为无需审核（AC#1），需要审核的场景（AC#3）在用例里切换
  for (const workspace of [deployed, second])
    await op(admin, { type: 'policy', stages: [], expectedVersion: 1 }, workspace);
  const join = async (who: Identity, role: keyof typeof rolePresets) => {
    const id = randomUUID();
    await op(admin, {
      type: 'invite',
      id,
      email: who.email,
      permissions: rolePresets[role],
      tokenHash: `token-hash-${id}`,
      expiresAt: Date.now() + 3600000,
      expectedVersion: 0
    });
    await op(who, { type: 'accept_invite', id, tokenHash: `token-hash-${id}` });
  };
  await join(editor, 'editor');
  await join(reviewer, 'reviewer');
  await join(merger, 'merger');
  await join(viewer, 'viewer');
}, 180_000);
afterAll(async () => {
  await db?.stop();
});

describe('合并即发布（AC#1、AC#2）', () => {
  it('管理员在分支上新增一条公开、一条内部商品并推送：合并之前投影不变；合并之后只多出公开的那一条，只有标识、名称、分类、售价', async () => {
    const pub = randomUUID();
    const internal = randomUUID();
    const prepared = await prepare(admin, deployed, records => ({
      ...records,
      [pub]: item({ name: '台灯', category: '家居', price: 99, cost: 40, visibility: 'public' }),
      [internal]: item({ name: '样品', category: '家居', price: 10, cost: 3, visibility: 'internal' })
    }));
    expect(await projection()).toEqual([]);
    await merge(admin, deployed, prepared);
    const rows = await projection();
    expect(rows.map(({ id, name, category, price }) => ({ id, name, category, price }))).toEqual([
      { id: pub, name: '台灯', category: '家居', price: '99.00' }
    ]);
    const { rows: columns } = await db.pool.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'published_catalog_items' ORDER BY ordinal_position"
    );
    expect(columns.map(row => row.column_name)).not.toContain('cost');
    expect(columns.map(row => row.column_name).filter(name => /team|app/.test(name))).toEqual([]);
  });

  it('编辑者在分支上新增公开商品并请求合并，自己合并被拒（没有合并权），主干与投影不变；管理员合并之后进入两边', async () => {
    const id = randomUUID();
    const prepared = await prepare(editor, deployed, records => ({
      ...records,
      [id]: item({ name: '茶杯', category: '餐具', price: 15, visibility: 'public' })
    }));
    const before = { mainline: await mainline(deployed), projection: await projection() };
    const denied = await failure(merge(editor, deployed, prepared));
    expect(denied).toBeInstanceOf(CollaborationError);
    expect((denied as CollaborationError).code).toBe('forbidden');
    expect({ mainline: await mainline(deployed), projection: await projection() }).toEqual(before);
    await merge(admin, deployed, prepared);
    expect((await mainline(deployed)).records[id]).toBeDefined();
    expect((await projection()).map(row => row.id)).toContain(id);
  });
});

describe('需要审核（AC#3）', () => {
  it('未批准时合并、作者批准自己的变更请求都被拒，投影不变；审核者批准后由合并者合并，投影更新', async () => {
    const policy = await db.pool.query<{ policy_version: number }>(
      'SELECT policy_version FROM admin_private.workspaces WHERE team_id = $1 AND app_id = $2',
      [deployed.teamId, deployed.appId]
    );
    const stages = [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }];
    await op(admin, { type: 'policy', stages, expectedVersion: policy.rows[0].policy_version });
    try {
      const id = randomUUID();
      const prepared = await prepare(merger, deployed, records => ({
        ...records,
        [id]: item({ name: '花瓶', category: '家居', price: 59, visibility: 'public' })
      }));
      const before = await projection();
      expect(await failure(merge(merger, deployed, prepared))).toBeInstanceOf(CollaborationError);
      const selfApproval = await failure(
        op(merger, {
          type: 'review',
          prId: prepared.prId,
          candidateId: prepared.candidateId,
          expectedSource: prepared.expectedSource,
          decision: 'approve',
          reason: '',
          expectedRevision: 0
        })
      );
      expect(selfApproval).toBeInstanceOf(CollaborationError);
      expect(await projection()).toEqual(before);
      await op(reviewer, {
        type: 'review',
        prId: prepared.prId,
        candidateId: prepared.candidateId,
        expectedSource: prepared.expectedSource,
        decision: 'approve',
        reason: '',
        expectedRevision: 0
      });
      await merge(merger, deployed, prepared);
      expect((await projection()).map(row => row.id)).toContain(id);
    } finally {
      const current = await db.pool.query<{ policy_version: number }>(
        'SELECT policy_version FROM admin_private.workspaces WHERE team_id = $1 AND app_id = $2',
        [deployed.teamId, deployed.appId]
      );
      await op(admin, { type: 'policy', stages: [], expectedVersion: current.rows[0].policy_version });
    }
  });
});

describe('改可见范围、删除与只改成本价（AC#4、AC#5、AC#9）', () => {
  it('一次合并里甲改成内部、乙改成公开并改售价：投影里没有甲、有乙，乙是新价', async () => {
    const a = randomUUID();
    const b = randomUUID();
    await change(deployed, records => ({
      ...records,
      [a]: item({ name: '甲', category: '杂货', price: 1, visibility: 'public' }),
      [b]: item({ name: '乙', category: '杂货', price: 2, visibility: 'internal' })
    }));
    await change(deployed, records => ({
      ...records,
      [a]: item({ ...records[a].fields, visibility: 'internal' }),
      [b]: item({ ...records[b].fields, visibility: 'public', price: 3 })
    }));
    const rows = await projection();
    expect(rows.find(row => row.id === a)).toBeUndefined();
    expect(rows.find(row => row.id === b)?.price).toBe('3.00');
  });

  it('经变更请求删除一条公开商品：投影里这一行随同一次合并消失；public 分区多一条这个标识的移除事件', async () => {
    const id = randomUUID();
    await change(deployed, records => ({
      ...records,
      [id]: item({ name: '待删', category: '杂货', price: 5, visibility: 'public' })
    }));
    const logs = await publicLogs();
    await change(deployed, records => Object.fromEntries(Object.entries(records).filter(([key]) => key !== id)));
    expect((await projection()).find(row => row.id === id)).toBeUndefined();
    const added = (await publicLogs()).slice(logs.length);
    expect(added).toEqual([expect.objectContaining({ type: 'DELETE', entityId: id })]);
  });

  it('同一个记录标识从商品换成别的实体（主干上一行的实体变了）：投影里这一行随之消失，public 分区多一条只有标识的移除事件', async () => {
    const id = randomUUID();
    await change(deployed, records => ({
      ...records,
      [id]: item({ name: '换实体', category: '杂货', price: 5, visibility: 'public' })
    }));
    const logs = await publicLogs();
    // 在一个事务里以迁移所有者改主干那一行的实体（合并把一条记录换成别的实体时落库就是这一种写法），看完回滚，主干不留夹具
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        "UPDATE public.shared_records SET entity = 'Asset' WHERE team_id = $1 AND app_id = $2 AND record_id = $3",
        [deployed.teamId, deployed.appId, id]
      );
      const left = await client.query('SELECT 1 FROM public.published_catalog_items WHERE id = $1', [id]);
      expect(left.rowCount).toBe(0);
      const added = await client.query(
        `SELECT type, "entityId", patch, "inversePatch", "beforeData", "afterData" FROM public.rx_change
         WHERE bucket = 'public' AND id > $1 ORDER BY id`,
        [logs.at(-1)?.id ?? 0]
      );
      expect(added.rows).toEqual([
        { type: 'DELETE', entityId: id, patch: null, inversePatch: null, beforeData: null, afterData: null }
      ]);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
    expect((await projection()).map(row => row.id)).toContain(id);
  });

  it('只改内部商品的成本价、只改公开商品的成本价：主干是新值；投影那一行连同时间戳不变，public 分区没有新日志与通知', async () => {
    const pub = randomUUID();
    const internal = randomUUID();
    await change(deployed, records => ({
      ...records,
      [pub]: item({ name: '公开甲', category: '杂货', price: 8, cost: 2, visibility: 'public' }),
      [internal]: item({ name: '内部乙', category: '杂货', price: 8, cost: 2, visibility: 'internal' })
    }));
    const before = {
      row: (await projection()).find(row => row.id === pub),
      logs: await publicLogs(),
      notices: await notifications()
    };
    await change(deployed, records => ({ ...records, [internal]: item({ ...records[internal].fields, cost: 3 }) }));
    await change(deployed, records => ({ ...records, [pub]: item({ ...records[pub].fields, cost: 4 }) }));
    const { records } = await mainline(deployed);
    expect(records[internal].fields['cost']).toBe(3);
    expect(records[pub].fields['cost']).toBe(4);
    expect({
      row: (await projection()).find(row => row.id === pub),
      logs: await publicLogs(),
      notices: await notifications()
    }).toEqual(before);
  });
});

describe('原子性与幂等（AC#6）', () => {
  it('合并事务写完主干记录、提交之前注入失败：主干、投影与日志都不变；去掉注入后用同一个幂等键重试两次，只生效一次，第二次返回原回执', async () => {
    await db.pool.query(`
      CREATE TABLE IF NOT EXISTS public.catalog_fail_once (armed boolean);
      CREATE OR REPLACE FUNCTION public.catalog_fail_at_commit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF EXISTS (SELECT 1 FROM public.catalog_fail_once WHERE armed) THEN RAISE EXCEPTION 'injected failure before commit'; END IF;
        RETURN NULL;
      END $$;
      DROP TRIGGER IF EXISTS catalog_fail_at_commit ON public.shared_records;
      CREATE CONSTRAINT TRIGGER catalog_fail_at_commit AFTER INSERT OR UPDATE ON public.shared_records
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.catalog_fail_at_commit();
      INSERT INTO public.catalog_fail_once VALUES (true);`);
    try {
      const id = randomUUID();
      const prepared = await prepare(admin, deployed, records => ({
        ...records,
        [id]: item({ name: '原子', category: '杂货', price: 7, visibility: 'public' })
      }));
      const before = { mainline: await mainline(deployed), projection: await projection(), logs: await publicLogs() };
      const operationId = randomUUID();
      expect(await failure(merge(admin, deployed, prepared, operationId))).toBeInstanceOf(Error);
      expect({ mainline: await mainline(deployed), projection: await projection(), logs: await publicLogs() }).toEqual(
        before
      );
      await db.pool.query('DELETE FROM public.catalog_fail_once');
      const first = await merge(admin, deployed, prepared, operationId);
      const afterFirst = { projection: await projection(), logs: await publicLogs() };
      expect(afterFirst.projection.map(row => row.id)).toContain(id);
      const again = await merge(admin, deployed, prepared, operationId);
      expect(again).toEqual(first);
      expect({ projection: await projection(), logs: await publicLogs() }).toEqual(afterFirst);
    } finally {
      await db.pool.query(
        'DROP TRIGGER IF EXISTS catalog_fail_at_commit ON public.shared_records; DROP FUNCTION IF EXISTS public.catalog_fail_at_commit(); DROP TABLE IF EXISTS public.catalog_fail_once;'
      );
    }
  });
});

describe('记录标识与数据模式（AC#7、AC#8）', () => {
  it.each([
    ['不是 UUID', () => 'not-a-uuid', '规范的小写 UUID'],
    ['大写的 UUID', () => randomUUID().toUpperCase(), '规范的小写 UUID']
  ])('记录标识%s：合并被拒并给出原因，主干与投影都不变', async (_label, idOf, reason) => {
    const id = idOf();
    const prepared = await prepare(admin, deployed, records => ({
      ...records,
      [id]: item({ name: '坏标识', category: '杂货', price: 1, visibility: 'public' })
    }));
    const before = { mainline: await mainline(deployed), projection: await projection() };
    const rejected = await failure(merge(admin, deployed, prepared));
    expect(rejected).toBeInstanceOf(CollaborationError);
    expect((rejected as Error).message).toContain(reason);
    expect({ mainline: await mainline(deployed), projection: await projection() }).toEqual(before);
  });

  it.each([['公开'], ['内部']])(
    '记录标识与别的工作台已有的%s商品相同：合并被拒（已被占用），别的工作台的商品原样',
    async visibility => {
      const id = randomUUID();
      await change(second, records => ({
        ...records,
        [id]: item({
          name: '先到',
          category: '杂货',
          price: 1,
          visibility: visibility === '公开' ? 'public' : 'internal'
        })
      }));
      const theirs = (await mainline(second)).records[id];
      const prepared = await prepare(admin, deployed, records => ({
        ...records,
        [id]: item({ name: '后到', category: '杂货', price: 2, visibility: 'public' })
      }));
      const before = { mainline: await mainline(deployed), projection: await projection() };
      const rejected = await failure(merge(admin, deployed, prepared));
      expect((rejected as Error).message).toContain('已被别的工作台占用');
      expect({ mainline: await mainline(deployed), projection: await projection() }).toEqual(before);
      expect((await mainline(second)).records[id]).toEqual(theirs);
    }
  );

  it('可见范围取枚举之外的值、售价缺失：被数据模式检查拒绝；可见范围字段缺失：合并成功、按内部处理', async () => {
    const cases: Record<string, Value>[] = [
      { name: '越界', category: '杂货', price: 1, visibility: 'everyone' },
      { name: '没价', category: '杂货', visibility: 'public' }
    ];
    for (const fields of cases) {
      const id = randomUUID();
      const outcome = await failure(
        prepare(admin, deployed, records => ({ ...records, [id]: item(fields) })).then(prepared =>
          merge(admin, deployed, prepared)
        )
      );
      expect(outcome, String(fields.name)).toBeInstanceOf(CollaborationError);
      // 拒绝来自数据模式检查：候选的最终结果检查不通过，逐条指出这条记录的哪个字段
      expect((outcome as CollaborationError).code, String(fields.name)).toBe('checks');
      expect((outcome as CollaborationError).details['checks'], String(fields.name)).toContainEqual(
        expect.objectContaining({ recordId: id, field: fields.name === '越界' ? 'visibility' : 'price' })
      );
      expect((await mainline(deployed)).records[id], String(fields.name)).toBeUndefined();
    }
    const missing = randomUUID();
    await change(deployed, records => ({
      ...records,
      [missing]: item({ name: '没有可见范围', category: '杂货', price: 1 })
    }));
    expect((await mainline(deployed)).records[missing]).toBeDefined();
    expect((await projection()).find(row => row.id === missing)).toBeUndefined();
  });
});

describe('公开商品的售价放不进投影（评审）', () => {
  it('公开商品的售价超出投影的范围（10 位整数、2 位小数）：合并被拒并写明原因，不是要求重试的服务错误；同价的内部商品照常合并，改成公开时同样被拒', async () => {
    const huge = 12345678901;
    const pub = randomUUID();
    const before = { mainline: await mainline(deployed), projection: await projection() };
    const rejected = await failure(
      prepare(admin, deployed, records => ({
        ...records,
        [pub]: item({ name: '天价', category: '杂货', price: huge, visibility: 'public' })
      })).then(prepared => merge(admin, deployed, prepared))
    );
    expect(rejected).toBeInstanceOf(CollaborationError);
    expect(rejected).toMatchObject({ code: 'invalid', details: { reason: 'price-range' } });
    expect({ mainline: await mainline(deployed), projection: await projection() }).toEqual(before);
    const internal = randomUUID();
    await change(deployed, records => ({
      ...records,
      [internal]: item({ name: '天价样品', category: '杂货', price: huge, visibility: 'internal' })
    }));
    expect((await mainline(deployed)).records[internal]?.fields['price']).toBe(huge);
    const toPublic = await failure(
      change(deployed, records => ({
        ...records,
        [internal]: item({ ...records[internal].fields, visibility: 'public' })
      }))
    );
    expect(toPublic).toMatchObject({ code: 'invalid', details: { reason: 'price-range' } });
    expect((await mainline(deployed)).records[internal]?.fields['visibility']).toBe('internal');
  });
});

describe('并发与发布范围（AC#15、AC#17）', () => {
  /** 让下一次写 shared_records 的事务在提交之前停下，直到放开。 */
  async function holdNextMerge() {
    const locker = await db.pool.connect();
    await locker.query('SELECT pg_advisory_lock(282)');
    await db.pool.query(`
      CREATE OR REPLACE FUNCTION public.catalog_hold() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_advisory_xact_lock_shared(282); RETURN NULL; END $$;
      DROP TRIGGER IF EXISTS catalog_hold ON public.shared_records;
      CREATE CONSTRAINT TRIGGER catalog_hold AFTER INSERT OR UPDATE ON public.shared_records
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.catalog_hold();`);
    return async () => {
      await locker.query('SELECT pg_advisory_unlock(282)');
      locker.release();
      await db.pool.query(
        'DROP TRIGGER IF EXISTS catalog_hold ON public.shared_records; DROP FUNCTION IF EXISTS public.catalog_hold();'
      );
    };
  }

  it.each([
    ['两条都是公开', 'public', 'public'],
    ['一条公开、一条内部', 'public', 'internal']
  ])(
    '两个工作台并发合并同一个新标识（%s）：恰好一次成功；失败的一方写明已被占用，它的主干、投影与日志都不变',
    async (_label, first, other) => {
      const id = randomUUID();
      const a = await prepare(admin, deployed, records => ({
        ...records,
        [id]: item({ name: '并发甲', category: '杂货', price: 1, visibility: first })
      }));
      const b = await prepare(admin, second, records => ({
        ...records,
        [id]: item({ name: '并发乙', category: '杂货', price: 2, visibility: other })
      }));
      const before = {
        deployed: await mainline(deployed),
        second: await mainline(second),
        projection: await projection(),
        logs: await publicLogs()
      };
      const release = await holdNextMerge();
      const one = merge(admin, deployed, a).then(
        () => 'ok',
        (error: Error) => error.message
      );
      await new Promise(resolve => setTimeout(resolve, 300));
      const two = merge(admin, second, b).then(
        () => 'ok',
        (error: Error) => error.message
      );
      await new Promise(resolve => setTimeout(resolve, 300));
      await release();
      const outcomes = [await one, await two];
      expect(outcomes.filter(outcome => outcome === 'ok')).toHaveLength(1);
      expect(outcomes.find(outcome => outcome !== 'ok')).toContain('已被别的工作台占用');
      const winner = outcomes[0] === 'ok' ? 'deployed' : 'second';
      if (winner === 'second') expect(await mainline(deployed)).toEqual(before.deployed);
      else expect(await mainline(second)).toEqual(before.second);
      // 成功一方的商品在它的主干上原样
      const kept = (await mainline(winner === 'deployed' ? deployed : second)).records[id];
      expect(kept?.fields['name']).toBe(winner === 'deployed' ? '并发甲' : '并发乙');
      const published = (await projection()).some(row => row.id === id);
      expect(published).toBe(winner === 'deployed' && first === 'public');
      // public 分区的日志：失败的一方没有写下任何一条；只有部署的工作台赢、又是公开时多一条它的新增
      const added = (await publicLogs()).slice(before.logs.length);
      expect(added).toEqual(published ? [expect.objectContaining({ type: 'INSERT', entityId: id })] : []);
    }
  );

  it('第二个工作台的公开商品只进它自己的主干，不进投影、快照、public 分区的日志与通知；把它塞进投影再重跑修复，它被移除、其余行与时间戳不变', async () => {
    const id = randomUUID();
    const logs = await publicLogs();
    const notices = await notifications();
    await change(second, records => ({
      ...records,
      [id]: item({ name: '遗留区', category: '杂货', price: 1, visibility: 'public' })
    }));
    expect((await mainline(second)).records[id]).toBeDefined();
    expect((await projection()).find(row => row.id === id)).toBeUndefined();
    expect((await publicLogs()).slice(logs.length).filter(log => log.entityId === id)).toEqual([]);
    expect(await notifications()).toBe(notices);
    expect(JSON.stringify(await noticePayloads())).not.toContain(id);
    for (const who of [outsider, 'anon'] as const) expect(await publicSnapshot(who)).not.toContain(id);
    // 以迁移所有者把它塞进投影，重跑产品迁移：按差集移除，其余的行与时间戳不变
    const others = await projection();
    await db.pool.query(
      "INSERT INTO public.published_catalog_items (id, name, category, price) VALUES ($1, '遗留区', '杂货', 1)",
      [id]
    );
    await rerunProductMigrations(db.pool);
    expect(await projection()).toEqual(others);
  });
});

describe('安装即修复（AC#10）', () => {
  it('投影偏离主干（删掉一行公开商品、塞进一行内部商品）：重跑迁移后逐行相同；一致时再重跑不产生任何变更', async () => {
    const pub = randomUUID();
    const internal = randomUUID();
    await change(deployed, records => ({
      ...records,
      [pub]: item({ name: '修复甲', category: '杂货', price: 6, visibility: 'public' }),
      [internal]: item({ name: '修复乙', category: '杂货', price: 6, visibility: 'internal' })
    }));
    const expected = (await projection()).map(({ id, name, category, price }) => ({ id, name, category, price }));
    await db.pool.query('DELETE FROM public.published_catalog_items WHERE id = $1', [pub]);
    await db.pool.query(
      "INSERT INTO public.published_catalog_items (id, name, category, price) VALUES ($1, '修复乙', '杂货', 6)",
      [internal]
    );
    await rerunProductMigrations(db.pool);
    expect((await projection()).map(({ id, name, category, price }) => ({ id, name, category, price }))).toEqual(
      expected
    );
    const registration = async () =>
      (await db.pool.query("SELECT r::text FROM public.rx_sync_entity r WHERE entity = 'PublishedCatalogItem'")).rows;
    const allLogs = async () =>
      (await db.pool.query("SELECT t::text FROM public.rx_change t WHERE bucket = 'public' ORDER BY id")).rows;
    const steady = {
      projection: await projection(),
      registration: await registration(),
      logs: await allLogs(),
      notices: await notifications()
    };
    await rerunProductMigrations(db.pool);
    expect({
      projection: await projection(),
      registration: await registration(),
      logs: await allLogs(),
      notices: await notifications()
    }).toEqual(steady);
  });
});

describe('存量冲突（AC#16）', () => {
  it('装上本故事的迁移之前已有跨工作台同标识的商品与不规范的标识：迁移失败并报告标识与工作台，不改写任何记录；清掉之后再执行通过', async () => {
    const legacy = await startTestDatabase({ name: 'admin-catalog-legacy', install: false, poolSize: 2 });
    try {
      const before282 = (await readMigrations()).filter(migration => migration.name < '202612130282');
      const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
      const { tmpdir } = await import('node:os');
      const path = await import('node:path');
      const directory = await mkdtemp(path.join(tmpdir(), 'catalog-legacy-'));
      try {
        for (const migration of before282) await writeFile(path.join(directory, migration.name), migration.sql);
        await installOn(legacy.pool, { migrations: directory });
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
      const repo = new CollaborationRepository(legacy.pool);
      for (const workspace of [deployed, second])
        await repo.initialize({
          ...workspace,
          name: workspace.teamId.slice(0, 1),
          bootstrapKey: randomUUID(),
          admin,
          schema
        });
      const shared = randomUUID();
      const bad = 'NOT-A-UUID';
      for (const [workspace, id] of [
        [deployed, shared],
        [second, shared],
        [deployed, bad]
      ] as const)
        await legacy.pool.query(
          'INSERT INTO public.shared_records (team_id, app_id, record_id, entity, fields) VALUES ($1, $2, $3, \'CatalogItem\', \'{"name":"x","category":"y","price":1,"visibility":"public"}\')',
          [workspace.teamId, workspace.appId, id]
        );
      const snapshot = async () =>
        (await legacy.pool.query('SELECT t::text FROM public.shared_records t ORDER BY 1')).rows;
      const before = await snapshot();
      const failed = await failure(rerunProductMigrations(legacy.pool));
      expect(failed?.message).toContain(shared);
      expect(failed?.message).toContain(deployed.teamId);
      expect(failed?.message).toContain(second.teamId);
      expect(await snapshot()).toEqual(before);
      expect(
        (await legacy.pool.query("SELECT to_regclass('public.published_catalog_items') IS NULL AS absent")).rows[0]
          .absent
      ).toBe(true);
      await legacy.pool.query('DELETE FROM public.shared_records WHERE team_id = $1 AND record_id = $2', [
        second.teamId,
        shared
      ]);
      const stillBad = await failure(rerunProductMigrations(legacy.pool));
      expect(stillBad?.message).toContain(bad);
      await legacy.pool.query('DELETE FROM public.shared_records WHERE record_id = $1', [bad]);
      await rerunProductMigrations(legacy.pool);
      expect((await legacy.pool.query('SELECT id::text FROM public.published_catalog_items')).rows).toEqual([
        { id: shared }
      ]);
    } finally {
      await legacy.stop();
    }
  });
});

describe('写不进与对外看不到（AC#11、AC#12 的数据库层）', () => {
  it('管理员、只读成员、登录的非成员与访客对公开投影的插入、更新、删除都被拒或命中 0 行', async () => {
    const before = await projection();
    for (const who of [admin, viewer, outsider, 'anon'] as const) {
      const insert = await as(
        who,
        "INSERT INTO public.published_catalog_items (id, name, category, price) VALUES (gen_random_uuid(), 'x', 'y', 1)"
      );
      expect(insert.error, String(who)).toBeDefined();
      for (const sql of [
        'UPDATE public.published_catalog_items SET price = 0',
        'DELETE FROM public.published_catalog_items'
      ])
        expect((await as(who, sql)).count ?? 0, `${String(who)} ${sql}`).toBe(0);
    }
    expect(await projection()).toEqual(before);
  });

  it('经平台的推送入口（rx_mutations 的插入、修改、删除）与批量写入口（rx_batch_upsert / update / delete）指向公开投影：全部被拒或命中 0 行，投影与 public 日志不变', async () => {
    const target = randomUUID();
    await change(deployed, records => ({
      ...records,
      [target]: item({ name: '守门', category: '杂货', price: 9, visibility: 'public' })
    }));
    const before = { projection: await projection(), logs: await publicLogs() };
    const at = new Date().toISOString();
    const fresh = randomUUID();
    const logOf = (entityId: string, type: string, extra: Record<string, unknown>) => ({
      namespace: 'public',
      entity: 'PublishedCatalogItem',
      schema: 'public',
      table: 'published_catalog_items',
      entityId,
      type,
      branchId: 'main',
      clientId: `catalog-spec-${randomUUID().slice(0, 8)}`,
      localId: 1,
      createdAt: at,
      updatedAt: at,
      ...extra
    });
    const row = { id: fresh, name: '伪造', category: '杂货', price: 0, createdAt: at, updatedAt: at };
    const table = [{ schema: 'public', table: 'published_catalog_items' }];
    const pushes = {
      insert: {
        upserts: [{ ...table[0], data: [row] }],
        changes: [logOf(fresh, 'INSERT', { patch: row, inversePatch: null })]
      },
      update: {
        updates: [{ ...table[0], data: [{ id: target, price: 0, updatedAt: at }] }],
        changes: [logOf(target, 'UPDATE', { patch: { price: 0 }, inversePatch: { price: 9 } })]
      },
      delete: {
        deletes: [{ ...table[0], ids: [target] }],
        changes: [logOf(target, 'DELETE', { patch: null, inversePatch: { rx_bucket: 'public' } })]
      }
    };
    for (const who of [admin, viewer, outsider, 'anon'] as const) {
      for (const [kind, payload] of Object.entries(pushes)) {
        const pushed = await as(
          who,
          'SELECT public.rx_mutations($1::jsonb, $2::jsonb, $3::jsonb, true, $4::jsonb, true) AS r',
          [
            JSON.stringify('upserts' in payload ? payload.upserts : []),
            JSON.stringify('deletes' in payload ? payload.deletes : []),
            JSON.stringify(payload.changes),
            JSON.stringify('updates' in payload ? payload.updates : [])
          ]
        );
        const receipts = (pushed.rows?.[0]?.['r'] as { entity_results?: { status: string }[] } | undefined)
          ?.entity_results;
        // 要么整批报错（访客没有执行权），要么这一条按记录被拒
        const verdict = pushed.error === undefined ? receipts?.map(receipt => receipt.status) : 'error';
        expect([['rejected'], 'error'], `${String(who)} ${kind}: ${JSON.stringify(pushed)}`).toContainEqual(verdict);
      }
      const batches = [
        ["SELECT public.rx_batch_upsert('published_catalog_items', 'public', $1::jsonb) AS r", [JSON.stringify([row])]],
        [
          "SELECT public.rx_batch_update('published_catalog_items', 'public', $1::jsonb) AS r",
          [JSON.stringify([{ id: target, price: 0 }])]
        ],
        ["SELECT public.rx_batch_delete('published_catalog_items', 'public', $1::text[]) AS r", [[target]]]
      ] as const;
      for (const [sql, values] of batches) {
        const outcome = await as(who, sql, [...values]);
        const verdict = outcome.error === undefined ? outcome.rows?.[0]?.['r'] : 'error';
        expect([0, [], 'error'], `${String(who)} ${sql}: ${JSON.stringify(outcome)}`).toContainEqual(verdict);
      }
    }
    expect({ projection: await projection(), logs: await publicLogs() }).toEqual(before);
  });

  it('甲从未公开、乙改为内部、丙公开过已删除：登录的非成员与访客读投影没有成本价一列，三者都不在投影与快照里；日志只留乙与丙公开期间的事件与一条移除事件，两条移除事件除标识外没有差别；日志、快照与通知里没有工作台标识与字段内容；探针对登录账号回答不存在、对访客拒绝', async () => {
    const never = randomUUID();
    const unpublished = randomUUID();
    const deleted = randomUUID();
    const names = { never: '从未公开', unpublished: '曾公开', deleted: '已删除' };
    await change(deployed, records => ({
      ...records,
      [never]: item({ name: names.never, category: '机密分类', price: 1, cost: 77, visibility: 'internal' }),
      [unpublished]: item({ name: names.unpublished, category: '机密分类', price: 1, cost: 77, visibility: 'public' }),
      [deleted]: item({ name: names.deleted, category: '机密分类', price: 1, cost: 77, visibility: 'public' })
    }));
    await change(deployed, records => ({
      ...Object.fromEntries(Object.entries(records).filter(([key]) => key !== deleted)),
      [unpublished]: item({ ...records[unpublished].fields, visibility: 'internal' })
    }));
    const three = [never, unpublished, deleted];
    for (const who of [outsider, 'anon'] as const) {
      expect((await as(who, 'SELECT cost FROM public.published_catalog_items')).error, String(who)).toMatch(
        /column "cost" does not exist/
      );
      const rows = ((await as(who, 'SELECT id::text FROM public.published_catalog_items')).rows ?? []).map(
        row => row['id']
      );
      const snapshot = await publicSnapshot(who);
      for (const id of three) {
        expect(rows, String(who)).not.toContain(id);
        expect(snapshot, String(who)).not.toContain(id);
      }
      for (const secret of [deployed.teamId, second.teamId, '"cost"', '机密分类', ...Object.values(names)])
        expect(snapshot, `${String(who)} ${secret}`).not.toContain(secret);
    }
    // 日志：只有类型、分区、实体名与记录标识，不带任何字段内容
    const { rows: logs } = await db.pool.query<Record<string, unknown>>(
      `SELECT "entityId", type, bucket, entity, namespace, "branchId", patch, "inversePatch", "beforeData", "afterData"
       FROM public.rx_change WHERE bucket = 'public' ORDER BY id`
    );
    expect(logs.filter(log => log['entityId'] === never)).toEqual([]);
    for (const id of [unpublished, deleted]) {
      const events = logs.filter(log => log['entityId'] === id);
      expect(events.map(log => log['type'])).toEqual(['INSERT', 'DELETE']);
      for (const event of events)
        expect(event).toMatchObject({ patch: null, inversePatch: null, beforeData: null, afterData: null });
    }
    const removal = (id: string) => {
      const event = logs.filter(log => log['entityId'] === id).at(-1) as Record<string, unknown>;
      return { ...event, entityId: '<id>' };
    };
    expect(removal(unpublished)).toEqual(removal(deleted));
    const everything = JSON.stringify(logs) + JSON.stringify(await noticePayloads());
    for (const secret of [deployed.teamId, second.teamId, '机密分类', ...Object.values(names)])
      expect(everything, secret).not.toContain(secret);
    // 登录的非成员订阅 public 分区的通知：读得到的通知同样只有元数据，没有从未公开的甲
    const subscribed = await as(
      outsider,
      "SELECT payload FROM realtime.messages WHERE topic = 'rx:changes:bucket:public' AND extension = 'broadcast'"
    );
    const received = (subscribed.rows ?? []).flatMap(
      row => (row['payload'] as { changes: Record<string, unknown>[] }).changes
    );
    expect(received.length).toBeGreaterThan(0);
    expect(JSON.stringify(received)).not.toContain(never);
    for (const notice of received)
      expect(Object.keys(notice).sort()).toEqual(
        [
          'branchId',
          'bucket',
          'clientId',
          'createdAt',
          'entity',
          'entityId',
          'namespace',
          'transactionId',
          'type'
        ].sort()
      );
    const probe = `SELECT public.rx_existing_ids('published_catalog_items', 'public', $1::text[]) AS ids`;
    expect((await as(outsider, probe, [three])).rows).toEqual([{ ids: [] }]);
    expect((await as('anon', probe, [three])).error).toMatch(/permission denied/);
  });
});
