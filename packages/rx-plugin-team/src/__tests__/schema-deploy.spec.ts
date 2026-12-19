/**
 * US-340 schema 由部署登记：部署入口（不经成员会话、操作者记为部署身份、同编号同内容重跑无变化）、预演（不写库）、
 * 命令入口关掉成员会话登记，以及清单的取值规则（类型、格式、范围与步长）与规范化的唯一值。经内存存储与内存命令入口，
 * 逐条对 AC#1～#4、#6、#7；真栈上的同一组场景见 `stack/schema.stack.spec.ts`。
 */
import { TeamCommitError, type TeamCommitErrorBody } from '../commit-protocol.js';
import { teamDefaultMergePolicy, type TeamCheckFinding, type TeamSchemaManifest } from '../pull-protocol.js';
import { deployTeamSchema, previewTeamSchema, readTeamWorkbench } from '../server/pull-engine.js';
import { memoryTeamServer } from '../testing/index.js';
import { MemoryTeamDatabase } from '../testing/memory-team-database.js';
import { rootCommit } from './commit-fixtures.js';
import {
  admin,
  author,
  matrix,
  merger,
  PriceDesk,
  prices,
  priceSchema,
  priceUnit,
  reader,
  reviewer,
  taskCommit
} from './pull-fixtures.js';
import { plainFields, priceSchemaWith, reordered, typedFields } from './schema-fixtures.js';

