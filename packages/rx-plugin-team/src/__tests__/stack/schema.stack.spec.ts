/**
 * US-340 AC#1～#7 的真栈用例（AC#9）：一次性 Supabase 栈上装了本包的参考 SQL，命令入口以 Node 与 Edge Function 两种形态部署
 * （`scripts/stack.mjs`），两个入口跑同一组用例（`describe.each`），各用自己的分区。部署登记与预演经入口上只在一次性栈里挂的
 * `<前缀>/deploy/...`（`stack-schema.ts`）在入口自己的服务端连接池上调用，不带任何令牌；关掉成员会话登记的命令入口在
 * `<前缀>/deploy-only`。工作台、schema 历史、审计与团队修订号以迁移所有者在库里读到的为准。
 */
import { randomUUID } from 'node:crypto';
import type { TeamCommitPartition } from '../../commit-protocol.js';
import type { TeamCheckFinding, TeamSchemaManifest } from '../../pull-protocol.js';
import type { TeamChangeUnit } from '../../pull-records.js';
import { rootCommit, uploadBody } from '../commit-fixtures.js';
import { priceSchema, priceUnit, taskCommit } from '../pull-fixtures.js';
import { plainFields, priceSchemaWith, reordered, typedFields } from '../schema-fixtures.js';
import { accessToken, account, container, literal, member, runId, sql, team, url, type Account } from './stack-env.js';

const entries: [string, string][] = [
  ['Node', process.env['TEAM_STACK_COMMANDS_NODE'] ?? ''],
  ['Edge Function', process.env['TEAM_STACK_COMMANDS_EDGE'] ?? '']
];

interface Reply {
  readonly status: number;
  readonly body: Record<string, unknown>;
}

