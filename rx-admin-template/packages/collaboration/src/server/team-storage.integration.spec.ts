import { TeamCommitError } from '@aiao/rx-plugin-team/server';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Identity } from '../model.js';
import { stagesFor } from '../protection.js';
import { rolePresets } from '../roles.js';
import { parseSchemaManifest } from '../schema.js';
import { assetSchema } from '../schema.testing.js';
import { clientTeamFunctions, retiredAdminTables, verifyInstallSet } from './install-check.js';
import { pgPlatformReads } from './pg-platform-reads.testing.js';
import { adminTrunk, bootstrapDeployId, CollaborationRepository } from './repository.js';
import { servicePasswordStatement, serviceRole } from './service-role.js';
import { joinTeam } from './team-members.testing.js';
import { teamSchemaOf } from './team-schema.js';
import { TeamBench, type BenchUnit } from './team-storage.testing.js';
import { registerUsers, startTestDatabase, type TestDatabase } from './test-database.testing.js';

/**
 * ADMIN-US-290 阶段 C 的 S3（构建计划 §3、§4.6、§9、C15、C23）：存储切到 `rx_team` 之后的 SQL 层，在一次性库上核对
 * - 初始化（§4.6，从 S4 的 T18 提前：没有它连一个新存储上的工作台都建不出）：一个事务里写平台的团队、成员规则、主干的根、共享引用与
 *   工作台，再写 Admin 的工作区行、数据模式描述、版本行与初始化审计；同样的参数重跑什么都不改；搬走的表一张都不在；
 * - 附表与只读投影（T14）：平台的引擎函数以协作专用角色执行，Admin 的常设扩展经 PostgreSQL Admin 存储写附表（不经现行的命令入口、
 *   不写裸 SQL），投影与读取函数读出原来的形状；
 * - 目录触发器挂在 `rx_team.records` 上（T15）：在合并的事务里发布；标识不规范以 ZA282 拒绝；跨工作台的标识冲突撞上
 *   `admin_private.catalog_item_ids` 的 23505（模式是 admin_private，平台不当成自己的可重试冲突）；
 * - 平台的两个客户端读取路径（C23）与读取路径核对的扩展；
 * - 删工作区时一并删这个分区的平台存储。
 */
let db: TestDatabase;
let service: pg.Pool;

const person = (name: string, verified = true): Identity => ({
  id: randomUUID(),
  email: `${name}@example.test`,
  verified
});
const admin = person('storage-admin');
const editor = person('storage-editor');
const reviewer = person('storage-reviewer');
const merger = person('storage-merger');
const viewer = person('storage-viewer');
const noRead = person('storage-no-read');
const unverified = person('storage-unverified');
const outsider = person('storage-outsider');
const people = [admin, editor, reviewer, merger, viewer, noRead, unverified, outsider];

/** 产品清单里资产与商品两个命名空间（编号 1）：商品的目录触发器要有 CatalogItem。 */
const product = JSON.parse(
  readFileSync(new URL('../../../../schema/collaboration-schema.json', import.meta.url), 'utf8')
) as { entities: { namespace: string }[] };
const catalogSchema = parseSchemaManifest({
  schemaVersion: 1,
  entities: product.entities.filter(entity => entity.namespace === 'assets' || entity.namespace === 'catalog')
});

/** 部署的工作台按团队标识排第一（目录只发布它的商品），另一个工作台在别的团队里。 */
const own = { teamId: `aaaa-${randomUUID()}`, appId: 'assets' };
const other = { teamId: `zzzz-${randomUUID()}`, appId: 'assets' };
const ownBootstrap = { ...own, name: '存储', bootstrapKey: randomUUID(), admin, schema: catalogSchema };

const category = (entityId: string, name: string): BenchUnit => ({
  unitId: randomUUID(),
  transactionId: null,
  namespace: 'assets',
  entity: 'AssetCategory',
  entityId,
  operation: 'insert',
  patch: { name },
  inversePatch: null,
  origin: 'local'
});
const catalogItem = (entityId: string, name: string, visibility: 'public' | 'internal' = 'public'): BenchUnit => ({
  unitId: randomUUID(),
  transactionId: null,
  namespace: 'catalog',
  entity: 'CatalogItem',
  entityId,
  operation: 'insert',
  patch: { name, category: '耗材', price: 12.5, cost: 3, visibility },
  inversePatch: null,
  origin: 'local'
});

