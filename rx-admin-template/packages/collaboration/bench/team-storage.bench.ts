import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { isDeepStrictEqual } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Command, Permission } from '../src/model.js';
import { rolePresets } from '../src/roles.js';
import {
  changesOf,
  of,
  recordId,
  Session,
  version,
  workbench,
  type Answer,
  type Bench,
  type GoldenContext,
  type Person
} from '../src/server/command-golden.testing.js';
import { compositeGoldenContext } from '../src/server/team-golden-path.testing.js';
import { setTeamMember } from '../src/server/team-members.testing.js';
import { startTestDatabase, type TestDatabase } from '../src/server/test-database.testing.js';
import { percentile, round } from './append-lock-stats.js';
import {
  ratioOf,
  statementShares,
  statementSummary,
  StatementTracer,
  type LatencyRatio,
  type StatementShare,
  type StatementSummary,
  type WorkTrace
} from './statement-trace.js';
import { commandEntry, type CommandEntry, type EntryName } from './team-storage-entries.js';

/**
 * 变更请求生命周期的基准（ADMIN-US-290 构建计划 §8，判据 C24，D-46）。阶段 C 之前（S0 的 T3）与阶段 C（T32）各量过一次，阶段 E2 照同样的
 * 做法在常设的执行路径上再量：走平台的十三种命令经共用的翻译层与组合入口交给平台的引擎，Admin 自己的十六种照旧发到 Admin 的命令入口
 * （`team-storage-entries.ts`）。在 {@link startTestDatabase} 起的一次性库上量三组数：
 * - B1：一个客户端闭环跑变更请求的生命周期——上传（首次登记）、送审、重新生成预览、批准、合并，各命令的耗时分位；
 * - B2：4 个与 16 个客户端同时跑同样的生命周期，另在送审之后发一条讨论与一条回复（Admin 专属命令），记各命令的吞吐与耗时分位；主干前进让
 *   预览过期时，所有者重新生成预览再批准或合并（主干保护开着「保留批准」，干净的前进沿用已有批准），这类重试记作争用，不算失败；
 * - B3：B2 的同时另有一个客户端经平台的 `rx_team_set_permissions` 轮流改几名成员的权限（与浏览器同一条 RPC，以登录管理员的身份），记它的
 *   次数与耗时分位（阶段 M 的已知风险：引擎命令共享锁团队的全部成员行，四个以上客户端持续并发时它排不进去，D-43 第 5 项）。
 * 命令在进程内交给处理函数（与 Node 入口、Edge Function 同一个），耗时是服务端处理一个请求的时间，不含网络，也不含浏览器做的翻译。批准与
 * 合并的耗时另含发出之前经投影读一次当前预览（{@link readPreview}）：前两次就是这样量的，照旧才比得上。重新生成预览之前浏览器要先读平台的
 * 变更请求，这次读取另记作 `pull-view`。每条命令发出的语句一并记下（`statement-trace.ts`，不含读预览）：条数与机器忙不忙无关，B1 各命令的
 * 时间花在哪些语句上写进结果的 `shares`。任何意外的失败都让基准失败。
 *
 * 毫秒数要与 C24 的预算比，机器要安静，工作台也要一样大。每轮生命周期留下一条分支，而新建的库要等 PostgreSQL 第一次自动收集统计信息
 * （autoanalyze，每分钟检查一次）才知道各表有多少行：在那之前，合并里读来源链的语句读的行数随分支数的平方增长（阶段 E2 量到 180 条分支时一次
 * 12 ms，300 条时 25 ms，收集之后 0.2 ms）。B1 跑得久，合并的 p95 就由这条语句定，看不出命令本身的快慢；路径越快、第一次收集之前留下的分支
 * 越多，反而越高。所以只有参数全用默认值、只量常设路径时才判定（{@link comparable}，否则结果的 `judged` 为 null）：定下预算的那次用的就是这组
 * 参数，B1 留下 179 条分支。结果带每段前后的系统负载与工作台的大小（`load`、`workbench`），B1 另带每条命令的耗时，按先后（`latencies`）。
 *
 * 机器忙时把 `BENCH_TEAM_STAGE_C` 设为 1，同一个进程、同一个工作台里阶段 C 的包装与常设路径交替着量，只看比值（结果的 `comparison`），不拿
 * 毫秒数与预算比。这个开关、`stage-c` 执行路径与 {@link recordedStageC} 只为这次比较，随旧入口一起在 E2-10 删掉。
 *
 * 环境变量：BENCH_TEAM_SINGLE_MS（B1 的时长，默认 15000）、BENCH_TEAM_LEVELS（B2 的客户端数，默认 4,16；空串不量 B2、B3）、
 * BENCH_TEAM_DURATION_MS（B2、B3 每段时长，默认 10000）、BENCH_TEAM_TARGETS（B3 轮流改权限的成员数，默认 5）、BENCH_TEAM_STAGE_C（1 为连
 * 阶段 C 的包装一起量，默认不量）、BENCH_TEAM_OUT（结果 JSON 的路径，默认 `test-output/team-storage/` 下按时间命名）。
 */

