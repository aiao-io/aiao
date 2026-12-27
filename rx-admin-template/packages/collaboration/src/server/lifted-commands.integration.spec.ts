import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diffRecords } from '../changes.js';
import { withFingerprint } from '../commit.js';
import { taskCommit, testCreatedAt } from '../commit.testing.js';
import type { Commit, DataRow, Identity, Permission, Records, Resolution, SchemaManifest, Stage } from '../model.js';
import { rolePresets } from '../roles.js';
import { namespaceOf, parseSchemaManifest } from '../schema.js';
import { assetSchema } from '../schema.testing.js';
import { errorResponse } from './handler.js';
import { parseCommand } from './input.js';
import { CollaborationRepository } from './repository.js';
import { joinTeam, setTeamMember } from './team-members.testing.js';
import { registerUsers, startTestDatabase, type TestDatabase } from './test-database.testing.js';

/**
 * 上移的 13 种命令（`upload`、`pr`、`submit`、`merge_branch`、`pr_state`、`candidate`、`review`、`dismiss`、`merge`、`approve_merge`、
 * `auto_merge`、`policy`、`schema`）经命令入口的金样：ADMIN-US-290 阶段 C 的判据（构建计划 S0 的 T1，AC#5～AC#11）。
 *
 * 金样 `lifted-commands.golden.json` 在阶段 C 改动任何东西之前，经当时的命令入口录下：命令先过 `parseCommand()`（29 种形状），再交给
 * `repository.operation()`，失败按 `errorResponse()` 换成命令入口的响应（状态码、错误码、消息与详情）。部署身份登记数据模式
 * （`registerSchema()`）与部署设置配额（`setQuota()`）是部署命令，同样经仓储的公开方法。每个场景在新的工作台上执行，准备步骤不录；
 * 录下的每一步记：
 * - 命令（提交只记标识、父、作者与单元数）与结果，或拒绝的 `{status, error, message, details}`；
 * - 版本行的修订号、审计条数、主干版本数与存储字节的增量，回执条数的增量；
 * - 写进 `admin_audit` 的事件、写进通知表的通知、`collab:` 频道的广播；
 * - 读取视图 `admin_tasks`、`admin_prs`、`admin_candidates`、`admin_reviews`、`admin_threads`、`admin_commits`、`admin_workspaces` 与
 *   `admin_shared_records()` 的行级差异（以管理员的身份经 `authenticated` 角色读，与浏览器同一条路径）；
 * - `admin_changes` 新增的行、成员的分支用量（`member_usage`）与公开投影 `published_catalog_items` 的差异。
 *
 * 标识、时刻与序号换成占位：人与团队换成名字；服务端生成的标识（候选、审核、合并版本、一键合并的变更请求、审计事件等）按在场景里第一次
 * 出现的先后编号（`<id#n>`），64 位十六进制的指纹同样编号（`<fp#n>`）；键名是 `at`、`…At`、`…_at` 的取值换成 `<at>`（测试提交固定的
 * 创建时间除外），`seq` 换成 `<seq>`；超过 256 个字符的文本换成长度与摘要。对象的键按字典序排，编号与键的先后无关。
 *
 * - 录制：`ADMIN_CAPTURE_LIFTED_GOLDEN=1` 运行本文件，重写金样；
 * - 核对（默认）：逐项与金样相同。阶段 C 起同一组场景经平台引擎执行，只允许写明的差异（届时在本文件里逐项列出并核对）。
 *
 * 场景只经命令入口、部署命令、平台的成员 RPC 与读取视图（形状由 `view-contract.integration.spec.ts` 钉住）准备与观察，不直接读写
 * 阶段 C 要搬走的私有表，阶段 C 之后照样能跑。
 */
const goldenFile = new URL('./lifted-commands.golden.json', import.meta.url);
const capturing = process.env['ADMIN_CAPTURE_LIFTED_GOLDEN'] === '1';

let db: TestDatabase;
let pool: pg.Pool;
let repository: CollaborationRepository;
let productSchema: SchemaManifest;

/** 场景里的一个人：名字（金样里的占位）与登录身份。 */
interface Person extends Identity {
  readonly name: string;
}
/** 一个工作台：团队、应用、其中的人与换成占位的取值。 */
interface Bench {
  readonly teamId: string;
  readonly appId: string;
  readonly people: Map<string, Person>;
  readonly labels: Map<string, string>;
  readonly namespaces: (entity: string) => string;
  /** 公开投影里要看的商品标识（只有目录场景有）。 */
  readonly catalogIds: string[];
  /** 下一个操作 ID 的序号：操作 ID 写作 `op-<n>`，金样里不用换成占位。 */
  operations: number;
}
/** 工作台的成员（初始管理员之外）：名字到权限。 */
type Cast = Readonly<Record<string, readonly Permission[]>>;
const { admin: everything, merger, editor, reviewer, viewer } = rolePresets;

/** 新工作台的选项。 */
interface BenchOptions {
  readonly cast?: Cast;
  readonly schema?: SchemaManifest;
  readonly protection?: 'none' | 'review';
  readonly teamId?: string;
}

/** 一个人：邮箱带随机后缀（认证服务的邮箱唯一），换成占位之后与后缀无关。 */
function person(name: string): Person {
  return { id: randomUUID(), email: `${name}+${randomUUID().slice(0, 8)}@example.test`, verified: true, name };
}
/** 工作台之外的人（没有加入）：登记账号与占位。 */
async function outsider(bench: Bench, name: string): Promise<Person> {
  const who = person(name);
  bench.people.set(name, who);
  bench.labels.set(who.id, `<${name}>`);
  bench.labels.set(who.email, `<email:${name}>`);
  await registerUsers(db, [who]);
  return who;
}
/** 新工作台：初始管理员 `admin`，`cast` 里的人经平台的邀请与接受 RPC 加入（不录进金样）。 */
async function workbench(options: BenchOptions = {}): Promise<Bench> {
  const teamId = options.teamId ?? `golden-${randomUUID()}`;
  const schema = options.schema ?? assetSchema;
  const bench: Bench = {
    teamId,
    appId: 'assets',
    people: new Map(),
    labels: new Map([[teamId, '<team>']]),
    namespaces: namespaceOf(schema),
    catalogIds: [],
    operations: 0
  };
  const names = ['admin', ...Object.keys(options.cast ?? {})];
  for (const name of names) {
    const who = person(name);
    bench.people.set(name, who);
    bench.labels.set(who.id, `<${name}>`);
    bench.labels.set(who.email, `<email:${name}>`);
  }
  await registerUsers(db, [...bench.people.values()]);
  const admin = of(bench, 'admin');
  await repository.initialize({
    teamId,
    appId: bench.appId,
    name: 'Golden',
    bootstrapKey: randomUUID(),
    admin,
    schema,
    protection: options.protection ?? 'review'
  });
  for (const [name, permissions] of Object.entries(options.cast ?? {}))
    await joinTeam(pool, teamId, admin, of(bench, name), permissions);
  return bench;
}
function of(bench: Bench, name: string): Person {
  const who = bench.people.get(name);
  if (!who) throw new Error(`No person ${name} in this workbench`);
  return who;
}
const scope = (bench: Bench) => [bench.teamId, bench.appId];

/** 命令入口的结果：成功的结果，或拒绝的响应（状态码与响应体）。 */
type Outcome =
  | { readonly result: unknown }
  | { readonly status: number; readonly error: string; readonly message: string; readonly details: unknown };

/**
 * 经命令入口执行一条命令：`parseCommand()` 解析（与 HTTP 入口相同），交给仓储；失败按 `errorResponse()` 换成响应，状态码与响应体都记下。
 */
async function send(bench: Bench, who: Person, data: Record<string, unknown>, operationId?: string): Promise<Outcome> {
  const id = operationId ?? nextOperation(bench);
  try {
    const command = parseCommand({ operationId: id, ...data });
    return { result: await repository.operation(who, bench.teamId, bench.appId, command) };
  } catch (error) {
    return refusal(error);
  }
}
/** 命令入口对一个错误的响应：状态码与 `{error, message, details}`。 */
async function refusal(error: unknown): Promise<Outcome> {
  const response = errorResponse(error);
  const body = (await response.json()) as { error: string; message: string; details: unknown };
  return { status: response.status, ...body };
}
function nextOperation(bench: Bench): string {
  bench.operations++;
  return `op-${bench.operations}`;
}
/** 准备步骤：经命令入口执行，失败即报错（准备步骤不该被拒）。 */
async function act(bench: Bench, who: Person | string, data: Record<string, unknown>): Promise<Record<string, unknown>> {
  const actor = typeof who === 'string' ? of(bench, who) : who;
  const outcome = await send(bench, actor, data);
  if ('result' in outcome) return outcome.result as Record<string, unknown>;
  throw new Error(`Setup ${String(data['type'])} by ${actor.name} was refused: ${JSON.stringify(outcome)}`);
}

/** 以 `who` 的身份（PostgREST 的做法：`authenticated` 角色加 JWT 声明）在只读事务里执行一段读取。 */
async function readAs<T>(who: Person, work: (query: Query) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY');
    await client.query('SET LOCAL ROLE authenticated');
    await client.query(
      "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
      [JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }), who.id]
    );
    return await work(async (sql, params) => (await client.query(sql, params)).rows);
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    client.release();
  }
}
type Row = Record<string, unknown>;
type Query = (sql: string, params: unknown[]) => Promise<Row[]>;

/** 经读取视图读一行（以管理员的身份）；没有时报错。 */
async function viewRow(bench: Bench, view: string, where: string, params: unknown[] = []): Promise<Row> {
  const rows = await readAs(of(bench, 'admin'), query =>
    query(`SELECT * FROM public.${view} WHERE team_id = $1 AND app_id = $2 AND ${where}`, [...scope(bench), ...params])
  );
  if (!rows[0]) throw new Error(`No row in ${view} where ${where}`);
  return rows[0];
}
/** 主干头与主干记录（经 `admin_shared_records()`）。 */
async function trunk(bench: Bench): Promise<{ head: string; records: Records }> {
  const rows = await readAs(of(bench, 'admin'), query =>
    query('SELECT public.admin_shared_records($1, $2, NULL) AS data', scope(bench))
  );
  const data = rows[0]['data'] as { head: string; records: { record_id: string; entity: string; fields: DataRow['fields'] }[] };
  return {
    head: data.head,
    records: Object.fromEntries(data.records.map(row => [row.record_id, { entity: row.entity, fields: row.fields }]))
  };
}
const branchHead = async (bench: Bench, taskId: string) =>
  String((await viewRow(bench, 'admin_tasks', 'id = $3', [taskId]))['head']);
/** 变更请求此刻的修订号、状态与当前合并预览（来源与目标）。 */
async function request(bench: Bench, prId: string) {
  const pr = await viewRow(bench, 'admin_prs', 'id = $3', [prId]);
  const candidateId = pr['candidate_id'] as string | null;
  const candidate = candidateId ? await viewRow(bench, 'admin_candidates', 'id = $3', [candidateId]) : null;
  return {
    revision: Number(pr['revision']),
    status: String(pr['status']),
    candidateId,
    source: candidate ? String(candidate['source']) : null,
    target: candidate ? String(candidate['target']) : null
  };
}
const policyVersion = async (bench: Bench) => Number((await viewRow(bench, 'admin_workspaces', 'true'))['policy_version']);

/** 分类记录（资产命名空间）。 */
const category = (name: string, extra: Record<string, unknown> = {}): DataRow => ({
  entity: 'AssetCategory',
  fields: { name, ...extra } as DataRow['fields']
});
/**
 * 一个普通版本：父是 `parent`，单元是 `before` 到 `after` 的字段级变更。`namespaces` 缺省按工作台的清单取实体的命名空间；造清单之外的
 * 实体时传一个不核对的映射。
 */