/** 以某人的身份读平台的入口（命令入口的 GET 与进程内的平台客户端，同浏览器的读取层）。 */
const platformReads = (who: Identity) => pgPlatformReads(db.pool, who.id)();

/** 以登录账号（authenticated，JWT 的 sub 是这个人）在一个回滚的事务里读。 */
async function readAs<T extends pg.QueryResultRow>(who: Identity, sql: string, values: unknown[] = []): Promise<T[]> {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE authenticated');
    await client.query(
      "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
      [JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }), who.id]
    );
    return (await client.query<T>(sql, values)).rows;
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    client.release();
  }
}

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-team-storage', poolSize: 6 });
  await registerUsers(
    db,
    people.map(who => ({ ...who, verified: true }))
  );
  const password = randomUUID();
  await db.pool.query(await servicePasswordStatement(password));
  service = new pg.Pool({ ...db.connection, user: serviceRole, password, max: 3 });
  service.on('error', () => undefined);
  await new CollaborationRepository(db.pool).initialize(ownBootstrap);
  await joinTeam(db.pool, own.teamId, admin, editor, rolePresets.editor);
  await joinTeam(db.pool, own.teamId, admin, reviewer, rolePresets.reviewer);
  await joinTeam(db.pool, own.teamId, admin, merger, rolePresets.merger);
  await joinTeam(db.pool, own.teamId, admin, viewer, rolePresets.viewer);
  await joinTeam(db.pool, own.teamId, admin, noRead, rolePresets.editor);
  await joinTeam(db.pool, own.teamId, admin, unverified, rolePresets.viewer);
  // 没有 read 的成员行只能由迁移所有者直接改表得到；邮箱未验证的成员加入之后才改成未验证
  await db.pool.query("UPDATE rx_team.members SET permissions = ARRAY['edit'] WHERE team_id = $1 AND user_id = $2", [
    own.teamId,
    noRead.id
  ]);
  await registerUsers(db, [{ ...unverified, verified: false }]);
}, 180_000);
afterAll(async () => {
  await service?.end().catch(() => undefined);
  await db?.stop();
});