/** 定下 C24 预算的那次（S0 的 T3）用的参数，也是各环境变量的默认值。 */
const recordedSize = { singleMs: 15_000, levels: [4, 16], durationMs: 10_000, targets: 5 };

/** 读一个正整数的环境变量；写错时报错，不悄悄换成默认值。 */
function positiveEnv(name: string, value: string | number): number {
  const text = process.env[name] ?? value;
  const parsed = Number(text);
  if (!Number.isInteger(parsed) || parsed < 1) throw new Error(`${name} 要是正整数：${text}`);
  return parsed;
}

/** B2 的客户端数；空串是一档都不量。 */
function levelsEnv(): number[] {
  const text = process.env['BENCH_TEAM_LEVELS'] ?? recordedSize.levels.join(',');
  return text === '' ? [] : text.split(',').map(level => positiveEnv('level', level));
}

const size: typeof recordedSize = {
  singleMs: positiveEnv('BENCH_TEAM_SINGLE_MS', recordedSize.singleMs),
  levels: levelsEnv(),
  durationMs: positiveEnv('BENCH_TEAM_DURATION_MS', recordedSize.durationMs),
  targets: positiveEnv('BENCH_TEAM_TARGETS', recordedSize.targets)
};
const config = {
  ...size,
  stageC: process.env['BENCH_TEAM_STAGE_C'] === '1',
  out: process.env['BENCH_TEAM_OUT'] ?? ''
};
/** B1 的毫秒数能不能与 C24 的预算比：参数与 {@link recordedSize} 相同，而且只量常设路径（两条路径都量时，留下的分支多一倍）。 */
const comparable = !config.stageC && isDeepStrictEqual(size, recordedSize);
const clients = Math.max(1, ...config.levels);

/**
 * 执行路径轮流的先后：B1 每轮生命周期换一次，B2、B3 每段换一次。两条路径都量时按「新旧旧新」排，机器快慢的缓慢变化与工作台的增长对两边
 * 相同。
 */
const turns: readonly EntryName[] = config.stageC ? ['permanent', 'stage-c', 'stage-c', 'permanent'] : ['permanent'];

/** C24 的预算：B1 各命令 p95（毫秒）不超过阶段 C 之前的 1.5 倍。只与安静的机器上、{@link comparable} 时量出来的比。 */
const budgetP95: Readonly<Record<string, number>> = {
  upload: 23.1,
  submit: 26.6,
  candidate: 26.9,
  review: 26.6,
  merge: 55.1
};
/** 阶段 C 的复测（T32）在安静的机器上记下的 B1 各命令 p95（毫秒）：乘上比值估计常设路径在那台机器上的 p95。 */
const recordedStageC: Readonly<Record<string, number>> = {
  upload: 56.1,
  submit: 59.4,
  candidate: 57.3,
  review: 49.9,
  merge: 86.1
};