/** 发一个请求：`userId` 为 `null` 时不带令牌（部署登记的路由不验身份）。 */
async function send(target: string, userId: string | null, method: string, body?: unknown): Promise<Reply> {
  const headers = new Headers();
  if (userId !== null) headers.set('authorization', `Bearer ${accessToken(userId)}`);
  if (body !== undefined) headers.set('content-type', 'application/json');
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const response = await fetch(target, { method, headers, body: payload });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

const where = (partition: TeamCommitPartition) =>
  `team_id = ${literal(partition.teamId)} AND app_id = ${literal(partition.appId)}`;

/** 库里这个分区的工作台、schema 历史与审计（每行一段文本）与团队修订号：重跑无变化时逐字相同。 */
async function footprint(partition: TeamCommitPartition) {
  const workbench = await sql(
    `SELECT schema_version || '|' || updated_by || '|' || updated_at FROM rx_team.workbenches WHERE ${where(partition)}`
  );
  const versions = await sql(
    `SELECT string_agg(version || '|' || registered_by, ',' ORDER BY version) FROM rx_team.schema_versions
     WHERE ${where(partition)}`
  );
  const audit = await sql(
    `SELECT string_agg(kind || '|' || actor_id || '|' || details::text, ',' ORDER BY seq) FROM rx_team.audit
     WHERE ${where(partition)}`
  );
  const revision = await sql(`SELECT revision FROM rx_team.teams WHERE team_id = ${literal(partition.teamId)}`);
  return { workbench, versions, audit, revision };
}

/** 一条价格的检查发现。 */
const priceFinding = (entityId: string, field: string, problem: TeamCheckFinding['problem']): TeamCheckFinding => ({
  namespace: 'public',
  entity: 'Price',
  entityId,
  problem,
  field
});

const teamId = `d-${runId}`;
let admin: Account;
let author: Account;
let reviewer: Account;
let merger: Account;
let reader: Account;

beforeAll(async () => {
  [admin, author, reviewer, merger, reader] = await Promise.all(
    ['d-admin', 'd-author', 'd-reviewer', 'd-merger', 'd-reader'].map(name => account(name))
  );
  await team(teamId, admin);
  await member(teamId, author, ['read', 'edit']);
  await member(teamId, reviewer, ['read', 'review']);
  await member(teamId, merger, ['read', 'edit', 'review', 'merge']);
  await member(teamId, reader, ['read']);
});

describe.skipIf(!url || !container).each(entries)('US-340 schema 由部署登记（命令入口：%s）', (entry, base) => {
  const partitionOf = (name: string): TeamCommitPartition => ({
    teamId,
    appId: `schema-${entry.startsWith('Node') ? 'node' : 'edge'}-${name}`
  });

  /** 部署登记或预演：经入口上的部署路由，在入口的服务端连接上调平台的函数。 */
  const deploy = (partition: TeamCommitPartition, deployId: string, schema: TeamSchemaManifest, action = 'schema') =>
    send(`${base}/deploy/${action}`, null, 'POST', { ...partition, deployId, schema });

  /** 一个分区上的成员请求（`prefix` 为空是不装扩展的入口，`/deploy-only` 是关掉成员会话登记的入口）；命令自带新的操作 ID。 */
  function deskOf(partition: TeamCommitPartition, prefix = '') {
    const at = `${base}${prefix}/teams/${partition.teamId}/apps/${partition.appId}`;
    const op = () => `op-${partition.appId}-${randomUUID()}`;
    let head = 'root';
    const post = (userId: string, path: string, body: object) =>
      send(`${at}${path}`, userId, 'POST', { operationId: op(), ...body });
    const upload = (userId: string, ref: string, commits: Parameters<typeof uploadBody>[2]) =>
      send(`${at}/commits`, userId, 'POST', uploadBody(ref, null, commits, op()));
    /** 作者从主干头开一条任务分支、建 PR 并生成候选。 */
    async function raise(name: string, units: readonly TeamChangeUnit[]) {
      expect((await upload(author.id, `tasks/${name}`, [taskCommit(`${name}-1`, head, author.id, units)])).status).toBe(
        200
      );
      const pullId = String(
        (await post(author.id, '/pulls', { sourceRef: `tasks/${name}`, title: name })).body['pullId']
      );
      const candidate = (await post(author.id, `/pulls/${pullId}/candidates`, { expectedRevision: 1, resolutions: [] }))
        .body;
      return { pullId, candidate };
    }
    const merge = (pullId: string, candidate: Record<string, unknown>) =>
      post(merger.id, `/pulls/${pullId}/merge`, {
        candidateId: candidate['candidateId'],
        expectedSourceHead: candidate['source'],
        expectedTargetHead: candidate['target']
      });
    /** 一条任务分支从上传到合并：审核者批准、合并者合并，主干头随之前进。 */
    async function land(name: string, units: readonly TeamChangeUnit[]) {
      const { pullId, candidate } = await raise(name, units);
      expect(candidate['findings']).toEqual([]);
      const approved = await post(reviewer.id, `/pulls/${pullId}/reviews`, {
        verdict: 'approve',
        candidateId: candidate['candidateId'],
        expectedRevision: 0
      });
      expect(approved.status).toBe(200);
      const merged = await merge(pullId, candidate);
      expect(merged.status).toBe(200);
      head = String(merged.body['mergeCommitId']);
    }
    return { partition, post, upload, raise, merge, land };
  }

  /** 部署登记清单、作者建出主干（空的根）。 */
  async function deployed(name: string, schema: TeamSchemaManifest = priceSchema) {
    const desk = deskOf(partitionOf(name));
    expect((await deploy(desk.partition, 'deploy:r1', schema)).status).toBe(200);
    expect((await desk.upload(author.id, 'main', [rootCommit('root')])).status).toBe(200);
    return desk;
  }

  it('AC#1 空分区：部署入口以 deploy:r1 登记版本 1，不带任何会话；工作台、schema 历史与审计的操作者都是部署身份', async () => {
    const fresh = partitionOf('ac1');
    const registered = await deploy(fresh, 'deploy:r1', priceSchema);
    expect(registered).toMatchObject({
      status: 200,
      body: {
        changed: true,
        workbench: { trunk: 'main', schema: priceSchema, policyRevision: 1, protection: 'review' }
      }
    });
    const stored = await footprint(fresh);
    expect(stored.workbench.split('|').slice(0, 2)).toEqual(['1', 'deploy:r1']);
    expect(stored.versions).toBe('1|deploy:r1');
    expect(stored.audit).toBe('schema|deploy:r1|{"version": 1, "previous": null}');
    // 主干只有空的根时同样登记
    const rooted = deskOf(partitionOf('ac1-root'));
    expect((await rooted.upload(author.id, 'main', [rootCommit('root')])).status).toBe(200);
    expect((await deploy(rooted.partition, 'deploy:r1', priceSchema)).body['changed']).toBe(true);
  });

  it('AC#2 deploy:r2 重跑同一份版本 1：工作台、schema 历史、审计与团队修订号都不变；编号 1、内容不同的清单回 409 state', async () => {
    const desk = await deployed('ac2');
    const before = await footprint(desk.partition);
    const again = await deploy(desk.partition, 'deploy:r2', reordered(priceSchema) as TeamSchemaManifest);
    expect(again).toMatchObject({ status: 200, body: { changed: false, workbench: { schema: priceSchema } } });
    expect(await footprint(desk.partition)).toEqual(before);
    const differs = await deploy(desk.partition, 'deploy:r2', priceSchemaWith(1, plainFields));
    expect(differs).toMatchObject({
      status: 409,
      body: { error: 'state', details: { problem: 'schema_content_differs', version: 1 } }
    });
    expect(await footprint(desk.partition)).toEqual(before);
  });

  it('AC#3 主干有一条不满足版本 2 的记录：预演返回它与总数 1、什么都不写；登记回 400 schema_violations，工作台仍是版本 1', async () => {
    const desk = await deployed('ac3');
    await desk.land('seed', [
      priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1, currency: 'CNY' }),
      priceUnit('insert', 'p2', { id: 'p2', sku: 'B', amount: 2, currency: 'USD' })
    ]);
    const [price, category] = priceSchema.entities;
    const stricter: TeamSchemaManifest = {
      version: 2,
      entities: [
        {
          ...price,
          fields: price.fields.map(field => (field.name === 'currency' ? { name: 'currency', values: ['CNY'] } : field))
        },
        category
      ]
    };
    const before = await footprint(desk.partition);
    const violations = [priceFinding('p2', 'currency', 'value')];
    expect(await deploy(desk.partition, 'deploy:r2', stricter, 'preview')).toEqual({
      status: 200,
      body: { unchanged: false, total: 1, violations }
    });
    expect(await footprint(desk.partition)).toEqual(before);
    expect(await deploy(desk.partition, 'deploy:r2', stricter)).toEqual({
      status: 400,
      body: { error: 'invalid', details: { problem: 'schema_violations', total: 1, violations } }
    });
    expect(await footprint(desk.partition)).toEqual(before);
  });

  it('AC#4 命令入口打开 deployOnlySchema：管理员与只读成员发部署清单都回 403 forbidden，工作台与审计不变', async () => {
    const partition = partitionOf('ac4');
    const closed = deskOf(partition, '/deploy-only');
    for (const who of [admin, reader])
      expect(await closed.post(who.id, '/workbench/schema', { schema: priceSchema })).toMatchObject({
        status: 403,
        body: { error: 'forbidden', details: { problem: 'schema_deploy_only' } }
      });
    expect(await sql(`SELECT count(*) FROM rx_team.workbenches WHERE ${where(partition)}`)).toBe('0');
    expect((await deploy(partition, 'deploy:r1', priceSchema)).status).toBe(200);
    const before = await footprint(partition);
    expect((await closed.post(admin.id, '/workbench/schema', { schema: { ...priceSchema, version: 2 } })).status).toBe(
      403
    );
    expect(await footprint(partition)).toEqual(before);
  });

  it('AC#5 默认配置：manage 成员照旧经命令入口登记，版本号不递增照旧回 409 schema_version_not_newer', async () => {
    const desk = deskOf(partitionOf('ac5'));
    expect((await desk.post(admin.id, '/workbench/schema', { schema: priceSchema })).status).toBe(200);
    expect(await desk.post(admin.id, '/workbench/schema', { schema: priceSchema })).toMatchObject({
      status: 409,
      body: { error: 'state', details: { problem: 'schema_version_not_newer' } }
    });
  });

  it('AC#6 101、3.5、非邮箱与非日期：候选逐条给出发现，批准与合并被拒；同样的值登记带规则的新版本时也被列出', async () => {
    const typed = await deployed('ac6', priceSchemaWith(1, typedFields));
    const { pullId, candidate } = await typed.raise('bad', [
      priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1, stock: 101 }),
      priceUnit('insert', 'p2', { id: 'p2', sku: 'B', amount: 1, stock: 3.5 }),
      priceUnit('insert', 'p3', { id: 'p3', sku: 'C', amount: 1, contact: 'not-an-email' }),
      priceUnit('insert', 'p4', { id: 'p4', sku: 'D', amount: 1, listed: 'not-a-date' })
    ]);
    const violations = [
      priceFinding('p1', 'stock', 'range'),
      priceFinding('p2', 'stock', 'type'),
      priceFinding('p3', 'contact', 'format'),
      priceFinding('p4', 'listed', 'type')
    ];
    expect(candidate['findings']).toEqual(violations);
    const approval = await typed.post(reviewer.id, `/pulls/${pullId}/reviews`, {
      verdict: 'approve',
      candidateId: candidate['candidateId'],
      expectedRevision: 0
    });
    expect(approval).toMatchObject({ status: 409, body: { details: { problem: 'not_approvable' } } });
    const merged = await typed.merge(pullId, candidate);
    expect(merged.status).toBe(409);
    expect((merged.body['details'] as { reasons: string[] }).reasons).toContain('checks_failed');

    const plain = await deployed('ac6-plain', priceSchemaWith(1, plainFields));
    await plain.land('seed', [
      priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1, stock: 101 }),
      priceUnit('insert', 'p2', { id: 'p2', sku: 'B', amount: 1, stock: 3.5 }),
      priceUnit('insert', 'p3', { id: 'p3', sku: 'C', amount: 1, contact: 'not-an-email' }),
      priceUnit('insert', 'p4', { id: 'p4', sku: 'D', amount: 1, listed: 'not-a-date' })
    ]);
    const next = priceSchemaWith(2, typedFields);
    expect((await deploy(plain.partition, 'deploy:r2', next, 'preview')).body).toEqual({
      unchanged: false,
      total: 4,
      violations
    });
    expect((await deploy(plain.partition, 'deploy:r2', next)).body).toEqual({
      error: 'invalid',
      details: { problem: 'schema_violations', total: 4, violations }
    });
  });

  it('AC#7 唯一的布尔与日期按规范化之后比较：主干上的 true 与零点，PR 写 1 与 +08:00 的同一时刻都判为重复', async () => {
    const desk = await deployed('ac7', priceSchemaWith(1, typedFields));
    await desk.land('seed', [
      priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1, featured: true }),
      priceUnit('insert', 'p3', { id: 'p3', sku: 'C', amount: 1, launch: '2026-12-18T00:00:00Z' })
    ]);
    const { candidate } = await desk.raise('dup', [
      priceUnit('insert', 'p2', { id: 'p2', sku: 'B', amount: 1, featured: 1 }),
      priceUnit('insert', 'p4', { id: 'p4', sku: 'D', amount: 1, launch: '2026-12-18T08:00:00+08:00' })
    ]);
    expect(candidate['findings']).toEqual([
      priceFinding('p2', 'featured', 'unique'),
      priceFinding('p4', 'launch', 'unique')
    ]);

    const plain = await deployed('ac7-plain', priceSchemaWith(1, plainFields));
    await plain.land('seed', [
      priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1, featured: true }),
      priceUnit('insert', 'p2', { id: 'p2', sku: 'B', amount: 1, featured: 1 }),
      priceUnit('insert', 'p3', { id: 'p3', sku: 'C', amount: 1, launch: '2026-12-18T08:00:00+08:00' }),
      priceUnit('insert', 'p4', { id: 'p4', sku: 'D', amount: 1, launch: '2026-12-18T00:00:00.000Z' })
    ]);
    expect((await deploy(plain.partition, 'deploy:r2', priceSchemaWith(2, typedFields))).body).toMatchObject({
      error: 'invalid',
      details: {
        problem: 'schema_violations',
        total: 4,
        violations: [
          priceFinding('p1', 'featured', 'unique'),
          priceFinding('p2', 'featured', 'unique'),
          priceFinding('p3', 'launch', 'unique'),
          priceFinding('p4', 'launch', 'unique')
        ]
      }
    });
  });
});