describe('初始化：平台的团队、主干与工作台，再写 Admin 的行（构建计划 §4.6）', () => {
  it('一个事务里写平台的团队与成员规则、主干的根与共享引用、工作台（部署身份、压缩合并、初始档的审批阶段），再写工作区行、数据模式描述、版本行与初始化审计', async () => {
    const deployId = bootstrapDeployId(own.teamId);
    const { rows: roots } = await db.pool.query(
      `SELECT commit_id, parent_ids, kind, author_id, uploaded_by,
         (SELECT count(*)::int FROM rx_team.commit_changes x WHERE x.team_id = c.team_id AND x.commit_id = c.commit_id) AS units
       FROM rx_team.commits c WHERE team_id = $1 AND app_id = $2`,
      [own.teamId, own.appId]
    );
    expect(roots).toEqual([
      {
        commit_id: expect.any(String),
        parent_ids: [],
        kind: 'baseline',
        author_id: null,
        uploaded_by: deployId,
        units: 0
      }
    ]);
    const root = roots[0].commit_id as string;
    const { rows: refs } = await db.pool.query(
      'SELECT ref, head, revision, updated_by FROM rx_team.refs WHERE team_id = $1 AND app_id = $2',
      [own.teamId, own.appId]
    );
    expect(refs).toEqual([{ ref: adminTrunk, head: root, revision: '1', updated_by: deployId }]);
    const { rows: benches } = await db.pool.query(
      `SELECT trunk, schema, schema_version, policy, policy_revision, updated_by FROM rx_team.workbenches
       WHERE team_id = $1 AND app_id = $2`,
      [own.teamId, own.appId]
    );
    expect(benches).toEqual([
      {
        trunk: adminTrunk,
        schema: teamSchemaOf(catalogSchema),
        schema_version: 1,
        policy: { stages: stagesFor('review'), keepApprovals: false, mergeMethod: 'squash' },
        policy_revision: 1,
        updated_by: deployId
      }
    ]);
    const { rows: history } = await db.pool.query(
      `SELECT (SELECT count(*)::int FROM rx_team.schema_versions s WHERE s.team_id = $1 AND s.app_id = $2) AS versions,
         (SELECT array_agg(kind ORDER BY seq) FROM rx_team.audit a WHERE a.team_id = $1 AND a.app_id = $2) AS audit`,
      [own.teamId, own.appId]
    );
    expect(history[0]).toEqual({ versions: 1, audit: ['schema'] });
    // 成员随后经平台的邀请命令加入（beforeAll），它们的审计排在初始化审计之后
    const { rows: adminRows } = await db.pool.query(
      `SELECT w.name, w.bootstrap_key, w.initial_admin_id, s.version, s.manifest,
         (SELECT a.action FROM public.admin_audit a WHERE a.team_id = w.team_id AND a.app_id = w.app_id
           ORDER BY a.seq LIMIT 1) AS first_action,
         v.audit_count = (SELECT count(*) FROM public.admin_audit a WHERE a.team_id = w.team_id AND a.app_id = w.app_id)
           AND v.revision = v.audit_count - 1 AS versions_counted
       FROM admin_private.workspaces w
       JOIN admin_private.schema_meta s ON s.team_id = w.team_id AND s.app_id = w.app_id
       JOIN public.admin_workspace_versions v ON v.team_id = w.team_id AND v.app_id = w.app_id
       WHERE w.team_id = $1 AND w.app_id = $2`,
      [own.teamId, own.appId]
    );
    expect(adminRows).toEqual([
      {
        name: ownBootstrap.name,
        bootstrap_key: ownBootstrap.bootstrapKey,
        initial_admin_id: admin.id,
        version: 1,
        manifest: JSON.parse(JSON.stringify(catalogSchema)),
        first_action: 'bootstrap',
        versions_counted: true
      }
    ]);
    // 工作区的投影只带主干头（阶段 E2 起不再读平台的工作台与提交表）：头与根都是这个根；工作台的数据模式版本、规则版本、审批阶段与保留批准
    // 在平台的工作台行上（客户端读命令入口的 GET workbench），根经平台的读取函数 rx_team_commit_root()
    const [workspace] = await readAs(admin, 'SELECT head FROM public.admin_workspaces WHERE team_id = $1', [
      own.teamId
    ]);
    expect(workspace).toEqual({ head: root });
    const [rootRead] = await readAs<{ root: { commitId: string; parentIds: string[] }[] }>(
      admin,
      'SELECT public.rx_team_commit_root($1, $2) AS root',
      [own.teamId, own.appId]
    );
    expect(rootRead.root).toEqual([expect.objectContaining({ commitId: root, parentIds: [], kind: 'baseline' })]);
    expect(
      (
        await db.pool.query(
          `SELECT schema_version, policy_revision, policy -> 'stages' AS stages, (policy ->> 'keepApprovals')::boolean AS keep
           FROM rx_team.workbenches WHERE team_id = $1 AND app_id = $2`,
          [own.teamId, own.appId]
        )
      ).rows
    ).toEqual([{ schema_version: 1, policy_revision: 1, stages: stagesFor('review'), keep: false }]);
    // 共享头读平台的引用视图（Admin 自己的 admin_shared 随阶段 E2 删掉）
    const [shared] = await readAs(
      admin,
      "SELECT head FROM public.rx_team_refs WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'",
      [own.teamId, own.appId]
    );
    expect(shared).toEqual({ head: root });
  });

  it('同样的参数重跑：平台与 Admin 的行都不变（团队修订号、审计与 schema 历史都不动）；参数不同以 idempotency 拒绝', async () => {
    const snapshot = async () =>
      (
        await db.pool.query(
          `SELECT (SELECT revision FROM rx_team.teams WHERE team_id = $1) AS team_revision,
             (SELECT count(*)::int FROM rx_team.audit WHERE team_id = $1) AS team_audit,
             (SELECT count(*)::int FROM rx_team.schema_versions WHERE team_id = $1) AS versions,
             (SELECT count(*)::int FROM rx_team.commits WHERE team_id = $1) AS commits,
             (SELECT count(*)::int FROM public.admin_audit WHERE team_id = $1) AS admin_audit,
             (SELECT revision FROM public.admin_workspace_versions WHERE team_id = $1) AS revision`,
          [own.teamId]
        )
      ).rows[0];
    const before = await snapshot();
    const repository = new CollaborationRepository(db.pool);
    await expect(repository.initialize(ownBootstrap)).resolves.toEqual(own);
    expect(await snapshot()).toEqual(before);
    await expect(repository.initialize({ ...ownBootstrap, name: '别的名字' })).rejects.toMatchObject({
      code: 'idempotency'
    });
    expect(await snapshot()).toEqual(before);
  });

  it('搬进 rx_team 的表一张都不在（成员表是同名的兼容视图，shared_records 随阶段 E2 删掉）；安装集核对通过（含 teamStorageOnly、外键、目录触发器与 pullMetaComplete）', async () => {
    const { rows } = await db.pool.query<{ name: string; kind: string }>(
      `SELECT l.t AS name, c.relkind::text AS kind FROM unnest($1::text[]) WITH ORDINALITY AS l(t, position)
       JOIN pg_class c ON c.oid = to_regclass(l.t) ORDER BY l.position`,
      [retiredAdminTables]
    );
    expect(rows).toEqual([{ name: 'admin_private.memberships', kind: 'v' }]);
    expect(await verifyInstallSet(db.pool)).toEqual([]);
  });
});

