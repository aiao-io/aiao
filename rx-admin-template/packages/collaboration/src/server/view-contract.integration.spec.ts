import { readFile } from 'node:fs/promises';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Records } from '../model.js';
import {
  assertCapturable,
  capturing,
  changesOf,
  golden,
  goldenContext,
  of,
  readAs,
  recordId,
  Session,
  version,
  workbench,
  type Bench
} from './command-golden.testing.js';
import { CollaborationRepository } from './repository.js';
import { startTestDatabase, type TestDatabase } from './test-database.testing.js';

/**
 * ADMIN-US-290 阶段 C 的判据（构建计划 S0 的 T2）：客户端读取契约的金样，阶段 C 改动任何东西之前录下。
 *
 * 阶段 C 把共享数据、提交、引用、变更请求、预览、审核与工作台存进 `rx_team`，`public` 的只读投影与读取函数改指新表（构建计划 §9），浏览器
 * 读的形状不变（AC#5「命令入口与读取视图形状不变」）。这份金样记下三件事，阶段 C 之后必须逐项相同：
 * - 客户端读取路径的目录：`public` 里以 `admin_` 开头的表、视图与函数（订单一组除外，它们不归这个故事）加上平台的 `rx_team_refs` 与
 *   `rx_team_commit_page()`——对象的集合、每个视图与表的列（名字、类型、先后）、`security_barrier`、所有者、访客与登录账号的权限，每个
 *   函数的参数（含缺省值）、返回类型、定义者权限、易变性、`search_path` 与执行权；
 * - `public.admin_shared` 只录客户端看得到的契约（列、类型、先后与权限）：阶段 C 把它从表换成 `rx_team` 上的视图（构建计划 §3.1）；
 *   阶段 E2 收尾（AC#15）上移的视图与函数（见下面的 `removedRelations`、`removedFunctions`）删掉，核对时先从金样里去掉；
 * - 阶段 C 改写的读取函数（返回 jsonb）在一个有数据的工作台上读出来的结构：键与取值的类型，数组按元素合并。平台的两个读取路径阶段 C
 *   起才有 Admin 的数据（构建计划 F18），只录签名；成员与邀请的两个读取路径阶段 M 已经定型，同样只录签名。
 *
 * 重录：`ADMIN_CAPTURE_GOLDEN=1 pnpm nx run admin-collaboration:test-integration -- src/server/view-contract.integration.spec.ts`，只在
 * 阶段 C 之前的存储上允许。
 */
const goldenFile = new URL('./view-contract.golden.json', import.meta.url);

let db: TestDatabase;

/** 订单一组的读取路径：不归这个故事（ADMIN-US-284 起），不录。 */
const orderDomain = /^admin_order/;
/** 平台的读取路径：客户端可达、阶段 C 起读到 Admin 的数据（构建计划 C23）。 */
const platformReadPaths = ['rx_team_refs', 'rx_team_commit_page'];

/** 客户端的两个角色。 */
const clientRoles = ['anon', 'authenticated'] as const;
const tablePrivileges = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] as const;

/** 读取路径的目录：表与视图、函数。 */
async function catalog(pool: pg.Pool) {
  const relations = await pool.query<{
    name: string;
    kind: string;
    options: string[] | null;
    owner: string;
    columns: { name: string; type: string }[];
    privileges: Record<string, string[]>;
  }>(
    `SELECT c.relname AS name,
       CASE c.relkind WHEN 'v' THEN 'view' WHEN 'r' THEN 'table' WHEN 'm' THEN 'materialized view' ELSE c.relkind::text END AS kind,
       c.reloptions AS options,
       pg_get_userbyid(c.relowner) AS owner,
       (SELECT jsonb_agg(jsonb_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod)) ORDER BY a.attnum)
          FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS columns,
       (SELECT jsonb_object_agg(role, privileges) FROM (
          SELECT r AS role, coalesce(jsonb_agg(p ORDER BY p) FILTER (WHERE has_table_privilege(r, c.oid, p)), '[]'::jsonb) AS privileges
          FROM unnest($1::text[]) AS r, unnest($2::text[]) AS p GROUP BY r) g) AS privileges
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'm', 'p')
       AND (c.relname LIKE 'admin\\_%' OR c.relname = ANY ($3))
     ORDER BY c.relname`,
    [clientRoles, tablePrivileges, platformReadPaths]
  );
  const functions = await pool.query<{
    name: string;
    identity: string;
    arguments: string;
    result: string;
    definer: boolean;
    volatility: string;
    config: string[] | null;
    owner: string;
    execute: Record<string, boolean>;
  }>(
    `SELECT p.proname AS name,
       pg_get_function_identity_arguments(p.oid) AS identity,
       pg_get_function_arguments(p.oid) AS arguments,
       pg_get_function_result(p.oid) AS result,
       p.prosecdef AS definer,
       CASE p.provolatile WHEN 'i' THEN 'immutable' WHEN 's' THEN 'stable' ELSE 'volatile' END AS volatility,
       p.proconfig AS config,
       pg_get_userbyid(p.proowner) AS owner,
       (SELECT jsonb_object_agg(r, has_function_privilege(r, p.oid, 'EXECUTE')) FROM unnest($1::text[]) AS r) AS execute
     FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND (p.proname LIKE 'admin\\_%' OR p.proname = ANY ($2))
     ORDER BY p.proname, pg_get_function_identity_arguments(p.oid)`,
    [clientRoles, platformReadPaths]
  );
  return {
    relations: relations.rows
      .filter(row => !orderDomain.test(row.name))
      .map(row => ({ ...row, securityBarrier: (row.options ?? []).includes('security_barrier=true') })),
    functions: functions.rows.filter(row => !orderDomain.test(row.name))
  };
}