/** 断言抛出 {@link TeamCommitError} 并交出它。 */
async function rejection(work: Promise<unknown>): Promise<TeamCommitError> {
  const error: unknown = await work.then(
    () => undefined,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(TeamCommitError);
  return error as TeamCommitError;
}

/** 以部署身份登记一份清单。 */
const deploy = (database: MemoryTeamDatabase, deployId: string, schema: TeamSchemaManifest, trunk?: string) =>
  deployTeamSchema({ database, partition: prices, deployId, schema, ...(trunk === undefined ? {} : { trunk }) });

/** 一条价格的检查发现。 */
const priceFinding = (entityId: string, field: string, problem: TeamCheckFinding['problem']): TeamCheckFinding => ({
  namespace: 'public',
  entity: 'Price',
  entityId,
  problem,
  field
});

/** 部署登记清单、作者建出主干（空的根）：之后各步经领域引擎。 */
async function deployedDesk(schema: TeamSchemaManifest = priceSchema): Promise<PriceDesk> {
  const desk = new PriceDesk();
  await deploy(desk.database, 'deploy:r1', schema);
  await desk.upload(author, 'main', null, [rootCommit('root')]);
  return desk;
}

describe('AC#1 部署入口：空分区上以部署身份建工作台', () => {
  it('以 deploy:r1 登记版本 1：工作台建立，审计与 schema 历史的操作者是部署身份，不读也不锁任何成员', async () => {
    const desk = new PriceDesk();
    const result = await deploy(desk.database, 'deploy:r1', priceSchema);
    expect(result).toEqual({
      changed: true,
      workbench: {
        trunk: 'main',
        schema: priceSchema,
        policy: teamDefaultMergePolicy,
        policyRevision: 1,
        protection: 'review'
      }
    });
    expect(desk.database.audit(prices)).toEqual([
      {
        kind: 'schema',
        pullId: null,
        candidateId: null,
        commitId: null,
        actorId: 'deploy:r1',
        details: { version: 1, previous: null },
        seq: 1
      }
    ]);
    expect(desk.database.state.schemaVersions['acme|prices']).toEqual([{ version: 1, by: 'deploy:r1' }]);
    expect(desk.database.lockLog.at(-1)).toEqual([
      { lock: 'team', key: 'acme' },
      { lock: 'ref', key: 'main' }
    ]);
    expect(desk.database.state.events.at(-1)).toMatchObject({ teamId: 'acme', kinds: ['workbench'], ids: ['prices'] });
    expect(await readTeamWorkbench(desk.as(reader))).toMatchObject({ schema: priceSchema, policyRevision: 1 });
  });

  it('主干只有空的根时照样登记；主干名可以在第一次登记时指定，之后不能改；应用的默认规则在第一次登记时采用', async () => {
    const desk = new PriceDesk();
    await desk.upload(author, 'trunk', null, [rootCommit('root')]);
    const policy = { stages: [], keepApprovals: false };
    const first = await deployTeamSchema({
      database: desk.database,
      partition: prices,
      deployId: 'deploy:r1',
      schema: priceSchema,
      trunk: 'trunk',
      defaultPolicy: policy
    });
    expect(first.workbench).toMatchObject({ trunk: 'trunk', policy, protection: 'direct' });
    const moved = await rejection(deploy(desk.database, 'deploy:r2', { ...priceSchema, version: 2 }, 'main'));
    expect(moved.details).toEqual({ problem: 'trunk_fixed', trunk: 'trunk' });
  });

  it('主干上已有不经合并写下的提交：拒绝，什么都不写', async () => {
    const desk = new PriceDesk();
    const direct = taskCommit('x1', 'root', author, [priceUnit('insert', 'p9', { id: 'p9', sku: 'Z', amount: 1 })]);
    await desk.upload(author, 'main', null, [rootCommit('root'), direct]);
    const error = await rejection(deploy(desk.database, 'deploy:r1', priceSchema));
    expect(error.code).toBe('state');
    expect(error.details).toEqual({ problem: 'trunk_not_empty', head: 'x1' });
    expect(desk.database.state.workbenches).toEqual({});
    expect(desk.database.audit(prices)).toEqual([]);
  });

  it('部署身份必须以 deploy: 开头；分区、清单与主干名不合规、团队不存在都被拒', async () => {
    const database = new MemoryTeamDatabase().member('acme', admin, matrix[admin]);
    const invalid = async (input: Parameters<typeof deployTeamSchema>[0]) =>
      (await rejection(deployTeamSchema(input))).details;
    const base = { database, partition: prices, deployId: 'deploy:r1', schema: priceSchema };
    expect(await invalid({ ...base, deployId: admin })).toEqual({ problem: 'invalid_request', field: 'deployId' });
    expect(await invalid({ ...base, deployId: 'deploy:' })).toEqual({ problem: 'invalid_request', field: 'deployId' });
    expect(await invalid({ ...base, partition: { teamId: 'acme', appId: 'a b' } })).toEqual({
      problem: 'invalid_request',
      field: 'partition'
    });
    expect(await invalid({ ...base, schema: { version: 0, entities: [] } })).toEqual({
      problem: 'invalid_schema',
      path: '$.version'
    });
    expect(await invalid({ ...base, trunk: '../main' })).toEqual({ problem: 'invalid_request', field: 'trunk' });
    const missing = await rejection(deployTeamSchema({ ...base, partition: { teamId: 'nobody', appId: 'prices' } }));
    expect(missing.code).toBe('not_found');
    expect(missing.details).toEqual({ problem: 'no_team' });
    expect(database.state.workbenches).toEqual({});
  });
});

describe('AC#2 同编号重跑：同内容无变化，不同内容以 state 拒绝', () => {
  it('deploy:r2 重跑同一份版本 1（键序不同）：工作台、schema 历史、审计与团队修订号都不变', async () => {
    const desk = await deployedDesk();
    const before = structuredClone(desk.database.state);
    const again = await deploy(desk.database, 'deploy:r2', reordered(priceSchema) as TeamSchemaManifest);
    expect(again).toEqual({
      changed: false,
      workbench: {
        trunk: 'main',
        schema: priceSchema,
        policy: teamDefaultMergePolicy,
        policyRevision: 1,
        protection: 'review'
      }
    });
    expect(desk.database.state).toEqual(before);
    expect(desk.database.audit(prices).map(entry => entry.actorId)).toEqual(['deploy:r1']);
  });

  it('编号 1、内容不同的清单：以 state 拒绝并写明编号已登记且内容不同；编号更低的同样拒绝', async () => {
    const desk = await deployedDesk();
    const before = structuredClone(desk.database.state);
    const differs = await rejection(deploy(desk.database, 'deploy:r2', priceSchemaWith(1, plainFields)));
    expect(differs.code).toBe('state');
    expect(differs.details).toEqual({ problem: 'schema_content_differs', version: 1 });
    expect(desk.database.state).toEqual(before);
    await deploy(desk.database, 'deploy:r3', { ...priceSchema, version: 2 });
    const older = await rejection(deploy(desk.database, 'deploy:r4', priceSchema));
    expect(older.details).toEqual({ problem: 'schema_version_not_newer', version: 2 });
    expect(desk.database.audit(prices).map(entry => [entry.actorId, entry.details])).toEqual([
      ['deploy:r1', { version: 1, previous: null }],
      ['deploy:r3', { version: 2, previous: 1 }]
    ]);
  });
});

describe('AC#3 预演：按新清单检查主干现有数据，什么都不写', () => {
  /** 币种只许 CNY 的新版本：主干上 p2 的 USD 不满足。 */
  const stricter: TeamSchemaManifest = {
    version: 2,
    entities: [
      {
        ...priceSchema.entities[0],
        fields: priceSchema.entities[0].fields.map(field =>
          field.name === 'currency' ? { name: 'currency', values: ['CNY'] } : field
        )
      },
      priceSchema.entities[1]
    ]
  };

  it('预演返回不合规的记录与总数 1、不写库；登记以 invalid（schema_violations）拒绝，工作台仍是版本 1', async () => {
    const desk = await deployedDesk();
    await desk.land(author, 'seed', [
      priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1, currency: 'CNY' }),
      priceUnit('insert', 'p2', { id: 'p2', sku: 'B', amount: 2, currency: 'USD' })
    ]);
    const before = structuredClone(desk.database.state);
    const violations = [priceFinding('p2', 'currency', 'value')];
    expect(await previewTeamSchema({ database: desk.database, partition: prices, schema: stricter })).toEqual({
      unchanged: false,
      total: 1,
      violations
    });
    expect(desk.database.state).toEqual(before);
    const error = await rejection(deploy(desk.database, 'deploy:r2', stricter));
    expect(error.code).toBe('invalid');
    expect(error.details).toEqual({ problem: 'schema_violations', total: 1, violations });
    expect(desk.database.state).toEqual(before);
    expect((await readTeamWorkbench(desk.as(reader)))?.schema.version).toBe(1);
  });

  it('预演与登记同一套判定：同编号同内容是 unchanged，同编号不同内容、主干不空与清单不合规照样拒绝', async () => {
    const desk = await deployedDesk();
    const preview = (schema: TeamSchemaManifest) =>
      previewTeamSchema({ database: desk.database, partition: prices, schema });
    expect(await preview(priceSchema)).toEqual({ unchanged: true, total: 0, violations: [] });
    expect((await rejection(preview(priceSchemaWith(1, plainFields)))).details).toEqual({
      problem: 'schema_content_differs',
      version: 1
    });
    const malformed = { version: 2, entities: [{ namespace: 'x' }] } as unknown as TeamSchemaManifest;
    expect((await rejection(preview(malformed))).details).toEqual({
      problem: 'invalid_schema',
      path: '$.entities[0].entity'
    });
    const fresh = new PriceDesk();
    const direct = taskCommit('x1', 'root', author, [priceUnit('insert', 'p9', { id: 'p9', sku: 'Z', amount: 1 })]);
    await fresh.upload(author, 'main', null, [rootCommit('root'), direct]);
    const blocked = await rejection(
      previewTeamSchema({ database: fresh.database, partition: prices, schema: priceSchema })
    );
    expect(blocked.details).toEqual({ problem: 'trunk_not_empty', head: 'x1' });
    expect(fresh.database.lockLog.at(-1)).toEqual([]);
  });
});