/** 一类命令在一段测量里的结果：次数、吞吐（次/秒）、耗时分位（毫秒）、争用（预期的重试）与失败的错误码计数。 */
interface Measured {
  readonly count: number;
  readonly throughput: number;
  readonly latencyMs: { p50: number; p95: number; max: number } | null;
  /** 发出的语句；经别的连接发出的（B3 的 RPC）没有记，为 null */
  readonly database: StatementSummary | null;
  readonly contention: number;
  readonly errors: Record<string, number>;
}

/** 成功的一条命令：它自己的耗时与语句，以及算在它名下的读预览（毫秒，没有为 0）。 */
interface Sample extends WorkTrace {
  readonly leadMs: number;
}

/** 一条执行路径的各类命令的耗时、语句、争用与失败。 */
class Tally {
  private readonly samples = new Map<string, Sample[]>();
  private readonly contention = new Map<string, number>();
  private readonly errors = new Map<string, Record<string, number>>();
  /** 量了多久（毫秒）：吞吐的分母，几段的和 */
  elapsedMs = 0;

  constructor(private readonly tracer: StatementTracer) {}

  /** 计一条命令：成功记耗时（连同 `leadMs`）与语句，`stale`（主干前进让预览过期）记争用，其余记失败。 */
  async time(kind: string, work: () => Promise<Answer>, leadMs = 0): Promise<Answer> {
    const { value: answer, trace } = await this.tracer.run(work);
    if (answer.status === 200) this.list(kind).push({ ...trace, leadMs });
    else if (answer.body['error'] === 'stale') this.contention.set(kind, (this.contention.get(kind) ?? 0) + 1);
    else this.fail(kind, String(answer.body['error']));
    return answer;
  }
  /** 计一次 RPC（B3）：成功记耗时，抛错记失败（错误码是 SQLSTATE 或消息）。 */
  async rpc(kind: string, work: () => Promise<unknown>): Promise<void> {
    try {
      const { trace } = await this.tracer.run(work);
      this.list(kind).push({ ...trace, leadMs: 0 });
    } catch (error) {
      const { code, message } = error as { code?: unknown; message?: unknown };
      this.fail(kind, typeof code === 'string' ? code : String(message).slice(0, 80));
    }
  }
  /** 一类命令每次的耗时（毫秒），按先后。 */
  latencies(kind: string): number[] {
    return (this.samples.get(kind) ?? []).map(({ elapsedMs, leadMs }) => elapsedMs + leadMs);
  }
  /** 各类命令每次的耗时（毫秒，两位小数），按先后：看得出随工作台变慢的是哪一类。 */
  series(): Record<string, number[]> {
    return Object.fromEntries(
      [...this.samples.keys()].map(kind => [kind, this.latencies(kind).map(value => round(value, 2))])
    );
  }
  summary(): Record<string, Measured> {
    const kinds = new Set([...this.samples.keys(), ...this.contention.keys(), ...this.errors.keys()]);
    return Object.fromEntries([...kinds].sort().map(kind => [kind, this.measured(kind)]));
  }
  /** 各类命令的时间花在哪些语句上。 */
  shares(): Record<string, StatementShare[]> {
    return Object.fromEntries([...this.samples].map(([kind, samples]) => [kind, statementShares(samples)]));
  }
  private measured(kind: string): Measured {
    const samples = this.samples.get(kind) ?? [];
    const values = this.latencies(kind);
    return {
      count: values.length,
      throughput: round((values.length * 1000) / this.elapsedMs, 1),
      latencyMs:
        values.length ?
          {
            p50: round(percentile(values, 0.5), 2),
            p95: round(percentile(values, 0.95), 2),
            max: round(Math.max(...values), 2)
          }
        : null,
      database: samples.some(sample => sample.statements.length) ? statementSummary(samples) : null,
      contention: this.contention.get(kind) ?? 0,
      errors: this.errors.get(kind) ?? {}
    };
  }
  private fail(kind: string, code: string): void {
    const counts = this.errors.get(kind) ?? {};
    counts[code] = (counts[code] ?? 0) + 1;
    this.errors.set(kind, counts);
  }
  private list(kind: string): Sample[] {
    const found = this.samples.get(kind);
    if (found) return found;
    const created: Sample[] = [];
    this.samples.set(kind, created);
    return created;
  }
}