describe('平台的引擎经 Admin 的扩展写附表，读取只经平台的读取与 Admin 附表的投影（构建计划 §9，T14；阶段 E2）', () => {
  const branch = 'storage-flow';
  const pullId = `draft-${branch}`;
  let flow: { head: string; candidateId: string; source: string; target: string; merge: string };

  beforeAll(async () => {
    const bench = new TeamBench(service, own);
    const head = await bench.register(
      editor.id,
      branch,
      [category(randomUUID(), '耗材')],
      [catalogItem(randomUUID(), '笔记本')]
    );
    const { candidate } = await bench.submit(editor.id, branch, pullId);
    await bench.approve(reviewer.id, pullId, candidate.candidateId);
    const merged = await bench.merge(merger.id, pullId, candidate);
    flow = {
      head,
      candidateId: candidate.candidateId,
      source: candidate.source,
      target: candidate.target,
      merge: merged.mergeCommitId
    };
  }, 120_000);

  it('首次推送登记分支（所有者、起点、版本作者）、记下成员的分支用量；分支投影的头取自平台的引用，合并之后进「已归档」', async () => {
    const [task] = await readAs(
      viewer,
      `SELECT id, name, owner_id, base, head, past_owners, version_authors, deleted
       FROM public.admin_tasks WHERE team_id = $1 AND app_id = $2`,
      [own.teamId, own.appId]
    );
    expect(task).toEqual({
      id: branch,
      name: branch,
      owner_id: editor.id,
      base: flow.target,
      head: flow.head,
      past_owners: [editor.id],
      version_authors: [editor.id],
      deleted: false
    });
    // 「进已归档」不再是投影的列（阶段 E2）：名下有已合并的变更请求是平台 PR 的状态，客户端经命令入口的 GET pull-page 按来源引用取
    expect(
      (
        await db.pool.query('SELECT state FROM rx_team.pulls WHERE team_id = $1 AND source_ref = $2', [
          own.teamId,
          `tasks/${branch}`
        ])
      ).rows
    ).toEqual([{ state: 'merged' }]);
    const { rows } = await db.pool.query(
      'SELECT branch_versions, branch_bytes > 0 AS bytes FROM admin_private.member_usage WHERE team_id = $1 AND user_id = $2',
      [own.teamId, editor.id]
    );
    expect(rows).toEqual([{ branch_versions: '2', bytes: true }]);
  });

  it('变更请求：客户端选定的标识、平台的状态与修订号，Admin 附表的订阅者与当前预览（投影 admin_pull_meta）、Admin 的修订号（送审 0、合并加一）', async () => {
    const { pull } = await platformReads(viewer).pulls.read(own, pullId);
    expect(pull).toMatchObject({
      pullId,
      sourceRef: `tasks/${branch}`,
      authorId: editor.id,
      title: branch,
      state: 'merged',
      candidateId: flow.candidateId
    });
    const [meta] = await readAs(
      viewer,
      'SELECT id, candidate_id, subscribers FROM public.admin_pull_meta WHERE team_id = $1 AND app_id = $2',
      [own.teamId, own.appId]
    );
    expect(meta).toEqual({ id: pullId, candidate_id: flow.candidateId, subscribers: [editor.id] });
    const { rows } = await db.pool.query(
      'SELECT revision FROM admin_private.pull_meta WHERE team_id = $1 AND app_id = $2 AND pull_id = $3',
      [own.teamId, own.appId, pullId]
    );
    expect(rows).toEqual([{ revision: 1 }]);
    // 变更请求按来源分支读：平台命令入口的 GET pull-page 按来源引用筛
    const listed = await platformReads(viewer).pulls.listPage(own, { sourceRef: `tasks/${branch}` });
    expect(listed.items.map(item => [item.pull.pullId, item.pull.state])).toEqual([[pullId, 'merged']]);
  });

  it('预览与审核：平台的候选与审核接上 Admin 形状的附表（变更、检查、审核标识、来源头与修订号）', async () => {
    // Admin 附表的投影只交 Admin 形状的部分；候选在平台的列（基准、来源、目标、版本、批准归属、生成者与时间）读平台命令入口的 GET
    const [meta] = await readAs(
      viewer,
      `SELECT id, pr_id, resolutions, conflicts, checks, jsonb_array_length(changes) AS changes, overrides
       FROM public.admin_candidate_meta WHERE team_id = $1 AND app_id = $2`,
      [own.teamId, own.appId]
    );
    expect(meta).toEqual({
      id: flow.candidateId,
      pr_id: pullId,
      resolutions: [],
      conflicts: [],
      checks: [],
      changes: 2,
      overrides: []
    });
    const { candidate } = await platformReads(viewer).pulls.candidate(own, pullId, flow.candidateId, { limit: 1 });
    expect(candidate).toMatchObject({
      candidateId: flow.candidateId,
      pullId,
      base: flow.target,
      source: flow.source,
      target: flow.target,
      schemaVersion: 1,
      policyRevision: 1,
      createdBy: editor.id,
      approvalBase: flow.candidateId
    });
    expect(Date.parse(candidate.createdAt)).toBeGreaterThan(0);
    const { reviews } = await platformReads(viewer).pulls.read(own, pullId);
    expect(reviews).toHaveLength(1);
    expect(reviews[0]).toMatchObject({
      reviewerId: reviewer.id,
      candidateId: flow.candidateId,
      verdict: 'approve',
      reason: '',
      dismissedReviewerId: null
    });
    const [review] = await readAs(
      viewer,
      `SELECT pr_id, seq::int AS seq, source, stage_id, revision, id ~ '^[0-9a-f-]{36}$' AS uuid
       FROM public.admin_review_meta WHERE team_id = $1 AND app_id = $2`,
      [own.teamId, own.appId]
    );
    expect(review).toEqual({
      pr_id: pullId,
      seq: reviews[0].seq,
      source: flow.source,
      stage_id: '',
      revision: 1,
      uuid: true
    });
  });

  it('合并：主干写单父的压缩合并版本（带候选引用、说明是 Merge <标题>），共享头与共享记录跟着它，变更日志与主干用量记下这次合并', async () => {
    const [commits] = await readAs<{
      commits: { parentIds: string[]; kind: string; authorId: string; message: string; candidateId: string }[];
    }>(viewer, 'SELECT public.rx_team_commits($1, $2, $3) AS commits', [own.teamId, own.appId, [flow.merge]]);
    expect(commits.commits).toEqual([
      expect.objectContaining({
        parentIds: [flow.target],
        kind: 'normal',
        authorId: merger.id,
        message: `Merge ${branch}`,
        candidateId: flow.candidateId
      })
    ]);
    const [shared] = await readAs<{ records: { head: string; records: { entity: string }[] } }>(
      viewer,
      'SELECT public.rx_team_records($1, $2) AS records',
      [own.teamId, own.appId]
    );
    expect(shared.records.head).toBe(flow.merge);
    expect(shared.records.records.map(record => record.entity).sort()).toEqual(['AssetCategory', 'CatalogItem']);
    const [head] = await readAs(
      viewer,
      "SELECT head FROM public.rx_team_refs WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'",
      [own.teamId, own.appId]
    );
    expect(head).toEqual({ head: flow.merge });
    const { rows } = await db.pool.query(
      `SELECT (SELECT count(*)::int FROM public.admin_changes WHERE team_id = $1 AND merge_id = $2) AS changes,
         (SELECT mainline_versions FROM public.admin_workspace_versions WHERE team_id = $1) AS versions`,
      [own.teamId, flow.merge]
    );
    expect(rows[0]).toEqual({ changes: 2, versions: '1' });
    // 提交的谱系、历史与下发（平台的读取函数）：分支版本走到起点为止；主干的下发只有根与压缩合并版本
    const [lineage] = await readAs<{ lineage: { commitId: string; kind: string; candidateId: string | null }[] }>(
      viewer,
      'SELECT public.rx_team_commit_lineage($1, $2, $3) AS lineage',
      [own.teamId, own.appId, flow.head]
    );
    expect(lineage.lineage.at(-1)).toEqual(expect.objectContaining({ commitId: flow.target, kind: 'baseline' }));
    const [exchange] = await readAs<{ page: { head: string; remaining: number; commits: { commitId: string }[] } }>(
      viewer,
      'SELECT public.rx_team_commit_page($1, $2, $3, NULL, 100) AS page',
      [own.teamId, own.appId, adminTrunk]
    );
    expect(exchange.page.head).toBe(flow.merge);
    expect(exchange.page.commits.map(item => item.commitId)).toEqual([flow.target, flow.merge]);
    expect(exchange.page.remaining).toBe(2);
    const [overview] = await readAs<{ overview: Record<string, { ahead: number; behind: number }> }>(
      viewer,
      'SELECT public.admin_branch_overview($1, $2, $3) AS overview',
      [own.teamId, own.appId, [branch]]
    );
    expect(overview.overview[branch]).toEqual(expect.objectContaining({ ahead: 2, behind: 1 }));
  });

  it('审核中的第二条分支：审核收件箱（平台命令入口）、本人的分支窗口、版本历史与改动计数、分支的版本链与字段级变更都读平台的存储', async () => {
    const bench = new TeamBench(service, own);
    const second = 'storage-open';
    const head = await bench.register(editor.id, second, [category(randomUUID(), '工具')]);
    const { candidate } = await bench.submit(editor.id, second, `draft-${second}`);
    const inbox = async (who: Identity) => (await platformReads(who).pulls.inbox(own)).map(item => item.pull.pullId);
    expect(await inbox(reviewer)).toEqual([`draft-${second}`]);
    expect(await inbox(editor)).toEqual([]);
    const [tasks] = await readAs<{ page: { id: string; head: string }[] }>(
      editor,
      'SELECT public.admin_task_page($1, $2, $3, NULL, 50) AS page',
      [own.teamId, own.appId, editor.id]
    );
    expect(tasks.page.map(task => [task.id, task.head])).toEqual([
      [second, head],
      [branch, flow.head]
    ]);
    const [history] = await readAs<{ history: { commits: { commitId: string; candidateId: string | null }[] } }>(
      viewer,
      'SELECT public.rx_team_commit_history($1, $2, $3, NULL, 100) AS history',
      [own.teamId, own.appId, flow.merge]
    );
    expect(history.history.commits.map(item => [item.commitId, item.candidateId])).toEqual([
      [flow.merge, flow.candidateId],
      [flow.target, null]
    ]);
    const [counts] = await readAs<{ counts: Record<string, number> }>(
      viewer,
      'SELECT public.rx_team_commit_change_counts($1, $2, $3) AS counts',
      [own.teamId, own.appId, [flow.merge, head, flow.target]]
    );
    expect(counts.counts).toEqual({ [flow.merge]: 2, [head]: 1 });
    const [path] = await readAs<{ path: { commits: { commitId: string; parentIds: string[] }[] } }>(
      viewer,
      'SELECT public.rx_team_commit_history($1, $2, $3, $4, 100) AS path',
      [own.teamId, own.appId, head, candidate.base]
    );
    expect(path.path.commits.map(item => [item.commitId, item.parentIds[0]])).toEqual([[head, candidate.base]]);
    const [changes] = await readAs<{ changes: { commitId: string; entity: string }[] }>(
      viewer,
      'SELECT public.rx_team_commit_changes($1, $2, $3) AS changes',
      [own.teamId, own.appId, [flow.merge]]
    );
    expect(changes.changes.map(change => change.entity).sort()).toEqual(['AssetCategory', 'CatalogItem']);
    // 分支的下发：从分支头走到起点（主干上的压缩合并版本）为止，起点之下的主干已随已知的主干版本代表
    const [exchange] = await readAs<{ page: { commits: { commitId: string }[]; remaining: number } }>(
      viewer,
      'SELECT public.rx_team_commit_page($1, $2, $3, $4, 100) AS page',
      [own.teamId, own.appId, `tasks/${second}`, flow.merge]
    );
    expect(exchange.page.commits.map(item => item.commitId)).toEqual([head]);
    expect(exchange.page.remaining).toBe(1);
    // 名下进行中的工作（成员离开时的遗留计数）读平台的 PR：已合并的分支不计，审核中的分支与变更请求各计一
    const { rows: owned } = await db.pool.query('SELECT branches, requests FROM admin_private.owned_work($1, $2, $3)', [
      own.teamId,
      own.appId,
      editor.id
    ]);
    expect(owned).toEqual([{ branches: '1', requests: '1' }]);
  });

  it('pullMetaComplete：平台的每个 PR 都有 Admin 的修订号行；安装集核对仍然通过', async () => {
    expect(await verifyInstallSet(db.pool)).toEqual([]);
  });

  it('候选附表的 pull_id 与平台候选的 pull_id 恒为同一个：改成同分区里另一条变更请求的标识被外键拒绝（23503），改成自己的标识照常通过', async () => {
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ pull_id: string }>(
        'SELECT pull_id FROM rx_team.pulls WHERE team_id = $1 AND app_id = $2 AND pull_id <> $3',
        [own.teamId, own.appId, pullId]
      );
      expect(rows.length).toBeGreaterThan(0);
      const update = (id: string) =>
        client.query(
          'UPDATE admin_private.candidate_meta SET pull_id = $4 WHERE team_id = $1 AND app_id = $2 AND candidate_id = $3',
          [own.teamId, own.appId, flow.candidateId, id]
        );
      await expect(update(pullId)).resolves.toMatchObject({ rowCount: 1 });
      await expect(update(rows[0].pull_id)).rejects.toMatchObject({ code: '23503' });
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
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

  it('商品标识不是规范的小写 UUID：合并以 ZA282 invalid-id 拒绝（扩展把它换成 Admin 的 invalid），主干与公开投影都不动', async () => {
    const bench = new TeamBench(service, own);
    await bench.register(editor.id, 'bad-id', [catalogItem('NOT-A-UUID', '坏标识')]);
    const { candidate } = await bench.submit(editor.id, 'bad-id', 'draft-bad-id');
    await bench.approve(reviewer.id, 'draft-bad-id', candidate.candidateId);
    const before = await bench.head(adminTrunk);
    const refused = await bench.merge(merger.id, 'draft-bad-id', candidate).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(TeamCommitError);
    expect(refused).toMatchObject({ code: 'invalid', details: { problem: 'ext:invalid', reason: 'invalid-id' } });
    expect(await bench.head(adminTrunk)).toBe(before);
  });

  it('跨工作台的商品标识冲突：先提交的认领赢，后到的一方撞上 admin_private.catalog_item_ids 的 23505（不是平台的可重试冲突）；对方提交之后触发器报 id-taken', async () => {
    const bench = new TeamBench(service, own);
    await new CollaborationRepository(db.pool).initialize({
      ...other,
      name: '另一个',
      bootstrapKey: randomUUID(),
      admin,
      schema: catalogSchema
    });
    const id = randomUUID();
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
      const clash = write(second, other).catch((error: unknown) => error);
      // 等后到的一方在认领的主键上排队（它看不到对方未提交的认领），再提交先到的一方
      for (let waiting = false; !waiting;) {
        const { rows } = await db.pool.query<{ waiting: boolean }>(
          "SELECT wait_event_type = 'Lock' AS waiting FROM pg_stat_activity WHERE pid = $1",
          [backend[0].pid]
        );
        waiting = rows[0]?.waiting === true;
      }
      await first.query('COMMIT');
      const error = (await clash) as Error & { code?: string; schema?: string; table?: string };
      expect({ code: error.code, schema: error.schema, table: error.table }).toEqual({
        code: '23505',
        schema: 'admin_private',
        table: 'catalog_item_ids'
      });
      await second.query('ROLLBACK');
      await second.query('BEGIN');
      const taken = (await write(second, other).catch((caught: unknown) => caught)) as Error & {
        code?: string;
        detail?: string;
      };
      expect({ code: taken.code, detail: taken.detail }).toEqual({ code: 'ZA282', detail: 'id-taken' });
      await second.query('ROLLBACK');
    } finally {
      await first.query('ROLLBACK').catch(() => undefined);
      await second.query('ROLLBACK').catch(() => undefined);
      first.release();
      second.release();
    }
    // 清掉这条直接写进去的主干记录：删掉主干上的商品释放它的标识
    await db.pool.query('DELETE FROM rx_team.records WHERE team_id = $1 AND entity_id = $2', [own.teamId, id]);
    const { rows } = await db.pool.query('SELECT 1 FROM admin_private.catalog_item_ids WHERE entity_id = $1', [id]);
    expect(rows).toEqual([]);
    expect(await bench.head(adminTrunk)).not.toBeNull();
  });
});