describe('AC#4 命令入口关掉成员会话登记', () => {
  /** 经内存命令入口以某个用户发一份登记请求。 */
  async function register(server: ReturnType<typeof memoryTeamServer>, userId: string, schema: TeamSchemaManifest) {
    const response = await server.fetch(`${server.url}/teams/acme/apps/prices/workbench/schema`, {
      method: 'POST',
      headers: { authorization: `Bearer ${server.tokenOf(userId)}`, 'content-type': 'application/json' },
      body: JSON.stringify({ operationId: crypto.randomUUID(), schema })
    });
    return { status: response.status, body: (await response.json()) as TeamCommitErrorBody };
  }

  it('持有 manage 的管理员与只读成员都以 forbidden 拒绝；工作台与审计不变，部署入口照样能登记', async () => {
    const server = memoryTeamServer({ deployOnlySchema: true });
    for (const [userId, permissions] of Object.entries(matrix)) server.database.member('acme', userId, permissions);
    for (const userId of [admin, reader]) {
      const rejected = await register(server, userId, priceSchema);
      expect(rejected.status).toBe(403);
      expect(rejected.body).toMatchObject({ error: 'forbidden', details: { problem: 'schema_deploy_only' } });
    }
    expect(server.database.state.workbenches).toEqual({});
    await deploy(server.database, 'deploy:r1', priceSchema);
    const before = structuredClone(server.database.state);
    expect((await register(server, admin, { ...priceSchema, version: 2 })).status).toBe(403);
    expect(server.database.state).toEqual(before);
  });

  it('默认配置：manage 成员照旧经命令入口登记', async () => {
    const server = memoryTeamServer();
    server.database.member('acme', admin, matrix[admin]);
    expect((await register(server, admin, priceSchema)).status).toBe(200);
  });
});