function version(
  bench: Bench,
  who: Person,
  id: string,
  parent: string,
  before: Records,
  after: Records,
  namespaces: (entity: string) => string = bench.namespaces
): Commit {
  return taskCommit({ id, parent, authorId: who.id, message: id, changes: diffRecords(before, after, namespaces) });
}
/** 准备：建分支并推送一个版本（主干现有记录改成 `after`），返回分支头。 */
async function pushed(bench: Bench, owner: string, taskId: string, edit: (records: Records) => Records) {
  const who = of(bench, owner);
  const { head, records } = await trunk(bench);
  await act(bench, who, { type: 'task', id: taskId, name: taskId, expectedHead: head });
  const commit = version(bench, who, `${taskId}-1`, head, records, edit(structuredClone(records)));
  await act(bench, who, { type: 'upload', register: null, taskId, expectedHead: head, commits: [commit] });
  return commit.commitId;
}
/** 准备：推送并送审，返回变更请求标识。 */
async function submitted(bench: Bench, owner: string, taskId: string, edit: (records: Records) => Records) {
  const source = await pushed(bench, owner, taskId, edit);
  const prId = `pr-${taskId}`;
  await act(bench, owner, { type: 'submit', id: prId, taskId, title: taskId, description: '', expectedSource: source });
  return prId;
}
/** 准备：一键合并到主干（无需审核的工作台）。 */
async function landed(bench: Bench, owner: string, taskId: string, edit: (records: Records) => Records) {
  const source = await pushed(bench, owner, taskId, edit);
  await act(bench, owner, { type: 'merge_branch', taskId, title: taskId, description: '', expectedSource: source });
}
/** 准备：审核者批准当前合并预览。 */
async function approved(bench: Bench, reviewerName: string, prId: string) {
  const pr = await request(bench, prId);
  const revision = await reviewerRevision(bench, prId, reviewerName);
  await act(bench, reviewerName, {
    type: 'review',
    prId,
    candidateId: pr.candidateId,
    expectedSource: pr.source,
    decision: 'approve',
    reason: '',
    expectedRevision: revision
  });
}
/** 审核者在变更请求上的审核修订号：他最新一条审核的修订号，没有时为 0（经 `admin_reviews`）。 */
async function reviewerRevision(bench: Bench, prId: string, reviewerName: string): Promise<number> {
  const rows = await readAs(of(bench, 'admin'), query =>
    query(
      `SELECT revision FROM public.admin_reviews WHERE team_id = $1 AND app_id = $2 AND pr_id = $3
         AND (reviewer_id = $4 OR dismissed_reviewer_id = $4) ORDER BY seq DESC LIMIT 1`,
      [...scope(bench), prId, of(bench, reviewerName).id]
    )
  );
  return rows[0] ? Number(rows[0]['revision']) : 0;
}
/** 准备：合并者按当前合并预览合并。 */
async function mergedBy(bench: Bench, mergerName: string, prId: string) {
  const pr = await request(bench, prId);
  await act(bench, mergerName, {
    type: 'merge',
    prId,
    candidateId: pr.candidateId,
    expectedSource: pr.source,
    expectedTarget: pr.target
  });
}
/** 准备：改主干保护（`policy` 命令，预期的修订号现读）。 */
async function protect(bench: Bench, stages: readonly Stage[], keepApprovals?: boolean) {
  await act(bench, 'admin', {
    type: 'policy',
    stages,
    expectedVersion: await policyVersion(bench),
    ...(keepApprovals === undefined ? {} : { keepApprovals })
  });
}
/** 审批阶段：审核人按名字给出。 */
function stage(bench: Bench, id: string, name: string, reviewers: readonly string[] = [], after: readonly string[] = []) {
  return { id, name, minimum: 1, reviewers: reviewers.map(who => of(bench, who).id), after: [...after] };
}

/** 读取视图的行级差异：新增的行、改了的列（新值）与消失的键。 */
interface RowsDelta {
  added?: Row[];
  changed?: Row[];
  removed?: unknown[];
}
/** 一步之前或之后的读数。 */
interface Mark {
  counters: Row;
  receipts: number;
  auditSeq: number;
  noticeSeq: number;
  messages: Set<string>;
  views: Record<string, Row[]>;
  shared: Row[];
  changes: Row[];
  usage: Row[];
  catalog: Row[];
}
/** 逐行比对的读取视图与它们的键。 */
const trackedViews = [
  ['admin_tasks', 'id'],
  ['admin_prs', 'id'],
  ['admin_candidates', 'id'],
  ['admin_reviews', 'id'],
  ['admin_threads', 'id'],
  ['admin_commits', 'id']
] as const;
const withoutScope = ({ team_id: _team, app_id: _app, ...rest }: Row) => rest;
const topicOf = (bench: Bench) => `collab:${bench.teamId}:${bench.appId}`;

async function mark(bench: Bench): Promise<Mark> {
  const observed = await readAs(of(bench, 'admin'), async query => {
    const views: Record<string, Row[]> = {};
    for (const [view] of trackedViews)
      views[view] = (
        await query(`SELECT * FROM public.${view} WHERE team_id = $1 AND app_id = $2 ORDER BY seq`, scope(bench))
      ).map(withoutScope);
    views['admin_workspaces'] = (
      await query('SELECT * FROM public.admin_workspaces WHERE team_id = $1 AND app_id = $2', scope(bench))
    ).map(withoutScope);
    const shared = await query('SELECT public.admin_shared_records($1, $2, NULL) AS data', scope(bench));
    return { views, shared: (shared[0]['data'] as { records: Row[] }).records };
  });
  const { rows } = await pool.query<{
    counters: Row;
    receipts: string;
    audit_seq: string;
    notice_seq: string;
    messages: string[];
    changes: Row[] | null;
    usage: Row[] | null;
    catalog: Row[] | null;
  }>(
    `SELECT
       (SELECT to_jsonb(v) - 'team_id' - 'app_id' FROM public.admin_workspace_versions v
         WHERE v.team_id = $1 AND v.app_id = $2) AS counters,
       (SELECT count(*) FROM admin_private.operations WHERE team_id = $1 AND app_id = $2) AS receipts,
       (SELECT coalesce(max(seq), 0) FROM public.admin_audit WHERE team_id = $1 AND app_id = $2) AS audit_seq,
       (SELECT coalesce(max(seq), 0) FROM admin_private.notifications WHERE team_id = $1 AND app_id = $2) AS notice_seq,
       ARRAY(SELECT id::text FROM realtime.messages WHERE topic = $3) AS messages,
       (SELECT jsonb_agg(to_jsonb(c) - 'team_id' - 'app_id' ORDER BY c.merge_id, c.record_id) FROM public.admin_changes c
         WHERE c.team_id = $1 AND c.app_id = $2) AS changes,
       (SELECT jsonb_agg(to_jsonb(u) - 'team_id' - 'app_id' ORDER BY u.user_id) FROM admin_private.member_usage u
         WHERE u.team_id = $1 AND u.app_id = $2) AS usage,
       (SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'category', p.category, 'price', p.price::text)
           ORDER BY p.id)
         FROM public.published_catalog_items p WHERE p.id::text = ANY($4::text[])) AS catalog`,
    [...scope(bench), topicOf(bench), bench.catalogIds]
  );
  const row = rows[0];
  return {
    counters: row.counters,
    receipts: Number(row.receipts),
    auditSeq: Number(row.audit_seq),
    noticeSeq: Number(row.notice_seq),
    messages: new Set(row.messages),
    views: observed.views,
    shared: observed.shared,
    changes: row.changes ?? [],
    usage: row.usage ?? [],
    catalog: row.catalog ?? []
  };
}

/** 按键比对两组行：新增的行（原样）、改了的列（只记新值）与消失的键；什么都没变时为 undefined。 */
function rowsDelta(before: readonly Row[], after: readonly Row[], key: string): RowsDelta | undefined {
  const old = new Map(before.map(row => [JSON.stringify(row[key]), row]));
  const now = new Set(after.map(row => JSON.stringify(row[key])));
  const added = after.filter(row => !old.has(JSON.stringify(row[key])));
  const changed = after.flatMap(row => {
    const previous = old.get(JSON.stringify(row[key]));
    if (!previous) return [];
    const set = Object.fromEntries(
      Object.entries(row).filter(([column, value]) => JSON.stringify(previous[column]) !== JSON.stringify(value))
    );
    return Object.keys(set).length ? [{ [key]: row[key], set }] : [];
  });
  const removed = before.filter(row => !now.has(JSON.stringify(row[key]))).map(row => row[key]);
  const delta: RowsDelta = {
    ...(added.length ? { added } : {}),
    ...(changed.length ? { changed } : {}),
    ...(removed.length ? { removed } : {})
  };
  return Object.keys(delta).length ? delta : undefined;
}

/** 一步录下的内容（换成占位之前）。 */
type Recorded = Record<string, unknown>;

/** 一步之后读出它写下的审计、通知与广播。 */
async function written(bench: Bench, before: Mark) {
  const audit = await pool.query<{ actor_id: string; action: string; pr_id: string | null; thread_id: string | null; details: Row }>(
    `SELECT actor_id, action, pr_id, thread_id, details FROM public.admin_audit
     WHERE team_id = $1 AND app_id = $2 AND seq > $3 ORDER BY seq`,
    [...scope(bench), before.auditSeq]
  );
  const notices = await pool.query<Row>(
    `SELECT user_id, kind, pr_id, thread_id, candidate_id, read, details FROM admin_private.notifications
     WHERE team_id = $1 AND app_id = $2 AND seq > $3 ORDER BY seq`,
    [...scope(bench), before.noticeSeq]
  );
  const messages = await pool.query<{ id: string; event: string; payload: Row }>(
    `SELECT id::text, event, payload FROM realtime.messages WHERE topic = $1 AND extension = 'broadcast' ORDER BY id`,
    [topicOf(bench)]
  );
  const revision = Number(before.counters['revision']);
  return {
    audit: audit.rows.map(row => ({
      actor: row.actor_id,
      action: row.action,
      prId: row.pr_id,
      threadId: row.thread_id,
      event: { ...row.details, id: '<event>' }
    })),
    notifications: notices.rows,
    broadcasts: messages.rows
      .filter(row => !before.messages.has(row.id))
      .map(({ event, payload: { id: _id, revision: at, ...payload } }) => ({
        event,
        payload: { ...payload, revision: Number(at) - revision }
      }))
  };
}

/** 计数器的增量：修订号、审计条数、主干版本数、存储字节与回执条数。 */
function counters(before: Mark, after: Mark) {
  const delta = (key: string) => Number(after.counters[key]) - Number(before.counters[key]);
  return {
    revision: delta('revision'),
    auditCount: delta('audit_count'),
    mainlineVersions: delta('mainline_versions'),
    storageBytes: delta('storage_bytes'),
    receipts: after.receipts - before.receipts
  };
}

/** 命令的摘要：提交只记标识、父、作者与单元数（内容由场景代码给出，指纹已覆盖）。 */
function summary(data: Record<string, unknown>): Record<string, unknown> {
  const commits = data['commits'];
  if (!Array.isArray(commits)) return data;
  return {
    ...data,
    commits: (commits as Commit[]).map(commit => ({
      id: commit.commitId,
      kind: commit.kind,
      parents: commit.parentIds,
      author: commit.authorId,
      units: commit.units.length
    }))
  };
}

/** 一个场景录下的各步（换成占位之前）与用到的工作台。 */
class Recorder {
  readonly steps: Recorded[] = [];
  readonly benches = new Set<Bench>();

  /** 经命令入口执行一条命令并录下。 */
  command(bench: Bench, step: string, who: string, data: Record<string, unknown>, operationId?: string) {
    const actor = of(bench, who);
    return this.work(bench, step, actor.name, summary(data), () => send(bench, actor, data, operationId));
  }

  /** 执行一段工作（部署命令等）并录下：结果或拒绝。 */
  async work(bench: Bench, step: string, actor: string, command: unknown, run: () => Promise<Outcome>) {
    this.benches.add(bench);
    const before = await mark(bench);
    const outcome = await run();
    // 500 说明命令入口出了内部错误：金样不收这样的步骤，场景要改
    expect('status' in outcome ? outcome.status : 200, `${step}: ${JSON.stringify(outcome)}`).not.toBe(500);
    const after = await mark(bench);
    const { audit, notifications, broadcasts } = await written(bench, before);
    const views = Object.fromEntries(
      [...trackedViews, ['admin_workspaces', 'name'] as const].flatMap(([view, key]) => {
        const delta = rowsDelta(before.views[view], after.views[view], key);
        return delta ? [[view, delta]] : [];
      })
    );
    const shared = rowsDelta(before.shared, after.shared, 'record_id');
    const changes = rowsDelta(before.changes, after.changes, 'record_id')?.added ?? [];
    const usage = rowsDelta(before.usage, after.usage, 'user_id');
    const catalog = rowsDelta(before.catalog, after.catalog, 'id');
    this.steps.push({
      step,
      actor: `<${actor}>`,
      command,
      outcome,
      counters: counters(before, after),
      ...(audit.length ? { audit } : {}),
      ...(notifications.length ? { notifications } : {}),
      ...(broadcasts.length ? { broadcasts } : {}),
      ...(Object.keys(views).length ? { views } : {}),
      ...(shared ? { shared } : {}),
      ...(changes.length ? { changes } : {}),
      ...(usage ? { usage } : {}),
      ...(catalog ? { catalog } : {})
    });
    return outcome;
  }

