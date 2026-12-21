import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import * as prettier from 'prettier';
import { diffRecords } from '../changes.js';
import { taskCommit, testCreatedAt } from '../commit.testing.js';
import {
  CollaborationError,
  errorStatus,
  type ChangeSet,
  type Commit,
  type Identity,
  type Permission,
  type Records,
  type SchemaManifest
} from '../model.js';
import { rolePresets, type RoleId } from '../roles.js';
import { namespaceOf } from '../schema.js';
import { assetSchema } from '../schema.testing.js';
import { commandHandler, type CommandHandler } from './handler.js';
import { defaultQuota } from './quota.js';
import { adminBroadcastsOf, teamTopic } from './team-broadcast.testing.js';
import { joinTeam } from './team-members.testing.js';
import type { RoutedRepository } from './platform-route.testing.js';
import { teamRouteContext } from './team-route.testing.js';
import { registerUsers, type TestDatabase } from './test-database.testing.js';

/**
 * ADMIN-US-290 阶段 C 的判据（构建计划 S0 的 T1、T2）共用的录制工具：经现行的命令入口（`handler.ts` 的 {@link commandHandler}，与 Node
 * 入口、Edge Function 同一个处理函数）发命令，录下响应与它写下的东西，换成占位之后与金样比对。
 *
 * 金样在阶段 C 改动任何东西之前、经当时的 Admin 引擎录下，此后不再重录：它是阶段 C 的判据。为此录制与核对只经阶段 C 不变的东西：
 * - 命令入口（29 种命令的形状不变）与部署入口（`repository.initialize()`、`setQuota()`、`registerSchema()`）；
 * - 成员经平台的 `rx_team_*` RPC 加入（阶段 M 起）；
 * - 读取经 `public` 的只读投影与读取函数，以工作台的管理员身份（与浏览器经 PostgREST 读同一条路径）；
 * - 阶段 C 保留的表：`public.admin_audit`、`admin_private.notifications`、`admin_private.operations`、`public.admin_workspace_versions`、
 *   `public.admin_changes`、`public.published_catalog_items` 与 `realtime.messages`。
 * 不读任何会挪到 `rx_team` 的私有表，阶段 C 之后同一份用例照样能跑。
 */

/** 写金样的开关：带 `ADMIN_CAPTURE_GOLDEN=1` 运行时重录（只在阶段 C 之前的存储上允许，见 {@link assertCapturable}）。 */
export const capturing = process.env['ADMIN_CAPTURE_GOLDEN'] === '1';

/**
 * 重录金样之前的守卫：金样只能经阶段 C 之前的 Admin 引擎录（存储还在 `admin_private` 里，`admin_private.prs` 是表）。阶段 C 把存储挪到
 * `rx_team` 之后这张表不在了，重录在执行任何场景之前失败：与金样的差异要写成明确的差异项，不能重录掩盖。
 *
 * @param pool - 迁移所有者的连接池
 */
export async function assertCapturable(pool: pg.Pool): Promise<void> {
  const { rows } = await pool.query<{ found: boolean }>(
    "SELECT to_regclass('admin_private.prs') IS NOT NULL AND (SELECT relkind = 'r' FROM pg_class WHERE oid = to_regclass('admin_private.prs')) AS found"
  );
  if (rows[0]?.found !== true)
    throw new Error(
      'ADMIN_CAPTURE_GOLDEN=1 is only allowed on the storage before ADMIN-US-290 phase C (admin_private.prs is a table): the golden is the oracle captured through the old engine; write the differences as explicit deltas instead'
    );
}

/**
 * 读金样或写金样：重录时写下 `value` 并原样返回；核对时读出文件（没有文件即失败，不退回到重录）。
 *
 * @param file - 金样文件
 * @param value - 这一次录下的内容
 * @returns 金样的内容
 */
export async function golden<T>(file: URL, value: T): Promise<T> {
  if (capturing) {
    // 按仓库的 Prettier 设置写（与 `nx format:check` 一致），评审时只看内容的差异
    const filepath = fileURLToPath(file);
    const options = await prettier.resolveConfig(filepath);
    await writeFile(file, await prettier.format(JSON.stringify(value, null, 2), { ...options, filepath }));
    return value;
  }
  return JSON.parse(await readFile(file, 'utf8')) as T;
}

/**
 * 核对时把这一次录下的内容另写一份（带 `ADMIN_GOLDEN_RECEIVED=<文件>` 运行时）：金样很大，断言的差异会被截断，逐项比对时看这份文件。
 *
 * @param value - 这一次录下的内容
 */
export async function writeReceived(value: unknown): Promise<void> {
  const target = process.env['ADMIN_GOLDEN_RECEIVED'];
  if (target === undefined || target === '') return;
  await writeFile(target, JSON.stringify(value, null, 2));
}

/** 用例里的一个人：角色名（金样里的占位）与登录身份。 */
export interface Person extends Identity {
  readonly name: string;
}

/** 金样里换成占位的取值，以及服务端生成的标识按种类的计数。 */
export class Labels {
  private readonly values = new Map<string, string>();
  private readonly counters = new Map<string, number>();
  /** 记下一个取值的占位（已有占位时不改）。 */
  set(value: string, placeholder: string): void {
    if (!this.values.has(value)) this.values.set(value, placeholder);
  }
  /** 服务端生成的标识：按种类编号（`<kind:1>`、`<kind:2>`…），已有占位时不改。 */
  next(kind: string, value: string): void {
    if (this.values.has(value)) return;
    const count = (this.counters.get(kind) ?? 0) + 1;
    this.counters.set(kind, count);
    this.values.set(value, `<${kind}:${count}>`);
  }
  /** 一个取值的占位；没有时为 undefined。 */
  get(value: string): string | undefined {
    return this.values.get(value);
  }
}