describe('AC#6 清单的取值规则：类型、格式、范围与步长', () => {
  it('PR 写入 101、3.5、非邮箱与非日期：候选逐条给出发现，不能批准、合并被拒', async () => {
    const desk = await deployedDesk(priceSchemaWith(1, typedFields));
    await desk.task(author, 'bad', [
      priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1, stock: 101 }),
      priceUnit('insert', 'p2', { id: 'p2', sku: 'B', amount: 1, stock: 3.5 }),
      priceUnit('insert', 'p3', { id: 'p3', sku: 'C', amount: 1, contact: 'not-an-email' }),
      priceUnit('insert', 'p4', { id: 'p4', sku: 'D', amount: 1, listed: 'not-a-date' }),
      priceUnit('insert', 'p5', { id: 'p5', sku: 'E', amount: 1, stock: 100, contact: 'a@b.cn', listed: '2026-12-18' })
    ]);
    const pull = await desk.create(author, 'tasks/bad');
    const candidate = await desk.candidate(author, pull.pullId);
    expect(candidate.findings).toEqual([
      priceFinding('p1', 'stock', 'range'),
      priceFinding('p2', 'stock', 'type'),
      priceFinding('p3', 'contact', 'format'),
      priceFinding('p4', 'listed', 'type')
    ]);
    expect((await rejection(desk.approve(reviewer, pull.pullId))).details['problem']).toBe('not_approvable');
    const blocked = await rejection(desk.merge(merger, pull.pullId));
    expect(blocked.code).toBe('blocked');
    expect(blocked.details['reasons']).toContain('checks_failed');
  });

  it('同样的值已在主干上：登记带规则的新版本时逐条列出，预演同样列出', async () => {
    const desk = await deployedDesk(priceSchemaWith(1, plainFields));
    await desk.land(author, 'seed', [
      priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1, stock: 101 }),
      priceUnit('insert', 'p2', { id: 'p2', sku: 'B', amount: 1, stock: 3.5 }),
      priceUnit('insert', 'p3', { id: 'p3', sku: 'C', amount: 1, contact: 'not-an-email' }),
      priceUnit('insert', 'p4', { id: 'p4', sku: 'D', amount: 1, listed: 'not-a-date' })
    ]);
    const typed = priceSchemaWith(2, typedFields);
    const violations = [
      priceFinding('p1', 'stock', 'range'),
      priceFinding('p2', 'stock', 'type'),
      priceFinding('p3', 'contact', 'format'),
      priceFinding('p4', 'listed', 'type')
    ];
    expect(await previewTeamSchema({ database: desk.database, partition: prices, schema: typed })).toEqual({
      unchanged: false,
      total: 4,
      violations
    });
    expect((await rejection(deploy(desk.database, 'deploy:r2', typed))).details).toEqual({
      problem: 'schema_violations',
      total: 4,
      violations
    });
    expect((await rejection(desk.register(admin, typed))).details).toEqual({
      problem: 'schema_violations',
      total: 4,
      violations
    });
  });
});