/** 一条执行路径在一段测量里：怎么发命令，记到哪里。 */
interface Lane {
  readonly entry: CommandEntry;
  readonly tally: Tally;
}
/** 一段测量里各条执行路径（只有要量的）。 */
type Lanes = ReadonlyMap<EntryName, Lane>;

/** 被测的一方：上下文、经投影读状态的会话与记语句的连接池。 */
interface Rig {
  readonly context: GoldenContext;
  readonly session: Session;
  readonly tracer: StatementTracer;
}

/** 新的一段测量的各条执行路径。 */
const lanesOf = ({ context, session, tracer }: Rig): Lanes =>
  new Map(
    [...new Set(turns)].map(name => {
      const tally = new Tally(tracer);
      const read = (work: () => Promise<Answer>) => tally.time('pull-view', work);
      return [name, { entry: commandEntry(name, context, session.bench, read), tally }];
    })
  );
const laneOf = (lanes: Lanes, name: EntryName): Lane => {
  const lane = lanes.get(name);
  if (lane === undefined) throw new Error(`${name} 不在这一段测量里`);
  return lane;
};

/** 经一条执行路径发一条命令，按命令的种类记；翻译在计时之外，`leadMs` 是算在它名下的读预览。 */
async function issue({ entry, tally }: Lane, actor: Person, command: Command, leadMs = 0): Promise<Answer> {
  return tally.time(command.type, await entry.prepare(actor, command), leadMs);
}

/** 一个客户端：编者、审核者与它的操作 ID 计数。 */
interface Client {
  readonly index: number;
  readonly editor: string;
  readonly reviewer: string;
  serial: number;
}

/** 一轮生命周期里用到的：会话、执行路径、客户端与操作 ID。 */
interface Round {
  readonly session: Session;
  readonly lane: Lane;
  readonly client: Client;
  readonly op: () => string;
}

/** 预览过期时最多重新生成几次（主干一直在前进时放弃这一轮）。 */
const refreshes = 8;

/**
 * 一轮生命周期：上传（首次登记）→ 送审 →（B2）讨论与回复 →（B1）重新生成预览 → 批准 → 合并。批准与合并遇到预览过期时所有者重新生成
 * 预览再试。
 */
async function lifecycle(session: Session, lane: Lane, client: Client, mix: boolean): Promise<void> {
  const { bench } = session;
  const name = `c${client.index}-${++client.serial}`;
  const op = () => `${bench.slug}-${name}-op${++client.serial}`;
  const round: Round = { session, lane, client, op };
  const editor = of(bench, client.editor);
  const base = await session.shared();
  const id = recordId(bench, name);
  const changes = changesOf(bench, {}, { [id]: { entity: 'AssetCategory', fields: { name } } });
  const commit = version(bench, `${name}-1`, base, editor, changes);
  const taskId = `${bench.slug}-${name}`;
  const uploaded = await issue(lane, editor, {
    type: 'upload',
    operationId: op(),
    taskId,
    expectedHead: base,
    register: { name, base },
    commits: [commit]
  });
  if (uploaded.status !== 200) return;
  const prId = `${taskId}-pr`;
  const submitted = await issue(lane, editor, {
    type: 'submit',
    operationId: op(),
    id: prId,
    taskId,
    title: name,
    description: '',
    expectedSource: commit.commitId
  });
  if (submitted.status !== 200) return;
  if (mix) await discuss(round, prId);
  else await refresh(round, prId);
  if (await retried(round, prId, () => approve(round, prId))) await retried(round, prId, () => merge(round, prId));
}

/** 当前预览，连同读它用了多久（毫秒）：批准与合并的耗时含这一次读取，见文件说明。 */
async function readPreview(session: Session, prId: string) {
  const started = performance.now();
  const preview = await session.preview(prId);
  return { preview, leadMs: performance.now() - started };
}

