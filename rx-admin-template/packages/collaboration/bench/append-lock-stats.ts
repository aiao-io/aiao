/**
 * 全库咨询锁基准的纯函数部分：采样归类、按采样把时间记到在途的操作上、分位数与汇总、并发客户端的角色分配。
 * 采样与操作的对应关系见 `append-lock.bench.ts` 的说明。
 */

/** 一次采样里一条基准连接的状态（`pg_stat_activity` 左连 `pg_locks` 上日志锁的那一行）。 */
export interface BackendSample {
  /** 连接的 `application_name`：`bench:<角色>:<序号>`。 */
  readonly name: string;
  readonly state: string | null;
  readonly waitType: string | null;
  readonly waitEvent: string | null;
  /** 日志锁：`true` 持有，`false` 在排队，`null` 与它无关。 */
  readonly append: boolean | null;
}

/** 一个操作的耗时分成的几段，按采样估计（毫秒）。 */
export const phases = ['appendWait', 'otherLock', 'io', 'cpu', 'client'] as const;
/** 耗时的一段：排日志锁、等别的锁（行锁、别的咨询锁）、等 IO 或轻量锁（WAL 落盘等）、在算、等客户端（网络与基准进程）。 */
export type Phase = (typeof phases)[number];

/**
 * 一个被测操作：开始与结束时间（`performance.now()`），失败时的错误码，各段的估计时间，以及持有日志锁的估计时间与持有期间
 * 各段的时间（持有者在算、等 IO 还是等客户端）。
 */
export interface OpRecord {
  readonly type: string;
  readonly start: number;
  end: number;
  error: string | null;
  readonly phases: Record<Phase, number>;
  hold: number;
  readonly holdPhases: Record<Phase, number>;
}

/** 测量窗里日志锁的统计：采样次数、覆盖的时长、有人持有的时长、排队人数对时间的积分，以及每次采样的间隔。 */
export interface LockTally {
  samples: number;
  elapsed: number;
  occupied: number;
  queue: number;
  readonly intervals: number[];
}

/** 各段都是 0。 */
const noPhases = (): Record<Phase, number> => ({ appendWait: 0, otherLock: 0, io: 0, cpu: 0, client: 0 });

/** 新建一个在途的操作。 */
export function newOp(type: string, start: number): OpRecord {
  return { type, start, end: start, error: null, phases: noPhases(), hold: 0, holdPhases: noPhases() };
}

/** 新建一份空的锁统计。 */
export function newLockTally(): LockTally {
  return { samples: 0, elapsed: 0, occupied: 0, queue: 0, intervals: [] };
}

/** 采样归到哪一段：排在日志锁上优先；不在执行语句（事务里等下一条语句、或语句之间）一律算等客户端。 */
export function phaseOf({ state, waitType, append }: BackendSample): Phase {
  if (append === false) return 'appendWait';
  if (waitType === 'Lock') return 'otherLock';
  if (state !== 'active' || waitType === 'Client') return 'client';
  return waitType === null ? 'cpu' : 'io';
}

/**
 * 把时刻 `at` 的一次采样记下来：距上一次采样的间隔 `dt` 记到每条连接在途的操作上（按它此刻所处的段；操作在这段间隔里才开始的，
 * 只记开始之后的部分），持有日志锁的另记持有时间与持有期间所处的段；`tally` 不为 null（测量窗里）时累计锁的占用与排队。
 */
export function attribute(
  rows: readonly BackendSample[],
  at: number,
  dt: number,
  opOf: (name: string) => OpRecord | null,
  tally: LockTally | null
): void {
  for (const row of rows) {
    const op = opOf(row.name);
    if (!op) continue;
    const span = Math.min(dt, at - op.start);
    const phase = phaseOf(row);
    op.phases[phase] += span;
    if (row.append !== true) continue;
    op.hold += span;
    op.holdPhases[phase] += span;
  }
  if (!tally) return;
  tally.samples += 1;
  tally.elapsed += dt;
  tally.intervals.push(dt);
  if (rows.some(row => row.append === true)) tally.occupied += dt;
  tally.queue += dt * rows.filter(row => row.append === false).length;
}

/** 分位数（最近秩，`values` 不必有序，不能为空）。 */
export function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

/** 保留 `digits` 位小数。 */
export const round = (value: number, digits: number) => Number(value.toFixed(digits));
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
const mean = (values: readonly number[]) => sum(values) / values.length;

/** 一组数的分布（毫秒，保留一位小数）。 */
export interface Distribution {
  mean: number;
  p50: number;
  p95: number;
  p99: number;
}