/** UUID 的写法（任意版本）：录下的内容里剩下的这种字符串都是没换成占位的标识。 */
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 内容指纹（SHA-256 的十六进制）：服务端合成的合并版本的指纹随标识与时刻变。 */
const fingerprintPattern = /^[0-9a-f]{64}$/;
/** ISO 时刻：服务端合成的版本的创建时间。 */
const isoPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;
/** 毫秒时刻的取值范围（2023-11 至 2039-09）：落在这里的数都是时刻，不是业务数据。 */
const epochMs = { min: 1.7e12, max: 2.2e12 };

/**
 * 深度替换：已知标识换成占位，时刻换成 `<at>` / `<time>`，内容指纹换成 `<fingerprint>`，键名 `seq` 的取值换成 `<seq>`（序号来自全库的
 * 序列，与场景的先后有关）。对象的键同样替换，并按替换之后的写法排序。剩下的 UUID 记进 `unlabelled`，由调用方报错。
 */
export function relabel(value: unknown, labels: Labels, unlabelled: Set<string>): unknown {
  if (typeof value === 'string') return relabelText(value, labels, unlabelled);
  if (typeof value === 'number') return value >= epochMs.min && value <= epochMs.max ? '<at>' : value;
  if (Array.isArray(value)) return value.map(item => relabel(item, labels, unlabelled));
  if (value === null || typeof value !== 'object') return value;
  // 键按换成占位之后的写法排序：jsonb 以随机标识为键的对象（审计快照里的人）读出来的先后随标识变，重录时金样的文本也要稳定
  return Object.fromEntries(
    Object.entries(value)
      .map(([key, item]): [string, unknown] => [
        relabelText(key, labels, unlabelled),
        key === 'seq' && item !== null ? '<seq>' : relabel(item, labels, unlabelled)
      ])
      .sort(([a], [b]) => (a < b ? -1 : Number(a > b)))
  );
}
function relabelText(value: string, labels: Labels, unlabelled: Set<string>): string {
  const known = labels.get(value);
  if (known !== undefined) return known;
  // 很长的文本（上限附近的标题、理由与阶段名）按长度与摘要显示，金样不必存下整段
  if (value.length > 200)
    return `<text:${value.length}:${createHash('sha256').update(value).digest('hex').slice(0, 12)}>`;
  // bigint 列（毫秒时刻）经 pg 读出来是十进制文本
  if (/^\d{13}$/.test(value) && Number(value) >= epochMs.min && Number(value) <= epochMs.max) return '<at>';
  if (value !== testCreatedAt && isoPattern.test(value)) return '<time>';
  if (fingerprintPattern.test(value)) return '<fingerprint>';
  if (uuidPattern.test(value)) unlabelled.add(value);
  return value;
}

/** 按 JSON 文本排序：同一步里没有先后之分的通知与广播，换成占位之后按内容排。 */
export const byJson = (a: unknown, b: unknown) => JSON.stringify(a).localeCompare(JSON.stringify(b));

/** 去掉空数组、空对象与 0：拒绝的一步只剩响应，读金样时一眼看出什么都没写。 */
export function compact<T extends object>(record: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(record).filter(([, value]) => {
      if (value === 0 || value === undefined) return false;
      if (Array.isArray(value)) return value.length > 0;
      if (value && typeof value === 'object') return Object.keys(value).length > 0;
      return true;
    })
  ) as Partial<T>;
}

/** 一个工作台：团队、应用、其中的人、占位与客户端标识的前缀。 */
export interface Bench {
  readonly slug: string;
  readonly teamId: string;
  readonly appId: string;
  readonly schema: SchemaManifest;
  readonly people: Map<string, Person>;
  readonly labels: Labels;
}

/** 录制的上下文：一次性库、仓储与命令入口。 */
export interface GoldenContext {
  readonly db: TestDatabase;
  readonly repository: RoutedRepository;
  readonly handler: CommandHandler;
  /** 令牌到身份：命令入口的身份校验换成查表（验签由 `identity.spec.ts` 核对，这里只关心命令）。 */
  readonly tokens: Map<string, Identity>;
}

/**
 * 录制的上下文：命令入口装配现行的仓储与查表的身份校验，不限来源（请求不带 Origin）。13 种上移命令不经 Admin 的命令入口（ADMIN-US-290
 * 阶段 E2），上下文在它前面接一层平台路线（`platform-route.testing.ts`；录制上下文的一半在 `team-route.testing.ts`）：上移命令经客户端的映射与平台的命令入口执行，Admin 专属命令照旧。
 *
 * @param db - 一次性库
 * @param repository - 以迁移所有者连接的仓储
 * @returns 上下文
 */
export function goldenContext(db: TestDatabase, repository: RoutedRepository): GoldenContext {
  const tokens = new Map<string, Identity>();
  const handler = commandHandler({
    repository,
    identities: {
      verify: async token => {
        const found = tokens.get(token);
        if (!found) throw new CollaborationError('unauthenticated', '请登录');
        return found;
      }
    },
    origins: [],
    publicConfig: { supabaseUrl: 'http://localhost', supabaseKey: 'anon', quota: defaultQuota },
    // 内部错误的响应不带细节：录制时把原始错误打出来，差异一眼看到原因
    onError: error => {
      console.error(error);
    }
  });
  return teamRouteContext({ db, repository, handler, tokens });
}

/**
 * 一个人：邮箱的本地部分带一段随机后缀（认证服务的邮箱唯一），`verified` 为 false 时邮箱未验证。
 *
 * @param name - 角色名
 * @param verified - 邮箱是否已验证
 */
export function person(name: string, verified = true): Person {
  return { id: randomUUID(), email: `${name}+${randomUUID().slice(0, 8)}@example.test`, verified, name };
}

/**
 * 确定的 UUID（记录标识）：由工作台与名字派生，重跑时不变；公开商品要求规范的小写 UUID。
 *
 * @param bench - 工作台
 * @param name - 记录的名字
 */