/**
 * jsonb 取值的结构：基本类型的名字；数组是 `{array}`（各元素的结构合并，空数组为 null）；对象是 `{object}`（键到结构）；几种结构并存时是
 * `{anyOf}`（按 JSON 文本排序）。对象之间按键合并，只在一边出现的键并上 `absent`。
 */
type Shape =
  | string
  | { readonly array: Shape | null }
  | { readonly object: Readonly<Record<string, Shape>> }
  | { readonly anyOf: readonly Shape[] };

function shapeOf(value: unknown): Shape {
  if (value === null) return 'null';
  if (Array.isArray(value)) return { array: value.map(shapeOf).reduce<Shape | null>(merge, null) };
  if (typeof value !== 'object') return typeof value;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return { object: Object.fromEntries(entries.map(([key, item]) => [key, shapeOf(item)])) };
}
const isArray = (shape: Shape): shape is { array: Shape | null } => typeof shape === 'object' && 'array' in shape;
const isObject = (shape: Shape): shape is { object: Record<string, Shape> } =>
  typeof shape === 'object' && 'object' in shape;
const variants = (shape: Shape): readonly Shape[] =>
  typeof shape === 'object' && 'anyOf' in shape ? shape.anyOf : [shape];

/** 两个结构的并（{@link Shape}）。 */
function merge(a: Shape | null, b: Shape): Shape {
  if (a === null || JSON.stringify(a) === JSON.stringify(b)) return b;
  if (isArray(a) && isArray(b)) return { array: b.array === null ? a.array : merge(a.array, b.array) };
  if (isObject(a) && isObject(b)) {
    const keys = [...new Set([...Object.keys(a.object), ...Object.keys(b.object)])].sort();
    return {
      object: Object.fromEntries(keys.map(key => [key, merge(a.object[key] ?? 'absent', b.object[key] ?? 'absent')]))
    };
  }
  const all = [...variants(a), ...variants(b)];
  const unique = new Map(all.map(item => [JSON.stringify(item), item]));
  return { anyOf: [...unique.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([, item]) => item) };
}

/** 有数据的工作台：两条分支、送审、批准、讨论与回复、提及管理员、合并一次，另一条还在审核中。 */
async function seeded(context: ReturnType<typeof goldenContext>) {
  const bench = await workbench(context, {
    slug: 'contract',
    people: [
      ['editor', 'editor'],
      ['reviewer', 'reviewer'],
      ['merger', 'merger']
    ]
  });
  const s = new Session(context, bench);
  const records = (name: string): Records => {
    const id = recordId(bench, name);
    bench.labels.set(id, `<rec:${name}>`);
    return { [id]: { entity: 'AssetCategory', fields: { name } } };
  };
  const pushed = async (name: string) => {
    const taskId = s.id(name);
    const parent = await s.shared();
    await s.silent('editor', { type: 'task', id: taskId, name, expectedHead: parent });
    const first = version(bench, `${name}-1`, parent, of(bench, 'editor'), changesOf(bench, {}, records(name)));
    const second = version(
      bench,
      `${name}-2`,
      first.commitId,
      of(bench, 'editor'),
      changesOf(bench, {}, records(`${name}-b`))
    );
    await s.silent('editor', {
      type: 'upload',
      taskId,
      expectedHead: parent,
      register: null,
      commits: [first, second]
    });
    const prId = s.id(`pr-${name}`);
    await s.silent('editor', {
      type: 'submit',
      id: prId,
      taskId,
      title: name,
      description: '',
      expectedSource: second.commitId
    });
    return { taskId, prId, commits: [first.commitId, second.commitId] };
  };
  const merged = await pushed('merged');
  const preview = await s.preview(merged.prId);
  await s.silent('reviewer', {
    type: 'thread',
    id: s.id('thread'),
    prId: merged.prId,
    candidateId: preview.id,
    recordId: recordId(bench, 'merged'),
    field: 'name',
    body: 'why this name?',
    required: false,
    mentions: [of(bench, 'admin').id]
  });
  await s.silent('editor', { type: 'reply', threadId: s.id('thread'), body: 'because', mentions: [] });
  await s.silent('reviewer', {
    type: 'review',
    prId: merged.prId,
    candidateId: preview.id,
    expectedSource: preview.source,
    decision: 'approve',
    reason: '',
    expectedRevision: 0
  });
  await s.silent('merger', {
    type: 'merge',
    prId: merged.prId,
    candidateId: preview.id,
    expectedSource: preview.source,
    expectedTarget: preview.target
  });
  const open = await pushed('open');
  return { bench, merged, open, head: await s.shared() };
}