/** 一类操作在测量窗里的汇总。耗时与各段只算成功的操作；没有成功的操作时为 null。 */
export interface TypeSummary {
  /** 成功的次数。 */
  ops: number;
  errors: number;
  errorCodes: Record<string, number>;
  /** 每秒成功的次数。 */
  throughput: number;
  latencyMs: (Distribution & { max: number }) | null;
  /** 每次排日志锁的时间（按采样估计）。 */
  appendWaitMs: Distribution | null;
  /** 每次持有日志锁的时间（按采样估计）。 */
  holdMs: { mean: number; p95: number } | null;
  /** 持有期间各段之和占持有时间之和的比例（持有者在算、等 IO 还是等客户端）；没有持有过时为 null。 */
  holdShare: Record<Phase, number> | null;
  /** 各段之和占耗时之和的比例；`unsampled` 是两次采样之间没覆盖到的部分（操作开始与结束处的零头）。 */
  share: (Record<Phase, number> & { unsampled: number }) | null;
}

function distribution(values: readonly number[]): Distribution {
  return {
    mean: round(mean(values), 1),
    p50: round(percentile(values, 0.5), 1),
    p95: round(percentile(values, 0.95), 1),
    p99: round(percentile(values, 0.99), 1)
  };
}

/** 各段之和占 `total` 的比例。 */
function partsOf(ok: readonly OpRecord[], pick: (op: OpRecord) => Record<Phase, number>, total: number) {
  return Object.fromEntries(
    phases.map(phase => [phase, round(sum(ok.map(op => pick(op)[phase])) / total, 3)])
  ) as Record<Phase, number>;
}

function shares(ok: readonly OpRecord[]): Record<Phase, number> & { unsampled: number } {
  const total = sum(ok.map(op => op.end - op.start));
  const parts = partsOf(ok, op => op.phases, total);
  const sampled = sum(ok.flatMap(op => phases.map(phase => op.phases[phase])));
  return { ...parts, unsampled: round(1 - sampled / total, 3) };
}

/** 汇总同一类的操作；`windowMs` 是测量窗的长度。 */
export function summarize(ops: readonly OpRecord[], windowMs: number): TypeSummary {
  const ok = ops.filter(op => op.error === null);
  const errorCodes: Record<string, number> = {};
  for (const op of ops) if (op.error !== null) errorCodes[op.error] = (errorCodes[op.error] ?? 0) + 1;
  const base = {
    ops: ok.length,
    errors: ops.length - ok.length,
    errorCodes,
    throughput: round((ok.length * 1000) / windowMs, 1)
  };
  if (!ok.length) return { ...base, latencyMs: null, appendWaitMs: null, holdMs: null, holdShare: null, share: null };
  const latency = ok.map(op => op.end - op.start);
  const holds = ok.map(op => op.hold);
  const held = sum(holds);
  return {
    ...base,
    latencyMs: { ...distribution(latency), max: round(Math.max(...latency), 1) },
    appendWaitMs: distribution(ok.map(op => op.phases.appendWait)),
    holdMs: { mean: round(mean(holds), 1), p95: round(percentile(holds, 0.95), 1) },
    holdShare: held ? partsOf(ok, op => op.holdPhases, held) : null,
    share: shares(ok)
  };
}

/** 并发客户端的角色。 */
export const roles = ['cart', 'checkout', 'order'] as const;
/** 购物车推送、结算（推购物车、下单、取消一轮）、成员建单。 */
export type Role = (typeof roles)[number];
/** 角色配比：每个角色的权重。 */
export type Mix = readonly { role: Role; weight: number }[];

const isRole = (value: string): value is Role => (roles as readonly string[]).includes(value);

/** 解析 `cart:2,checkout:1,order:1` 形式的配比；角色写错或权重不是正整数时报错。 */
export function parseMix(text: string): Mix {
  return text.split(',').map(part => {
    const [role, weight] = part.trim().split(':');
    const value = Number(weight);
    if (!isRole(role)) throw new Error(`BENCH_MIX 里没有这个角色：${part}（可选 ${roles.join('、')}）`);
    if (!Number.isInteger(value) || value <= 0) throw new Error(`BENCH_MIX 的权重要是正整数：${part}`);
    return { role, weight: value };
  });
}

/** 按权重把 `clients` 个客户端逐个分给各角色：每次给「权重 ÷（已分数 + 1）」最大的，相同时先给分到少的，再按配比里的先后。 */
export function assignRoles(clients: number, mix: Mix): Role[] {
  const counts = new Map(mix.map(({ role }) => [role, 0]));
  const count = (role: Role) => counts.get(role) ?? 0;
  const assigned: Role[] = [];
  for (let index = 0; index < clients; index++) {
    const score = ({ role, weight }: Mix[number]) => weight / (count(role) + 1);
    const [best] = [...mix].sort((a, b) => score(b) - score(a) || count(a.role) - count(b.role));
    counts.set(best.role, count(best.role) + 1);
    assigned.push(best.role);
  }
  return assigned;
}