/** 审核者批准当前预览。 */
async function approve({ session, lane, client, op }: Round, prId: string): Promise<Answer> {
  const { preview, leadMs } = await readPreview(session, prId);
  const command: Command = {
    type: 'review',
    operationId: op(),
    prId,
    candidateId: preview.id,
    expectedSource: preview.source,
    decision: 'approve',
    reason: '',
    expectedRevision: 0
  };
  return issue(lane, of(session.bench, client.reviewer), command, leadMs);
}

/** 合并当前预览。 */
async function merge({ session, lane, op }: Round, prId: string): Promise<Answer> {
  const { preview, leadMs } = await readPreview(session, prId);
  const command: Command = {
    type: 'merge',
    operationId: op(),
    prId,
    candidateId: preview.id,
    expectedSource: preview.source,
    expectedTarget: preview.target
  };
  return issue(lane, of(session.bench, 'merger'), command, leadMs);
}

/** 执行一条批准或合并；预览过期时所有者重新生成预览再试，返回最终是否成功。 */
async function retried(round: Round, prId: string, work: () => Promise<Answer>): Promise<boolean> {
  for (let attempt = 0; attempt <= refreshes; attempt++) {
    const answer = await work();
    if (answer.status === 200) return true;
    if (answer.body['error'] !== 'stale') return false;
    await refresh(round, prId);
  }
  return false;
}

/** 所有者重新生成预览。 */
async function refresh({ session, lane, client, op }: Round, prId: string): Promise<void> {
  const { revision } = await session.pr(prId);
  await issue(lane, of(session.bench, client.editor), {
    type: 'candidate',
    operationId: op(),
    prId,
    expectedRevision: revision,
    resolutions: []
  });
}

/** 一条讨论与一条回复（Admin 专属命令）。 */
async function discuss({ session, lane, client, op }: Round, prId: string): Promise<void> {
  const threadId = `${prId}-thread`;
  const thread = await issue(lane, of(session.bench, client.reviewer), {
    type: 'thread',
    operationId: op(),
    id: threadId,
    prId,
    candidateId: null,
    recordId: null,
    field: null,
    body: 'looks fine?',
    required: false,
    mentions: []
  });
  if (thread.status !== 200) return;
  await issue(lane, of(session.bench, client.editor), {
    type: 'reply',
    operationId: op(),
    threadId,
    body: 'yes',
    mentions: []
  });
}

/** B3：轮流改目标成员的权限（编辑者 ↔ 编辑者加审核），以登录管理员的身份经平台 RPC。 */
async function adjustLoop(db: TestDatabase, bench: Bench, tally: Tally, deadline: number): Promise<void> {
  const targets = Array.from({ length: config.targets }, (_, index) => of(bench, `target${index}`));
  for (let round = 0; performance.now() < deadline; round++) {
    const target = targets[round % targets.length];
    const permissions: readonly Permission[] =
      Math.floor(round / targets.length) % 2 === 0 ? [...rolePresets.editor, 'review'] : rolePresets.editor;
    await tally.rpc('set_permissions', () =>
      setTeamMember(db.pool, bench.teamId, of(bench, 'admin'), target.id, permissions)
    );
  }
}

/** 一段测量开始或结束时的条件，见文件说明。 */
interface Conditions {
  /** 系统负载（1、5、15 分钟平均） */
  readonly load: readonly number[];
  /** 工作台的分支数，以及 PostgreSQL 最近一次收集统计信息时有几条（还没收集过为 null） */
  readonly workbench: { readonly branches: number; readonly analyzed: number | null };
}
async function conditions({ context }: Rig): Promise<Conditions> {
  const { rows } = await context.db.pool.query<Conditions['workbench']>(
    `SELECT count(*)::int AS branches,
       (SELECT nullif(c.reltuples, -1)::int FROM pg_class c WHERE c.oid = 'admin_private.tasks'::regclass) AS analyzed
     FROM admin_private.tasks`
  );
  return { load: os.loadavg().map(value => round(value, 1)), workbench: rows[0] };
}
/** 一段测量前后的条件，写进结果。 */
const spanOf = (before: Conditions, after: Conditions) => ({
  load: { before: before.load, after: after.load },
  workbench: { before: before.workbench, after: after.workbench }
});