describe('AC#7 唯一值按规范化之后比较', () => {
  it('同一个 PR 里写 true 与 1、同一时刻的两种日期写法：都判为重复', async () => {
    const desk = await deployedDesk(priceSchemaWith(1, typedFields));
    await desk.task(author, 'dup', [
      priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1, featured: true }),
      priceUnit('insert', 'p2', { id: 'p2', sku: 'B', amount: 1, featured: 1 }),
      priceUnit('insert', 'p3', { id: 'p3', sku: 'C', amount: 1, launch: '2026-12-18T08:00:00+08:00' }),
      priceUnit('insert', 'p4', { id: 'p4', sku: 'D', amount: 1, launch: '2026-12-18T00:00:00.000Z' })
    ]);
    const pull = await desk.create(author, 'tasks/dup');
    expect((await desk.candidate(author, pull.pullId)).findings).toEqual([
      priceFinding('p1', 'featured', 'unique'),
      priceFinding('p2', 'featured', 'unique'),
      priceFinding('p3', 'launch', 'unique'),
      priceFinding('p4', 'launch', 'unique')
    ]);
  });

  it('主干上已有 true 与零点的日期：PR 写 1 与只有日期的写法，经存储的查找判为重复', async () => {
    const desk = await deployedDesk(priceSchemaWith(1, typedFields));
    await desk.land(author, 'seed', [
      priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1, featured: true }),
      priceUnit('insert', 'p3', { id: 'p3', sku: 'C', amount: 1, launch: '2026-12-18T00:00:00Z' })
    ]);
    await desk.task(author, 'dup', [
      priceUnit('insert', 'p2', { id: 'p2', sku: 'B', amount: 1, featured: 1 }),
      priceUnit('insert', 'p4', { id: 'p4', sku: 'D', amount: 1, launch: '2026-12-18' })
    ]);
    const pull = await desk.create(author, 'tasks/dup');
    expect((await desk.candidate(author, pull.pullId)).findings).toEqual([
      priceFinding('p2', 'featured', 'unique'),
      priceFinding('p4', 'launch', 'unique')
    ]);
  });

  it('同样的值已在主干上（不带规则时合进来的）：登记声明唯一的新版本时两条都列出', async () => {
    const desk = await deployedDesk(priceSchemaWith(1, plainFields));
    await desk.land(author, 'seed', [
      priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1, featured: true }),
      priceUnit('insert', 'p2', { id: 'p2', sku: 'B', amount: 1, featured: 1 }),
      priceUnit('insert', 'p3', { id: 'p3', sku: 'C', amount: 1, launch: '2026-12-18T08:00:00+08:00' }),
      priceUnit('insert', 'p4', { id: 'p4', sku: 'D', amount: 1, launch: '2026-12-18T00:00:00.000Z' })
    ]);
    const error = await rejection(deploy(desk.database, 'deploy:r2', priceSchemaWith(2, typedFields)));
    expect(error.details['violations']).toEqual([
      priceFinding('p1', 'featured', 'unique'),
      priceFinding('p2', 'featured', 'unique'),
      priceFinding('p3', 'launch', 'unique'),
      priceFinding('p4', 'launch', 'unique')
    ]);
  });
});