export function recordId(bench: Pick<Bench, 'slug'>, name: string): string {
  const hex = createHash('sha256').update(`${bench.slug}/${name}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** 成员的权限：角色预设或一组权限。 */
export type Grant = RoleId | readonly Permission[];
const permissionsOf = (grant: Grant): readonly Permission[] => (typeof grant === 'string' ? rolePresets[grant] : grant);

/** 新工作台的选项。 */
export interface BenchOptions {
  /** 客户端标识与团队标识的前缀（团队标识是 `lifted-<slug>`，另给时用 `teamId`）。 */
  readonly slug: string;
  readonly teamId?: string;
  /** 初始主干保护，缺省为需要审核。 */
  readonly protection?: 'none' | 'review';
  /** 数据模式清单，缺省为资产三个实体。 */
  readonly schema?: SchemaManifest;
  /** 初始管理员之外的人：角色名与权限；权限为 null 的人只登记账号、不加入（非成员）。 */
  readonly people?: readonly (readonly [name: string, grant: Grant | null, verified?: boolean])[];
}

/**
 * 新工作台：初始管理员 `admin` 经部署入口初始化，其余人经平台的邀请与接受 RPC 加入（加入不录进金样）。
 *
 * @param context - 录制的上下文
 * @param options - 选项
 * @returns 工作台
 */
export async function workbench(context: GoldenContext, options: BenchOptions): Promise<Bench> {
  const teamId = options.teamId ?? `lifted-${options.slug}`;
  const admin = person('admin');
  const people = new Map<string, Person>([['admin', admin]]);
  for (const [name, , verified] of options.people ?? []) people.set(name, person(name, verified ?? true));
  const labels = new Labels();
  labels.set(teamId, '<team>');
  for (const who of people.values()) {
    labels.set(who.id, `<${who.name}>`);
    labels.set(who.email, `<email:${who.name}>`);
    context.tokens.set(tokenOf(who), { id: who.id, email: who.email, verified: who.verified });
  }
  // 邮箱未验证的人先以已验证的身份加入（平台不让未验证的人接受邀请），加入之后再撤掉验证
  await registerUsers(
    context.db,
    [...people.values()].map(who => ({ ...who, verified: true }))
  );
  const schema = options.schema ?? assetSchema;
  await context.repository.initialize({
    teamId,
    appId: 'assets',
    name: `Golden ${options.slug}`,
    bootstrapKey: `bootstrap-${options.slug}`,
    admin,
    schema,
    ...(options.protection ? { protection: options.protection } : {})
  });
  const bench: Bench = { slug: options.slug, teamId, appId: 'assets', schema, people, labels };
  for (const [name, grant] of options.people ?? []) {
    if (grant === null) continue;
    await joinTeam(context.db.pool, teamId, admin, of(bench, name), permissionsOf(grant));
  }
  await registerUsers(
    context.db,
    [...people.values()].filter(who => !who.verified)
  );
  await labelServerIds(context, bench);
  return bench;
}

/** 一个人的令牌（查表的键）。 */
export const tokenOf = (who: Identity) => `token-${who.id}`;

/** 工作台里的一个人。 */
export function of(bench: Bench, name: string): Person {
  const who = bench.people.get(name);
  if (!who) throw new Error(`No person ${name} in workbench ${bench.slug}`);
  return who;
}

/** 命令入口的响应：HTTP 状态与 JSON 正文。 */
export interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown>;
}

/**
 * 经命令入口发一条命令（`POST /workspaces/:team/:app/commands`，带调用者的令牌）。`actor` 为 null 时不带令牌。
 *
 * @returns 响应的状态与正文
 */
export async function send(
  context: GoldenContext,
  bench: Bench,
  actor: Person | null,
  command: Record<string, unknown>
): Promise<Answer> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (actor) headers['authorization'] = `Bearer ${tokenOf(actor)}`;
  const response = await context.handler(
    new Request(`http://golden.test/workspaces/${bench.teamId}/${bench.appId}/commands`, {
      method: 'POST',
      headers,
      body: JSON.stringify(command)
    })
  );
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/**
 * 部署入口的结果换成响应的形状：成功是 200 与结果，协作错误按命令入口的写法给状态与 `{error, message, details}`；其余错误原样抛出。
 *
 * @param work - 部署入口的调用
 */
export async function answerOf(work: () => Promise<unknown>): Promise<Answer> {
  try {
    return { status: 200, body: (await work()) as Record<string, unknown> };
  } catch (error) {
    if (!(error instanceof CollaborationError)) throw error;
    return {
      status: errorStatus(error.code),
      body: { error: error.code, message: error.message, details: error.details }
    };
  }
}

/**
 * 以 `who` 的身份（`authenticated` 角色加 JWT 声明，与 PostgREST 同一种写法）在只读事务里读一组查询，按顺序返回各自的行。
 *
 * @param pool - 连接池
 * @param who - 登录用户
 * @param queries - 语句与参数
 */
export async function readAs(
  pool: pg.Pool,
  who: Identity,
  queries: readonly (readonly [sql: string, params: readonly unknown[]])[]
): Promise<Record<string, unknown>[][]> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query('SET LOCAL ROLE authenticated');
    await client.query(
      "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
      [JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }), who.id]
    );
    const results: Record<string, unknown>[][] = [];
    for (const [sql, params] of queries)
      results.push((await client.query<Record<string, unknown>>(sql, [...params])).rows);
    return results;
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

/**
 * 以迁移所有者在只读事务里读一组查询（读平台的表）：金样录的是阶段 C 之前的行形状，阶段 E2 把工作区行与分支行里读平台表的列（数据模式版本、
 * 规则、根、`in_archive`）挪出了客户端能读的视图，录制与回放改在这里直读 `rx_team`（测试自己是迁移所有者，不是客户端读取路径）。
 *
 * @param pool - 连接池
 * @param queries - 语句与参数
 */