/** B1：一个客户端闭环跑生命周期，执行路径每轮按 {@link turns} 换一次。 */
async function measureSingle(rig: Rig, client: Client) {
  const lanes = lanesOf(rig);
  const before = await conditions(rig);
  const deadline = performance.now() + config.singleMs * lanes.size;
  for (let round = 0; performance.now() < deadline; round++) {
    const lane = laneOf(lanes, turns[round % turns.length]);
    const started = performance.now();
    await lifecycle(rig.session, lane, client, false);
    lane.tally.elapsedMs += performance.now() - started;
  }
  return { lanes, span: spanOf(before, await conditions(rig)) };
}

/** B2 与 B3 的一档：`roster` 同时闭环跑生命周期，`adjust` 为真时另有改权限的客户端；每条执行路径按 {@link turns} 各跑一段。 */
async function measureLevel(rig: Rig, roster: readonly Client[], adjust: boolean) {
  const lanes = lanesOf(rig);
  const before = await conditions(rig);
  for (const name of turns) await segment(rig, laneOf(lanes, name), roster, adjust);
  return { lanes, span: spanOf(before, await conditions(rig)) };
}
async function segment(rig: Rig, lane: Lane, roster: readonly Client[], adjust: boolean): Promise<void> {
  const started = performance.now();
  const deadline = started + config.durationMs;
  const loop = async (client: Client) => {
    while (performance.now() < deadline) await lifecycle(rig.session, lane, client, true);
  };
  await Promise.all([
    ...roster.map(loop),
    ...(adjust ? [adjustLoop(rig.context.db, rig.session.bench, lane.tally, deadline)] : [])
  ]);
  lane.tally.elapsedMs += performance.now() - started;
}

/**
 * B1 的一类命令与 C24 比：p95 与预算。只在 {@link comparable} 时用；`within` 还要机器安静才作数，看结果的 `load`，工作台的大小看 `workbench`。
 */
const judged = (tally: Tally) =>
  Object.entries(budgetP95).map(([kind, budgetMs]) => {
    const p95 = round(percentile(tally.latencies(kind), 0.95), 1);
    return { kind, p95, budgetMs, within: p95 <= budgetMs };
  });

/**
 * 常设路径与阶段 C 的包装之比，连同据此估计的 p95（{@link recordedStageC} × 一对对之比的中位数）与预算。随工作台变慢的语句给两边加上同样多的
 * 毫秒，把比值拉向 1，所以这时 B1 的时长也用默认的。
 */
interface Compared extends LatencyRatio {
  readonly kind: string;
  readonly estimatedP95: number;
  readonly budgetMs: number;
}
const compared = (lanes: Lanes): Compared[] =>
  Object.entries(budgetP95).map(([kind, budgetMs]) => {
    const latencies = (name: EntryName) => laneOf(lanes, name).tally.latencies(kind);
    const ratio = ratioOf(latencies('permanent'), latencies('stage-c'));
    return { kind, ...ratio, estimatedP95: round(recordedStageC[kind] * ratio.paired.p50, 1), budgetMs };
  });

/** 各条执行路径的汇总。 */
const summaries = (lanes: Lanes) =>
  Object.fromEntries([...lanes].map(([name, { tally }]) => [name, tally.summary()])) as Partial<
    Record<EntryName, Record<string, Measured>>
  >;