  /** 换成占位之后的各步。 */
  normalised(): unknown[] {
    const known = new Map<string, string>();
    for (const bench of this.benches) for (const [value, label] of bench.labels) known.set(value, label);
    const labeller = new Labeller(known);
    return this.steps.map(step => {
      const ordered = ['step', 'actor', 'command', 'outcome', 'counters', 'views', 'shared', 'audit', 'notifications'];
      const result: Record<string, unknown> = {};
      for (const key of [...ordered, ...Object.keys(step).filter(key => !ordered.includes(key))])
        if (Object.hasOwn(step, key)) result[key] = labeller.value(key, step[key]);
      // 同一步里的通知与广播没有先后之分：换成占位之后按内容排
      for (const key of ['notifications', 'broadcasts'])
        if (Array.isArray(result[key])) result[key] = [...(result[key] as unknown[])].sort(byJson);
      return result;
    });
  }
}
const byJson = (a: unknown, b: unknown) => JSON.stringify(a).localeCompare(JSON.stringify(b));

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fingerprintPattern = /^[0-9a-f]{64}$/;
/** 时刻类的键：`at`、`…At`、`…_at`。 */
const timeKey = (key: string) => key === 'at' || /At$/.test(key) || /_at$/.test(key);

/**
 * 换成占位：已知的取值换成名字，服务端生成的标识与指纹按第一次出现的先后编号，时刻与序号换成固定的占位，长文本换成长度与摘要，
 * 对象的键按字典序排（编号与引擎拼对象时的键序无关）。
 */
class Labeller {
  private readonly ids = new Map<string, string>();
  private readonly prints = new Map<string, string>();

  constructor(private readonly known: ReadonlyMap<string, string>) {}

  value(key: string | null, value: unknown): unknown {
    if (value === null || value === undefined) return value;
    if (key !== null && timeKey(key) && value !== testCreatedAt) return '<at>';
    if (key === 'seq') return '<seq>';
    if (typeof value === 'string') return this.text(value);
    if (Array.isArray(value)) return value.map(item => this.value(null, item));
    if (typeof value !== 'object') return value;
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map(name => [name, this.value(name, record[name])])
    );
  }

  private text(value: string): string {
    const label = this.known.get(value);
    if (label !== undefined) return label;
    if (value.length > 256) return `<text:${value.length}:${createHash('sha256').update(value).digest('hex').slice(0, 12)}>`;
    if (uuidPattern.test(value)) return this.numbered(this.ids, value, 'id');
    return fingerprintPattern.test(value) ? this.numbered(this.prints, value, 'fp') : value;
  }

  private numbered(seen: Map<string, string>, value: string, kind: string): string {
    const existing = seen.get(value);
    if (existing !== undefined) return existing;
    const label = `<${kind}#${seen.size + 1}>`;
    seen.set(value, label);
    return label;
  }
}

/** 一个场景：名字与执行。 */
type Scenario = readonly [name: string, run: (rec: Recorder) => Promise<void>];

// ---------------------------------------------------------------------------------------------------------------------
// 上传（AC#7、AC#8 的审核中推送）
// ---------------------------------------------------------------------------------------------------------------------

const uploadScenarios: readonly Scenario[] = [
  [
    'upload: first push with registration, a second push and receipts',
    async rec => {
      const bench = await workbench({ cast: { author: editor, colleague: editor } });
      const author = of(bench, 'author');
      const { head: root } = await trunk(bench);
      const v1 = version(bench, author, 'c1', root, {}, { c: category('电脑') });
      await rec.command(bench, 'upload with registration', 'author', {
        type: 'upload',
        taskId: 't1',
        expectedHead: root,
        register: { name: '分支一', base: root },
        commits: [v1]
      });
      const v2 = version(bench, author, 'c2', 'c1', { c: category('电脑') }, { c: category('笔记本') });
      const second = { type: 'upload', taskId: 't1', expectedHead: 'c1', register: null, commits: [v2] };
      await rec.command(bench, 'second push', 'author', second, 'op-again');
      await rec.command(bench, 'replay with the same operation', 'author', second, 'op-again');
      const other = version(bench, author, 'c3', 'c1', { c: category('电脑') }, { c: category('平板') });
      await rec.command(bench, 'replay with other content', 'author', { ...second, commits: [other] }, 'op-again');
      await rec.command(bench, 'replay by another member', 'colleague', second, 'op-again');
      // 回执给原操作者之前重新核对编辑资格：失去编辑权之后重发同一请求被拒
      await setTeamMember(pool, bench.teamId, of(bench, 'admin'), author.id, viewer);
      await rec.command(bench, 'replay after losing edit', 'author', second, 'op-again');
    }
  ],
  [
    'upload: push to a branch made by task, with a matching registration',
    async rec => {
      const bench = await workbench({ cast: { author: editor } });
      const author = of(bench, 'author');
      const { head: root } = await trunk(bench);
      await act(bench, author, { type: 'task', id: 't1', name: '分支一', expectedHead: root });
      await rec.command(bench, 'upload to a task branch', 'author', {
        type: 'upload',
        taskId: 't1',
        expectedHead: root,
        register: null,
        commits: [version(bench, author, 'c1', root, {}, { c: category('电脑') })]
      });
      await rec.command(bench, 'upload with a matching registration', 'author', {
        type: 'upload',
        taskId: 't1',
        expectedHead: 'c1',
        register: { name: '分支一', base: root, originBase: null },
        commits: [version(bench, author, 'c2', 'c1', { c: category('电脑') }, { c: category('电脑', { description: '新' }) })]
      });
    }
  ],
  [
    'upload: during review regenerates the preview, notifies and clears auto-merge',
    async rec => {
      const bench = await workbench({ cast: { author: editor, reviewer, critic: reviewer, merger } });
      const prId = await submitted(bench, 'author', 't1', () => ({ c: category('电脑') }));
      await approved(bench, 'reviewer', prId);
      const pr = await request(bench, prId);
      await act(bench, 'critic', {
        type: 'review',
        prId,
        candidateId: pr.candidateId,
        expectedSource: pr.source,
        decision: 'request_changes',
        reason: '名称要改',
        expectedRevision: 0
      });
      await act(bench, 'merger', { type: 'auto_merge', prId, enabled: true, expectedRevision: pr.revision });
      await rec.command(bench, 'upload during review', 'author', {
        type: 'upload',
        taskId: 't1',
        expectedHead: 't1-1',
        register: null,
        commits: [version(bench, of(bench, 'author'), 't1-2', 't1-1', { c: category('电脑') }, { c: category('台式机') })]
      });
    }
  ],
  [
    'upload: a branch with a closed and a draft request bumps both revisions',
    async rec => {
      const bench = await workbench({ cast: { author: editor } });
      await pushed(bench, 'author', 't1', () => ({ c: category('电脑') }));
      await act(bench, 'author', { type: 'pr', id: 'old-t1', taskId: 't1', title: '旧', description: '', target: 'shared' });
      await act(bench, 'author', { type: 'pr_state', prId: 'old-t1', status: 'closed', expectedRevision: 0 });
      await act(bench, 'author', { type: 'pr', id: 'draft-t1', taskId: 't1', title: '草稿', description: '', target: 'shared' });
      await rec.command(bench, 'upload with closed and draft requests', 'author', {
        type: 'upload',
        taskId: 't1',
        expectedHead: 't1-1',
        register: null,
        commits: [version(bench, of(bench, 'author'), 't1-2', 't1-1', { c: category('电脑') }, { c: category('笔记本') })]
      });
    }
  ],
  ['upload: refusals before any version is written, and their combinations', uploadRefusals],
  ['upload: quota refusals and their combinations', quotaRefusals],
  ['upload: storage and mainline quota', storageQuota]
];

/** 上传在写入任何版本之前被拒（AC#7）：每种前置条件单独一步，再加多个原因同时成立的组合，按 Admin 现行的先后给第一个错误。 */
async function uploadRefusals(rec: Recorder): Promise<void> {
  const bench = await workbench({ protection: 'none', cast: { author: merger, colleague: merger, watcher: viewer } });
  const author = of(bench, 'author');
  const root = String((await viewRow(bench, 'admin_workspaces', 'true'))['root']);
  // 停在根上的空分支：用来试「接管别的分支的版本」（父链接得上、内容相同，只是版本不在这条分支的历史上）
  await act(bench, author, { type: 'task', id: 'blank', name: 'blank', expectedHead: root });
  const own = await pushed(bench, 'author', 'own', () => ({ c: category('电脑') }));
  const theirs = await pushed(bench, 'colleague', 'theirs', records => ({ ...records, k: category('键盘') }));
  await landed(bench, 'author', 'merged', records => ({ ...records, m: category('显示器') }));
  await landed(bench, 'colleague', 'their-merged', records => ({ ...records, n: category('音箱') }));
  const archived = await pushed(bench, 'author', 'archived', records => ({ ...records, a: category('归档') }));
  await act(bench, author, { type: 'archive_task', taskId: 'archived', expectedRevision: 0 });
  const deleted = await pushed(bench, 'author', 'deleted', records => ({ ...records, d: category('删除') }));
  await act(bench, author, { type: 'archive_task', taskId: 'deleted', expectedRevision: 0 });
  await act(bench, author, { type: 'delete_task', taskId: 'deleted', expectedRevision: 1 });
  const succeeded = await pushed(bench, 'author', 'succeeded', records => ({ ...records, x: category('接替') }));
  const { head: main, records: mainRecords } = await trunk(bench);
  await act(bench, author, { type: 'succeed', id: 'successor', taskId: 'succeeded', expectedHead: succeeded, base: main, commits: [] });
  const next = (id: string, parent: string, by: Person = author) =>
    version(bench, by, id, parent, mainRecords, { ...mainRecords, [id]: category(id) });
  const upload = (taskId: string, expectedHead: string, commits: Commit[], register: unknown = null) => ({
    type: 'upload',
    taskId,
    expectedHead,
    register,
    commits
  });
  const refuse = (step: string, data: Record<string, unknown>, who = 'author') => rec.command(bench, step, who, data);

  await refuse("colleague's branch", upload('theirs', theirs, [next('r1', theirs)]));
  await refuse("colleague's merged branch", upload('their-merged', await branchHead(bench, 'their-merged'), [next('r2', theirs)]));
  await refuse("colleague's branch with a stale head", upload('theirs', root, [next('r3', root)]));
  await refuse('merged branch', upload('merged', await branchHead(bench, 'merged'), [next('r4', main)]));
  await refuse('merged branch with a stale head', upload('merged', root, [next('r5', root)]));
  await refuse('archived branch', upload('archived', archived, [next('r6', archived)]));
  await refuse('archived branch with a stale head', upload('archived', root, [next('r7', root)]));
  await refuse('deleted and archived branch', upload('deleted', deleted, [next('r8', deleted)]));
  await refuse('succeeded branch', upload('succeeded', succeeded, [next('r9', succeeded)]));
  await refuse('succeeded branch with a stale head', upload('succeeded', root, [next('r10', root)]));
  await refuse('registration with another base', upload('own', own, [next('r11', own)], { name: 'own', base: main }));
  await refuse(
    'registration with another base and a stale head',
    upload('own', root, [next('r12', root)], { name: 'own', base: main })
  );
  await refuse('unregistered branch without registration', upload('fresh', main, [next('r13', main)]));
  await refuse(
    'unregistered branch by a viewer',
    upload('fresh', main, [next('r14', main, of(bench, 'watcher'))], { name: 'fresh', base: main }),
    'watcher'
  );
  await refuse("starting from a colleague's branch", upload('fresh', theirs, [next('r15', theirs)], { name: 'fresh', base: theirs }));
  await refuse(
    "origin base on a colleague's branch",
    upload('fresh', main, [next('r16', main)], { name: 'fresh', base: main, originBase: theirs })
  );
  await refuse(
    'registration whose expected head is not the base',
    upload('fresh', root, [next('r17', root)], { name: 'fresh', base: main })
  );
  await refuse('stale expected head', upload('own', root, [next('r18', root)]));
  await refuse('stale expected head and a broken chain', upload('own', root, [next('r19', main)]));
  // 版本链的问题（Admin 现行：种类 → 父链 → 同标识不同内容 → 作者 → 不能接管 → 实体与字段 → 前像）
  const base = { c: category('电脑') };
  const chainOn = (id: string, after: Records, by: Person = author, namespaces?: (entity: string) => string) =>
    version(bench, by, id, own, base, after, namespaces);
  const anyNamespace = () => 'assets';
  const planet = { entity: 'Planet', fields: { name: '火星' } } as DataRow;
  const { contentFingerprint: _print, ...draft } = chainOn('r20', { ...base, z: category('z') });
  await refuse('merge-kind version', upload('own', own, [withFingerprint({ ...draft, kind: 'merge' })]));
  await refuse('broken parent chain', upload('own', own, [version(bench, author, 'r21', root, {}, { z: category('z') })]));
  await refuse('same version id with other content', upload('own', own, [chainOn(theirs, { ...base, z: category('z') })]));
  await refuse("another member's authorship", upload('own', own, [chainOn('r22', { ...base, z: category('z') }, of(bench, 'colleague'))]));
  await refuse("taking over another branch's version", upload('blank', root, [version(bench, author, own, root, {}, base)]));
  await refuse('unknown entity', upload('own', own, [chainOn('r23', { ...base, z: planet }, author, anyNamespace)]));
  await refuse('unknown field', upload('own', own, [chainOn('r24', { c: category('电脑', { colour: 'red' }) })]));
  await refuse('pre-image mismatch', upload('own', own, [version(bench, author, 'r25', own, { c: category('台灯') }, { c: category('笔记本') })]));
  await refuse(
    'broken parent chain and another authorship',
    upload('own', own, [version(bench, of(bench, 'colleague'), 'r26', root, {}, { z: category('z') })])
  );
  await refuse(
    'another authorship and an unknown entity',
    upload('own', own, [chainOn('r27', { ...base, z: planet }, of(bench, 'colleague'), anyNamespace)])
  );
  const good = chainOn('r28', { ...base, y: category('y') });
  await refuse('a good version followed by a broken one', upload('own', own, [good, version(bench, author, 'r29', root, {}, { w: category('w') })]));
  await refuse('empty batch', upload('own', own, []));
  const many = Array.from({ length: 101 }, (_, index) => index).reduce<Commit[]>((chain, index) => {
    const parent = chain.at(-1)?.commitId ?? own;
    const before = index === 0 ? base : { ...base, [`b${index - 1}`]: category(`b${index - 1}`) };
    return [...chain, version(bench, author, `b${index}`, parent, before, { ...base, [`b${index}`]: category(`b${index}`) })];
  }, []);
  await refuse('more than one hundred versions', upload('own', own, many));
}