async function readOwner(
  pool: pg.Pool,
  queries: readonly (readonly [sql: string, params: readonly unknown[]])[]
): Promise<Record<string, unknown>[][]> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const results: Record<string, unknown>[][] = [];
    for (const [sql, params] of queries)
      results.push((await client.query<Record<string, unknown>>(sql, [...params])).rows);
    return results;
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

/** 一行投影：列名到取值。 */
type Row = Record<string, unknown>;

/**
 * 金样里 `admin_workspaces` 的行形状（阶段 C 之前的十五列）：工作区行 × 平台的工作台、主干头、根与版本行。阶段 E2 起客户端读的视图只剩
 * 其中不读平台表的列，这一份读法给录制与回放用（以迁移所有者读）。
 */
const workspaceRows = `
  SELECT w.team_id, w.app_id, w.name, b.schema_version, b.policy_revision AS policy_version, b.policy -> 'stages' AS policy_stages,
    r.head, v.revision, v.audit_count,
    (SELECT c.commit_id FROM rx_team.commits c
      WHERE c.team_id = w.team_id AND c.app_id = w.app_id AND cardinality(c.parent_ids) = 0) AS root,
    v.mainline_versions, v.storage_bytes, w.quota_versions, w.quota_storage,
    coalesce((b.policy ->> 'keepApprovals')::boolean, false) AS policy_keep_approvals
  FROM admin_private.workspaces w
  JOIN rx_team.workbenches b ON b.team_id = w.team_id AND b.app_id = w.app_id
  JOIN rx_team.refs r ON r.team_id = w.team_id AND r.app_id = w.app_id AND r.ref = b.trunk
  JOIN public.admin_workspace_versions v ON v.team_id = w.team_id AND v.app_id = w.app_id
  WHERE w.team_id = $1 AND w.app_id = $2`;
/** 金样里 `admin_tasks` 的行形状（阶段 C 之前的列，含 `in_archive`）：同 {@link workspaceRows}。 */
const taskRows = `
  SELECT t.team_id, t.app_id, t.id, st.name, st.owner_id, t.base, t.origin_task_id, r.head, t.seq,
    t.succeeded_from, t.origin_base, n.id AS succeeded_by,
    st.archived_at, st.deleted_at, st.revision AS state_revision, st.changed_at AS state_changed_at,
    st.changed_by AS state_changed_by,
    st.deleted_at IS NOT NULL AS deleted,
    (st.archived_at IS NOT NULL OR n.id IS NOT NULL OR EXISTS (
      SELECT 1 FROM rx_team.pulls p
      WHERE p.team_id = t.team_id AND p.app_id = t.app_id AND p.source_ref = 'tasks/' || t.id AND p.state = 'merged'
    )) AS in_archive,
    st.past_owners, st.version_authors, st.transfer_to, st.transfer_by, st.transfer_at
  FROM admin_private.tasks t
  JOIN admin_private.task_states st ON st.team_id = t.team_id AND st.app_id = t.app_id AND st.task_id = t.id
  JOIN rx_team.refs r ON r.team_id = t.team_id AND r.app_id = t.app_id AND r.ref = 'tasks/' || t.id
  LEFT JOIN admin_private.tasks n ON n.team_id = t.team_id AND n.app_id = t.app_id AND n.succeeded_from = t.id
  WHERE t.team_id = $1 AND t.app_id = $2
  ORDER BY t.seq`;

/** 金样里 `admin_prs` 的行形状：平台的 PR × Admin 的修订号、当前预览与订阅者；状态按 Admin 的四种。 */
const prRows = `
  SELECT p.team_id, p.app_id, p.pull_id AS id, substr(p.source_ref, 7) AS task_id, p.author_id, p.title, p.description,
    'shared'::text AS target,
    CASE WHEN p.state = 'open' AND p.draft THEN 'draft' WHEN p.state = 'open' THEN 'review' ELSE p.state END AS status,
    m.revision, m.candidate_id, m.subscribers, p.seq, p.auto_merge_by, p.auto_merge_generation, p.auto_merge_source
  FROM rx_team.pulls p
  JOIN admin_private.pull_meta m ON m.team_id = p.team_id AND m.app_id = p.app_id AND m.pull_id = p.pull_id
  WHERE p.team_id = $1 AND p.app_id = $2`;
/** 金样里 `admin_candidates` 的行形状：平台的候选 × Admin 形状的选择、冲突、检查、变更与覆盖标注。 */
const candidateRows = `
  SELECT c.team_id, c.app_id, c.candidate_id AS id, c.pull_id AS pr_id, c.base, c.source, c.target, c.schema_version,
    c.policy_revision AS policy_version, m.resolutions, m.conflicts, m.checks, c.created_by AS actor_id,
    (extract(epoch FROM c.created_at) * 1000)::bigint AS at, m.changes, m.seq, m.overrides,
    nullif(c.approval_base, c.candidate_id) AS approval_base_id
  FROM rx_team.candidates c
  JOIN admin_private.candidate_meta m ON m.team_id = c.team_id AND m.app_id = c.app_id AND m.candidate_id = c.candidate_id
  WHERE c.team_id = $1 AND c.app_id = $2`;
/** 金样里 `admin_reviews` 的行形状：平台的审核 × Admin 的标识、审核时的来源头、修订号与阶段。 */
const reviewRows = `
  SELECT r.team_id, r.app_id, m.id, r.pull_id AS pr_id, r.reviewer_id, m.source, r.candidate_id, m.stage_id,
    r.verdict AS decision, r.generation, m.revision, r.reason, (extract(epoch FROM r.created_at) * 1000)::bigint AS at,
    r.dismissed_reviewer_id, r.seq
  FROM rx_team.reviews r
  JOIN admin_private.review_meta m ON m.team_id = r.team_id AND m.app_id = r.app_id AND m.pull_id = r.pull_id
    AND m.seq = r.seq
  WHERE r.team_id = $1 AND r.app_id = $2`;