async function writeResult(result: Record<string, unknown>): Promise<string> {
  const file =
    config.out ?
      path.resolve(config.out)
    : path.join(import.meta.dirname, '..', 'test-output', 'team-storage', `team-storage-${Date.now()}.json`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(result, null, 2)}\n`);
  return file;
}

/** 预算：建工作台，B1 每条执行路径一段，B2 每档两组（不改权限、改权限）、组里按 {@link turns} 各一段，加上余量。 */
const budgetMs =
  300_000 + config.singleMs * turns.length + config.levels.length * 2 * turns.length * (config.durationMs + 60_000);

describe('变更请求生命周期的基准（ADMIN-US-290，判据 C24）', () => {
  let db: TestDatabase | null = null;
  let rig: Rig;
  let roster: Client[];

  beforeAll(async () => {
    const database = await startTestDatabase({ name: 'admin-team-storage-bench', poolSize: clients * 2 + 6 });
    db = database;
    // 前两次都以迁移所有者连库，照旧
    const tracer = new StatementTracer(database.pool);
    const context = compositeGoldenContext(database, tracer.pool);
    roster = Array.from({ length: clients }, (_, index) => ({
      index,
      editor: `editor${index}`,
      reviewer: `reviewer${index}`,
      serial: 0
    }));
    const bench = await workbench(context, {
      slug: 'bench',
      people: [
        ['merger', 'merger'],
        ...roster.flatMap(client => [[client.editor, 'editor'] as const, [client.reviewer, 'reviewer'] as const]),
        ...Array.from({ length: config.targets }, (_, index) => [`target${index}`, 'editor'] as const)
      ]
    });
    rig = { context, tracer, session: new Session(context, bench) };
    // 需要审核、保留批准：主干干净地前进时沿用已有批准，并发合并时只需重新生成预览
    const policy: Command = {
      type: 'policy',
      operationId: `${bench.slug}-policy`,
      stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }],
      expectedVersion: 1,
      keepApprovals: true
    };
    const { status, body } = await issue(laneOf(lanesOf(rig), 'permanent'), of(bench, 'admin'), policy);
    if (status !== 200) throw new Error(`the protection policy was refused: ${JSON.stringify(body)}`);
  }, 600_000);
  afterAll(async () => {
    await db?.stop();
  });

  it(
    'B1 单客户端各命令的耗时分位；B2 4 与 16 个客户端的吞吐与耗时分位；B3 同时调整权限的次数与耗时',
    async () => {
      const single = await measureSingle(rig, roster[0]);
      const b1 = {
        ...single.span,
        entries: summaries(single.lanes),
        judged: comparable ? judged(laneOf(single.lanes, 'permanent').tally) : null,
        ...(config.stageC ? { comparison: compared(single.lanes) } : {})
      };
      console.log(`[team-storage] B1 ${JSON.stringify(b1)}`);
      if (!comparable) console.log('[team-storage] 参数与定下 C24 预算的那次不同，B1 的毫秒数不与预算比');
      const levels = [];
      for (const count of config.levels)
        for (const adjust of [false, true]) {
          const { lanes, span } = await measureLevel(rig, roster.slice(0, count), adjust);
          const level = { clients: count, adjust, ...span, entries: summaries(lanes) };
          console.log(`[team-storage] ${adjust ? 'B3' : 'B2'} ${JSON.stringify(level)}`);
          levels.push(level);
        }
      const perLane = <T>(read: (tally: Tally) => T) =>
        Object.fromEntries([...single.lanes].map(([name, { tally }]) => [name, read(tally)]));
      const shares = perLane(tally => tally.shares());
      const latencies = perLane(tally => tally.series());
      const generatedAt = new Date().toISOString();
      const file = await writeResult({ generatedAt, config, single: { ...b1, shares, latencies }, levels });
      console.log(`[team-storage] 结果写在 ${file}`);
      const failures = [b1, ...levels].flatMap(({ entries }) =>
        Object.entries(entries).flatMap(([name, kinds]) =>
          Object.entries(kinds)
            .filter(([, measured]) => Object.keys(measured.errors).length)
            .map(([kind, measured]) => [name, kind, measured.errors])
        )
      );
      expect(failures).toEqual([]);
      for (const name of new Set(turns)) {
        for (const kind of Object.keys(budgetP95)) expect(b1.entries[name]?.[kind]?.count, kind).toBeGreaterThan(0);
        for (const { adjust, entries } of levels) {
          expect(entries[name]?.['merge']?.count).toBeGreaterThan(0);
          if (adjust) expect(entries[name]?.['set_permissions']?.count).toBeGreaterThan(0);
        }
      }
    },
    budgetMs
  );
});