/** 读取函数与读法：参数名到取值（工作台的两列由调用方补上）。 */
type Reads = Record<string, readonly Readonly<Record<string, unknown>>[]>;

/** 阶段 C 改写的读取函数各自的读法（一个函数可以有几种读法，结构合并）。 */
function readsOf(seed: Awaited<ReturnType<typeof seeded>>): Reads {
  return {
    admin_audit_page: [
      { p_before: null, p_limit: 50, p_pr_id: null, p_thread_id: null, p_actions: null, p_actor_id: null }
    ],
    admin_branch_overview: [{ p_task_ids: [seed.merged.taskId, seed.open.taskId] }],
    admin_notice_page: [{ p_before: null, p_limit: 50 }],
    admin_task_page: [{ p_owner_id: of(seed.bench, 'editor').id, p_before: null, p_limit: 50 }]
  };
}
/** 只录签名的读取函数：成员与邀请（阶段 M 定型）与平台的提交分页（阶段 C 起才有 Admin 的数据）。 */
const signatureOnly = new Set(['admin_invitation_preview', 'rx_team_commit_page']);

/** 以管理员身份按读法调一个函数，换成占位之后取结构。 */
async function shapeOfReads(pool: pg.Pool, bench: Bench, fn: string, reads: Reads[string]): Promise<Shape> {
  let shape: Shape | null = null;
  for (const args of reads) {
    const names = Object.keys(args);
    if (!names.every(name => /^p_[a-z_]+$/.test(name))) throw new Error(`Unsafe argument names for ${fn}`);
    const list = ['p_team_id => $1', 'p_app_id => $2', ...names.map((name, index) => `${name} => $${index + 3}`)];
    const [rows] = await readAs(pool, of(bench, 'admin'), [
      [
        `SELECT public.${fn}(${list.join(', ')}) AS result`,
        [bench.teamId, bench.appId, ...names.map(name => args[name])]
      ]
    ]);
    // 结构只看取值的类型（时刻是数还是文本照原样）：取值里的标识不必换成占位，键是标识的映射由 mapShape() 收成一个键
    shape = merge(shape, mapShape(rows[0]['result']));
  }
  if (shape === null) throw new Error(`${fn} has no reads`);
  return shape;
}
/**
 * 以标识为键的映射（每个分支、每个版本一项）：键都是占位或工作台的客户端标识时，换成一个 `<id>` 键，取值的结构合并，结构因此与有多少项无关。
 */
