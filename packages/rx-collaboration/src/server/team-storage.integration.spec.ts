import { pgTeamBoundDatabase, pgTeamStore, TeamCommitError, type TeamSqlExecutor } from '@aiao/rx-plugin-team/server';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import type { ChangeSet, CommitMeta, Identity, Notice } from '../model.js';
import { stagesFor } from '../protection.js';
import { rolePresets } from '../roles.js';
import { parseSchemaManifest } from '../schema.js';
import { assetSchema } from '../schema.testing.js';
import { teamCommandTypes } from '../team-commands/families.js';
import { clientTeamFunctions, retiredAdminTables, verifyInstallSet } from './install-check.js';
import { noEffects } from './plan.js';
import { defaultQuota } from './quota.js';
import { adminTrunk, bootstrapDeployId, CollaborationRepository } from './repository.js';
import { servicePasswordStatement, serviceRole } from './service-role.js';
import { withShop } from './shop-application.testing.js';
import { stateChanges, type AuditEntry } from './state-changes.js';
import { pgAdminAppStore, type AdminAppStore, type TxScratch } from './team-app-store.js';
import { adminBroadcastsOf, teamTopic, type BroadcastRow } from './team-broadcast.testing.js';
import { hostRefusalState } from './team-extension.js';
import { writeInSteps, type AccruedUsage, type FinishWrites, type FreshRows } from './team-finish-writes.js';
import { noUsage } from './team-finish.js';
import { commitMetaOf } from './team-hook-reads.js';
import { joinTeam } from './team-members.testing.js';
import {
  RaceBench,
  withPause,
  type AdminEntryCommand,
  type PausePoint,
  type PlatformEntryCommand
} from './team-race.testing.js';
import { teamSchemaOf } from './team-schema.js';
import { TeamBench, type BenchUnit } from './team-storage.testing.js';
import { registerUsers, startTestDatabase, type TestDatabase } from './test-database.testing.js';