/** 金样里 `admin_commits` 的行形状：交换记录去掉单元与内容指纹，主干上的压缩合并版本带它依据的候选。 */
const commitRows = `
  SELECT c.team_id, c.app_id, c.commit_id AS id, c.parent_ids, c.kind, c.author_id, c.message, t.candidate_id,
    to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at, c.seq
  FROM rx_team.commits c
  LEFT JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id
  WHERE c.team_id = $1 AND c.app_id = $2`;
/** 金样里 `shared_records` 的行形状：平台的主干记录（记录标识就是平台的实体标识），按记录标识排。 */
const recordRows = `
  SELECT jsonb_build_object('record_id', s.entity_id, 'entity', s.entity, 'fields', s.fields) AS row
  FROM rx_team.records s WHERE s.team_id = $1 AND s.app_id = $2 ORDER BY s.entity_id`;

/** 服务端生成标识的种类与读法：按 `seq`（生成顺序）给新标识编号，同一份用例在阶段 C 之后编出同样的号。 */
const generated: readonly (readonly [rows: string, kind: string])[] = [
  [prRows, 'pr'],
  [candidateRows, 'candidate'],
  [reviewRows, 'review'],
  [commitRows, 'commit']
];

/**
 * 给服务端生成的标识编号：主干的根（`<root>`），以及变更请求（一键合并时由服务端生成）、合并预览、审核记录与合并版本，按投影里的
 * 生成顺序。客户端给的标识（带工作台前缀、确定的写法）不是 UUID，不参与。每条命令之后都要调一次：之后录下的内容会引用之前生成的标识。
 *
 * @param context - 录制的上下文
 * @param bench - 工作台
 */
export async function labelServerIds(context: GoldenContext, bench: Bench): Promise<void> {
  const scope = [bench.teamId, bench.appId];
  const [workspace] = await readOwner(context.db.pool, [[`SELECT root FROM (${workspaceRows}) x`, scope]]);
  const lists = await readOwner(
    context.db.pool,
    generated.map(([rows]) => [`SELECT id FROM (${rows}) x ORDER BY seq`, scope] as const)
  );
  const root = workspace[0]?.['root'];
  if (typeof root !== 'string') throw new Error(`Workbench ${bench.slug} has no root`);
  bench.labels.set(root, '<root>');
  generated.forEach(([, kind], index) => {
    for (const row of lists[index]) {
      const id = String(row['id']);
      if (uuidPattern.test(id)) bench.labels.next(kind, id);
    }
  });
}

/** 一次读数：一步之前或之后。 */
interface Mark {
  readonly auditSeq: number;
  readonly noticeSeq: number;
  readonly revision: number;
  readonly auditCount: number;
  readonly receipts: number;
  readonly messages: Set<string>;
  readonly rows: Map<string, Map<string, Row>>;
}

/** 录进金样的其余投影：名字、主键列与读法（阶段 E2 把它们的客户端视图删了，行形状不变，直读 `rx_team` 与附表，以迁移所有者读）。 */
const projections: readonly (readonly [name: string, key: readonly string[], sql: string])[] = [
  ['admin_prs', ['id'], `${prRows} ORDER BY p.seq`],
  ['admin_candidates', ['id'], `${candidateRows} ORDER BY m.seq`],
  ['admin_reviews', ['id'], `${reviewRows} ORDER BY r.seq`],
  ['admin_commits', ['id'], `${commitRows} ORDER BY c.seq`],
  ['shared_records', ['record_id'], recordRows]
];
/** 工作台的版本行里另录成增量的两列：每一步都变，录在增量里而不是行的差异里。 */
const deltaColumns = new Set(['revision', 'audit_count']);

/** 以迁移所有者读的、阶段 C 保留的表：合并写下的主干变更与公开商品的投影。 */
async function ownerRows(pool: pg.Pool, bench: Bench): Promise<Map<string, Map<string, Row>>> {
  const changes = await pool.query<Row>('SELECT * FROM public.admin_changes WHERE team_id = $1 AND app_id = $2', [
    bench.teamId,
    bench.appId
  ]);
  const catalog = await pool.query<Row>(
    'SELECT id::text AS id, name, category, price::text AS price, "createdBy", "updatedBy", rx_bucket FROM public.published_catalog_items'
  );
  return new Map([
    ['admin_changes', keyed(changes.rows, ['merge_id', 'record_id'])],
    ['published_catalog_items', keyed(catalog.rows, ['id'])]
  ]);
}
const keyed = (rows: readonly Row[], key: readonly string[]) =>
  new Map(rows.map(row => [key.map(column => String(row[column])).join('/'), row]));

async function mark(context: GoldenContext, bench: Bench): Promise<Mark> {
  const pool = context.db.pool;
  const scope = [bench.teamId, bench.appId];
  const { rows } = await pool.query<{
    audit_seq: string;
    notice_seq: string;
    revision: string;
    audit_count: string;
    receipts: string;
    messages: string[];
  }>(
    `SELECT
       (SELECT coalesce(max(seq), 0) FROM public.admin_audit WHERE team_id = $1 AND app_id = $2) AS audit_seq,
       (SELECT coalesce(max(seq), 0) FROM admin_private.notifications WHERE team_id = $1 AND app_id = $2) AS notice_seq,
       (SELECT revision FROM public.admin_workspace_versions WHERE team_id = $1 AND app_id = $2) AS revision,
       (SELECT audit_count FROM public.admin_workspace_versions WHERE team_id = $1 AND app_id = $2) AS audit_count,
       (SELECT count(*) FROM admin_private.operations WHERE team_id = $1 AND app_id = $2) AS receipts,
       ARRAY(SELECT id::text FROM realtime.messages WHERE topic = $3) AS messages`,
    [...scope, topicOf(bench)]
  );
  const [workspaces, tasks, ...read] = await readOwner(pool, [
    [workspaceRows, scope],
    [taskRows, scope],
    ...projections.map(([, , sql]) => [sql, scope] as const)
  ]);
  const views = new Map([
    ['admin_workspaces', keyed(workspaces, ['team_id'])],
    ['admin_tasks', keyed(tasks, ['id'])],
    ...projections.map(
      ([name, key], index) =>
        [
          name,
          keyed(
            read[index].map(row => (name === 'shared_records' ? (row['row'] as Row) : row)),
            key
          )
        ] as const
    )
  ]);
  for (const [name, table] of await ownerRows(pool, bench)) views.set(name, table);
  const row = rows[0];
  return {
    auditSeq: Number(row.audit_seq),
    noticeSeq: Number(row.notice_seq),
    revision: Number(row.revision),
    auditCount: Number(row.audit_count),
    receipts: Number(row.receipts),
    messages: new Set(row.messages),
    rows: views
  };
}
/** 工作台所在团队的频道（ADMIN-US-290 阶段 E1 起 Admin 的广播在平台的团队频道上，读出来解码回原来的形状，见 `team-broadcast.testing.ts`）。 */
const topicOf = (bench: Bench) => teamTopic(bench.teamId);