const idKey = /^(<[a-z]+(:[^>]+)?>|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
function mapShape(value: unknown): Shape {
  if (Array.isArray(value)) return { array: value.map(mapShape).reduce<Shape | null>(merge, null) };
  if (value === null || typeof value !== 'object') return shapeOf(value);
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  const keyed = entries.length > 0 && entries.every(([key]) => idKey.test(key) || key.startsWith('contract-'));
  if (keyed)
    return {
      object: { '<id>': entries.map(([, item]) => mapShape(item)).reduce<Shape | null>(merge, null) ?? 'null' }
    };
  return { object: Object.fromEntries(entries.map(([key, item]) => [key, mapShape(item)])) };
}

/**
 * 金样与现在之间有意的差异：阶段 E2 分支概览不再交回名下最近的变更请求。核对时先确认金样在那个位置确实是旧值，再换成新值整体比对。
 * （阶段 C 的另一类差异——合并版本单元里的事务标识——属于已删掉的 `admin_commit_changes`、`admin_commit_exchange`，随它们去掉。）
 */
const shapeDeltas: readonly {
  readonly path: readonly string[];
  readonly golden: Shape;
  /** 现在的结构；没有（`undefined`）表示这个键被去掉了。 */
  readonly now: Shape | undefined;
}[] = [
  // 阶段 E2（D-49 第 1 项）：分支概览只读 Admin 的分支登记与平台的公开读取，名下最近的变更请求（request）改由客户端向平台命令入口取，函数不再交回它
  {
    path: ['shapes', 'admin_branch_overview', 'object', '<id>', 'object', 'request'],
    golden: { object: { id: 'string', status: 'string', title: 'string' } },
    now: undefined
  }
];

/**
 * 阶段 E2 新增的三个 Admin 附表只读投影（D-49 第 2 项，迁移 `202612200290_team_storage.sql`）：变更请求、候选与审核的 Admin 部分，客户端在平台命令入口的
 * GET 之外读它们。它们不在阶段 C 之前录下的金样里，核对金样时先分出来，契约（列、`security_barrier`、权限）在下面单独写明。
 */
const addedRelations: Readonly<Record<string, readonly string[]>> = {
  admin_pull_meta: ['team_id', 'app_id', 'id', 'candidate_id', 'subscribers'],
  admin_candidate_meta: [
    'team_id',
    'app_id',
    'id',
    'pr_id',
    'base',
    'source',
    'target',
    'schema_version',
    'policy_version',
    'resolutions',
    'conflicts',
    'checks',
    'actor_id',
    'at',
    'changes',
    'seq',
    'overrides',
    'approval_base_id'
  ],
  admin_review_meta: ['team_id', 'app_id', 'pr_id', 'seq', 'id', 'source', 'revision', 'stage_id']
};
/** 目录里去掉阶段 E2 新增的投影，并核对它们的契约：只读视图、`security_barrier`、只给登录账号读、列如上。 */
function withoutAdded(listed: Awaited<ReturnType<typeof catalog>>): Awaited<ReturnType<typeof catalog>> {
  type Described = {
    name: string;
    kind: string;
    securityBarrier: boolean;
    columns: { name: string; type: string }[];
    privileges: Record<string, string[]>;
  };
  const added = listed.relations.filter(relation => Object.hasOwn(addedRelations, relation.name)) as Described[];
  expect(added.map(relation => relation.name).sort()).toEqual(Object.keys(addedRelations).sort());
  for (const relation of added) {
    expect(relation.kind, relation.name).toBe('view');
    expect(relation.securityBarrier, relation.name).toBe(true);
    expect(relation.privileges, relation.name).toEqual({ anon: [], authenticated: ['SELECT'] });
    expect(
      relation.columns.map(column => column.name),
      relation.name
    ).toEqual(addedRelations[relation.name]);
  }
  return { ...listed, relations: listed.relations.filter(relation => !Object.hasOwn(addedRelations, relation.name)) };
}

/**
 * 阶段 E2 去掉的列（D-49，迁移 `202612200290_team_storage.sql`）：客户端能读的视图不再直读平台的表，工作区行不再带数据模式版本、规则版本与阶段、
 * 保留批准与根提交（客户端读平台命令入口的 GET workbench 与读取函数 `rx_team_commit_root()`），分支行不再带 `in_archive`（名下有已合并的变更请求，
 * 客户端向平台取）。金样里这些列还在，核对前先去掉，位置必须找得到。
 */
const removedColumns: Readonly<Record<string, readonly string[]>> = {
  admin_workspaces: ['schema_version', 'policy_version', 'policy_stages', 'root', 'policy_keep_approvals'],
  admin_tasks: ['in_archive']
};
/** 阶段 E2 收尾删掉的上移视图（金样里有；`shared_records` 不以 admin_ 开头、不在目录里，不列）：核对前从金样里去掉，位置必须找得到。 */
const removedRelations = ['admin_shared', 'admin_prs', 'admin_candidates', 'admin_reviews', 'admin_commits'] as const;
/** 阶段 E2 收尾删掉的上移读取函数（金样里有，一个函数名可以有几个重载）。 */
const removedFunctions = [
  'admin_shared_records',
  'admin_commit_lineage',
  'admin_commit_history',
  'admin_commit_changes',
  'admin_commit_change_counts',
  'admin_commit_exchange',
  'admin_commit_path_page',
  'admin_review_inbox',
  'admin_pr_page'
] as const;
/** 金样去掉删掉的视图与函数（目录与读取函数的结构）。 */
function withoutRemoved<T extends { relations: { name: string }[]; functions: { name: string }[] }>(recorded: T): T {
  for (const name of removedRelations)
    expect(
      recorded.relations.map(relation => relation.name),
      `golden relation ${name}`
    ).toContain(name);
  for (const name of removedFunctions)
    expect(
      recorded.functions.map(row => row.name),
      `golden function ${name}`
    ).toContain(name);
  return {
    ...recorded,
    relations: recorded.relations.filter(relation => !(removedRelations as readonly string[]).includes(relation.name)),
    functions: recorded.functions.filter(row => !(removedFunctions as readonly string[]).includes(row.name))
  };
}
/** 金样的视图与表目录换上去掉的列。 */
function withRemovedColumns(relations: Awaited<ReturnType<typeof catalog>>['relations']) {
  const copy = structuredClone(relations) as { name: string; columns: { name: string }[] }[];
  for (const [name, removed] of Object.entries(removedColumns)) {
    const relation = copy.find(candidate => candidate.name === name);
    expect(relation, `golden relation ${name}`).toBeDefined();
    const names = relation!.columns.map(column => column.name);
    for (const column of removed) expect(names, `golden column ${name}.${column}`).toContain(column);
    relation!.columns = relation!.columns.filter(column => !removed.includes(column.name));
  }
  return copy as unknown as Awaited<ReturnType<typeof catalog>>['relations'];
}

/** 金样换上差异项：位置必须找得到、金样必须是旧值。 */
function withShapeDeltas<T>(expected: T): T {
  const copy = structuredClone(expected);
  for (const delta of shapeDeltas) {
    const parent = delta.path
      .slice(0, -1)
      .reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], copy) as Record<string, unknown>;
    const last = delta.path.at(-1) as string;
    expect(parent[last], `golden shape at ${delta.path.join('.')}`).toEqual(delta.golden);
    if (delta.now === undefined) delete parent[last];
    else parent[last] = delta.now;
  }
  return copy;
}