describe('平台的两个客户端读取路径（构建计划 C23）与读取路径核对', () => {
  const readPaths = (who: Identity) =>
    readAs<{ refs: number; page: unknown }>(
      who,
      `SELECT (SELECT count(*)::int FROM public.rx_team_refs WHERE team_id = $1) AS refs,
         public.rx_team_commit_page($1, $2, $3) AS page`,
      [own.teamId, own.appId, adminTrunk]
    );

  it('rx_team_refs 与 rx_team_commit_page()：邮箱未验证、不是成员、没有 read 的成员读不到（引用为空、分页为 NULL），可读成员读得到', async () => {
    for (const who of [unverified, outsider, noRead])
      expect(await readPaths(who), who.email).toEqual([{ refs: 0, page: null }]);
    const [member] = await readPaths(viewer);
    expect(member.refs).toBeGreaterThan(0);
    expect(member.page).toEqual(expect.objectContaining({ head: expect.any(String) }));
  });

  it('客户端能执行的团队函数仍恰好是允许名单（阶段 C 不新开任何客户端能调的平台函数）', async () => {
    const { rows } = await db.pool.query<{ signature: string }>(
      `SELECT p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS signature
       FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'rx\\_team\\_%'
         AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))
       ORDER BY 1`
    );
    expect(rows.map(row => row.signature)).toEqual([...clientTeamFunctions].sort());
  });

  it('Admin 建的、客户端读得到的视图读 rx_team 却不核对邮箱验证：核对报出；经 can_read() 的投影不算', async () => {
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`CREATE VIEW public.admin_scratch_refs WITH (security_barrier = true) AS
        SELECT r.team_id, r.head FROM rx_team.refs r`);
      await client.query('GRANT SELECT ON public.admin_scratch_refs TO authenticated');
      const { rows } = await client.query<{ path: string }>('SELECT admin_private.unverified_read_paths() AS path');
      expect(rows.map(row => row.path)).toEqual(['view public.admin_scratch_refs']);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
});

describe('删工作区：一并删这个分区的平台存储（team_cleanup）', () => {
  it('先删工作区自己的 Admin 行，再删工作区行：这个分区的提交、引用、PR、候选、审核、主干内容与工作台都删掉，团队最后一个工作区删掉时团队也删掉', async () => {
    const partition = { teamId: `cccc-${randomUUID()}`, appId: 'assets' };
    await new CollaborationRepository(db.pool).initialize({
      ...partition,
      name: '临时',
      bootstrapKey: randomUUID(),
      admin,
      schema: assetSchema
    });
    await joinTeam(db.pool, partition.teamId, admin, editor, rolePresets.editor);
    const bench = new TeamBench(service, partition);
    await bench.register(editor.id, 'gone', [category(randomUUID(), '临时')]);
    await bench.submit(editor.id, 'gone', 'draft-gone');
    const scope = [partition.teamId, partition.appId];
    await db.pool.query('DELETE FROM public.admin_audit WHERE team_id = $1 AND app_id = $2', scope);
    await db.pool.query('DELETE FROM public.admin_workspace_versions WHERE team_id = $1 AND app_id = $2', scope);
    await db.pool.query('DELETE FROM admin_private.member_usage WHERE team_id = $1 AND app_id = $2', scope);
    await db.pool.query('DELETE FROM admin_private.tasks WHERE team_id = $1 AND app_id = $2', scope);
    await db.pool.query('DELETE FROM admin_private.workspaces WHERE team_id = $1 AND app_id = $2', scope);
    const counts = await db.pool.query(
      `SELECT (SELECT count(*)::int FROM rx_team.commits WHERE team_id = $1) AS commits,
         (SELECT count(*)::int FROM rx_team.refs WHERE team_id = $1) AS refs,
         (SELECT count(*)::int FROM rx_team.pulls WHERE team_id = $1) AS pulls,
         (SELECT count(*)::int FROM rx_team.candidates WHERE team_id = $1) AS candidates,
         (SELECT count(*)::int FROM rx_team.workbenches WHERE team_id = $1) AS workbenches,
         (SELECT count(*)::int FROM admin_private.pull_meta WHERE team_id = $1) AS pull_meta,
         (SELECT count(*)::int FROM rx_team.members WHERE team_id = $1) AS members,
         (SELECT count(*)::int FROM rx_team.teams WHERE team_id = $1) AS teams`,
      [partition.teamId]
    );
    expect(counts.rows[0]).toEqual({
      commits: 0,
      refs: 0,
      pulls: 0,
      candidates: 0,
      workbenches: 0,
      pull_meta: 0,
      members: 0,
      teams: 0
    });
  });
});
