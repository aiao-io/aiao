import { pgTeamBoundDatabase, TeamCommitError } from '@aiao/rx-plugin-team/server';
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
import { noEffects } from './plan.js';
import { defaultQuota } from './quota.js';
import { adminTrunk, bootstrapDeployId, CollaborationRepository } from './repository.js';
import { servicePasswordStatement, serviceRole } from './service-role.js';
import { stateChanges } from './state-changes.js';
import { pgAdminAppStore, type AdminCommandStore, type TxScratch } from './team-app-store.js';
import { adminBroadcastsOf, teamTopic, type BroadcastRow } from './team-broadcast.testing.js';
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
 * - 阶段 E2 的 Admin 存储写法（X20、X27，T17）：`pull_meta` 的原子写法在并发下不丢订阅者、比较交换只有一方成功，通知、审计、讨论与版本行
 *   连同广播在一个事务里一起提交、一起回滚；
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
    // 工作区的投影读出平台的工作台：数据模式版本、规则版本、审批阶段、保留批准，主干头与根都是这个根
    const [workspace] = await readAs(
      admin,
      'SELECT schema_version, policy_version, policy_stages, policy_keep_approvals, head, root FROM public.admin_workspaces WHERE team_id = $1',
      [own.teamId]
    );
    expect(workspace).toEqual({
      schema_version: 1,
      policy_version: 1,
      policy_stages: stagesFor('review'),
      policy_keep_approvals: false,
      head: root,
      root
    });
    const [shared] = await readAs(
      admin,
      'SELECT head FROM public.rx_team_refs WHERE team_id = $1 AND app_id = $2 AND ref = $3',
      [own.teamId, own.appId, adminTrunk]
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

  it('搬进 rx_team 的表一张都不在（成员表与 shared_records 是同名的兼容视图）；安装集核对通过（含 teamStorageOnly、外键、目录触发器与 pullMetaComplete）', async () => {
    const { rows } = await db.pool.query<{ name: string; kind: string }>(
      `SELECT l.t AS name, c.relkind::text AS kind FROM unnest($1::text[]) WITH ORDINALITY AS l(t, position)
       JOIN pg_class c ON c.oid = to_regclass(l.t) ORDER BY l.position`,
      [retiredAdminTables]
    );
    // 主干记录的同名兼容视图随阶段 E2 删掉，只剩成员的那一个
    expect(rows).toEqual([{ name: 'admin_private.memberships', kind: 'v' }]);
    expect(await verifyInstallSet(db.pool)).toEqual([]);
  });
});