/** 读取函数结构一半的金样：去掉删掉的视图与函数、它们的结构、去掉的列，再换上差异项。 */
function withoutRemovedShapes(expected: Awaited<ReturnType<typeof catalog>> & { shapes: Record<string, Shape> }) {
  const trimmed = withoutRemoved(expected);
  const shapes = Object.fromEntries(
    Object.entries(expected.shapes).filter(([name]) => !(removedFunctions as readonly string[]).includes(name))
  );
  return withShapeDeltas({ ...trimmed, relations: withRemovedColumns(trimmed.relations), shapes });
}

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-view-contract' });
  if (capturing) await assertCapturable(db.pool);
}, 120_000);

afterAll(async () => {
  await db?.stop();
});

describe('客户端读取契约（ADMIN-US-290 阶段 C，构建计划 S0 的 T2）', () => {
  /**
   * 目录一半（阶段 C 的 S3 起单独核对）：存储切到 rx_team 之后，读取路径改读平台存储与附表（迁移 `202612200290_team_storage.sql`），
   * 对象的集合、列的名字、类型与先后、`security_barrier`、所有者、权限与函数签名都要与阶段 C 之前录下的金样逐项相同。只读目录，不要
   * 工作台的数据，所以不经命令入口。
   */
  it('读取路径的目录、列、权限与函数签名与金样相同（存储切到 rx_team 之后）', async () => {
    if (capturing) return;
    const recorded = withoutRemoved(
      JSON.parse(await readFile(goldenFile, 'utf8')) as Awaited<ReturnType<typeof catalog>>
    );
    const listed = withoutAdded(await catalog(db.pool));
    expect(listed).toEqual({ relations: withRemovedColumns(recorded.relations), functions: recorded.functions });
  });

  it('读取路径的目录、列、权限与读取函数的结构与金样相同', { timeout: 300_000 }, async () => {
    const context = goldenContext(db, new CollaborationRepository(db.pool));
    const seed = await seeded(context);
    const listed = withoutAdded(await catalog(db.pool));
    const reads = readsOf(seed);
    const shapes: Record<string, Shape> = {};
    for (const fn of [...new Set(listed.functions.map(row => row.name))]) {
      if (signatureOnly.has(fn)) continue;
      const wanted = reads[fn];
      if (!wanted) throw new Error(`No reads for the read function ${fn}: add them to readsOf() or signatureOnly`);
      shapes[fn] = await shapeOfReads(db.pool, seed.bench, fn, wanted);
    }
    expect(Object.keys(reads).sort()).toEqual(Object.keys(shapes).sort());
    const recorded = { ...listed, shapes };
    const expected = await golden(goldenFile, recorded);
    expect(recorded).toEqual(capturing ? expected : withoutRemovedShapes(expected));
  });
});