/** 一步写下的东西（金样里的一项），空的项去掉（{@link compact}）。 */
export interface StepRecord {
  readonly step: string;
  readonly actor: string;
  readonly command: string;
  readonly status: number;
  readonly body: unknown;
  readonly revision?: number;
  readonly auditCount?: number;
  readonly receipts?: number;
  readonly audit?: unknown[];
  readonly notifications?: unknown[];
  readonly broadcasts?: unknown[];
  readonly rows?: Record<string, RowChanges>;
}
/** 一个投影在一步里的变化：新增的行、改了的列（带主键）与删掉的主键。 */
export interface RowChanges {
  readonly added?: unknown[];
  readonly changed?: unknown[];
  readonly removed?: unknown[];
}

/** 两份读数之间一个投影的变化：新增的整行，改了的只录主键与改后的列。 */
function rowChanges(
  name: string,
  before: Map<string, Row>,
  after: Map<string, Row>,
  normalise: (value: unknown) => unknown
): RowChanges {
  const added: unknown[] = [];
  const changed: unknown[] = [];
  for (const [key, row] of after) {
    const old = before.get(key);
    const shown = normalise(withoutDeltas(name, row)) as Row;
    if (!old) {
      added.push(shown);
      continue;
    }
    const previous = normalise(withoutDeltas(name, old)) as Row;
    const set = Object.fromEntries(
      Object.entries(shown).filter(([column, value]) => JSON.stringify(previous[column]) !== JSON.stringify(value))
    );
    if (Object.keys(set).length) changed.push({ key: normalise(key), set });
  }
  const removed = [...before.keys()].filter(key => !after.has(key)).map(key => normalise(key));
  return compact({ added, changed, removed });
}
const withoutDeltas = (name: string, row: Row): Row =>
  name === 'admin_workspaces' ?
    Object.fromEntries(Object.entries(row).filter(([column]) => !deltaColumns.has(column)))
  : row;

/**
 * 发一条命令并录下它写下的东西（{@link recordWork} 经命令入口）。
 *
 * @param context - 录制的上下文
 * @param bench - 工作台
 * @param step - 这一步的名字
 * @param actor - 调用者（null 是不带令牌）
 * @param command - 命令（JSON）
 * @returns 这一步的记录与原始响应
 */
export function record(
  context: GoldenContext,
  bench: Bench,
  step: string,
  actor: Person | null,
  command: Record<string, unknown>
): Promise<{ record: StepRecord; answer: Answer }> {
  return recordWork(context, bench, {
    step,
    actor: actor ? `<${actor.name}>` : '<anonymous>',
    command: String(command['type']),
    work: () => send(context, bench, actor, command)
  });
}

/** {@link recordWork} 的一步：名字、调用者与命令的占位，以及执行它的工作（交回响应）。 */
export interface Work {
  readonly step: string;
  readonly actor: string;
  readonly command: string;
  readonly work: () => Promise<Answer>;
}

/**
 * 执行一步并录下它写下的东西：响应（状态与正文）、修订号、审计条数与回执条数的增量、审计事件、通知、广播（团队频道上这个工作台的，解码回金样的形状），以及各投影的
 * 变化。标识换成占位；还有没换成占位的 UUID 时报错（录制漏了一类标识，不能把随机值写进金样）。部署入口（登记数据模式等）不经命令入口，
 * 由调用方把它的结果或错误换成响应的形状交进来。
 *
 * @param context - 录制的上下文
 * @param bench - 工作台
 * @param input - 这一步
 * @returns 这一步的记录与原始响应
 */
export async function recordWork(
  context: GoldenContext,
  bench: Bench,
  input: Work
): Promise<{ record: StepRecord; answer: Answer }> {
  const before = await mark(context, bench);
  const answer = await input.work();
  await labelServerIds(context, bench);
  const after = await mark(context, bench);
  const unlabelled = new Set<string>();
  const normalise = (value: unknown) => relabel(value, bench.labels, unlabelled);
  const rows = Object.fromEntries(
    [...after.rows].flatMap(([name, table]) => {
      const changes = rowChanges(name, before.rows.get(name) ?? new Map(), table, normalise);
      return Object.keys(changes).length ? [[name, changes]] : [];
    })
  );
  const written = compact({
    step: input.step,
    actor: input.actor,
    command: input.command,
    status: answer.status,
    body: normalise(answer.body),
    revision: after.revision - before.revision,
    auditCount: after.auditCount - before.auditCount,
    receipts: after.receipts - before.receipts,
    audit: await auditSince(context.db.pool, bench, before.auditSeq, normalise),
    notifications: await noticesSince(context.db.pool, bench, before.noticeSeq, normalise),
    broadcasts: await broadcastsSince(context.db.pool, bench, before, normalise),
    rows
  }) as StepRecord;
  if (unlabelled.size)
    throw new Error(
      `Step "${input.step}" of ${bench.slug} recorded ids without a label: ${[...unlabelled].join(', ')}`
    );
  return { record: written, answer };
}