describe('平台的引擎经 Admin 的扩展写附表，只读投影读出原来的形状（构建计划 §9，T14）', () => {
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
      `SELECT id, name, owner_id, base, head, past_owners, version_authors, in_archive, deleted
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
      in_archive: true,
      deleted: false
    });
    const { rows } = await db.pool.query(
      'SELECT branch_versions, branch_bytes > 0 AS bytes FROM admin_private.member_usage WHERE team_id = $1 AND user_id = $2',
      [own.teamId, editor.id]
    );
    expect(rows).toEqual([{ branch_versions: '2', bytes: true }]);
  });

  it('变更请求：客户端选定的标识、Admin 的修订号（送审 0、合并加一）、当前预览与订阅者；状态按 Admin 的四种', async () => {
    const [pr] = await readAs(
      viewer,
      `SELECT id, task_id, author_id, title, description, target, status, revision, candidate_id, subscribers
       FROM public.admin_prs WHERE team_id = $1 AND app_id = $2`,
      [own.teamId, own.appId]
    );
    expect(pr).toEqual({
      id: pullId,
      task_id: branch,
      author_id: editor.id,
      title: branch,
      description: '',
      target: 'shared',
      status: 'merged',
      revision: 1,
      candidate_id: flow.candidateId,
      subscribers: [editor.id]
    });
    const [page] = await readAs<{ page: unknown }>(viewer, 'SELECT public.admin_pr_page($1, $2, NULL, 50) AS page', [
      own.teamId,
      own.appId
    ]);
    expect(page.page).toEqual([
      expect.objectContaining({
        id: pullId,
        task_id: branch,
        status: 'merged',
        revision: 1,
        candidate_id: flow.candidateId
      })
    ]);
  });

  it('预览与审核：平台的候选与审核接上 Admin 形状的附表（变更、检查、审核标识、来源头与修订号）', async () => {
    const [candidate] = await readAs(
      viewer,
      `SELECT id, pr_id, base, source, target, schema_version, policy_version, actor_id, resolutions, conflicts, checks,
         jsonb_array_length(changes) AS changes, overrides, approval_base_id, at > 0 AS at
       FROM public.admin_candidates WHERE team_id = $1 AND app_id = $2`,
      [own.teamId, own.appId]
    );
    expect(candidate).toEqual({
      id: flow.candidateId,
      pr_id: pullId,
      base: flow.target,
      source: flow.source,
      target: flow.target,
      schema_version: 1,
      policy_version: 1,
      actor_id: editor.id,
      resolutions: [],
      conflicts: [],
      checks: [],
      changes: 2,
      overrides: [],
      approval_base_id: null,
      at: true
    });
    const [review] = await readAs(
      viewer,
      `SELECT pr_id, reviewer_id, source, candidate_id, stage_id, decision, revision, reason, dismissed_reviewer_id,
         id ~ '^[0-9a-f-]{36}$' AS uuid
       FROM public.admin_reviews WHERE team_id = $1 AND app_id = $2`,
      [own.teamId, own.appId]
    );
    expect(review).toEqual({
      pr_id: pullId,
      reviewer_id: reviewer.id,
      source: flow.source,
      candidate_id: flow.candidateId,
      stage_id: '',
      decision: 'approve',
      revision: 1,
      reason: '',
      dismissed_reviewer_id: null,
      uuid: true
    });
  });

  it('合并：主干写单父的压缩合并版本（带候选引用、说明是 Merge <标题>），共享头与共享记录跟着它，变更日志与主干用量记下这次合并', async () => {
    const [commit] = await readAs(
      viewer,
      'SELECT parent_ids, kind, author_id, message, candidate_id FROM public.admin_commits WHERE team_id = $1 AND id = $2',
      [own.teamId, flow.merge]
    );
    expect(commit).toEqual({
      parent_ids: [flow.target],
      kind: 'normal',
      author_id: merger.id,
      message: `Merge ${branch}`,
      candidate_id: flow.candidateId
    });
    const [shared] = await readAs<{ records: { head: string; records: { entity: string }[] } }>(
      viewer,
      'SELECT public.admin_shared_records($1, $2) AS records',
      [own.teamId, own.appId]
    );
    expect(shared.records.head).toBe(flow.merge);
    expect(shared.records.records.map(record => record.entity).sort()).toEqual(['AssetCategory', 'CatalogItem']);
    const [head] = await readAs(viewer, 'SELECT head FROM public.rx_team_refs WHERE team_id = $1 AND ref = $2', [
      own.teamId,
      adminTrunk
    ]);
    expect(head).toEqual({ head: flow.merge });
    const { rows } = await db.pool.query(
      `SELECT (SELECT count(*)::int FROM public.admin_changes WHERE team_id = $1 AND merge_id = $2) AS changes,
         (SELECT mainline_versions FROM public.admin_workspace_versions WHERE team_id = $1) AS versions`,
      [own.teamId, flow.merge]
    );
    expect(rows[0]).toEqual({ changes: 2, versions: '1' });
    // 提交的血缘、历史与下载（平台的分页）：分支版本走到起点为止；主干的下载只有根与压缩合并版本
    const [lineage] = await readAs<{ lineage: { id: string; kind: string; candidate_id: string | null }[] }>(
      viewer,
      'SELECT public.admin_commit_lineage($1, $2, $3) AS lineage',
      [own.teamId, own.appId, flow.head]
    );
    expect(lineage.lineage.at(-1)).toEqual(expect.objectContaining({ id: flow.target, kind: 'baseline' }));
    const [exchange] = await readAs<{ page: { head: string; remaining: number; commits: { commitId: string }[] } }>(
      viewer,
      'SELECT public.rx_team_commit_page($1, $2, $3, $4, 100) AS page',
      [own.teamId, own.appId, adminTrunk, null]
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

  it('审核中的第二条分支：审核收件箱、本人的分支窗口、版本历史与改动计数、分支的版本链与字段级变更都读平台的存储', async () => {
    const bench = new TeamBench(service, own);
    const second = 'storage-open';
    const head = await bench.register(editor.id, second, [category(randomUUID(), '工具')]);
    const { candidate } = await bench.submit(editor.id, second, `draft-${second}`);
    const inbox = async (who: Identity) =>
      (
        await readAs<{ ids: string[] }>(who, 'SELECT public.admin_review_inbox($1, $2) AS ids', [own.teamId, own.appId])
      )[0].ids;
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
    const [history] = await readAs<{ history: { id: string; candidate_id: string | null }[] }>(
      viewer,
      'SELECT public.admin_commit_history($1, $2, $3, NULL, 100) AS history',
      [own.teamId, own.appId, flow.merge]
    );
    expect(history.history.map(item => [item.id, item.candidate_id])).toEqual([
      [flow.merge, flow.candidateId],
      [flow.target, null]
    ]);
    const [counts] = await readAs<{ counts: Record<string, number> }>(
      viewer,
      'SELECT public.admin_commit_change_counts($1, $2, $3) AS counts',
      [own.teamId, own.appId, [flow.merge, head, flow.target]]
    );
    expect(counts.counts).toEqual({ [flow.merge]: 2, [head]: 1 });
    const [path] = await readAs<{ path: { id: string; parent_id: string }[] }>(
      viewer,
      'SELECT public.admin_commit_path_page($1, $2, $3, $4, 100) AS path',
      [own.teamId, own.appId, head, candidate.base]
    );
    expect(path.path).toEqual([{ id: head, parent_id: candidate.base, kind: 'normal', candidate_id: null }]);
    const [changes] = await readAs<{ changes: { commit_id: string; entity: string }[] }>(
      viewer,
      'SELECT public.admin_commit_changes($1, $2, $3) AS changes',
      [own.teamId, own.appId, [flow.merge]]
    );
    expect(changes.changes.map(change => change.entity).sort()).toEqual(['AssetCategory', 'CatalogItem']);
    // 分支的下载（平台的分页）：从分支头走到已知的起点（主干上的压缩合并版本）为止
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

describe('钩子承担整条命令时用的 Admin 存储（构建计划 §3.3、X20、X27，T17）', () => {
  /** 上面登记的第二条分支上审核中的变更请求：修订号 0，订阅者只有作者。 */
  const pullId = 'draft-storage-open';

  const metaOf = async () =>
    (
      await db.pool.query(
        `SELECT revision, candidate_id, subscribers FROM admin_private.pull_meta
         WHERE team_id = $1 AND app_id = $2 AND pull_id = $3`,
        [own.teamId, own.appId, pullId]
      )
    ).rows[0] as { revision: number; candidate_id: string | null; subscribers: string[] };
  const versionOf = async () => {
    const { rows } = await db.pool.query<{ revision: string; audit_count: string }>(
      'SELECT revision, audit_count FROM public.admin_workspace_versions WHERE team_id = $1 AND app_id = $2',
      [own.teamId, own.appId]
    );
    return { revision: Number(rows[0].revision), auditCount: Number(rows[0].audit_count) };
  };
  const broadcasts = async () =>
    (
      await db.pool.query<BroadcastRow & { id: string }>(
        `SELECT id::text, event, payload FROM realtime.messages WHERE topic = $1 AND extension = 'broadcast'
         ORDER BY inserted_at, id`,
        [teamTopic(own.teamId)]
      )
    ).rows;

  /** 以协作专用角色开一个事务，成功即提交、失败即回滚。 */
  async function inTransaction<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await service.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } finally {
      // 提交之后回滚什么都不做；失败时撤销
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
  }

  /** 两个事务真正并发：第一个写了还没提交时第二个开始写、等在同一行上，再提交第一个；交回第二个的结果。 */
  async function overlapped<T>(
    first: (store: AdminCommandStore) => Promise<unknown>,
    second: (store: AdminCommandStore) => Promise<T>
  ): Promise<T> {
    const waiting = Promise.withResolvers<number>();
    const release = Promise.withResolvers<void>();
    const leading = inTransaction(async client => {
      await first(pgAdminAppStore(client));
      release.resolve();
      const pid = await waiting.promise;
      for (let blocked = false; !blocked;) {
        const { rows } = await db.pool.query<{ blocked: boolean }>(
          "SELECT wait_event_type = 'Lock' AS blocked FROM pg_stat_activity WHERE pid = $1",
          [pid]
        );
        blocked = rows[0]?.blocked === true;
      }
    });
    await Promise.race([release.promise, leading]);
    const trailing = inTransaction(async client => {
      const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      waiting.resolve(rows[0].pid);
      return second(pgAdminAppStore(client));
    });
    await leading;
    return trailing;
  }

  it('并发订阅：两个人同时订阅同一条变更请求，都留下；重复订阅不变', async () => {
    const before = await metaOf();
    await overlapped(
      store => store.addSubscriber(own, pullId, viewer.id),
      store => store.addSubscriber(own, pullId, merger.id)
    );
    await inTransaction(client => pgAdminAppStore(client).addSubscriber(own, pullId, viewer.id));
    expect(await metaOf()).toEqual({ ...before, subscribers: [editor.id, viewer.id, merger.id] });
  });

  it('订阅与推进修订号并发：订阅者不被写丢，修订号按最新的行加一；换预览与清掉预览各写一次', async () => {
    const before = await metaOf();
    await overlapped(
      store => store.addSubscriber(own, pullId, admin.id),
      store => store.bumpPullMeta(own, [pullId], {})
    );
    await overlapped(
      store => store.bumpPullMeta(own, [pullId], {}),
      store => store.bumpPullMeta(own, [pullId], { candidateId: null })
    );
    const subscribers = [...before.subscribers, admin.id];
    expect(await metaOf()).toEqual({ revision: before.revision + 3, candidate_id: null, subscribers });
    await inTransaction(client =>
      pgAdminAppStore(client).bumpPullMeta(own, [pullId], { candidateId: before.candidate_id })
    );
    expect(await metaOf()).toEqual({ ...before, revision: before.revision + 4, subscribers });
    await expect(
      inTransaction(client => pgAdminAppStore(client).bumpPullMeta(own, [pullId, 'gone'], {}))
    ).rejects.toThrow('has no pull_meta');
    expect((await metaOf()).revision).toBe(before.revision + 4);
  });

  it('修订号的比较交换：预期不对交回 false、什么都不写；两方按同一个修订号并发，只有先提交的成功', async () => {
    const before = await metaOf();
    const cas = (expected: number, candidateId?: string | null) => (store: AdminCommandStore) =>
      store.casPullRevision(own, pullId, expected, { candidateId });
    expect(await inTransaction(client => cas(before.revision + 1, null)(pgAdminAppStore(client)))).toBe(false);
    expect(await metaOf()).toEqual(before);
    expect(await overlapped(cas(before.revision), cas(before.revision, null))).toBe(false);
    expect(await metaOf()).toEqual({ ...before, revision: before.revision + 1 });
  });

  it('一个事务里：写回新讨论，再写通知与审计、重新打开讨论，最后版本行加一并广播；只读与可写的存储共用暂存；中途失败全部回滚', async () => {
    const threadId = randomUUID();
    const context = { actorId: editor.id, operationId: randomUUID(), quota: defaultQuota };
    const { candidate_id: candidateId } = await metaOf();
    // 引擎形状的加载器与写回：经同一个存储写下一条已解决的讨论
    await inTransaction(async client => {
      const store = pgAdminAppStore(client);
      const loader = store.loader(own);
      expect(await loader.workbench()).toBe(true);
      await loader.prs([pullId]);
      const next = structuredClone(loader.state);
      next.threads[threadId] = {
        id: threadId,
        prId: pullId,
        candidateId,
        recordId: null,
        field: null,
        required: true,
        resolved: true,
        resolvedCandidateId: candidateId,
        revision: 1,
        comments: [{ id: randomUUID(), authorId: editor.id, body: '为什么', deleted: false, revision: 0, at: 1 }]
      };
      next.revision += 1;
      await store.writer(own, context).save(stateChanges(loader.state, next), noEffects(), Date.now());
    });
    const before = { version: await versionOf(), sent: new Set((await broadcasts()).map(row => row.id)) };
    const noticeId = randomUUID();
    const auditId = randomUUID();
    const signal = { kinds: ['details', 'notices', 'audit'], prIds: [pullId], noticeUserIds: [reviewer.id] } as const;
    const write = async (client: pg.PoolClient) => {
      const scratch: TxScratch = { before: null, rules: null };
      return pgTeamBoundDatabase(client, sql => pgAdminAppStore(sql, scratch)).transaction(async (_store, app) => {
        const loader = app.read().loader(own);
        await loader.workbench();
        await loader.prThreads(pullId);
        app.read().scratch().before = loader.state;
        const store = app.write();
        expect(Object.keys(store.scratch().before?.threads ?? {})).toEqual([threadId]);
        await store.insertNotifications(own, [
          {
            id: noticeId,
            userId: reviewer.id,
            prId: pullId,
            threadId,
            candidateId,
            read: false,
            at: 5,
            kind: 'change-request',
            details: {}
          }
        ]);
        await store.insertAudit(own, [
          {
            event: {
              id: auditId,
              actorId: editor.id,
              action: 'review',
              operationId: context.operationId,
              at: 5,
              details: { prId: pullId }
            },
            prId: pullId,
            threadId: null
          }
        ]);
        await store.reopenThreads(own, [threadId]);
        return store.bumpVersion(own, {
          auditCount: 1,
          signal: { ...signal, kinds: [...signal.kinds], prIds: [...signal.prIds], noticeUserIds: [reviewer.id] }
        });
      });
    };
    const read = async () => {
      const state = await inTransaction(async client => {
        const loader = pgAdminAppStore(client).loader(own);
        await loader.workbench();
        await loader.prThreads(pullId);
        await loader.notification(noticeId, reviewer.id);
        return loader.state;
      });
      const { rows } = await db.pool.query('SELECT actor_id, action, pr_id FROM public.admin_audit WHERE id = $1', [
        auditId
      ]);
      const sent = (await broadcasts()).filter(row => !before.sent.has(row.id));
      return {
        thread: state.threads[threadId],
        notices: state.notifications.map(notice => [notice.id, notice.kind, notice.threadId]),
        audit: rows,
        version: await versionOf(),
        signals: adminBroadcastsOf(sent, own.appId)
      };
    };
    await expect(
      inTransaction(async client => {
        await write(client);
        throw new Error('later step failed');
      })
    ).rejects.toThrow('later step failed');
    expect(await read()).toMatchObject({
      thread: { resolved: true, revision: 1 },
      notices: [],
      audit: [],
      version: before.version,
      signals: []
    });
    const revision = before.version.revision + 1;
    expect(await inTransaction(write)).toBe(revision);
    expect(await read()).toMatchObject({
      thread: { resolved: false, revision: 2, resolvedCandidateId: candidateId, comments: [{ body: '为什么' }] },
      notices: [[noticeId, 'change-request', threadId]],
      audit: [{ actor_id: editor.id, action: 'review', pr_id: pullId }],
      version: { revision, auditCount: before.version.auditCount + 1 },
      signals: [{ event: 'changed', payload: { revision, ...signal } }]
    });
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