/** 超配额的推送（AC#7、C10）：成员的分支用量；配额排在分叉与分支状态之后、版本链之前。 */
async function quotaRefusals(rec: Recorder): Promise<void> {
  const bench = await workbench({ cast: { author: editor } });
  const author = of(bench, 'author');
  await repository.setQuota({ teamId: bench.teamId, appId: bench.appId, quota: { versions: 5, storage: null }, runId: 'golden' });
  const { head: root } = await trunk(bench);
  await act(bench, author, { type: 'task', id: 't1', name: '分支一', expectedHead: root });
  await act(bench, author, { type: 'task', id: 't2', name: '分支二', expectedHead: root });
  await act(bench, author, { type: 'archive_task', taskId: 't2', expectedRevision: 0 });
  await rec.command(bench, 'within the member share', 'author', {
    type: 'upload',
    taskId: 't1',
    expectedHead: root,
    register: null,
    commits: [version(bench, author, 'c1', root, {}, { c: category('电脑') })]
  });
  const over = version(bench, author, 'c2', 'c1', { c: category('电脑') }, { c: category('笔记本') });
  await rec.command(bench, 'over the member share', 'author', {
    type: 'upload',
    taskId: 't1',
    expectedHead: 'c1',
    register: null,
    commits: [over]
  });
  await rec.command(bench, 'over the share with a stale head', 'author', {
    type: 'upload',
    taskId: 't1',
    expectedHead: root,
    register: null,
    commits: [version(bench, author, 'c3', root, {}, { c: category('台灯') })]
  });
  await rec.command(bench, 'over the share on an archived branch', 'author', {
    type: 'upload',
    taskId: 't2',
    expectedHead: root,
    register: null,
    commits: [version(bench, author, 'c4', root, {}, { c: category('台灯') })]
  });
  await rec.command(bench, 'over the share with another authorship', 'author', {
    type: 'upload',
    taskId: 't1',
    expectedHead: 'c1',
    register: null,
    commits: [version(bench, of(bench, 'admin'), 'c5', 'c1', { c: category('电脑') }, { c: category('台灯') })]
  });
  await rec.command(bench, 'over the share with a broken chain', 'author', {
    type: 'upload',
    taskId: 't1',
    expectedHead: 'c1',
    register: null,
    commits: [version(bench, author, 'c6', root, {}, { c: category('台灯') })]
  });
  await rec.command(bench, 'resending the accepted version within the share', 'author', {
    type: 'upload',
    taskId: 't1',
    expectedHead: 'c1',
    register: null,
    commits: []
  });
}