/**
 * 工作台此刻的全部投影行与审计（换成占位）：初始化之后的形状录一次即可，各场景都从它开始。
 *
 * @param context - 录制的上下文
 * @param bench - 工作台
 */
export async function snapshot(context: GoldenContext, bench: Bench): Promise<Record<string, unknown>> {
  const now = await mark(context, bench);
  const unlabelled = new Set<string>();
  const normalise = (value: unknown) => relabel(value, bench.labels, unlabelled);
  const shown = {
    revision: now.revision,
    auditCount: now.auditCount,
    receipts: now.receipts,
    audit: await auditSince(context.db.pool, bench, 0, normalise),
    rows: Object.fromEntries(
      [...now.rows].map(([name, table]) => [name, [...table.values()].map(row => normalise(withoutDeltas(name, row)))])
    )
  };
  if (unlabelled.size)
    throw new Error(
      `The snapshot of ${bench.slug} has ids without a label: ${[...unlabelled].join(', ')} in ${JSON.stringify(shown)}`
    );
  return shown;
}

/** 一步写下的审计事件（按序号）：审计行的列与事件对象一致，事件标识与时刻换成占位。 */
async function auditSince(pool: pg.Pool, bench: Bench, seq: number, normalise: (value: unknown) => unknown) {
  const { rows } = await pool.query<{
    id: string;
    actor_id: string;
    action: string;
    details: Record<string, unknown>;
    created_at: Date;
    pr_id: string | null;
    thread_id: string | null;
  }>(
    `SELECT id, actor_id, action, details, created_at, pr_id, thread_id FROM public.admin_audit
     WHERE team_id = $1 AND app_id = $2 AND seq > $3 ORDER BY seq`,
    [bench.teamId, bench.appId, seq]
  );
  return rows.map(row => {
    const event = row.details;
    if (event['id'] !== row.id || event['actorId'] !== row.actor_id || event['action'] !== row.action)
      throw new Error(`Audit row ${row.id} disagrees with its event object`);
    if (event['at'] !== row.created_at.getTime()) throw new Error(`Audit row ${row.id} has another time`);
    // 操作 ID 由客户端给（确定的写法）；初始化的那一条由服务端生成，换成占位
    const operation = event['operationId'];
    const serverMade = typeof operation === 'string' && uuidPattern.test(operation);
    return normalise({
      actor: row.actor_id,
      action: row.action,
      prId: row.pr_id,
      threadId: row.thread_id,
      event: { ...event, id: '<event>', ...(serverMade ? { operationId: '<operation>' } : {}) }
    });
  });
}

/** 一步写下的通知：收件人、类别、关联与详情（通知标识不录），按内容排序。 */
async function noticesSince(pool: pg.Pool, bench: Bench, seq: number, normalise: (value: unknown) => unknown) {
  const { rows } = await pool.query<{
    user_id: string;
    kind: string;
    pr_id: string | null;
    thread_id: string | null;
    candidate_id: string | null;
    read: boolean;
    details: Record<string, unknown>;
  }>(
    `SELECT user_id, kind, pr_id, thread_id, candidate_id, read, details FROM admin_private.notifications
     WHERE team_id = $1 AND app_id = $2 AND seq > $3 ORDER BY seq`,
    [bench.teamId, bench.appId, seq]
  );
  return rows
    .map(row =>
      normalise({
        recipient: row.user_id,
        kind: row.kind,
        prId: row.pr_id,
        threadId: row.thread_id,
        candidateId: row.candidate_id,
        read: row.read,
        details: row.details
      })
    )
    .sort(byJson);
}

/** 一步发出的广播（团队频道上这个工作台的，解码回阶段 E1 之前 `collab:` 的形状）：修订号录成相对这一步之前的增量，收件人按占位排序。 */
async function broadcastsSince(pool: pg.Pool, bench: Bench, before: Mark, normalise: (value: unknown) => unknown) {
  const { rows } = await pool.query<{ id: string; event: string; payload: Record<string, unknown> }>(
    `SELECT id::text, event, payload FROM realtime.messages WHERE topic = $1 AND extension = 'broadcast' ORDER BY inserted_at, id`,
    [topicOf(bench)]
  );
  return adminBroadcastsOf(
    rows.filter(row => !before.messages.has(row.id)),
    bench.appId
  )
    .map(row => {
      const payload = Object.fromEntries(
        Object.entries(row.payload).filter(([key]) => key !== 'id' && key !== 'revision')
      );
      const shown = normalise(payload) as Record<string, unknown>;
      for (const key of ['noticeUserIds', 'userIds', 'prIds'])
        if (Array.isArray(shown[key])) shown[key] = [...(shown[key] as string[])].sort();
      return { event: row.event, payload: { ...shown, revision: Number(row.payload['revision']) - before.revision } };
    })
    .sort(byJson);
}

/**
 * 一个场景里的会话：录下的各步、确定的操作 ID（`<slug>-op<n>`），以及经投影读状态的助手（场景要拿分支头、预览标识与审核修订号来拼
 * 下一条命令，都经阶段 C 不变的投影读）。
 */