/**
 * ADMIN-US-290 阶段 C 的 S3（构建计划 §3、§4.6、§9、C15、C23）：存储切到 `rx_team` 之后的 SQL 层，在一次性库上核对
 * - 初始化（§4.6，从 S4 的 T18 提前：没有它连一个新存储上的工作台都建不出）：一个事务里写平台的团队、成员规则、主干的根、共享引用与
 *   工作台，再写 Admin 的工作区行、数据模式描述、版本行与初始化审计；同样的参数重跑什么都不改；搬走的表一张都不在；
 * - 附表与只读投影（T14）：平台的引擎函数以协作专用角色执行，Admin 的常设扩展经 PostgreSQL Admin 存储写附表（不经现行的命令入口、
 *   不写裸 SQL），投影与读取函数读出原来的形状；
 * - 目录触发器挂在 `rx_team.records` 上（T15）：在合并的事务里发布；标识不规范与跨工作台的标识冲突都以 ZA001 拒绝，两个工作台同时认领
 *   时后到的一方等到先到的结束再判；
 * - 平台的两个客户端读取路径（C23）与读取路径核对的扩展；
 * - 阶段 E2 的 Admin 存储写法（X20、X27，T17）：`pull_meta` 的原子写法在并发下不丢订阅者、比较交换只有一方成功，通知、审计、讨论与版本行
 *   连同广播在一个事务里一起提交、一起回滚；
 * - 删工作区时一并删这个分区的平台存储；
 * - 阶段 E2 的常设扩展并发执行（构建计划 §3.6、§6.2，T23）：订阅、讨论、移交、接替、推送、送审与变更请求的命令两两并发，先到的停在事务
 *   中途、后到的真的等在它手里的锁上（查 `pg_locks`），结局按提交的先后，谁写下的都不被另一方盖掉；取锁的先后与「版本行最后」按每种命令
 *   真正发出的语句核对。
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
  readFileSync(new URL('../../tests/fixtures/collaboration-schema.json', import.meta.url), 'utf8')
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
  // 数据里有商品，商品标识与公开投影的几条用例要商城的触发器
  db = await startTestDatabase({ name: 'admin-team-storage', poolSize: 6, installOptions: withShop });
  await registerUsers(
    db,
    people.map(who => ({ ...who, verified: true }))
  );
  const password = randomUUID();
  await db.pool.query(await servicePasswordStatement(password));
  service = new pg.Pool({ ...db.connection, user: serviceRole, password, max: 6 });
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

  it('搬进 rx_team 的表一张都不在（只剩成员表是同名的兼容视图）；安装集核对通过（含 teamStorageOnly、外键、商城的触发器与 pullMetaComplete）', async () => {
    const { rows } = await db.pool.query<{ name: string; kind: string }>(
      `SELECT l.t AS name, c.relkind::text AS kind FROM unnest($1::text[]) WITH ORDINALITY AS l(t, position)
       JOIN pg_class c ON c.oid = to_regclass(l.t) ORDER BY l.position`,
      [retiredAdminTables]
    );
    // 主干记录的同名兼容视图随阶段 E2 删掉，只剩成员的那一个
    expect(rows).toEqual([{ name: 'admin_private.memberships', kind: 'v' }]);
    expect(await verifyInstallSet(db.pool, withShop)).toEqual([]);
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
    expect(await verifyInstallSet(db.pool, withShop)).toEqual([]);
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
    await new CollaborationRepository(db.pool).initialize({
      ...other,
      name: '另一个',
      bootstrapKey: randomUUID(),
      admin,
      schema: catalogSchema
    });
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
    first: (store: AdminAppStore) => Promise<unknown>,
    second: (store: AdminAppStore) => Promise<T>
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
    const cas = (expected: number, candidateId?: string | null) => (store: AdminAppStore) =>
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

  describe('收尾的写合成一条语句（判据 C24）', () => {
    const threadId = randomUUID();
    /** 一条命令收尾要写的：加两个订阅者（一个已经订阅）、重新打开一条讨论、两条通知、两条审计、编辑者的份额与工作台的用量。 */
    const finish = (patch: Partial<FinishWrites> = {}, accrued: Partial<AccruedUsage> = {}): FinishWrites => {
      const audit = (action: string): AuditEntry => ({
        event: {
          id: randomUUID(),
          actorId: editor.id,
          action,
          operationId: 'finish',
          at: 7,
          details: { prId: pullId }
        },
        prId: pullId,
        threadId: null
      });
      return {
        previews: [],
        reviews: [],
        subscribers: [{ pullId, userIds: [reviewer.id, editor.id, noRead.id] }],
        reopened: [threadId],
        notices: [noticeTo(reviewer, 'change-request'), noticeTo(editor, 'change-request')],
        audit: [audit('review'), audit('merge')],
        accrued: {
          versions: 1,
          storage: 100,
          members: { [editor.id]: { versions: 2, bytes: 30 } },
          cap: null,
          ...accrued
        },
        quota: { versions: null, storage: null },
        nearAt: { versions: 1e9, storage: 1e12 },
        nearLimit: usage => (usage.after.storage >= 0 ? [noticeTo(admin, 'quota-near-limit')] : []),
        signal: nearLimit => ({
          kinds: ['prs', 'notices', 'audit'],
          prIds: [pullId],
          noticeUserIds: [reviewer.id, ...nearLimit.map(notice => notice.userId)]
        }),
        ...patch
      };
    };
    const noticeTo = ({ id }: Identity, kind: 'change-request' | 'quota-near-limit') =>
      ({
        id: randomUUID(),
        userId: id,
        prId: kind === 'change-request' ? pullId : null,
        threadId: null,
        candidateId: null,
        read: false,
        at: 7,
        kind,
        details: {}
      }) as Notice;

    /** 这个工作台此刻收尾写得到的各行（标识是随机的，不列）。 */
    async function rowsOf(client: pg.PoolClient | pg.Pool) {
      const read = async (sql: string) =>
        (await client.query<Record<string, unknown>>(sql, [own.teamId, own.appId])).rows;
      const scope = 'team_id = $1 AND app_id = $2';
      return {
        meta: await read(
          `SELECT pull_id, revision, candidate_id, subscribers FROM admin_private.pull_meta WHERE ${scope} ORDER BY pull_id`
        ),
        threads: await read(`SELECT id, resolved, revision FROM admin_private.threads WHERE ${scope} ORDER BY id`),
        notices: await read(
          `SELECT user_id, pr_id, kind, at, details FROM admin_private.notifications WHERE ${scope} AND at = 7 ORDER BY seq`
        ),
        audit: await read(
          `SELECT actor_id, action, pr_id, details - 'id' AS details, created_at FROM public.admin_audit
           WHERE ${scope} AND details ->> 'operationId' = 'finish' ORDER BY seq`
        ),
        previews: await read(
          `SELECT resolutions, conflicts, checks, changes, overrides FROM admin_private.candidate_meta
           WHERE ${scope} ORDER BY seq`
        ),
        reviews: await read(
          `SELECT pull_id, seq, id, source, revision, stage_id FROM admin_private.review_meta WHERE ${scope} ORDER BY seq`
        ),
        shares: await read(
          `SELECT user_id, branch_versions, branch_bytes FROM admin_private.member_usage WHERE ${scope} ORDER BY user_id`
        ),
        version: await read(
          `SELECT revision, audit_count, mainline_versions, storage_bytes FROM public.admin_workspace_versions WHERE ${scope}`
        )
      };
    }
    type Written = Awaited<ReturnType<typeof rowsOf>>;
    /** 在一个最后回滚的事务里写（审计只有迁移所有者读得到，不用协作专用角色）：交回的结果、写下的各行与发了几条语句。 */
    async function tried(
      write: (store: AdminAppStore) => Promise<unknown>,
      earlier?: (client: pg.PoolClient) => Promise<unknown>
    ) {
      const client = await db.pool.connect();
      try {
        await client.query('BEGIN');
        await onPlatform(client);
        await earlier?.(client);
        const statements: string[] = [];
        const sql: TeamSqlExecutor = {
          query: (text, params) => {
            statements.push(text);
            return client.query(text, params as unknown[]);
          }
        };
        const outcome = await write(pgAdminAppStore(sql)).catch((error: unknown) => (error as Error).message);
        if (typeof outcome === 'string') return { outcome, rows: null, statements: statements.length };
        return { outcome, rows: await rowsOf(client), statements: statements.length };
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    }

    const freshCandidate = randomUUID();
    /** 平台上已有、附表还没写的一份预览与一条审核在附表里的行；JSON 列各有内容，审核一条带分支头、一条没有。 */
    const freshOnPlatform: FreshRows = {
      previews: [
        {
          candidateId: freshCandidate,
          meta: {
            resolutions: [],
            conflicts: [],
            checks: [{ kind: 'unique', recordId: '某条', field: 'name', message: '重复' }] as never,
            changes: [{ entity: 'AdminCategory', recordId: '某条', kind: 'insert' }] as never,
            overrides: []
          }
        }
      ],
      reviews: [
        { pullId, seq: 9001, meta: { id: randomUUID(), source: 'v-1', revision: 3, stageId: '' } },
        { pullId, seq: 9002, meta: { id: randomUUID(), source: null, revision: 4, stageId: 'first' } }
      ]
    };

    /** 平台那一步写下的行：{@link freshOnPlatform} 的附表引用它们。 */
    async function onPlatform(client: pg.PoolClient): Promise<void> {
      await client.query(
        `INSERT INTO rx_team.candidates
         SELECT (jsonb_populate_record(c, jsonb_build_object('candidate_id', $3::text))).*
         FROM rx_team.candidates c WHERE c.team_id = $1 AND c.app_id = $2 ORDER BY c.created_at LIMIT 1`,
        [own.teamId, own.appId, freshCandidate]
      );
      await client.query(
        `INSERT INTO rx_team.reviews (team_id, app_id, pull_id, seq, reviewer_id, verdict, candidate_id, generation, reason, created_at)
         OVERRIDING SYSTEM VALUE SELECT $1, $2, $3, n, $4, 'approve', $5, 1, '', now() FROM generate_series(9001, 9002) AS n`,
        [own.teamId, own.appId, pullId, reviewer.id, freshCandidate]
      );
    }

    beforeAll(async () => {
      await db.pool.query(
        `INSERT INTO admin_private.threads (team_id, app_id, id, pr_id, candidate_id, required, resolved, resolved_candidate_id, revision)
         SELECT team_id, app_id, $3, pull_id, candidate_id, true, true, candidate_id, 1
         FROM admin_private.pull_meta WHERE team_id = $1 AND app_id = $2 AND pull_id = $4`,
        [own.teamId, own.appId, threadId, pullId]
      );
    });

    it('写下的与一样一样写的相同，只发一条；越过「接近上限」的线时另写通知再广播', async () => {
      const before = await rowsOf(db.pool);
      const { mainline_versions, storage_bytes } = before.version[0] as Record<string, string>;
      const [versions, storage] = [Number(mainline_versions), Number(storage_bytes)];
      const far = { versions: 1e9, storage: 1e12 };
      const cases: readonly (readonly [name: string, writes: FinishWrites, statements: number])[] = [
        ['全都有', finish(), 1],
        ['另有新预览与新审核的附表', finish(freshOnPlatform), 1],
        ['只有版本行', finish({ subscribers: [], reopened: [], notices: [], audit: [] }, noUsage()), 1],
        ['写入者还没有份额', finish({}, { members: { [viewer.id]: { versions: 1, bytes: 5 } } }), 1],
        [
          '恰好到上限',
          finish({}, { cap: { ...far, storage: storage + 100, memberVersions: 1e6, memberBytes: 1e9 } }),
          1
        ],
        ['存储越线', finish({ nearAt: { ...far, storage: storage + 100 } }), 3],
        ['版本数越线', finish({ nearAt: { ...far, versions: versions + 0.5 } }), 3],
        ['早已越线', finish({ nearAt: { ...far, storage } }), 1]
      ];
      for (const [name, writes, statements] of cases) {
        // 一样一样写时由收尾按累加前后的用量判断要不要通知，这里换成与语句里同样的两条线
        const near: FinishWrites['nearLimit'] = usage => {
          const crossed = (['versions', 'storage'] as const).some(
            item => usage.before[item] < writes.nearAt[item] && usage.after[item] >= writes.nearAt[item]
          );
          return crossed ? writes.nearLimit(usage) : [];
        };
        const stepwise = await tried(store => writeInSteps(store, own, { ...writes, nearLimit: near }));
        const combined = await tried(store => store.writeFinish(own, writes));
        expect(stepwise.outcome, name).toBeNull();
        expect(combined, name).toEqual({ ...stepwise, statements });
      }
      expect(await rowsOf(db.pool)).toEqual(before);
    });

    it('守卫读过之后部署改了配额：越没越过「接近上限」的线按此刻的配额判定，与一样一样写的相同', async () => {
      const { version } = await rowsOf(db.pool);
      const storage = Number((version[0] as Record<string, string>)['storage_bytes']);
      const near: FinishWrites['nearLimit'] = ({ quota, before, after }) => {
        const line = (quota.storage ?? Infinity) * 0.8;
        return before.storage < line && after.storage >= line ? [noticeTo(admin, 'quota-near-limit')] : [];
      };
      for (const [name, quota, notices, statements] of [
        ['改小了，累加越过新的线', Math.round((storage + 50) / 0.8), 3, 3],
        ['改了，没有越过', storage * 100, 2, 2]
      ] as const) {
        const writes = finish({ nearLimit: near });
        const lowered = (client: pg.PoolClient) =>
          client.query('UPDATE admin_private.workspaces SET quota_storage = $3 WHERE team_id = $1 AND app_id = $2', [
            own.teamId,
            own.appId,
            quota
          ]);
        const stepwise = await tried(store => writeInSteps(store, own, writes), lowered);
        const combined = await tried(store => store.writeFinish(own, writes), lowered);
        expect(stepwise.rows?.notices, name).toHaveLength(notices);
        expect(combined, name).toEqual({ ...stepwise, statements });
      }
    });

    it('累加之后越过配额：交回越过的那一项，与一样一样写的相同', async () => {
      const { version, shares } = await rowsOf(db.pool);
      const { storage_bytes } = version[0] as Record<string, string>;
      const mine = shares.find(row => row['user_id'] === editor.id) as Record<string, string>;
      const cap = { versions: 1e9, storage: 1e12, memberVersions: 1e6, memberBytes: 1e9 };
      for (const [item, limits] of [
        ['storage', { storage: Number(storage_bytes) + 99 }],
        ['member-versions', { memberVersions: Number(mine['branch_versions']) + 1 }],
        ['member-bytes', { memberBytes: Number(mine['branch_bytes']) + 29 }]
      ] as const) {
        const writes = finish({}, { cap: { ...cap, ...limits } });
        const { outcome } = await tried(store => writeInSteps(store, own, writes));
        expect(outcome).toMatchObject({ item });
        expect((await tried(store => store.writeFinish(own, writes))).outcome).toEqual(outcome);
      }
    });

    it('要改的行不在：按内部错误失败，不当成越过配额', async () => {
      const gone = finish({ subscribers: [{ pullId: 'gone', userIds: [editor.id] }] });
      expect((await tried(store => store.writeFinish(own, gone))).outcome).toBe(
        'the finish wrote 0 of 1 rows: subscribed'
      );
      const lost = finish({ reopened: [threadId, 'gone'] });
      expect((await tried(store => store.writeFinish(own, lost))).outcome).toBe(
        'the finish wrote 1 of 2 rows: reopened'
      );
    });

    it('两条收尾并发：后到的等在先到的手里，订阅者、份额、存储与修订号都按先到的提交之后的行计算，各广播一次', async () => {
      const before = await rowsOf(db.pool);
      const sent = new Set((await broadcasts()).map(row => row.id));
      const alone = { reopened: [], notices: [], audit: [] };
      const shares = { subscribers: [], ...alone };
      // 先等在 pull_meta 上，再等在份额上，最后等在版本行上
      const pairs: readonly (readonly [FinishWrites, FinishWrites])[] = [
        [
          finish({ ...alone, subscribers: [{ pullId, userIds: [reviewer.id] }] }),
          finish({ ...alone, subscribers: [{ pullId, userIds: [reviewer.id, noRead.id] }] })
        ],
        [finish(shares), finish(shares)],
        [finish(shares, { members: {} }), finish(shares, { members: {} })]
      ];
      for (const [first, second] of pairs)
        expect(
          await overlapped(
            store => store.writeFinish(own, first),
            store => store.writeFinish(own, second)
          )
        ).toBeNull();
      const after = await rowsOf(db.pool);
      const metaRow = ({ meta }: Written) => meta.find(row => row['pull_id'] === pullId) as { subscribers: string[] };
      const known = metaRow(before).subscribers;
      const joined = [reviewer.id, noRead.id].filter(id => !known.includes(id));
      expect(metaRow(after)).toEqual({ ...metaRow(before), subscribers: [...known, ...joined] });
      const mine = ({ shares: rows }: Written) => {
        const row = rows.find(({ user_id }) => user_id === editor.id) as Record<string, string>;
        return [Number(row['branch_versions']), Number(row['branch_bytes'])];
      };
      expect(mine(after)).toEqual([mine(before)[0] + 8, mine(before)[1] + 120]);
      const counts = ({ version: [row] }: Written) => Object.values(row).map(Number);
      const [revision, audited, versions, storage] = counts(before);
      expect(counts(after)).toEqual([revision + 6, audited, versions + 6, storage + 600]);
      const revisions = (await broadcasts()).filter(row => !sent.has(row.id)).map(row => row.payload['revision']);
      expect(revisions.toSorted()).toEqual([1, 2, 3, 4, 5, 6].map(step => revision + step));
    });

    it('并发的收尾先提交、累加之后越过存储配额：后到的交回越过的那一项，什么都不写', async () => {
      const { version } = await rowsOf(db.pool);
      const { storage_bytes } = version[0] as Record<string, string>;
      const shared = { subscribers: [], reopened: [], notices: [], audit: [] };
      const cap = { versions: 1e9, storage: Number(storage_bytes) + 150, memberVersions: 1e6, memberBytes: 1e9 };
      const missed = await overlapped(
        store => store.writeFinish(own, finish(shared, { cap, members: {} })),
        store => store.writeFinish(own, finish(shared, { cap, members: {} }))
      );
      expect(missed).toEqual({ item: 'storage', used: Number(storage_bytes) + 100, quota: cap.storage });
      const after = await rowsOf(db.pool);
      expect((after.version[0] as Record<string, string>)['storage_bytes']).toBe(String(Number(storage_bytes) + 100));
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

  it('一条语句删掉同一个团队的几个工作区：每个分区的平台存储都删完了才删团队', async () => {
    const teamId = `cccc-${randomUUID()}`;
    for (const appId of ['assets', 'side-app'])
      await new CollaborationRepository(db.pool).initialize({
        teamId,
        appId,
        name: '临时',
        bootstrapKey: randomUUID(),
        admin,
        schema: assetSchema
      });
    for (const table of ['public.admin_audit', 'public.admin_workspace_versions', 'admin_private.workspaces'])
      await db.pool.query(`DELETE FROM ${table} WHERE team_id = $1`, [teamId]);
    const left = await db.pool.query(
      `SELECT (SELECT count(*)::int FROM rx_team.commits WHERE team_id = $1) AS commits,
         (SELECT count(*)::int FROM rx_team.workbenches WHERE team_id = $1) AS workbenches,
         (SELECT count(*)::int FROM rx_team.members WHERE team_id = $1) AS members,
         (SELECT count(*)::int FROM rx_team.teams WHERE team_id = $1) AS teams`,
      [teamId]
    );
    expect(left.rows[0]).toEqual({ commits: 0, workbenches: 0, members: 0, teams: 0 });
  });
});

describe('并发与锁顺序：平台的命令入口挂着常设扩展，在真正的 PostgreSQL 上（阶段 E2 构建计划 §3.6、§6.2，T23）', () => {
  /** 新工作台：编辑者、审核者、合并者与只读成员都在。每条用例各用自己的，别处的断言不受影响。 */
  async function raceBench(name: string): Promise<RaceBench> {
    const partition = { teamId: `race-${name}-${randomUUID()}`, appId: 'assets' };
    const bootstrap = { ...partition, name, bootstrapKey: randomUUID(), admin, schema: catalogSchema };
    await new CollaborationRepository(db.pool).initialize(bootstrap);
    await joinTeam(db.pool, partition.teamId, admin, editor, rolePresets.editor);
    await joinTeam(db.pool, partition.teamId, admin, reviewer, rolePresets.reviewer);
    await joinTeam(db.pool, partition.teamId, admin, merger, rolePresets.merger);
    await joinTeam(db.pool, partition.teamId, admin, viewer, rolePresets.viewer);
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
  /** 变更请求在 `pull_meta` 里的那一行。 */
  async function metaOf({ partition }: RaceBench, prId: string) {
    const { rows } = await db.pool.query<{ revision: number; candidate_id: string | null; subscribers: string[] }>(
      `SELECT revision, candidate_id, subscribers FROM admin_private.pull_meta
       WHERE team_id = $1 AND app_id = $2 AND pull_id = $3`,
      [partition.teamId, partition.appId, prId]
    );
    return rows[0];
  }
  /** 工作台此刻的修订号。 */
  async function revisionOf({ partition }: RaceBench): Promise<number> {
    const { rows } = await db.pool.query<{ revision: string }>(
      'SELECT revision FROM public.admin_workspace_versions WHERE team_id = $1 AND app_id = $2',
      [partition.teamId, partition.appId]
    );
    return Number(rows[0].revision);
  }

  const newCategory = (id = randomUUID()) => category(id, id);
  /** 接在 `parent` 之后、改一条记录的一个版本；单元的标识、事务与来源由 `taskCommit()` 补。 */
  const version = (parent: string, item: BenchUnit, author = editor) =>
    taskCommit({ id: randomUUID(), parent, authorId: author.id, message: '改动', changes: [item as ChangeSet] });

  /** 发一条命令的办法，缺省就是 {@link RaceBench.platform}。 */
  type Run = (caller: Identity, order: PlatformEntryCommand) => Promise<unknown>;

  /** 编辑者登记一条带一个版本的分支；交回它的头。 */
  async function registered(
    bench: RaceBench,
    taskId: string,
    item = newCategory(),
    run: Run = (caller, order) => bench.platform(caller, order)
  ): Promise<string> {
    const base = await headOf(bench, adminTrunk);
    const commit = version(base, item);
    const register = { name: taskId, base, originBase: null };
    await run(editor, { type: 'upload', taskId, expectedHead: base, commits: [commit], register });
    return commit.commitId;
  }
  /** 编辑者在已登记的分支上接着推送一个版本的命令（不发）。 */
  async function pushOf(bench: RaceBench, taskId: string) {
    const expectedHead = await headOf(bench, `tasks/${taskId}`);
    const commits = [version(expectedHead, newCategory())];
    return { type: 'upload', taskId, expectedHead, commits, register: null } as const;
  }
  /** 一条分支与它的草稿，标识同名。 */
  async function drafted(
    bench: RaceBench,
    id: string,
    run: Run = (caller, order) => bench.platform(caller, order)
  ): Promise<void> {
    await registered(bench, id, newCategory(), run);
    await run(editor, { type: 'pr', id, taskId: id, title: id, description: '', target: 'shared' });
  }
  /** 一条分支与它送审了的变更请求，标识同名；交回对当前预览的批准与合并两条命令（不发）。 */
  async function submitted(
    bench: RaceBench,
    id: string,
    item = newCategory(),
    run: Run = (caller, order) => bench.platform(caller, order)
  ) {
    const expectedSource = await registered(bench, id, item, run);
    await run(editor, { type: 'submit', id, taskId: id, title: id, description: '', expectedSource });
    const candidateId = String((await metaOf(bench, id)).candidate_id);
    const seen = { prId: id, candidateId, expectedSource } as const;
    return {
      approve: { type: 'review', ...seen, decision: 'approve', reason: '', expectedRevision: 0 },
      merge: { type: 'merge', ...seen, expectedTarget: await headOf(bench, adminTrunk) }
    } as const;
  }
  /** 同 {@link submitted}，审核者已经批准；交回合并的命令（不发）。 */
  async function approved(bench: RaceBench, id: string, item = newCategory()) {
    const { approve, merge } = await submitted(bench, id, item);
    await bench.platform(reviewer, approve);
    return merge;
  }

  /** 只读成员订阅变更请求 `pr`（不发）。 */
  const subscribing = (bench: RaceBench) => () =>
    bench.admin(viewer, { type: 'subscribe', prId: 'pr', subscribed: true });
  /** 所有者（编辑者）把分支 `pr` 移交给合并者，等他答复；交回接收的命令（不发）。 */
  async function offered(bench: RaceBench) {
    await bench.admin(editor, { type: 'transfer_task', taskId: 'pr', toId: merger.id, expectedRevision: 0 });
    return { type: 'answer_transfer', taskId: 'pr', accept: true, expectedRevision: 1 } as const;
  }

  /** 停在写审计的那一刻：这时除了版本行，命令要取的锁都在手里。 */
  const atAudit = ({ partition }: RaceBench, action: string): PausePoint => ({
    at: 'BEFORE INSERT ON public.admin_audit',
    when: `NEW.team_id = '${partition.teamId}' AND NEW.action = '${action}'`
  });
  /** 订阅不写审计：停在它写完 `pull_meta` 之后。 */
  const afterSubscribing = ({ partition }: RaceBench): PausePoint => ({
    at: 'AFTER UPDATE ON admin_private.pull_meta',
    when: `NEW.team_id = '${partition.teamId}' AND NEW.subscribers IS DISTINCT FROM OLD.subscribers`
  });

  /**
   * 两条命令真正并发：`first` 停在它的事务中途，`second` 真的等在它手里的锁上，再放行。
   *
   * @returns `second` 等的是什么，与两条命令各自的结局（还没断言的承诺）
   */
  async function raced(point: PausePoint, first: () => Promise<unknown>, second: () => Promise<unknown>) {
    return withPause(db.pool, point, async pause => {
      const leading = first();
      const holder = await pause.parked(leading);
      const trailing = second();
      const waitedFor = await pause.waiting(trailing, holder);
      await pause.release();
      await Promise.allSettled([leading, trailing]);
      return { waitedFor, leading, trailing };
    });
  }

  it('订阅与变更请求的命令并发：不论谁先，后到的都等在 pull_meta 那一行上，加的订阅者都在、取消的不会回来，修订号与预览只按那条命令变', async () => {
    const bench = await raceBench('subscribe');
    const { approve } = await submitted(bench, 'pr');
    const subscribe = (subscribed: boolean) => ({ type: 'subscribe', prId: 'pr', subscribed }) as const;
    const opened = await metaOf(bench, 'pr');
    expect(opened).toMatchObject({ revision: 0, subscribers: [editor.id] });

    // 批准先到：它把审核者加进订阅者，订阅等它提交，再加在后面
    const approval = await raced(
      atAudit(bench, 'review'),
      () => bench.platform(reviewer, approve),
      () => bench.admin(viewer, subscribe(true))
    );
    expect(approval.waitedFor).toBe('admin_private.pull_meta');
    await expect(approval.leading).resolves.toMatchObject({ revision: 1 });
    await expect(approval.trailing).resolves.toEqual({ subscribed: true });
    expect(await metaOf(bench, 'pr')).toEqual({ ...opened, subscribers: [editor.id, reviewer.id, viewer.id] });

    // 订阅先到，后到的批准把另一位审核者加在后面
    const seconded = await raced(
      afterSubscribing(bench),
      () => bench.admin(admin, subscribe(true)),
      () => bench.platform(merger, approve)
    );
    expect(seconded.waitedFor).toBe('admin_private.pull_meta');
    await expect(seconded.leading).resolves.toEqual({ subscribed: true });
    await expect(seconded.trailing).resolves.toMatchObject({ revision: 1 });
    const everyone = [editor.id, reviewer.id, viewer.id, admin.id, merger.id];
    expect(await metaOf(bench, 'pr')).toEqual({ ...opened, subscribers: everyone });

    // 取消订阅先到：审核中的推送等它提交，再加一、换上重算的预览，取消了的人不会回来
    const push = await pushOf(bench, 'pr');
    const pushing = await raced(
      afterSubscribing(bench),
      () => bench.admin(viewer, subscribe(false)),
      () => bench.platform(editor, push)
    );
    expect(pushing.waitedFor).toBe('admin_private.pull_meta');
    await expect(pushing.leading).resolves.toEqual({ subscribed: false });
    const { preview } = (await pushing.trailing) as { preview: { candidateId: string } };
    const remaining = everyone.filter(id => id !== viewer.id);
    expect(await metaOf(bench, 'pr')).toEqual({
      revision: 1,
      candidate_id: preview.candidateId,
      subscribers: remaining
    });

    // 订阅先到：带着预期修订号的改状态等它提交，修订号没被订阅改过，比较交换照样成功
    const drafting = await raced(
      afterSubscribing(bench),
      () => bench.admin(viewer, subscribe(true)),
      () => bench.platform(editor, { type: 'pr_state', prId: 'pr', status: 'draft', expectedRevision: 1 })
    );
    expect(drafting.waitedFor).toBe('admin_private.pull_meta');
    await expect(drafting.leading).resolves.toEqual({ subscribed: true });
    await expect(drafting.trailing).resolves.toMatchObject({ revision: 2 });
    expect(await metaOf(bench, 'pr')).toEqual({
      revision: 2,
      candidate_id: null,
      subscribers: [...remaining, viewer.id]
    });
  });

  it('推送与草稿的改状态并发：推送先到时改状态的比较交换落空，以 stale 拒绝、带此刻的修订号，只执行一次（没有死锁）；改状态先到时推送等它提交', async () => {
    const bench = await raceBench('draft');
    await drafted(bench, 'pr');
    const ready = { type: 'pr_state', prId: 'pr', status: 'review', expectedRevision: 0 } as const;
    const first = await pushOf(bench, 'pr');
    // 改状态的请求在推送开始之前就翻好：两边都以为自己看到的是最新的
    const request = await bench.prepare(editor, ready);
    const before = bench.attempts.length;
    const stale = await raced(
      atAudit(bench, 'upload'),
      () => bench.platform(editor, first),
      () => bench.send(editor, request)
    );
    expect(stale.waitedFor).toBe('admin_private.pull_meta');
    await expect(stale.leading).resolves.toMatchObject({ head: first.commits[0].commitId, preview: null });
    await expect(stale.trailing).rejects.toMatchObject({
      code: 'stale',
      message: '版本已变化，请刷新后重试',
      details: { current: 1 }
    });
    // 每条命令各借了一次连接：谁都没有因为死锁或冲突重来
    expect(bench.attempts.length - before).toBe(2);
    expect(await metaOf(bench, 'pr')).toMatchObject({ revision: 1, candidate_id: null });
    expect((await bench.view(editor, 'pr')).pull).toMatchObject({ draft: true });

    // 改状态先到：两边都成功，修订号各加一；推送等到了才看见它已在审核中，重来一次、当场重算预览；对推送之前那份预览的批准被拒，不会落在旧的内容上
    const second = await pushOf(bench, 'pr');
    const reviewing = await raced(
      atAudit(bench, 'pr_state'),
      () => bench.platform(editor, { ...ready, expectedRevision: 1 }),
      () => bench.platform(editor, second)
    );
    expect(reviewing.waitedFor).toBe('admin_private.pull_meta');
    const { candidateId } = (await reviewing.leading) as { candidateId: string };
    await expect(reviewing.trailing).resolves.toMatchObject({ head: second.commits[0].commitId });
    expect(await metaOf(bench, 'pr')).toMatchObject({ revision: 3 });
    const outdated = { prId: 'pr', candidateId, expectedSource: first.commits[0].commitId } as const;
    await expect(
      bench.platform(reviewer, {
        type: 'review',
        ...outdated,
        decision: 'approve',
        reason: '',
        expectedRevision: 0
      })
    ).rejects.toMatchObject({ code: 'stale' });
    const regenerate: PlatformEntryCommand = { type: 'candidate', prId: 'pr', expectedRevision: 3, resolutions: [] };
    const fresh = await bench.platform(editor, regenerate);
    expect(await metaOf(bench, 'pr')).toMatchObject({ revision: 4, candidate_id: fresh['candidateId'] });
    expect(await bench.view(editor, 'pr')).toMatchObject({
      current: true,
      candidate: { candidateId: fresh['candidateId'], source: second.commits[0].commitId }
    });
  });

  it('订阅先提交、关闭变更请求等在 pull_meta 上：等到之后看得到刚订阅的人，关闭的通知也发给他，结果里是加一之后的修订号', async () => {
    const bench = await raceBench('late-subscriber');
    await drafted(bench, 'pr');
    const close = { type: 'pr_state', prId: 'pr', status: 'closed', expectedRevision: 0 } as const;
    const race = await raced(afterSubscribing(bench), subscribing(bench), () => bench.platform(editor, close));
    expect(race.waitedFor).toBe('admin_private.pull_meta');
    await expect(race.leading).resolves.toEqual({ subscribed: true });
    await expect(race.trailing).resolves.toMatchObject({ prId: 'pr', revision: 1 });
    const { rows } = await db.pool.query<{ user_id: string }>(
      'SELECT user_id FROM admin_private.notifications WHERE team_id = $1 AND app_id = $2',
      [bench.partition.teamId, bench.partition.appId]
    );
    expect(rows.map(row => row.user_id)).toEqual([viewer.id]);
    expect(await metaOf(bench, 'pr')).toEqual({ revision: 1, candidate_id: null, subscribers: [editor.id, viewer.id] });
  });

  it('推送的守卫一条语句读好的已有版本与起点在主干上的位置，与平台逐条读的相同；起点在主干上时来源链不另读', async () => {
    const bench = await raceBench('pushed');
    const { partition } = bench;
    const root = await headOf(bench, adminTrunk);
    const earlier = await registered(bench, 'own');
    const merge = await approved(bench, 'pr');
    await bench.platform(merger, merge);
    const mainline = await headOf(bench, adminTrunk);
    const branch = await pushOf(bench, 'own');
    await bench.platform(editor, branch);
    const own = branch.commits[0].commitId;
    // 随变更请求压缩进主干的版本：在主干上，但不在第一父链上
    const squashed = merge.expectedSource;
    const commitIds = [own, squashed, 'nobody'];
    const [merged] = (
      await db.pool.query<{ entity_id: string }>(
        'SELECT entity_id FROM rx_team.records WHERE team_id = $1 AND app_id = $2',
        [partition.teamId, partition.appId]
      )
    ).rows;
    const entityIds = [merged.entity_id, 'nobody'];
    const [store, team] = [pgAdminAppStore(service), pgTeamStore(service)];
    const inOrder = (commits: readonly CommitMeta[] = []) => commits.toSorted((a, b) => a.id.localeCompare(b.id));
    const records = inOrder((await team.readCommitRecords(partition, commitIds)).map(commitMetaOf));
    expect(records).toHaveLength(2);
    for (const start of [root, mainline, squashed, earlier, own, 'nobody']) {
      const chain = await team.readTaskChain(partition, start, 0);
      const seq = chain.kind === 'mainline' && chain.base === start ? chain.seq : null;
      const found = await store.branchState(partition, 'own', { start, commitIds, entityIds });
      expect([start, found?.startSeq, inOrder(found?.stored)]).toEqual([start, seq, records]);
      // 起点就是主干头时另有这些记录此刻的内容；`own` 的起点是根，主干已经往前走了
      const content = await team.readRecords(partition, [
        { namespace: 'assets', entity: 'AssetCategory', entityId: merged.entity_id }
      ]);
      expect(content).toHaveLength(1);
      expect([start, found?.trunkRecords]).toEqual([start, start === mainline ? content : null]);
    }
    // 首次推送的起点在主干上：来源链、起点的位置与已有的版本都不另发语句；接着推送的起点是分支自己的版本，来源链读一次。
    // 两次的共同起点都是主干头：起点时的内容随守卫的那一条读好，之后的版本也不用读
    const chainReads = (statements: readonly string[]) =>
      statements.filter(sql => sql.includes('WITH RECURSIVE chain') || sql.includes('c.content_fingerprint,')).length;
    const before = bench.attempts.length;
    await registered(bench, 'first');
    await bench.platform(editor, await pushOf(bench, 'first'));
    const [registering, pushing] = bench.attempts.slice(before);
    expect([chainReads(registering), chainReads(pushing)]).toEqual([0, 1]);
    for (const statements of [registering, pushing])
      expect(statements.filter(sql => /mainline_seq > |JOIN unnest\(\$\d+::text\[\], \$/.test(sql))).toEqual([]);
    expect(registering.length).toBeLessThanOrEqual(21);
  });

  it('推送按起点时的内容核对：起点是主干头（随守卫读好）与主干已经往前走了（倒回去）时，放行与拒绝相同', async () => {
    const bench = await raceBench('content');
    const [kept, second] = [newCategory(), newCategory()];
    await bench.platform(merger, await approved(bench, 'pr', kept));
    const renamed = (from: string): BenchUnit => ({
      ...kept,
      unitId: randomUUID(),
      operation: 'update',
      patch: { name: '改名' },
      inversePatch: { name: from }
    });
    const base = await headOf(bench, adminTrunk);
    const push = (taskId: string, item: BenchUnit) => {
      const register = { name: taskId, base, originBase: null };
      const commits = [version(base, item)];
      return bench.platform(editor, { type: 'upload', taskId, expectedHead: base, commits, register });
    };
    const judged = async (round: string) => {
      const name = String(kept.patch?.['name']);
      await expect(push(`good-${round}`, renamed(name))).resolves.toMatchObject({ taskId: `good-${round}` });
      await expect(push(`stale-${round}`, renamed('别的名字'))).rejects.toMatchObject({ code: 'invalid' });
      await expect(push(`twice-${round}`, { ...kept, unitId: randomUUID() })).rejects.toMatchObject({
        code: 'invalid'
      });
      const elsewhere = { ...catalogItem(kept.entityId, '同标识'), unitId: randomUUID() };
      await expect(push(`other-${round}`, elsewhere)).rejects.toMatchObject({ code: 'invalid' });
    };
    await judged('head');
    await bench.platform(merger, await approved(bench, 'next', second));
    expect(await headOf(bench, adminTrunk)).not.toBe(base);
    const before = bench.attempts.length;
    await judged('behind');
    // 记录与要倒回去的合并一条语句读完，因此出自同一个快照
    const history = bench.attempts[before].filter(sql => /mainline_seq > |JOIN unnest\(\$\d+::text\[\], \$/.test(sql));
    expect(history).toHaveLength(1);
  });

  it('推送判过配额之后、收尾之前配额改小了并先提交：按重读的配额判，以 limit 被拒，什么都不留下', async () => {
    const bench = await raceBench('quota');
    await registered(bench, 'full');
    const push = await pushOf(bench, 'full');
    const before = [await headOf(bench, 'tasks/full'), await revisionOf(bench)];
    const point: PausePoint = {
      at: 'BEFORE INSERT ON rx_team.commits',
      when: `NEW.team_id = '${bench.partition.teamId}' AND NEW.commit_id = '${push.commits[0].commitId}'`
    };
    await withPause(db.pool, point, async pause => {
      const pushing = bench.platform(editor, push);
      await pause.parked(pushing);
      await db.pool.query('UPDATE admin_private.workspaces SET quota_versions = 1 WHERE team_id = $1 AND app_id = $2', [
        bench.partition.teamId,
        bench.partition.appId
      ]);
      await pause.release();
      await expect(pushing).rejects.toMatchObject({ code: 'limit', details: { item: 'member-versions', used: 1 } });
    });
    expect([await headOf(bench, 'tasks/full'), await revisionOf(bench)]).toEqual(before);
  });

  it('推送与合并并发：都等在变更请求那一行上；推送先到时合并以 stale 被拒，合并先到时推送以 state 被拒、分支头不动', async () => {
    const bench = await raceBench('push');
    const outdated = await approved(bench, 'first');
    const push = await pushOf(bench, 'first');
    const pushed = await raced(
      atAudit(bench, 'upload'),
      () => bench.platform(editor, push),
      () => bench.platform(merger, outdated)
    );
    expect(pushed.waitedFor).toBe('rx_team.pulls');
    await expect(pushed.leading).resolves.toMatchObject({ preview: { prId: 'first' } });
    await expect(pushed.trailing).rejects.toMatchObject({ code: 'stale' });
    expect(await headOf(bench, adminTrunk)).toBe(outdated.expectedTarget);

    const merge = await approved(bench, 'second');
    const late = await pushOf(bench, 'second');
    const merged = await raced(
      atAudit(bench, 'merge'),
      () => bench.platform(merger, merge),
      () => bench.platform(editor, late)
    );
    expect(merged.waitedFor).toBe('rx_team.pulls');
    const { head } = (await merged.leading) as { head: string };
    await expect(merged.trailing).rejects.toMatchObject({ code: 'state', details: { problem: 'source_merged' } });
    expect(await headOf(bench, adminTrunk)).toBe(head);
    expect(await headOf(bench, 'tasks/second')).toBe(merge.expectedSource);
  });

  it('发起必须处理的讨论（只走 Admin 的命令入口）与合并并发：都等在变更请求那一行上；讨论先到时合并被它拦住，合并先到时讨论被拒、什么都不留下', async () => {
    const bench = await raceBench('thread');
    const merge = await approved(bench, 'pr');
    const thread = (id: string): AdminEntryCommand => ({
      type: 'thread',
      id,
      prId: 'pr',
      candidateId: merge.candidateId,
      recordId: null,
      field: null,
      body: '先说清楚',
      required: true,
      mentions: []
    });
    const asked = await raced(
      atAudit(bench, 'thread'),
      () => bench.admin(reviewer, thread('before')),
      () => bench.platform(merger, merge)
    );
    expect(asked.waitedFor).toBe('rx_team.pulls');
    await expect(asked.leading).resolves.toEqual({ threadId: 'before' });
    await expect(asked.trailing).rejects.toMatchObject({
      code: 'blocked',
      message: '必须处理的讨论尚未解决',
      details: { problem: 'ext:thread', threads: [{ prId: 'pr', threadId: 'before' }] }
    });
    expect(await headOf(bench, adminTrunk)).toBe(merge.expectedTarget);

    const resolve = { type: 'resolve_thread', threadId: 'before', resolved: true, expectedRevision: 0 } as const;
    await bench.admin(reviewer, resolve);
    const merged = await raced(
      atAudit(bench, 'merge'),
      () => bench.platform(merger, merge),
      () => bench.admin(reviewer, thread('after'))
    );
    expect(merged.waitedFor).toBe('rx_team.pulls');
    await expect(merged.leading).resolves.toMatchObject({ prId: 'pr' });
    await expect(merged.trailing).rejects.toMatchObject({ code: 'state', message: '变更请求已关闭或合并' });
    const { rows } = await db.pool.query('SELECT id FROM admin_private.threads WHERE team_id = $1', [
      bench.partition.teamId
    ]);
    expect(rows).toEqual([{ id: 'before' }]);
  });

  it('接替登记（只走 Admin 的命令入口）与合并并发：都等在团队行上；接替先到时变更请求已改指接替分支，合并以 stale 被拒，合并先到时接替以 state 被拒', async () => {
    const bench = await raceBench('succeed');
    const [moved, kept] = [await approved(bench, 'moved'), await approved(bench, 'kept')];
    const succeed = ({ prId, expectedSource, expectedTarget }: typeof moved): AdminEntryCommand => ({
      type: 'succeed',
      id: `${prId}-next`,
      taskId: prId,
      expectedHead: expectedSource,
      base: expectedTarget,
      commits: []
    });
    const succeeded = await raced(
      atAudit(bench, 'succeed'),
      () => bench.admin(editor, succeed(moved)),
      () => bench.platform(merger, moved)
    );
    expect(succeeded.waitedFor).toBe('rx_team.teams');
    await expect(succeeded.leading).resolves.toMatchObject({ taskId: 'moved-next', prId: 'moved' });
    await expect(succeeded.trailing).rejects.toMatchObject({
      code: 'stale',
      message: '合并预览已过期，请重新预览、检查和审核'
    });
    expect((await bench.view(editor, 'moved')).pull).toMatchObject({ state: 'open', sourceRef: 'tasks/moved-next' });
    expect(await headOf(bench, adminTrunk)).toBe(moved.expectedTarget);

    const merged = await raced(
      atAudit(bench, 'merge'),
      () => bench.platform(merger, kept),
      () => bench.admin(editor, succeed(kept))
    );
    expect(merged.waitedFor).toBe('rx_team.teams');
    await expect(merged.leading).resolves.toMatchObject({ prId: 'kept' });
    await expect(merged.trailing).rejects.toMatchObject({ code: 'state', message: '此分支已合并，请新建分支' });
    expect((await bench.view(editor, 'kept')).pull).toMatchObject({ state: 'merged', sourceRef: 'tasks/kept' });
  });

  it('两个工作台同时合并同一个商品标识：后到的等在标识的唯一索引上，对方提交之后当场以 invalid、id-taken 被拒，不用重来，主干不动', async () => {
    const [leading, trailing] = [await raceBench('catalog-leading'), await raceBench('catalog-trailing')];
    const id = randomUUID();
    const claim = await approved(leading, 'pr', catalogItem(id, '先到的扳手'));
    const late = await approved(trailing, 'pr', catalogItem(id, '后到的扳手'));
    const request = await trailing.prepare(merger, late);
    const before = trailing.attempts.length;
    const race = await raced(
      atAudit(leading, 'merge'),
      () => leading.platform(merger, claim),
      () => trailing.send(merger, request)
    );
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

  it('版本行最后才锁：合并停在写审计时，团队行、变更请求与 pull_meta 都在它手里，版本行还没有人拿着，别的分支上的推送照样提交，修订号按提交的先后接着编', async () => {
    const bench = await raceBench('version');
    const merge = await approved(bench, 'pr');
    await registered(bench, 'other');
    const push = await pushOf(bench, 'other');
    /** 此刻能不能马上锁住工作台在这张表里的行。 */
    const free = async (table: string) => {
      const probe = db.pool.query(`SELECT 1 FROM ${table} WHERE team_id = $1 FOR UPDATE NOWAIT`, [
        bench.partition.teamId
      ]);
      const code = await probe.then(
        () => null,
        (error: { code?: string }) => error.code
      );
      if (code !== null) expect(code).toBe('55P03');
      return code === null;
    };
    const tables = ['rx_team.teams', 'rx_team.pulls', 'admin_private.pull_meta', 'public.admin_workspace_versions'];
    const before = await revisionOf(bench);
    await withPause(db.pool, atAudit(bench, 'merge'), async pause => {
      const merging = bench.platform(merger, merge);
      await pause.parked(merging);
      const found: Record<string, boolean> = {};
      for (const table of tables) found[table] = await free(table);
      expect(found).toEqual({
        'rx_team.teams': false,
        'rx_team.pulls': false,
        'admin_private.pull_meta': false,
        'public.admin_workspace_versions': true
      });
      await expect(bench.platform(editor, push)).resolves.toMatchObject({ taskId: 'other' });
      expect(await revisionOf(bench)).toBe(before + 1);
      await pause.release();
      await expect(merging).resolves.toMatchObject({ prId: 'pr' });
    });
    expect(await revisionOf(bench)).toBe(before + 2);
  });

  /** 会等别人的写的语句，按取锁的先后排（X28）；只新增自己的行的语句没有人等，不在其中。 */
  const locks: readonly (readonly [name: string, statement: RegExp])[] = [
    ['团队行', /rx_team\.pull_lock\(/],
    ['成员行', /rx_team\.(pull_members|commit_writer)\(/],
    ['变更请求', /FROM rx_team\.pulls [^;]*FOR NO KEY UPDATE/],
    ['引用', /pg_advisory_xact_lock(_shared)?\(/],
    ['pull_meta', /(UPDATE|INSERT INTO) admin_private\.pull_meta|FROM admin_private\.pull_meta [^;]*FOR UPDATE/],
    ['其余附表', /UPDATE admin_private\.(task_states|threads)|INSERT INTO admin_private\.member_usage/],
    ['版本行', /UPDATE public\.admin_workspace_versions/]
  ];
  const lastLock = /UPDATE public\.admin_workspace_versions/;
  /** 写过版本行的那些尝试（写命令），各自依次发出的语句。 */
  const commandsOf = ({ attempts }: RaceBench) =>
    attempts.filter(statements => statements.some(sql => lastLock.test(sql)));
  /**
   * 一条命令取锁的先后对得上 {@link locks}；交回取过的锁。同一把锁再取一次不等人，只看第一次。审核与合并在变更请求之后还锁别的成员的行：
   * 改成员的命令都先锁团队行，不会与它们互等。
   */
  function lockedInOrder(statements: readonly string[]): string[] {
    const taken = statements.flatMap(sql => locks.filter(([, statement]) => statement.test(sql)).map(([name]) => name));
    const order = locks.map(([name]) => name).filter(name => taken.includes(name));
    expect([...new Set(taken)]).toEqual(order);
    return order;
  }

  /** 走平台的命令各至少执行一次：草稿、送审、审核中的推送、重算预览、退回修改与撤销、自动合并的开关、批准、三种合并与主干保护。 */
  async function lifecycle(
    bench: RaceBench,
    run: Run = (caller, order) => bench.platform(caller, order)
  ): Promise<void> {
    const pr = { prId: 'a' } as const;
    const seen = async (prId: string) => ({
      prId,
      candidateId: String((await metaOf(bench, prId)).candidate_id),
      expectedSource: await headOf(bench, `tasks/${prId}`)
    });
    const target = async () => ({ expectedTarget: await headOf(bench, adminTrunk) });
    const review = { type: 'review', reason: '再看看' } as const;

    // 走一遍变更请求的生命周期：草稿、送审、审核中的推送、重新生成预览、退回修改与撤销、自动合并的开关、批准、合并
    await drafted(bench, 'a', run);
    await run(editor, await pushOf(bench, 'a'));
    await run(editor, { type: 'pr_state', ...pr, status: 'review', expectedRevision: 1 });
    await run(editor, await pushOf(bench, 'a'));
    await run(editor, { type: 'candidate', ...pr, expectedRevision: 3, resolutions: [] });
    await run(reviewer, {
      ...review,
      ...(await seen('a')),
      decision: 'request_changes',
      expectedRevision: 0
    });
    await run(admin, {
      type: 'dismiss',
      ...pr,
      reviewerId: reviewer.id,
      reason: '已处理',
      expectedRevision: 1
    });
    await run(merger, { type: 'auto_merge', ...pr, enabled: true, expectedRevision: 4 });
    await run(merger, { type: 'auto_merge', ...pr, enabled: false, expectedRevision: 5 });
    await run(reviewer, { ...review, ...(await seen('a')), decision: 'approve', expectedRevision: 2 });
    await run(merger, { type: 'merge', ...(await seen('a')), ...(await target()) });
    // 一步送审之后批准并合并；不设审批阶段之后一键合并
    await submitted(bench, 'b', newCategory(), run);
    await run(merger, {
      type: 'approve_merge',
      ...(await seen('b')),
      ...(await target()),
      reason: '',
      expectedRevision: 0
    });
    await run(admin, { type: 'policy', stages: stagesFor('none'), expectedVersion: 1 });
    const { expectedTarget: base } = await target();
    const commit = version(base, newCategory(), merger);
    await run(merger, {
      type: 'upload',
      taskId: 'c',
      expectedHead: base,
      commits: [commit],
      register: { name: 'c', base, originBase: null }
    });
    await run(merger, {
      type: 'merge_branch',
      taskId: 'c',
      title: 'c',
      description: '',
      expectedSource: commit.commitId
    });
  }

  it('每种走平台的命令取锁的先后都是团队行 → 成员行 → 变更请求 → 引用 → pull_meta → 其余附表 → 版本行；拿到版本行之后只剩平台的回执与广播', async () => {
    /** 拿到版本行之后还能发的：版本行自己、只读的上限、平台的广播与回执、提交。 */
    const afterVersion =
      /UPDATE public\.admin_workspace_versions|^SELECT [^;]*w\.quota_versions|rx_team\.(pull|commit)_(event|operations)|^RELEASE SAVEPOINT|^COMMIT$/;
    const bench = await raceBench('order');
    let merging: readonly string[] = [];
    await lifecycle(bench, async (caller, order) => {
      await bench.platform(caller, order);
      if (order.type === 'merge') merging = commandsOf(bench).at(-1)!;
    });

    // 每种命令都执行过。会话里不能登记数据模式；批准并合并的审计是一条审核、一条合并
    const { rows } = await db.pool.query<{ action: string }>(
      'SELECT DISTINCT action FROM public.admin_audit WHERE team_id = $1 AND action = ANY ($2::text[])',
      [bench.partition.teamId, [...teamCommandTypes]]
    );
    const audited = teamCommandTypes.filter(type => type !== 'schema' && type !== 'approve_merge');
    expect(rows.map(row => row.action).toSorted()).toEqual(audited.toSorted());
    const commands = commandsOf(bench);
    expect(commands.length).toBeGreaterThan(audited.length);
    const orders = commands.map(lockedInOrder);
    // 每一把锁都有命令取过：平台的哪条语句换了写法，上面认不出来，只会从先后里悄悄少掉一项
    const names = locks.map(([name]) => name);
    expect(names.filter(name => orders.some(order => order.includes(name)))).toEqual(names);
    expect(lockedInOrder(merging)).toEqual(['团队行', '成员行', '变更请求', '引用', 'pull_meta', '版本行']);
    for (const statements of commands) {
      const rest = statements.slice(statements.findIndex(sql => lastLock.test(sql)));
      expect(rest.filter(sql => !afterVersion.test(sql.trim()))).toEqual([]);
    }
  });

  /**
   * 每种走平台的命令一次尝试至多发几条语句（连同开始与提交，判据 C24）：耗时九成是与数据库的往返，条数就是预算。改了读写之后变多，要么并进
   * 已有的语句，要么说明为什么非多不可再改这里。同一种命令在这段生命周期里有几种走法，按最多的那一次写。
   */
  const statementLimits: Readonly<Record<string, number>> = {
    upload: 37,
    pr: 17,
    submit: 24,
    merge_branch: 50,
    pr_state: 22,
    candidate: 21,
    review: 17,
    dismiss: 18,
    merge: 35,
    approve_merge: 36,
    auto_merge: 16,
    policy: 14
  };

  it('每种走平台的命令一次尝试发出的语句不超过写明的条数，都没有重来', async () => {
    const bench = await raceBench('statements');
    const most: Record<string, number> = {};
    await lifecycle(bench, async (caller, order) => {
      const request = await bench.prepare(caller, order);
      const before = bench.attempts.length;
      await bench.send(caller, request);
      expect(bench.attempts.length - before, order.type).toBe(1);
      most[order.type] = Math.max(most[order.type] ?? 0, bench.attempts[before].length);
    });
    expect(Object.keys(most).toSorted()).toEqual(Object.keys(statementLimits).toSorted());
    expect(Object.entries(most).filter(([type, count]) => count > statementLimits[type])).toEqual([]);
  });

  /**
   * 只走 Admin 命令入口的普通命令同样算条数（连同开始与提交）：部署验收要求它们经 Edge Function 的服务端 p95 不超过 50 毫秒
   * （ADMIN-US-217 AC#6）。
   */
  const adminStatementLimits = { thread: 18, reply: 16, resolve_thread: 15, subscribe: 12, read_notice: 11 };

  it('只走 Admin 命令入口的普通命令也一条语句读好工作台：一次尝试发出的语句不超过写明的条数，都没有重来', async () => {
    const bench = await raceBench('admin-statements');
    const { merge } = await submitted(bench, 'pr');
    const counts: Record<string, number> = {};
    const send = async (caller: Identity, order: AdminEntryCommand) => {
      const before = bench.attempts.length;
      await bench.admin(caller, order);
      expect(bench.attempts.length - before, order.type).toBe(1);
      counts[order.type] = bench.attempts[before].length;
    };
    const anchor = { prId: 'pr', candidateId: merge.candidateId, recordId: null, field: null };
    await send(reviewer, { type: 'thread', id: 'asked', ...anchor, body: '说清楚', required: true, mentions: [] });
    await send(editor, { type: 'reply', threadId: 'asked', body: '好', mentions: [] });
    await send(reviewer, { type: 'resolve_thread', threadId: 'asked', resolved: true, expectedRevision: 1 });
    await send(viewer, { type: 'subscribe', prId: 'pr', subscribed: true });
    const { rows } = await db.pool.query<{ id: string }>(
      'SELECT id FROM admin_private.notifications WHERE team_id = $1 AND app_id = $2 AND user_id = $3 LIMIT 1',
      [bench.partition.teamId, bench.partition.appId, editor.id]
    );
    await send(editor, { type: 'read_notice', id: rows[0].id });
    const over = Object.entries(adminStatementLimits).filter(([type, limit]) => counts[type] > limit);
    expect(over.map(([type, limit]) => `${type}: ${counts[type]} > ${limit}`)).toEqual([]);
  });

  it('只走 Admin 命令入口的命令取锁的先后同走平台的命令：移交、接替与讨论也都先改 pull_meta，再写分支状态与讨论', async () => {
    const bench = await raceBench('admin-order');
    const { merge } = await submitted(bench, 'pr');
    await registered(bench, 'spare');
    await bench.platform(editor, await pushOf(bench, 'spare'));
    const opened = commandsOf(bench).length;
    const thread: AdminEntryCommand = {
      type: 'thread',
      id: 'asked',
      prId: 'pr',
      candidateId: merge.candidateId,
      recordId: null,
      field: null,
      body: '说清楚',
      required: true,
      mentions: []
    };
    await bench.admin(reviewer, thread);
    await bench.admin(viewer, { type: 'subscribe', prId: 'pr', subscribed: true });
    await bench.admin(viewer, { type: 'subscribe', prId: 'pr', subscribed: false });
    await bench.admin(editor, { type: 'reply', threadId: 'asked', body: '好', mentions: [] });
    await bench.admin(reviewer, { type: 'resolve_thread', threadId: 'asked', resolved: true, expectedRevision: 1 });
    await bench.admin(editor, { type: 'rename_task', taskId: 'pr', name: '改名', expectedRevision: 0 });
    await bench.admin(editor, { type: 'archive_task', taskId: 'spare', expectedRevision: 0 });
    await bench.admin(editor, { type: 'transfer_task', taskId: 'pr', toId: merger.id, expectedRevision: 1 });
    await bench.admin(merger, { type: 'answer_transfer', taskId: 'pr', accept: true, expectedRevision: 2 });
    await bench.admin(merger, {
      type: 'succeed',
      id: 'next',
      taskId: 'pr',
      expectedHead: merge.expectedSource,
      base: merge.expectedTarget,
      commits: []
    });

    const orders = commandsOf(bench).slice(opened).map(lockedInOrder);
    expect(orders).toHaveLength(10);
    // 接收移交与接替登记把要等人的锁都取了一遍
    const all = locks.map(([name]) => name);
    expect(orders.slice(-2)).toEqual([all, all]);
  });

  it('订阅与接收移交并发：两边加的订阅者都在', async () => {
    const bench = await raceBench('transfer-subscribe');
    await submitted(bench, 'pr');
    const accept = await offered(bench);
    const race = await raced(afterSubscribing(bench), subscribing(bench), () => bench.admin(merger, accept));
    await Promise.all([race.leading, race.trailing]);
    expect((await metaOf(bench, 'pr')).subscribers).toEqual([editor.id, viewer.id, merger.id]);
  });

  it('订阅与接替登记并发：订阅者还在', async () => {
    const bench = await raceBench('succeed-subscribe');
    const { merge } = await submitted(bench, 'pr');
    const succeed: AdminEntryCommand = {
      type: 'succeed',
      id: 'next',
      taskId: 'pr',
      expectedHead: merge.expectedSource,
      base: merge.expectedTarget,
      commits: []
    };
    const race = await raced(afterSubscribing(bench), subscribing(bench), () => bench.admin(editor, succeed));
    await Promise.all([race.leading, race.trailing]);
    expect((await metaOf(bench, 'pr')).subscribers).toEqual([editor.id, viewer.id]);
  });

  it('草稿的分支上推送与接收移交并发：推送给变更请求加的修订号还在', async () => {
    const bench = await raceBench('transfer-push');
    await drafted(bench, 'pr');
    const accept = await offered(bench);
    const push = await pushOf(bench, 'pr');
    // 推送已锁住引用、还没改 pull_meta；接收移交读过 pull_meta 之后等在引用上
    const race = await raced(
      { at: 'BEFORE INSERT ON rx_team.commits', when: `NEW.commit_id = '${push.commits[0].commitId}'` },
      () => bench.platform(editor, push),
      () => bench.admin(merger, accept)
    );
    await Promise.all([race.leading, race.trailing]);
    expect(await metaOf(bench, 'pr')).toMatchObject({ revision: 1 });
  });

  it('草稿改为审核中与推送并发，改状态先提交：推送当场重算预览', async () => {
    const bench = await raceBench('ready-push');
    await drafted(bench, 'pr');
    const push = await pushOf(bench, 'pr');
    const race = await raced(
      atAudit(bench, 'pr_state'),
      () => bench.platform(editor, { type: 'pr_state', prId: 'pr', status: 'review', expectedRevision: 0 }),
      () => bench.platform(editor, push)
    );
    await Promise.all([race.leading, race.trailing]);
    expect(await bench.view(editor, 'pr')).toMatchObject({ current: true });
  });

  it('送审新的变更请求与推送并发：都等在来源分支的引用上；送审先到时推送当场重算预览，推送先到时送审以 stale 被拒、什么都不留下', async () => {
    const bench = await raceBench('submit-push');
    const submit = async (id: string) => {
      const expectedSource = await registered(bench, id);
      return { type: 'submit', id, taskId: id, title: id, description: '', expectedSource } as const;
    };
    const first = await submit('first');
    const late = await pushOf(bench, 'first');
    const submitting = await raced(
      atAudit(bench, 'submit'),
      () => bench.platform(editor, first),
      () => bench.platform(editor, late)
    );
    expect(submitting.waitedFor).toBe('advisory');
    await expect(submitting.leading).resolves.toMatchObject({ prId: 'first' });
    await expect(submitting.trailing).resolves.toMatchObject({ preview: { prId: 'first' } });
    expect(await bench.view(editor, 'first')).toMatchObject({
      current: true,
      candidate: { source: late.commits[0].commitId }
    });

    const second = await submit('second');
    const early = await pushOf(bench, 'second');
    const request = await bench.prepare(editor, second);
    const pushing = await raced(
      atAudit(bench, 'upload'),
      () => bench.platform(editor, early),
      () => bench.send(editor, request)
    );
    expect(pushing.waitedFor).toBe('advisory');
    await expect(pushing.leading).resolves.toMatchObject({ head: early.commits[0].commitId, preview: null });
    await expect(pushing.trailing).rejects.toMatchObject({ code: 'stale' });
    expect(await metaOf(bench, 'second')).toBeUndefined();
  });
});