/** 存储与主干版本数的配额（C10）：存储超限、成员的存储份额超限、主干版本数到顶之后的推送与一键合并，以及越过 80% 的通知。 */
async function storageQuota(rec: Recorder): Promise<void> {
  const bench = await workbench({ protection: 'none', cast: { author: merger, colleague: merger } });
  const author = of(bench, 'author');
  await repository.setQuota({ teamId: bench.teamId, appId: bench.appId, quota: { versions: 10, storage: 4000 }, runId: 'golden' });
  const { head: root } = await trunk(bench);
  await act(bench, author, { type: 'task', id: 't1', name: '分支一', expectedHead: root });
  await rec.command(bench, 'over the storage quota', 'author', {
    type: 'upload',
    taskId: 't1',
    expectedHead: root,
    register: null,
    commits: [version(bench, author, 'big', root, {}, { c: category('大', { description: 'x'.repeat(5000) }) })]
  });
  await rec.command(bench, 'over the member storage share', 'author', {
    type: 'upload',
    taskId: 't1',
    expectedHead: root,
    register: null,
    commits: [version(bench, author, 'mid', root, {}, { c: category('中', { description: 'x'.repeat(900) }) })]
  });
  await rec.command(bench, 'within the storage quota', 'author', {
    type: 'upload',
    taskId: 't1',
    expectedHead: root,
    register: null,
    commits: [version(bench, author, 'c1', root, {}, { c: category('电脑') })]
  });
  await rec.command(bench, 'merge to main near the version quota', 'author', {
    type: 'merge_branch',
    taskId: 't1',
    title: '进主干',
    description: '',
    expectedSource: 'c1'
  });
  await repository.setQuota({ teamId: bench.teamId, appId: bench.appId, quota: { versions: 1, storage: 4000 }, runId: 'golden-2' });
  const { head: main, records } = await trunk(bench);
  const colleague = of(bench, 'colleague');
  await act(bench, colleague, { type: 'task', id: 't2', name: '分支二', expectedHead: main });
  await rec.command(bench, 'push when the mainline is at its quota', 'colleague', {
    type: 'upload',
    taskId: 't2',
    expectedHead: main,
    register: null,
    commits: [version(bench, colleague, 'k1', main, records, { ...records, k: category('键盘') })]
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// 变更请求：pr、submit、merge_branch、pr_state
// ---------------------------------------------------------------------------------------------------------------------

const requestScenarios: readonly Scenario[] = [
  ['pr: drafts, refusals and the longest title', prScenario],
  ['submit: new, on a draft, with conflicts and checks, and refusals', submitScenario],
  ['submit: under no review asks the mergers', submitWithoutReview],
  ['merge_branch: success, empty and refusals', mergeBranchScenario],
  ['pr_state: every transition and refusal', prStateScenario]
];

async function prScenario(rec: Recorder): Promise<void> {
  const bench = await workbench({ protection: 'none', cast: { author: merger, colleague: editor } });
  const author = of(bench, 'author');
  await pushed(bench, 'author', 'own', () => ({ c: category('电脑') }));
  await pushed(bench, 'author', 'other', records => ({ ...records, o: category('其他') }));
  await pushed(bench, 'author', 'long', records => ({ ...records, l: category('长') }));
  await pushed(bench, 'colleague', 'theirs', records => ({ ...records, k: category('键盘') }));
  const { head } = await trunk(bench);
  await act(bench, author, { type: 'task', id: 'empty', name: 'empty', expectedHead: head });
  await act(bench, 'colleague', { type: 'task', id: 'their-empty', name: 'their-empty', expectedHead: head });
  await landed(bench, 'author', 'merged', records => ({ ...records, m: category('显示器') }));
  await pushed(bench, 'author', 'archived', records => ({ ...records, a: category('归档') }));
  await act(bench, author, { type: 'archive_task', taskId: 'archived', expectedRevision: 0 });
  await pushed(bench, 'author', 'deleted', records => ({ ...records, d: category('删除') }));
  await act(bench, author, { type: 'delete_task', taskId: 'deleted', expectedRevision: 0 });
  const succeeded = await pushed(bench, 'author', 'succeeded', records => ({ ...records, x: category('接替') }));
  await act(bench, author, {
    type: 'succeed',
    id: 'successor',
    taskId: 'succeeded',
    expectedHead: succeeded,
    base: (await trunk(bench)).head,
    commits: []
  });
  const pr = (id: string, taskId: string, title = taskId, extra: Record<string, unknown> = {}) => ({
    type: 'pr',
    id,
    taskId,
    title,
    description: '',
    target: 'shared',
    ...extra
  });
  await rec.command(bench, 'pr', 'author', pr('draft-own', 'own', '调价'));
  await rec.command(bench, 'pr with a taken id', 'author', pr('draft-own', 'other'));
  await rec.command(bench, 'pr on a branch with an open request', 'author', pr('second-own', 'own'));
  await rec.command(bench, 'pr on an unpushed branch', 'author', pr('draft-empty', 'empty'));
  await rec.command(bench, "pr on a colleague's branch", 'author', pr('draft-theirs', 'theirs'));
  await rec.command(bench, "pr on a colleague's unpushed branch", 'author', pr('draft-their-empty', 'their-empty'));
  await rec.command(bench, 'pr on a merged branch', 'author', pr('draft-merged', 'merged'));
  await rec.command(bench, 'pr on an archived branch', 'author', pr('draft-archived', 'archived'));
  await rec.command(bench, 'pr on a deleted branch', 'author', pr('draft-deleted', 'deleted'));
  await rec.command(bench, 'pr on a succeeded branch', 'author', pr('draft-succeeded', 'succeeded'));
  await rec.command(bench, 'pr on an unknown branch', 'author', pr('draft-unknown', 'unknown'));
  await rec.command(bench, 'pr targeting another branch', 'author', pr('draft-other', 'other', 'x', { target: 'tasks/own' }));
  await rec.command(bench, 'pr with a blank title', 'author', pr('draft-other', 'other', '   '));
  // 标题让出合并消息的前缀：`Merge <标题>` 不超过 10000 个字符（构建计划 C20、P4）
  await rec.command(bench, 'pr with the longest title', 'author', pr('draft-long', 'long', '题'.repeat(9994), { description: '述'.repeat(10000) }));
  await rec.command(bench, 'pr with a title one character too long', 'author', pr('draft-other', 'other', '题'.repeat(9995)));
}

async function submitScenario(rec: Recorder): Promise<void> {
  const bench = await workbench({ cast: { author: editor, colleague: editor, reviewer, merger } });
  await protect(bench, []);
  await landed(bench, 'admin', 'seed', () => ({ c: category('电脑'), u: category('唯一') }));
  await protect(bench, [stage(bench, 'review', '审核')]);
  const author = of(bench, 'author');
  const source = await pushed(bench, 'author', 'own', records => ({ ...records, n: category('新') }));
  await pushed(bench, 'author', 'drafted', records => ({ ...records, f: category('草稿') }));
  await act(bench, author, { type: 'pr', id: 'draft-drafted', taskId: 'drafted', title: '旧标题', description: '', target: 'shared' });
  await pushed(bench, 'author', 'clash', records => ({ ...records, c: category('笔记本') }));
  await pushed(bench, 'author', 'dupe', records => ({ ...records, v: category('唯一') }));
  await pushed(bench, 'colleague', 'theirs', records => ({ ...records, k: category('键盘') }));
  const { head } = await trunk(bench);
  await act(bench, author, { type: 'task', id: 'empty', name: 'empty', expectedHead: head });
  await pushed(bench, 'author', 'archived', records => ({ ...records, a: category('归档') }));
  await act(bench, author, { type: 'archive_task', taskId: 'archived', expectedRevision: 0 });
  // 主干上同一字段改成别的值：送审之后的合并预览有冲突
  await protect(bench, []);
  await landed(bench, 'admin', 'move', records => ({ ...records, c: category('台式机') }));
  await protect(bench, [stage(bench, 'review', '审核')]);
  const submit = (id: string, taskId: string, expectedSource: string, title = taskId) => ({
    type: 'submit',
    id,
    taskId,
    title,
    description: '说明',
    expectedSource
  });
  await rec.command(bench, 'submit', 'author', submit('pr-own', 'own', source, '调价'));
  await rec.command(bench, 'submit with a stale source', 'author', submit('pr-x', 'clash', 'clash-0'));
  await rec.command(bench, 'submit while the request is in review', 'author', submit('pr-again', 'own', source));
  await rec.command(bench, 'submit with a taken id', 'author', submit('pr-own', 'dupe', 'dupe-1'));
  await rec.command(bench, 'submit a draft under another id', 'author', submit('pr-drafted', 'drafted', 'drafted-1'));
  await rec.command(bench, 'submit a draft', 'author', submit('draft-drafted', 'drafted', 'drafted-1', '新标题'));
  await rec.command(bench, 'submit with conflicts', 'author', submit('pr-clash', 'clash', 'clash-1'));
  await rec.command(bench, 'submit with failing checks', 'author', submit('pr-dupe', 'dupe', 'dupe-1'));
  await rec.command(bench, 'submit an unpushed branch', 'author', submit('pr-empty', 'empty', head));
  await rec.command(bench, "submit a colleague's branch", 'author', submit('pr-theirs', 'theirs', 'theirs-1'));
  await rec.command(bench, 'submit an archived branch', 'author', submit('pr-archived', 'archived', 'archived-1'));
  await rec.command(bench, 'submit by a viewer of the branch', 'reviewer', submit('pr-viewer', 'own', source));
  await approved(bench, 'reviewer', 'pr-own');
  await mergedBy(bench, 'merger', 'pr-own');
  await rec.command(bench, 'submit a merged branch', 'author', submit('pr-merged', 'own', source));
}

async function submitWithoutReview(rec: Recorder): Promise<void> {
  const bench = await workbench({ protection: 'none', cast: { author: editor, merger, second: merger } });
  const source = await pushed(bench, 'author', 'own', () => ({ c: category('电脑') }));
  await rec.command(bench, 'submit asks the mergers', 'author', {
    type: 'submit',
    id: 'pr-own',
    taskId: 'own',
    title: '请求合并',
    description: '',
    expectedSource: source
  });
  await rec.command(bench, 'merge the requested change', 'merger', {
    type: 'merge',
    prId: 'pr-own',
    candidateId: (await request(bench, 'pr-own')).candidateId,
    expectedSource: source,
    expectedTarget: (await request(bench, 'pr-own')).target
  });
}

async function mergeBranchScenario(rec: Recorder): Promise<void> {
  const bench = await workbench({ protection: 'none', cast: { author: merger, plain: editor, colleague: merger, critic: reviewer } });
  const author = of(bench, 'author');
  await landed(bench, 'admin', 'seed', () => ({ c: category('电脑'), u: category('唯一') }));
  const own = await pushed(bench, 'author', 'own', records => ({ ...records, n: category('新') }));
  const plain = await pushed(bench, 'plain', 'plain', records => ({ ...records, p: category('普通') }));
  const theirs = await pushed(bench, 'colleague', 'theirs', records => ({ ...records, k: category('键盘') }));
  const clash = await pushed(bench, 'author', 'clash', records => ({ ...records, c: category('笔记本') }));
  const dupe = await pushed(bench, 'author', 'dupe', records => ({ ...records, v: category('唯一') }));
  const drafted = await pushed(bench, 'author', 'drafted', records => ({ ...records, f: category('草稿') }));
  await act(bench, author, { type: 'pr', id: 'draft-drafted', taskId: 'drafted', title: '草稿', description: '', target: 'shared' });
  // 插入又删掉同一行：分支上的修改已全部在主干上
  const { head: base, records: baseRecords } = await trunk(bench);
  await act(bench, author, { type: 'task', id: 'netzero', name: 'netzero', expectedHead: base });
  await act(bench, author, {
    type: 'upload',
    taskId: 'netzero',
    expectedHead: base,
    register: null,
    commits: [
      version(bench, author, 'nz-1', base, baseRecords, { ...baseRecords, z: category('临时') }),
      version(bench, author, 'nz-2', 'nz-1', { ...baseRecords, z: category('临时') }, baseRecords)
    ]
  });
  await act(bench, author, { type: 'task', id: 'empty', name: 'empty', expectedHead: base });
  // 退回修改与必须处理的讨论记在这条分支更早、已关闭的变更请求上（按分支延续，C12）
  const sentBack = await submitted(bench, 'author', 'sent-back', records => ({ ...records, s: category('退回') }));
  const sentPr = await request(bench, sentBack);
  await act(bench, 'critic', {
    type: 'review',
    prId: sentBack,
    candidateId: sentPr.candidateId,
    expectedSource: sentPr.source,
    decision: 'request_changes',
    reason: '不行',
    expectedRevision: 0
  });
  await act(bench, author, { type: 'pr_state', prId: sentBack, status: 'closed', expectedRevision: sentPr.revision });
  const threaded = await submitted(bench, 'author', 'threaded', records => ({ ...records, t: category('讨论') }));
  const threadPr = await request(bench, threaded);
  await act(bench, 'critic', {
    type: 'thread',
    id: 'must',
    prId: threaded,
    candidateId: threadPr.candidateId,
    recordId: 't',
    field: 'name',
    body: '先说清楚',
    required: true,
    mentions: []
  });
  await act(bench, author, { type: 'pr_state', prId: threaded, status: 'closed', expectedRevision: threadPr.revision });
  await protect(bench, []);
  await landed(bench, 'admin', 'move', records => ({ ...records, c: category('台式机') }));
  const mergeBranch = (taskId: string, expectedSource: string, title = taskId) => ({
    type: 'merge_branch',
    taskId,
    title,
    description: '',
    expectedSource
  });
  await rec.command(bench, 'merge_branch', 'author', mergeBranch('own', own, '调价'));
  await rec.command(bench, 'merge_branch on a merged branch', 'author', mergeBranch('own', own));
  await rec.command(bench, 'merge_branch on an unpushed branch', 'author', mergeBranch('empty', base));
  await rec.command(bench, 'merge_branch with no net change', 'author', mergeBranch('netzero', 'nz-2'));
  await rec.command(bench, 'merge_branch without the merge permission', 'plain', mergeBranch('plain', plain));
  await rec.command(bench, "merge_branch on a colleague's branch", 'author', mergeBranch('theirs', theirs));
  await rec.command(bench, 'merge_branch with a stale source', 'author', mergeBranch('dupe', clash));
  await rec.command(bench, 'merge_branch with an open draft', 'author', mergeBranch('drafted', drafted));
  await rec.command(bench, 'merge_branch with conflicts', 'author', mergeBranch('clash', clash));
  await rec.command(bench, 'merge_branch with failing checks', 'author', mergeBranch('dupe', dupe));
  await rec.command(bench, 'merge_branch sent back on an earlier request', 'author', mergeBranch('sent-back', 'sent-back-1'));
  await rec.command(bench, 'merge_branch with a required thread on an earlier request', 'author', mergeBranch('threaded', 'threaded-1'));
  await protect(bench, [stage(bench, 'review', '审核')]);
  await rec.command(bench, 'merge_branch under review', 'author', mergeBranch('theirs', theirs));
}

async function prStateScenario(rec: Recorder): Promise<void> {
  const bench = await workbench({ cast: { author: editor, merger, reviewer } });
  const author = of(bench, 'author');
  await pushed(bench, 'author', 't1', () => ({ c: category('电脑') }));
  await act(bench, author, { type: 'pr', id: 'pr-t1', taskId: 't1', title: '调价', description: '', target: 'shared' });
  const state = (prId: string, status: string, expectedRevision: number) => ({
    type: 'pr_state',
    prId,
    status,
    expectedRevision
  });
  await rec.command(bench, 'draft to review', 'author', state('pr-t1', 'review', 0));
  await rec.command(bench, 'review to review', 'author', state('pr-t1', 'review', 1));
  await rec.command(bench, 'stale revision', 'author', state('pr-t1', 'draft', 0));
  await rec.command(bench, 'by a reviewer who cannot manage', 'reviewer', state('pr-t1', 'draft', 1));
  await act(bench, 'merger', { type: 'auto_merge', prId: 'pr-t1', enabled: true, expectedRevision: 1 });
  await rec.command(bench, 'review to draft clears auto-merge', 'author', state('pr-t1', 'draft', 2));
  await rec.command(bench, 'draft to closed', 'author', state('pr-t1', 'closed', 3));
  await rec.command(bench, 'closed to draft', 'author', state('pr-t1', 'draft', 4));
  await rec.command(bench, 'draft to review again', 'merger', state('pr-t1', 'review', 5));
  await act(bench, 'merger', { type: 'auto_merge', prId: 'pr-t1', enabled: true, expectedRevision: 6 });
  await rec.command(bench, 'review to closed clears auto-merge', 'author', state('pr-t1', 'closed', 7));
  await rec.command(bench, 'closed to review', 'author', state('pr-t1', 'review', 8));
  await rec.command(bench, 'review to closed', 'merger', state('pr-t1', 'closed', 9));
  await act(bench, author, { type: 'pr', id: 'pr2-t1', taskId: 't1', title: '第二条', description: '', target: 'shared' });
  await rec.command(bench, 'reopen while another request is open', 'author', state('pr-t1', 'review', 10));
  await rec.command(bench, 'reopen as draft while another request is open', 'author', state('pr-t1', 'draft', 10));
  // 第二条送审、批准、合并之后：已合并的不能改，同一分支上已关闭的那条不能重开
  await act(bench, author, state('pr2-t1', 'review', 0));
  await approved(bench, 'reviewer', 'pr2-t1');
  await mergedBy(bench, 'merger', 'pr2-t1');
  const mergedRevision = (await request(bench, 'pr2-t1')).revision;
  await rec.command(bench, 'close a merged request', 'author', state('pr2-t1', 'closed', mergedRevision));
  await rec.command(bench, 'reopen on a merged branch', 'author', state('pr-t1', 'review', 10));
  await pushed(bench, 'author', 't2', records => ({ ...records, a: category('归档') }));
  await act(bench, author, { type: 'pr', id: 'pr-t2', taskId: 't2', title: '归档', description: '', target: 'shared' });
  await act(bench, author, state('pr-t2', 'closed', 0));
  await act(bench, author, { type: 'archive_task', taskId: 't2', expectedRevision: 0 });
  await rec.command(bench, 'reopen on an archived branch', 'author', state('pr-t2', 'review', 1));
  await rec.command(bench, 'unknown request', 'author', state('pr-unknown', 'closed', 0));
}

// ---------------------------------------------------------------------------------------------------------------------
// 合并预览：candidate
// ---------------------------------------------------------------------------------------------------------------------

const resolution = (key: string, choice: Resolution['choice'], value?: unknown) =>
  value === undefined ? { key, choice } : { key, choice, value };

async function candidateScenario(rec: Recorder): Promise<void> {
  const bench = await workbench({ cast: { author: editor, reviewer, merger } });
  await protect(bench, []);
  await landed(bench, 'admin', 'seed', () => ({ c: category('电脑'), d: category('显示器') }));
  await protect(bench, [stage(bench, 'review', '审核')]);
  const author = of(bench, 'author');
  const prId = await submitted(bench, 'author', 't1', records => {
    const { d: _gone, ...rest } = records;
    return { ...rest, c: category('笔记本') };
  });
  const clean = await submitted(bench, 'author', 't2', records => ({ ...records, f: category('新分类') }));
  await pushed(bench, 'author', 't3', records => ({ ...records, g: category('草稿') }));
  await act(bench, author, { type: 'pr', id: 'pr-t3', taskId: 't3', title: '草稿', description: '', target: 'shared' });
  // 讨论锚在当前合并预览的记录 c 上，已解决；之后新的预览里 c 变了，讨论重新打开
  const first = await request(bench, prId);
  await act(bench, 'reviewer', {
    type: 'thread',
    id: 'about-c',
    prId,
    candidateId: first.candidateId,
    recordId: 'c',
    field: 'name',
    body: '名称确认',
    required: true,
    mentions: []
  });
  await act(bench, author, { type: 'resolve_thread', threadId: 'about-c', resolved: true, expectedRevision: 0 });
  // 主干改了同一字段并改了分支删掉的记录：两处冲突（字段与整条记录）
  await protect(bench, []);
  await landed(bench, 'admin', 'move', records => ({ ...records, c: category('台式机'), d: category('显示屏') }));
  await protect(bench, [stage(bench, 'review', '审核')]);
  const revision = (await request(bench, prId)).revision;
  const candidate = (prId: string, expectedRevision: number, resolutions: unknown[] = []) => ({
    type: 'candidate',
    prId,
    expectedRevision,
    resolutions
  });
  await rec.command(bench, 'reviewer refresh with conflicts', 'reviewer', candidate(prId, revision));
  await rec.command(bench, 'reviewer refresh with resolutions', 'reviewer', candidate(prId, revision, [resolution('c/name', 'target')]));
  await rec.command(bench, 'reviewer refresh of a draft', 'reviewer', candidate('pr-t3', 0));
  await rec.command(bench, 'stale revision', 'author', candidate(prId, revision + 5));
  await rec.command(
    bench,
    'field key that is not an identifier',
    'author',
    candidate(prId, revision, [resolution('c/_name', 'source'), resolution('d/$record', 'target')])
  );
  await rec.command(bench, 'unknown resolution key', 'author', candidate(prId, revision, [resolution('zz/name', 'source')]));
  await rec.command(
    bench,
    'owner resolves a field with a custom value and a record with the target',
    'author',
    candidate(prId, revision, [resolution('c/name', 'custom', '笔记本电脑'), resolution('d/$record', 'target')])
  );
  await rec.command(bench, 'reviewer refresh of a current preview', 'reviewer', candidate(prId, revision + 1));
  await rec.command(
    bench,
    'merger resolves with the source',
    'merger',
    candidate(prId, revision + 1, [resolution('c/name', 'source'), resolution('d/$record', 'source')])
  );
  await rec.command(bench, 'reviewer refresh of a stale preview without conflicts', 'reviewer', candidate(clean, (await request(bench, clean)).revision));
  await act(bench, author, { type: 'pr_state', prId: 'pr-t3', status: 'closed', expectedRevision: 0 });
  await rec.command(bench, 'candidate on a closed request', 'author', candidate('pr-t3', 1));
  await rec.command(bench, 'candidate by a viewer of the request', 'admin', candidate('pr-unknown', 0));
  // 接替的新分支头就是新起点：改指过去的变更请求没有可预览的修改
  const { head: main } = await trunk(bench);
  await act(bench, author, { type: 'succeed', id: 't2-next', taskId: 't2', expectedHead: 't2-1', base: main, commits: [] });
  await rec.command(bench, 'candidate for a branch without pushed versions', 'author', candidate(clean, (await request(bench, clean)).revision));
}

// ---------------------------------------------------------------------------------------------------------------------
// 审核：review、dismiss；自动合并
// ---------------------------------------------------------------------------------------------------------------------

async function reviewScenario(rec: Recorder): Promise<void> {
  const bench = await workbench({
    cast: { author: editor, legal: reviewer, finance: reviewer, chief: reviewer, stranger: reviewer, merger, second: merger }
  });
  await protect(bench, []);
  await landed(bench, 'admin', 'seed', () => ({ c: category('电脑'), u: category('唯一') }));
  await protect(bench, [
    stage(bench, 'legal', '法务', ['legal']),
    stage(bench, 'finance', '财务', ['finance', 'second']),
    stage(bench, 'final', '终审', ['chief', 'merger'], ['legal', 'finance'])
  ]);
  const prId = await submitted(bench, 'author', 't1', records => ({ ...records, n: category('新') }));
  const pr = await request(bench, prId);
  const review = (who: string, data: Record<string, unknown> = {}) => ({
    type: 'review',
    prId,
    candidateId: pr.candidateId,
    expectedSource: pr.source,
    decision: 'approve',
    reason: '',
    expectedRevision: 0,
    ...data,
    by: who
  });
  const send = (step: string, data: Record<string, unknown>) => {
    const { by, ...command } = data;
    return rec.command(bench, step, String(by), command);
  };
  await send('final stage before its prerequisites', review('chief'));
  await send('approve without a preview', review('legal', { candidateId: null }));
  await send('stale source', review('legal', { expectedSource: 't1-0' }));
  await send('stale reviewer revision', review('legal', { expectedRevision: 3 }));
  await send('reviewer not listed in any stage', review('stranger'));
  await send('request changes without a reason', review('legal', { decision: 'request_changes', reason: '  ' }));
  await send('legal approves', review('legal'));
  await send('finance approves and the final stage becomes ready', review('finance'));
  await send('final approves', review('chief'));
  await send('a second finance approval', review('second'));
  await send('legal requests changes after approving', review('legal', { decision: 'request_changes', reason: '条款有误', expectedRevision: 1 }));
  // 作者本人（持有审核权）、版本作者与历任所有者不能审核
  const own = await submitted(bench, 'merger', 'by-merger', records => ({ ...records, m: category('合并者') }));
  const ownPr = await request(bench, own);
  await rec.command(bench, 'author reviews their own request', 'merger', {
    type: 'review',
    prId: own,
    candidateId: ownPr.candidateId,
    expectedSource: ownPr.source,
    decision: 'approve',
    reason: '',
    expectedRevision: 0
  });
  await act(bench, 'merger', { type: 'transfer_task', taskId: 'by-merger', toId: of(bench, 'second').id, expectedRevision: 0 });
  await act(bench, 'second', { type: 'answer_transfer', taskId: 'by-merger', accept: true, expectedRevision: 1 });
  await rec.command(bench, 'past owner reviews', 'merger', {
    type: 'review',
    prId: own,
    candidateId: ownPr.candidateId,
    expectedSource: ownPr.source,
    decision: 'approve',
    reason: '',
    expectedRevision: 0
  });
  // 旧预览：推送之后重新生成，审核旧的那一份
  await act(bench, 'author', {
    type: 'upload',
    taskId: 't1',
    expectedHead: 't1-1',
    register: null,
    commits: [version(bench, of(bench, 'author'), 't1-2', 't1-1', (await trunk(bench)).records, { ...(await trunk(bench)).records, n: category('更新') })]
  });
  await send('approve an outdated preview', review('finance', { expectedSource: 't1-2', expectedRevision: 1 }));
  await act(bench, 'author', { type: 'pr_state', prId, status: 'draft', expectedRevision: (await request(bench, prId)).revision });
  await send('review a draft', review('finance', { expectedSource: 't1-2', expectedRevision: 1 }));
  // 冲突与检查不通过的预览不能批准
  const clash = await submitted(bench, 'author', 'clash', records => ({ ...records, c: category('笔记本') }));
  const dupe = await submitted(bench, 'author', 'dupe', records => ({ ...records, v: category('唯一') }));
  await protect(bench, []);
  await landed(bench, 'admin', 'move', records => ({ ...records, c: category('台式机') }));
  await protect(bench, [stage(bench, 'legal', '法务', ['legal'])]);
  for (const [step, id] of [
    ['approve a preview with conflicts', clash],
    ['approve a preview with failing checks', dupe]
  ] as const) {
    const current = await request(bench, id);
    const fresh = current.candidateId ? current : await regenerate(bench, id);
    await rec.command(bench, step, 'legal', {
      type: 'review',
      prId: id,
      candidateId: fresh.candidateId,
      expectedSource: fresh.source,
      decision: 'approve',
      reason: '',
      expectedRevision: 0
    });
  }
}
/** 准备：分支所有者重新生成合并预览，返回新的状态。 */
async function regenerate(bench: Bench, prId: string) {
  const owner = String((await viewRow(bench, 'admin_prs', 'id = $3', [prId]))['author_id']);
  const who = [...bench.people.values()].find(item => item.id === owner);
  if (!who) throw new Error(`No author for ${prId}`);
  await act(bench, who, { type: 'candidate', prId, expectedRevision: (await request(bench, prId)).revision, resolutions: [] });
  return request(bench, prId);
}

async function manualValueScenario(rec: Recorder): Promise<void> {
  const bench = await workbench({ cast: { author: editor, merger, reviewer } });
  await protect(bench, []);
  await landed(bench, 'admin', 'seed', () => ({ c: category('电脑') }));
  await protect(bench, [stage(bench, 'review', '审核')]);
  const prId = await submitted(bench, 'author', 't1', records => ({ ...records, c: category('笔记本') }));
  await protect(bench, []);
  await landed(bench, 'admin', 'move', records => ({ ...records, c: category('台式机') }));
  await protect(bench, [stage(bench, 'review', '审核')]);
  const pr = await request(bench, prId);
  await act(bench, 'reviewer', {
    type: 'review',
    prId,
    candidateId: null,
    expectedSource: pr.source ?? 't1-1',
    decision: 'request_changes',
    reason: '再看看',
    expectedRevision: 0
  });
  await act(bench, 'merger', {
    type: 'candidate',
    prId,
    expectedRevision: pr.revision,
    resolutions: [resolution('c/name', 'custom', '一体机')]
  });
  const current = await request(bench, prId);
  await rec.command(bench, 'approve by the member who typed a value', 'merger', {
    type: 'review',
    prId,
    candidateId: current.candidateId,
    expectedSource: current.source,
    decision: 'approve',
    reason: '',
    expectedRevision: 0
  });
  await rec.command(bench, 'dismiss by the member who typed a value', 'merger', {
    type: 'dismiss',
    prId,
    reviewerId: of(bench, 'reviewer').id,
    reason: '已处理',
    expectedRevision: 1
  });
  await rec.command(bench, 'approve_merge by the member who typed a value', 'merger', {
    type: 'approve_merge',
    prId,
    candidateId: current.candidateId,
    expectedSource: current.source,
    expectedTarget: current.target,
    reason: '',
    expectedRevision: 0
  });
}

async function dismissScenario(rec: Recorder): Promise<void> {
  const bench = await workbench({ cast: { author: editor, reviewer, critic: reviewer, merger } });
  const first = await submitted(bench, 'author', 't1', () => ({ c: category('电脑') }));
  const pr = await request(bench, first);
  await act(bench, 'critic', {
    type: 'review',
    prId: first,
    candidateId: pr.candidateId,
    expectedSource: pr.source,
    decision: 'request_changes',
    reason: '不行',
    expectedRevision: 0
  });
  await act(bench, 'author', { type: 'pr_state', prId: first, status: 'closed', expectedRevision: pr.revision });
  await act(bench, 'author', { type: 'submit', id: 'pr-t1-again', taskId: 't1', title: '再送审', description: '', expectedSource: 't1-1' });
  const dismiss = (prId: string, reviewerName: string, expectedRevision: number, reason = '已沟通') => ({
    type: 'dismiss',
    prId,
    reviewerId: of(bench, reviewerName).id,
    reason,
    expectedRevision
  });
  await rec.command(bench, 'dismiss without manage', 'reviewer', dismiss(first, 'critic', 1));
  await rec.command(bench, 'dismiss with a stale revision', 'admin', dismiss(first, 'critic', 0));
  await rec.command(bench, 'dismiss a reviewer without a blocking review', 'admin', dismiss(first, 'reviewer', 0));
  await rec.command(bench, 'dismiss on the later request of the branch', 'admin', dismiss('pr-t1-again', 'critic', 1));
  await rec.command(bench, 'dismiss with a blank reason', 'admin', dismiss(first, 'critic', 1, '   '));
  await rec.command(bench, 'dismiss on the closed earlier request', 'admin', dismiss(first, 'critic', 1));
  await rec.command(bench, 'dismiss again', 'admin', dismiss(first, 'critic', 2));
  // 持有 manage 与 review 的作者不能撤销自己变更请求上的阻塞意见
  const own = await submitted(bench, 'admin', 'by-admin', records => ({ ...records, a: category('管理员') }));
  const ownPr = await request(bench, own);
  await act(bench, 'critic', {
    type: 'review',
    prId: own,
    candidateId: ownPr.candidateId,
    expectedSource: ownPr.source,
    decision: 'request_changes',
    reason: '不行',
    expectedRevision: 0
  });
  await rec.command(bench, 'dismiss on their own request', 'admin', dismiss(own, 'critic', 1));
  // 已合并的变更请求上不能撤销
  await approved(bench, 'reviewer', 'pr-t1-again');
  await mergedBy(bench, 'merger', 'pr-t1-again');
  await rec.command(bench, 'dismiss on a merged branch', 'admin', dismiss(first, 'critic', 2));
}

async function autoMergeScenario(rec: Recorder): Promise<void> {
  const bench = await workbench({ cast: { author: editor, reviewer, merger, second: merger, plain: editor } });
  const auto = (prId: string, enabled: boolean, expectedRevision: number) => ({
    type: 'auto_merge',
    prId,
    enabled,
    expectedRevision
  });
  const on = await submitted(bench, 'author', 'on', () => ({ c: category('电脑') }));
  await rec.command(bench, 'enable auto-merge', 'merger', auto(on, true, 0));
  await rec.command(bench, 'enable twice', 'merger', auto(on, true, 1));
  await rec.command(bench, 'stale revision', 'merger', auto(on, false, 0));
  await rec.command(bench, 'without the merge permission', 'plain', auto(on, false, 1));
  const pr = await request(bench, on);
  await rec.command(bench, 'last approval merges automatically', 'reviewer', {
    type: 'review',
    prId: on,
    candidateId: pr.candidateId,
    expectedSource: pr.source,
    decision: 'approve',
    reason: '',
    expectedRevision: 0
  });
  const lapse = await submitted(bench, 'author', 'lapse', records => ({ ...records, l: category('失效') }));
  await act(bench, 'second', auto(lapse, true, 0));
  await setTeamMember(pool, bench.teamId, of(bench, 'admin'), of(bench, 'second').id, editor);
  const lapsePr = await request(bench, lapse);
  await rec.command(bench, 'approval after the enabler lost merge lapses', 'reviewer', {
    type: 'review',
    prId: lapse,
    candidateId: lapsePr.candidateId,
    expectedSource: lapsePr.source,
    decision: 'approve',
    reason: '',
    expectedRevision: 0
  });
  const off = await submitted(bench, 'author', 'off', records => ({ ...records, o: category('关闭') }));
  await act(bench, 'merger', auto(off, true, 0));
  await rec.command(bench, 'disable by another merger', 'admin', auto(off, false, 1));
  await rec.command(bench, 'disable when off', 'merger', auto(off, false, 2));
  await act(bench, 'merger', auto(off, true, 2));
  await rec.command(bench, 'disable by the enabler', 'merger', auto(off, false, 3));
  await pushed(bench, 'author', 'drafted', records => ({ ...records, d: category('草稿') }));
  await act(bench, 'author', { type: 'pr', id: 'draft-drafted', taskId: 'drafted', title: '草稿', description: '', target: 'shared' });
  await rec.command(bench, 'enable on a draft', 'merger', auto('draft-drafted', true, 0));
  await act(bench, 'author', { type: 'pr_state', prId: 'draft-drafted', status: 'closed', expectedRevision: 0 });
  await rec.command(bench, 'enable on a closed request', 'merger', auto('draft-drafted', true, 1));
  await protect(bench, []);
  await rec.command(bench, 'enable under no review', 'merger', auto(off, true, (await request(bench, off)).revision));
}

// ---------------------------------------------------------------------------------------------------------------------
// 合并：merge、approve_merge；来源链过长；保留批准
// ---------------------------------------------------------------------------------------------------------------------

async function mergeScenario(rec: Recorder): Promise<void> {
  const bench = await workbench({ cast: { author: editor, reviewer, critic: reviewer, merger } });
  await protect(bench, []);
  await landed(bench, 'admin', 'seed', () => ({ c: category('电脑'), u: category('唯一'), e: category('旧') }));
  await protect(bench, [stage(bench, 'review', '审核')]);
  const author = of(bench, 'author');
  const ready = await submitted(bench, 'author', 'ready', records => ({ ...records, n: category('新') }));
  await approved(bench, 'reviewer', ready);
  const missing = await submitted(bench, 'author', 'missing', records => ({ ...records, mi: category('缺批准') }));
  const blocked = await submitted(bench, 'author', 'blocked', records => ({ ...records, b: category('退回') }));
  const both = await submitted(bench, 'author', 'both', records => ({ ...records, bo: category('两者') }));
  const threaded = await submitted(bench, 'author', 'threaded', records => ({ ...records, t: category('讨论') }));
  const sameAsMain = await submitted(bench, 'author', 'same', records => ({ ...records, e: category('新值') }));
  const clashing = await submitted(bench, 'author', 'clashing', records => ({ ...records, c: category('笔记本') }));
  const clashDupe = await submitted(bench, 'author', 'clash-dupe', records => ({ ...records, c: category('平板'), w: category('唯一') }));
  const dupe = await submitted(bench, 'author', 'dupe', records => ({ ...records, v: category('唯一') }));
  const stale = await submitted(bench, 'author', 'stale', records => ({ ...records, st: category('过期') }));
  await approved(bench, 'reviewer', stale);
  await pushed(bench, 'author', 'drafted', records => ({ ...records, d: category('草稿') }));
  await act(bench, author, { type: 'pr', id: 'draft-drafted', taskId: 'drafted', title: '草稿', description: '', target: 'shared' });
  for (const id of [blocked, both]) {
    const pr = await request(bench, id);
    await act(bench, 'critic', {
      type: 'review',
      prId: id,
      candidateId: pr.candidateId,
      expectedSource: pr.source,
      decision: 'request_changes',
      reason: '不行',
      expectedRevision: 0
    });
  }
  for (const id of [threaded, both]) {
    const pr = await request(bench, id);
    await act(bench, 'critic', {
      type: 'thread',
      id: `must-${id}`,
      prId: id,
      candidateId: pr.candidateId,
      recordId: null,
      field: null,
      body: '先说清楚',
      required: true,
      mentions: []
    });
  }
  // 主干前进：same 的修改已在主干上；clashing、clash-dupe 与主干同字段冲突；stale 的预览过期
  await protect(bench, []);
  await landed(bench, 'admin', 'move', records => ({ ...records, c: category('台式机'), e: category('新值') }));
  await protect(bench, [stage(bench, 'review', '审核')]);
  for (const id of [sameAsMain, clashing, clashDupe, dupe, missing, blocked, both, threaded]) await regenerate(bench, id);
  await approved(bench, 'reviewer', sameAsMain);
  await approved(bench, 'reviewer', both);
  await approved(bench, 'reviewer', threaded);
  await approved(bench, 'reviewer', ready);
  const merge = async (step: string, prId: string, who = 'merger', override: Record<string, unknown> = {}) => {
    const pr = await request(bench, prId);
    return rec.command(bench, step, who, {
      type: 'merge',
      prId,
      candidateId: pr.candidateId ?? 'none',
      expectedSource: pr.source ?? 'none',
      expectedTarget: pr.target ?? 'none',
      ...override
    });
  };
  await merge('merge a draft', 'draft-drafted');
  await merge('merge a draft with a stale source', 'draft-drafted', 'merger', { expectedSource: 'drafted-0' });
  await merge('merge without the merge permission', ready, 'reviewer');
  await merge('merge an unknown request', 'pr-unknown');
  const old = await viewRow(bench, 'admin_candidates', 'pr_id = $3 ORDER BY seq LIMIT 1', [missing]);
  await merge('merge a preview that is not the current one', missing, 'merger', { candidateId: old['id'] });
  await merge('merge a stale preview', stale);
  await merge('merge a stale preview of a blocked request', stale, 'merger', {});
  await merge('merge with conflicts', clashing);
  await merge('merge with conflicts and a stale source', clashing, 'merger', { expectedSource: 'clashing-0' });
  await merge('merge with conflicts and failing checks', clashDupe);
  await merge('merge with failing checks', dupe);
  await merge('merge with failing checks and a stale source', dupe, 'merger', { expectedSource: 'dupe-0' });
  await merge('merge with no changes left', sameAsMain);
  await merge('merge with no changes and no approval', sameAsMain, 'merger', {});
  await merge('merge a sent-back request', blocked);
  await merge('merge sent back and with a required thread', both);
  await merge('merge with a required thread', threaded);
  await merge('merge without approval', missing);
  await merge('merge with a stale source', ready, 'merger', { expectedSource: 'ready-0' });
  await merge('merge with a stale target', ready, 'merger', { expectedTarget: 'none' });
  await merge('merge without approval and a stale target', missing, 'merger', { expectedTarget: 'none' });
  await merge('merge', ready);
  await merge('merge again', ready);
}

async function approveMergeScenario(rec: Recorder): Promise<void> {
  const bench = await workbench({ cast: { author: editor, reviewer, merger, second: merger } });
  const approveMerge = async (step: string, prId: string, who: string, override: Record<string, unknown> = {}) => {
    const pr = await request(bench, prId);
    return rec.command(bench, step, who, {
      type: 'approve_merge',
      prId,
      candidateId: pr.candidateId,
      expectedSource: pr.source,
      expectedTarget: pr.target,
      reason: '',
      expectedRevision: 0,
      ...override
    });
  };
  const first = await submitted(bench, 'author', 't1', () => ({ c: category('电脑') }));
  await approveMerge('approve_merge without the merge permission', first, 'reviewer');
  await approveMerge('approve_merge with a stale source', first, 'merger', { expectedSource: 't1-0' });
  await approveMerge('approve_merge with a stale reviewer revision', first, 'merger', { expectedRevision: 2 });
  await approveMerge('approve_merge', first, 'merger');
  const own = await submitted(bench, 'merger', 'by-merger', records => ({ ...records, m: category('自己') }));
  await approveMerge('approve_merge on their own request', own, 'merger');
  // 两人批准的阶段：批准之后仍缺一人，整条拒绝、批准也不留
  await protect(bench, [{ id: 'pair', name: '双人', minimum: 2, reviewers: [], after: [] }]);
  const pair = await submitted(bench, 'author', 'pair', records => ({ ...records, p: category('双人') }));
  await approveMerge('approve_merge when the stage still needs another approval', pair, 'second');
  await approved(bench, 'reviewer', pair);
  await approveMerge('approve_merge with the last approval', pair, 'second');
  // 前置阶段没完成：批准就被拒
  await protect(bench, [stage(bench, 'first', '初审', ['reviewer']), stage(bench, 'last', '终审', ['second'], ['first'])]);
  const staged = await submitted(bench, 'author', 'staged', records => ({ ...records, s: category('分阶段') }));
  await approveMerge('approve_merge before the prerequisite stage', staged, 'second');
}

async function lineageScenario(rec: Recorder): Promise<void> {
  const bench = await workbench({ protection: 'none', cast: { author: merger } });
  const author = of(bench, 'author');
  let head = await pushed(bench, 'author', 'b0', () => ({ c: category('电脑') }));
  let records: Records = { c: category('电脑') };
  for (let index = 1; index <= 101; index++) {
    const after = { ...records, [`r${index}`]: category(`第${index}层`) };
    const commit = version(bench, author, `b${index}-1`, head, records, after);
    await act(bench, author, { type: 'fork', id: `b${index}`, name: `b${index}`, taskId: `b${index - 1}`, expectedHead: head, commits: [commit] });
    head = commit.commitId;
    records = after;
  }
  await rec.command(bench, 'merge_branch with a lineage over the limit', 'author', {
    type: 'merge_branch',
    taskId: 'b101',
    title: '太深',
    description: '',
    expectedSource: head
  });
  await rec.command(bench, 'submit with a lineage over the limit', 'author', {
    type: 'submit',
    id: 'pr-b101',
    taskId: 'b101',
    title: '太深',
    description: '',
    expectedSource: head
  });
  const pr = await request(bench, 'pr-b101');
  await rec.command(bench, 'merge with a lineage over the limit', 'author', {
    type: 'merge',
    prId: 'pr-b101',
    candidateId: pr.candidateId,
    expectedSource: pr.source,
    expectedTarget: pr.target
  });
}

async function keepApprovalsScenario(rec: Recorder): Promise<void> {
  for (const keep of [true, false]) {
    const bench = await workbench({ cast: { author: editor, reviewer, merger } });
    await protect(bench, [stage(bench, 'review', '审核')], keep);
    const prId = await submitted(bench, 'author', 't1', () => ({ c: category('电脑') }));
    await approved(bench, 'reviewer', prId);
    // 主干干净地前进（不碰这条分支的记录）
    await protect(bench, []);
    await landed(bench, 'admin', 'other', records => ({ ...records, o: category('别处') }));
    await protect(bench, [stage(bench, 'review', '审核')], keep);
    const label = keep ? 'keeping approvals' : 'without keeping approvals';
    await rec.command(bench, `reviewer refresh after a clean advance ${label}`, 'reviewer', {
      type: 'candidate',
      prId,
      expectedRevision: (await request(bench, prId)).revision,
      resolutions: []
    });
    const pr = await request(bench, prId);
    await rec.command(bench, `merge after a clean advance ${label}`, 'merger', {
      type: 'merge',
      prId,
      candidateId: pr.candidateId,
      expectedSource: pr.source,
      expectedTarget: pr.target
    });
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// 主干保护与数据模式：policy、schema
// ---------------------------------------------------------------------------------------------------------------------

async function policyScenario(rec: Recorder): Promise<void> {
  const bench = await workbench({ cast: { author: editor, reviewer, second: reviewer, watcher: viewer } });
  const policy = (stages: readonly Stage[], expectedVersion: number, keepApprovals?: boolean) => ({
    type: 'policy',
    stages,
    expectedVersion,
    ...(keepApprovals === undefined ? {} : { keepApprovals })
  });
  const legal = stage(bench, 'legal', '法务', ['reviewer']);
  const finance = stage(bench, 'finance', '财务', ['second']);
  const final = stage(bench, 'final', '终审', [], ['legal', 'finance']);
  await rec.command(bench, 'staged with parallel stages keeping approvals', 'admin', policy([legal, finance, final], 1, true));
  await rec.command(bench, 'keepApprovals omitted keeps the current setting', 'admin', policy([legal, finance], 2));
  await rec.command(bench, 'turn keepApprovals off', 'admin', policy([legal, finance], 3, false));
  await rec.command(bench, 'no review', 'admin', policy([], 4));
  await rec.command(bench, 'no review keeping approvals', 'admin', policy([], 5, true));
  await rec.command(bench, 'back to review', 'admin', policy([stage(bench, 'review', '审核')], 5));
  await rec.command(bench, 'stale version', 'admin', policy([], 1));
  await rec.command(bench, 'by a member without manage', 'author', policy([], 6));
  await rec.command(bench, 'duplicate stage ids', 'admin', policy([legal, { ...finance, id: 'legal' }], 6));
  await rec.command(bench, 'prerequisite after the stage', 'admin', policy([{ ...legal, after: ['finance'] }, finance], 6));
  await rec.command(bench, 'designated reviewer without review', 'admin', policy([stage(bench, 'x', '查看者', ['watcher'])], 6));
  await rec.command(bench, 'minimum zero', 'admin', policy([{ ...legal, minimum: 0 }], 6));
  await rec.command(bench, 'minimum over one hundred', 'admin', policy([{ ...legal, minimum: 101 }], 6));
  // 阶段只按标识区分：同名不同标识照收；阶段名的上限与命令文本相同（构建计划 C20、P4）
  await rec.command(bench, 'duplicate stage names with distinct ids', 'admin', policy([legal, { ...finance, name: '法务' }], 6));
  await rec.command(bench, 'the longest stage name', 'admin', policy([{ ...legal, name: '阶'.repeat(10000) }], 7));
  await rec.command(bench, 'a stage name one character too long', 'admin', policy([{ ...legal, name: '阶'.repeat(10001) }], 8));
}

async function schemaScenario(rec: Recorder): Promise<void> {
  const bench = await workbench({ cast: { watcher: viewer } });
  await protect(bench, []);
  await landed(bench, 'admin', 'seed', () => ({ c: category('电脑') }));
  const stranger = await outsider(bench, 'stranger');
  const next = parseSchemaManifest({ ...assetSchema, schemaVersion: 2 });
  const session = (expectedVersion: number) => ({ type: 'schema', schema: next, expectedVersion });
  await rec.command(bench, 'schema by the admin session', 'admin', session(1));
  await rec.command(bench, 'schema by a viewer', 'watcher', session(1));
  await rec.command(bench, 'schema by a non-member', stranger.name, session(1));
  await rec.command(bench, 'schema with a stale version by the admin session', 'admin', session(7));
  const register = (step: string, schema: unknown, releaseId: string, dryRun: boolean) =>
    rec.work(bench, step, 'deploy', { schemaVersion: (schema as { schemaVersion: number }).schemaVersion, releaseId, dryRun }, async () => {
      try {
        return {
          result: await repository.registerSchema({ teamId: bench.teamId, appId: bench.appId, schema: schema as SchemaManifest, releaseId, dryRun })
        };
      } catch (error) {
        return refusal(error);
      }
    });
  await register('deploy dry run', next, 'r1', true);
  await register('deploy registration', next, 'r1', false);
  await register('deploy rerun with the same content', next, 'r1', false);
  await register('deploy same version with other content', { ...next, entities: next.entities.slice(0, 2) }, 'r2', false);
  const withoutCategories = parseSchemaManifest({
    schemaVersion: 3,
    entities: next.entities.filter(entity => entity.entity !== 'AssetCategory')
  });
  await register('deploy that existing records do not fit', withoutCategories, 'r3', false);
}

// ---------------------------------------------------------------------------------------------------------------------
// 目录：合并即发布（AC#11）
// ---------------------------------------------------------------------------------------------------------------------

async function catalogScenario(rec: Recorder): Promise<void> {
  // 部署的工作台是按团队标识排序的第一个工作区（迁移 202612130282）：团队标识以 0 开头，排在其余场景之前
  const deployed = await workbench({ protection: 'none', schema: productSchema, teamId: `0${randomUUID().slice(1)}` });
  const second = await workbench({ protection: 'none', schema: productSchema, teamId: `f${randomUUID().slice(1)}` });
  const lamp = randomUUID();
  const sample = randomUUID();
  for (const bench of [deployed, second]) {
    bench.labels.set(lamp, '<item:lamp>');
    bench.labels.set(sample, '<item:sample>');
    bench.catalogIds.push(lamp, sample);
  }
  const item = (fields: Record<string, unknown>): DataRow => ({ entity: 'CatalogItem', fields: fields as DataRow['fields'] });
  const branchOn = async (bench: Bench, taskId: string, edit: (records: Records) => Records) => {
    const who = of(bench, 'admin');
    const { head, records } = await trunk(bench);
    await act(bench, who, { type: 'task', id: taskId, name: taskId, expectedHead: head });
    const commit = version(bench, who, `${taskId}-1`, head, records, edit(structuredClone(records)));
    await act(bench, who, { type: 'upload', taskId, expectedHead: head, register: null, commits: [commit] });
    return commit.commitId;
  };
  const mergeBranch = (bench: Bench, taskId: string, source: string) =>
    rec.command(bench, `merge_branch ${taskId}`, 'admin', { type: 'merge_branch', taskId, title: taskId, description: '', expectedSource: source });
  await mergeBranch(
    deployed,
    'publish',
    await branchOn(deployed, 'publish', records => ({
      ...records,
      [lamp]: item({ name: '台灯', category: '家居', price: 99, cost: 40, visibility: 'public' }),
      [sample]: item({ name: '样品', category: '家居', price: 10, cost: 3, visibility: 'internal' })
    }))
  );
  const reprice = await branchOn(deployed, 'reprice', records => ({
    ...records,
    [lamp]: item({ ...records[lamp].fields, price: 89 })
  }));
  await act(deployed, 'admin', { type: 'submit', id: 'pr-reprice', taskId: 'reprice', title: '调价', description: '', expectedSource: reprice });
  const pr = await request(deployed, 'pr-reprice');
  await rec.command(deployed, 'merge a price change', 'admin', {
    type: 'merge',
    prId: 'pr-reprice',
    candidateId: pr.candidateId,
    expectedSource: pr.source,
    expectedTarget: pr.target
  });
  await mergeBranch(
    deployed,
    'bad-id',
    await branchOn(deployed, 'bad-id', records => ({
      ...records,
      'NOT-A-UUID': item({ name: '坏', category: '家居', price: 1, visibility: 'public' })
    }))
  );
  await mergeBranch(
    deployed,
    'price-range',
    await branchOn(deployed, 'price-range', records => ({
      ...records,
      [randomUUID()]: item({ name: '天价', category: '家居', price: 100_000_000_000, visibility: 'public' })
    }))
  );
  await mergeBranch(
    second,
    'id-taken',
    await branchOn(second, 'id-taken', records => ({
      ...records,
      [lamp]: item({ name: '冒名', category: '家居', price: 5, visibility: 'public' })
    }))
  );
}

const reviewScenarios: readonly Scenario[] = [
  ['candidate: refresh, resolutions and refusals', candidateScenario],
  ['review: parallel stages, exclusions and refusals', reviewScenario],
  ['review: a member who typed a value cannot approve or dismiss', manualValueScenario],
  ['dismiss: branch-wide sent-back reviews and refusals', dismissScenario],
  ['auto_merge: on, off, merge on the last approval and lapse', autoMergeScenario]
];
const mergeScenarios: readonly Scenario[] = [
  ['merge: every condition refusal, pairs and success', mergeScenario],
  ['approve_merge: success, two audit rows and refusals', approveMergeScenario],
  ['merge: a lineage over the limit', lineageScenario],
  ['keepApprovals: a clean advance with and without keeping approvals', keepApprovalsScenario]
];
const governanceScenarios: readonly Scenario[] = [
  ['policy: keepApprovals variants and refusals', policyScenario],
  ['schema: session refusals and deploy registration', schemaScenario],
  ['catalog: merge publishes, refusals are readable', catalogScenario]
];
const scenarios: readonly Scenario[] = [
  // 目录场景要先建出排在第一的部署工作台
  ...governanceScenarios.filter(([name]) => name.startsWith('catalog')),
  ...uploadScenarios,
  ...requestScenarios,
  ...reviewScenarios,
  ...mergeScenarios,
  ...governanceScenarios.filter(([name]) => !name.startsWith('catalog'))
];

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-lifted-golden' });
  pool = db.pool;
  repository = new CollaborationRepository(pool);
  productSchema = parseSchemaManifest(
    JSON.parse(await readFile(new URL('../../../../schema/collaboration-schema.json', import.meta.url), 'utf8'))
  );
}, 180_000);

afterAll(async () => {
  await db?.stop();
});

describe('上移的 13 种命令经命令入口的金样（ADMIN-US-290 阶段 C，T1）', () => {
  it(capturing ? '录制金样' : '与金样逐项相同', { timeout: 900_000 }, async () => {
    const recorded: Record<string, unknown[]> = {};
    for (const [name, run] of scenarios) {
      const rec = new Recorder();
      await run(rec);
      recorded[name] = rec.normalised();
    }
    if (capturing) {
      await writeFile(goldenFile, `${JSON.stringify(recorded, null, 2)}\n`);
      return;
    }
    const golden = JSON.parse(await readFile(goldenFile, 'utf8')) as Record<string, unknown[]>;
    expect(Object.keys(recorded)).toEqual(Object.keys(golden));
    for (const name of Object.keys(golden)) expect(recorded[name], name).toEqual(golden[name]);
  });
});