export class Session {
  private serial = 0;
  /** 录下的各步：金样里这个场景的内容。 */
  readonly steps: StepRecord[] = [];
  constructor(
    readonly context: GoldenContext,
    readonly bench: Bench
  ) {}
  /** 客户端标识：带工作台前缀，确定的写法。 */
  id(name: string): string {
    return `${this.bench.slug}-${name}`;
  }
  /** 下一个操作 ID（确定的写法：重跑时相同，回执与审计里的操作 ID 因此不用换成占位）。 */
  operation(): string {
    return `${this.bench.slug}-op${++this.serial}`;
  }
  /** 录一步：命令自动带上下一个操作 ID（命令里已有时用它）。 */
  async step(name: string, actor: string | null, command: Record<string, unknown>): Promise<Answer> {
    const sent = { operationId: this.operation(), ...command };
    const who = actor === null ? null : of(this.bench, actor);
    const { record: written, answer } = await record(this.context, this.bench, name, who, sent);
    this.steps.push(written);
    return answer;
  }
  /** 录一步不经命令入口的工作（部署入口）：调用方把结果或错误换成响应的形状。 */
  async work(name: string, actor: string, command: string, work: () => Promise<Answer>): Promise<Answer> {
    const { record: written, answer } = await recordWork(this.context, this.bench, {
      step: name,
      actor,
      command,
      work
    });
    this.steps.push(written);
    return answer;
  }
  /** 不录的一步（准备场景）：必须成功，否则报错并带上响应。 */
  async silent(actor: string, command: Record<string, unknown>): Promise<Record<string, unknown>> {
    const answer = await send(this.context, this.bench, of(this.bench, actor), {
      operationId: this.operation(),
      ...command
    });
    if (answer.status !== 200)
      throw new Error(`Setup ${String(command['type'])} by ${actor} failed: ${JSON.stringify(answer.body)}`);
    await labelServerIds(this.context, this.bench);
    return answer.body;
  }
  /** 以管理员身份读一条投影查询（工作台的两列参数在前）。 */
  async rows(sql: string, params: readonly unknown[] = []): Promise<Record<string, unknown>[]> {
    const [rows] = await readAs(this.context.db.pool, of(this.bench, 'admin'), [
      [sql, [this.bench.teamId, this.bench.appId, ...params]]
    ]);
    return rows;
  }
  /** 以迁移所有者读一条读平台表的查询（工作台的两列参数在前）。 */
  async ownerRows(sql: string, params: readonly unknown[] = []): Promise<Record<string, unknown>[]> {
    const [rows] = await readOwner(this.context.db.pool, [[sql, [this.bench.teamId, this.bench.appId, ...params]]]);
    return rows;
  }
  /** 主干头。 */
  async shared(): Promise<string> {
    const [row] = await this.rows('SELECT head FROM public.admin_workspaces WHERE team_id = $1 AND app_id = $2');
    return String(row['head']);
  }
  /** 分支头（分支标识自动加工作台前缀之前的原样标识）。 */
  async head(taskId: string): Promise<string> {
    const [row] = await this.rows(
      'SELECT head FROM public.admin_tasks WHERE team_id = $1 AND app_id = $2 AND id = $3',
      [taskId]
    );
    if (!row) throw new Error(`No branch ${taskId}`);
    return String(row['head']);
  }
  /** 变更请求的状态、修订号与当前预览。 */
  async pr(prId: string): Promise<{ status: string; revision: number; candidateId: string | null }> {
    const [row] = await this.ownerRows(`SELECT status, revision, candidate_id FROM (${prRows}) x WHERE id = $3`, [
      prId
    ]);
    if (!row) throw new Error(`No change request ${prId}`);
    return {
      status: String(row['status']),
      revision: Number(row['revision']),
      candidateId: row['candidate_id'] === null ? null : String(row['candidate_id'])
    };
  }
  /** 变更请求当前预览的标识、来源与目标；没有预览时报错。 */
  async preview(prId: string): Promise<{ id: string; source: string; target: string }> {
    const { candidateId } = await this.pr(prId);
    if (candidateId === null) throw new Error(`Change request ${prId} has no preview`);
    const [row] = await this.ownerRows(`SELECT source, target FROM (${candidateRows}) x WHERE id = $3`, [candidateId]);
    return { id: candidateId, source: String(row['source']), target: String(row['target']) };
  }
  /** 审核者在变更请求上的最新审核修订号（撤销记在被撤销者名下），没有时为 0。 */
  async reviewRevision(prId: string, reviewer: string): Promise<number> {
    const id = of(this.bench, reviewer).id;
    const [row] = await this.ownerRows(
      `SELECT coalesce(max(revision), 0) AS revision FROM (${reviewRows}) x
       WHERE pr_id = $3
         AND (CASE WHEN decision = 'dismiss' THEN dismissed_reviewer_id ELSE reviewer_id END) = $4`,
      [prId, id]
    );
    return Number(row['revision']);
  }
  /** 工作台的策略修订号。 */
  async policyVersion(): Promise<number> {
    const [[row]] = await readOwner(this.context.db.pool, [
      [
        'SELECT policy_revision FROM rx_team.workbenches WHERE team_id = $1 AND app_id = $2',
        [this.bench.teamId, this.bench.appId]
      ]
    ]);
    return Number(row['policy_revision']);
  }
  /** 分支的状态修订号（改名、归档、移交等 Admin 专属命令用）。 */
  async stateRevision(taskId: string): Promise<number> {
    const [row] = await this.rows(
      'SELECT state_revision FROM public.admin_tasks WHERE team_id = $1 AND app_id = $2 AND id = $3',
      [taskId]
    );
    return Number(row['state_revision']);
  }
}

/** 资产记录的字段级变更：按工作台的清单取命名空间。 */
export function changesOf(bench: Bench, before: Records, after: Records): ChangeSet[] {
  return diffRecords(before, after, namespaceOf(bench.schema));
}

/**
 * 测试用的分支版本：标识带工作台前缀（确定的写法，内容指纹随之确定）。
 *
 * @param bench - 工作台
 * @param id - 版本标识（工作台内唯一，自动加前缀）
 * @param parent - 父版本
 * @param author - 作者
 * @param changes - 字段级变更
 */
export function version(bench: Bench, id: string, parent: string, author: Identity, changes: ChangeSet[]): Commit {
  return taskCommit({ id: `${bench.slug}-${id}`, parent, authorId: author.id, message: id, changes });
}
