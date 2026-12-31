import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import pg from 'pg';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { withShop } from '../src/server/shop-application.testing.js';
import { startTestDatabase, type TestDatabase } from '../src/server/test-database.testing.js';
import { environment, prepareStack } from './append-lock-stack.js';
import {
  assignRoles,
  attribute,
  newLockTally,
  parseMix,
  percentile,
  roles,
  round,
  summarize,
  type BackendSample,
  type LockTally,
  type Role,
  type TypeSummary
} from './append-lock-stats.js';
import {
  cycles,
  newWindow,
  preludeOf,
  publisherSlot,
  publishLoop,
  sleep,
  type Slot,
  type Stack,
  type Window,
  type Worker
} from './append-lock-workload.js';

/**
 * 全库咨询锁的并发基准（根 roadmap 批次 23 副线「全库咨询锁的并发基准」，Admin roadmap「后续验证与优化：日志游标与全库锁」第 1 条）。
 *
 * 平台的分区同步以日志 id 为拉取游标，所有写日志的事务排同一把事务级咨询锁（`docker/sql/02-rx-sync-functions.sql` 的
 * `rx_change_serialize_append()`），从第一次写日志一直持有到提交。这里在 {@link startTestDatabase} 起的一次性库上（与集成用例同一个镜像、
 * 同一份安装清单）跑混合写入，按并发数逐档记下每类操作的吞吐、耗时分位与排这把锁的时间，回答它从什么负载开始成为瓶颈。
 *
 * 被测的写入都走产品真实的入口（`append-lock-workload.ts`），以 PostgREST 的事务形态扮演登录用户：
 * - `cart`：普通用户改购物车，经平台的推送入口 `rx_mutations(p_skip_sync => true, p_receipts => true)`，载荷与
 *   `storefront-cart.integration.spec.ts` 相同（改数量为主，每五次里删一行、再加回来）；
 * - `checkout` / `cancel`：普通用户结算，一轮是先推购物车（加两件，记作 `cart`）、`storefront_place_order` 下单、
 *   `storefront_cancel_order` 取消（同 `storefront.integration.spec.ts`）；
 * - `order`：成员建单，`admin_order_command` 的 create（同 `orders.integration.spec.ts`），一张订单两个订单项；
 * - `publish`：发布公开商品的合并，经协作引擎的真实命令（同 `catalog-publish.integration.spec.ts`），每次改 BENCH_PUBLISH_ITEMS 件
 *   公开商品的售价；之前的分支、上传、变更请求与合并预览记作 `publish-prep`（它们不写日志）。
 *
 * 并发客户端是闭环的：每个客户端一条专用连接，上一个操作完成立刻开始下一个，没有思考时间，所以「并发数」就是同时在途的写事务数。
 * 档位按 BENCH_MIX 的配比分配角色；每一档另有一个发布者在后台按 BENCH_PUBLISH_INTERVAL_MS 的节奏合并（不计入并发数）。各档之前先跑
 * 单独一类、一个客户端、没有发布者的基线（`solo-*`），作为不排队时的耗时。
 *
 * 排锁时间按采样估计：另一条超级用户连接每隔 BENCH_SAMPLE_INTERVAL_MS 读一次 `pg_stat_activity` 左连 `pg_locks` 里这把锁的那一行，
 * 按连接的 `application_name` 找到发出采样时它在途的操作，把距上一次采样的间隔记到操作所处的那一段（排这把锁、等别的锁、等 IO、
 * 在算、等客户端），持有者另记持有时间与持有期间所处的段；同时累计锁被占用的时长与排队人数（归类与估计方法见 `append-lock-stats.ts`）。
 * 读 `pg_locks` 要拿锁管理器的全部分区锁，一次接一次地读会拖慢放锁与授锁：8 个客户端起吞吐反而随并发下降，64 个时只剩十分之一，
 * 所以默认每 20 毫秒采一次。合并那条连接另记下每次合并发出的
 * 语句，数出从写主干记录（发布触发器在这一句里写公开投影、拿到日志锁）到提交一共几次往返。
 *
 * 环境变量：
 * - BENCH_LEVELS（默认 1,2,4,8,16,32,64）：并发档位；BENCH_MIX（默认 cart:2,checkout:1,order:1）：角色配比。
 * - BENCH_WARMUP_MS（默认 3000）与 BENCH_DURATION_MS（默认 20000）：每档的预热与测量时长；BENCH_SOLO_MS（默认 20000，0 跳过）：
 *   每类基线的测量时长。
 * - BENCH_PUBLISHERS（默认 1，只能是 0 或 1：同一个工作台的合并按主干头排队，多一个发布者只会互相使旧）、
 *   BENCH_PUBLISH_INTERVAL_MS（默认 1000，相邻两次合并开始的间隔，0 为一次接一次）、BENCH_PUBLISH_ITEMS（默认 20）。
 * - BENCH_VACUUM（默认 1）：每档之前 `VACUUM (ANALYZE)` 与 `CHECKPOINT`，各档从同样的状态开始。
 * - BENCH_SAMPLE_INTERVAL_MS（默认 20）：相邻两次采样之间的停顿；设成 0（一次接一次）可以复现采样本身对吞吐的影响。
 * - BENCH_LABEL（写进结果的说明）、BENCH_OUT（结果 JSON 的路径，默认 `test-output/append-lock/` 下按时间命名）。
 */
const run = promisify(execFile);

/** 读一个非负数的环境变量；写错时报错，不悄悄换成默认值。 */
function numberEnv(name: string, value: string): number {
  const text = process.env[name] ?? value;
  const parsed = Number(text);
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`${name} 要是非负数：${text}`);
  return parsed;
}

const config = {
  levels: (process.env['BENCH_LEVELS'] ?? '1,2,4,8,16,32,64').split(',').map(Number),
  mix: parseMix(process.env['BENCH_MIX'] ?? 'cart:2,checkout:1,order:1'),
  warmupMs: numberEnv('BENCH_WARMUP_MS', '3000'),
  durationMs: numberEnv('BENCH_DURATION_MS', '20000'),
  soloMs: numberEnv('BENCH_SOLO_MS', '20000'),
  publishers: numberEnv('BENCH_PUBLISHERS', '1'),
  publishIntervalMs: numberEnv('BENCH_PUBLISH_INTERVAL_MS', '1000'),
  publishItems: numberEnv('BENCH_PUBLISH_ITEMS', '20'),
  vacuum: (process.env['BENCH_VACUUM'] ?? '1') === '1',
  sampleIntervalMs: numberEnv('BENCH_SAMPLE_INTERVAL_MS', '20'),
  label: process.env['BENCH_LABEL'] ?? '',
  out: process.env['BENCH_OUT'] ?? ''
};
for (const level of config.levels)
  if (!Number.isInteger(level) || level < 1) throw new Error(`BENCH_LEVELS 要是正整数：${level}`);
if (config.publishers !== 0 && config.publishers !== 1) throw new Error('BENCH_PUBLISHERS 只能是 0 或 1');
if (!Number.isInteger(config.publishItems) || config.publishItems < 1)
  throw new Error('BENCH_PUBLISH_ITEMS 要是正整数');

/** 商品：结算与购物车用 20 件，发布者轮流改价的至少 80 件。 */
const catalog = { stable: 20, published: Math.max(80, config.publishItems), publishItems: config.publishItems };

/** 一档的计划：各客户端的角色、发布者个数与节奏、预热与测量时长。 */
interface LevelPlan {
  readonly label: string;
  readonly roles: readonly Role[];
  readonly publishers: number;
  readonly publishIntervalMs: number;
  readonly warmupMs: number;
  readonly durationMs: number;
}

const solo = (label: string, planRoles: Role[], publishers: number): LevelPlan => ({
  label: `solo-${label}`,
  roles: planRoles,
  publishers,
  publishIntervalMs: 0,
  warmupMs: config.warmupMs,
  durationMs: config.soloMs
});
const soloPlans = config.soloMs ? [...roles.map(role => solo(role, [role], 0)), solo('publish', [], 1)] : [];
const levelPlans: LevelPlan[] = config.levels.map(clients => ({
  label: `c${clients}`,
  roles: assignRoles(clients, config.mix),
  publishers: config.publishers,
  publishIntervalMs: config.publishIntervalMs,
  warmupMs: config.warmupMs,
  durationMs: config.durationMs
}));
const plans = [...soloPlans, ...levelPlans];

/** 各角色在所有档位里最多要几个账号。 */
function accountsNeeded(): Record<Role, number> {
  const most = (role: Role) => Math.max(0, ...plans.map(plan => plan.roles.filter(name => name === role).length));
  return { cart: most('cart'), checkout: most('checkout'), order: most('order') };
}

// ── 采样 ──────────────────────────────────────────────────────────────────────

const samplerSql = `WITH append AS MATERIALIZED (
  SELECT pid, granted FROM pg_catalog.pg_locks
  WHERE locktype = 'advisory' AND classid = $1::oid AND objid = $2::oid AND objsubid = 2
)
SELECT a.application_name AS name, a.state, a.wait_event_type AS "waitType", a.wait_event AS "waitEvent",
  l.granted AS append
FROM pg_catalog.pg_stat_activity a LEFT JOIN append l ON l.pid = a.pid
WHERE a.application_name LIKE 'bench:%'`;
/** 两次采样之间超过这么久（基准进程卡住）时只按这么久记，不把一次停顿全算到当时的状态上。 */
const maxGapMs = Math.max(20, config.sampleIntervalMs * 3);

/** 采样直到 `window.sampling` 为假：按发出采样时各连接在途的操作归属；测量窗里的样本另计入锁的统计。 */
async function sampleLoop(
  client: pg.Client,
  stack: Stack,
  registry: ReadonlyMap<string, Slot>,
  window: Window,
  tally: LockTally
): Promise<void> {
  let last = performance.now();
  while (window.sampling) {
    const at = performance.now();
    const inFlight = new Map([...registry].map(([name, slot]) => [name, slot.current]));
    const { rows } = await client.query<BackendSample>(samplerSql, [...stack.lockKey]);
    const opOf = (name: string) => inFlight.get(name) ?? null;
    attribute(rows, Math.min(at - last, maxGapMs), opOf, window.measuring ? tally : null);
    last = at;
    if (config.sampleIntervalMs) await sleep(config.sampleIntervalMs);
  }
}

/** 库容器累计用掉的 CPU（微秒，cgroup v2 的 `cpu.stat`）与读到它的时刻。 */
async function containerCpu(stack: Stack): Promise<{ at: number; usec: number }> {
  const before = performance.now();
  const { stdout } = await run('docker', ['exec', stack.db.container, 'cat', '/sys/fs/cgroup/cpu.stat']);
  const usage = /^usage_usec (\d+)$/m.exec(stdout);
  if (!usage) throw new Error(`容器的 cpu.stat 里没有 usage_usec：${stdout}`);
  return { at: (before + performance.now()) / 2, usec: Number(usage[1]) };
}

// ── 一档 ──────────────────────────────────────────────────────────────────────

/** 一档的结果。 */
interface LevelResult {
  label: string;
  clients: number;
  roles: Record<Role, number>;
  publishers: number;
  publishIntervalMs: number;
  windowMs: number;
  rxChangeRowsBefore: number;
  sampler: { samples: number; meanIntervalMs: number; p95IntervalMs: number };
  /** 测量窗里日志锁被占用的时间比例与平均排队人数。 */
  lock: { occupancy: number; meanQueue: number };
  /** 库容器平均用掉的 CPU 核数，与基准进程事件循环的利用率（接近 1 时瓶颈在基准自己）。 */
  containerCores: number;
  eventLoopUtilization: number;
  /** 全部写日志的操作（`publish-prep` 除外）合在一起。 */
  writes: TypeSummary;
  /** 测量窗里的合并：次数、每次的语句条数，以及从写主干记录到提交（含）的往返次数，即持有日志锁期间的往返；没有合并时为 null。 */
  merges: { count: number; statements: number; underLock: number } | null;
  types: Record<string, TypeSummary>;
  errorMessages: Record<string, string>;
}

/** 为一个角色的第 `index` 个客户端开一条专用连接。 */
async function openWorker(stack: Stack, role: Role, index: number): Promise<Worker> {
  const name = `bench:${role}:${index}`;
  const client = new pg.Client({ ...stack.db.connection, user: 'postgres', application_name: name });
  client.on('error', () => undefined);
  await client.connect();
  const account = stack.accounts[role][index];
  const clientId = `bench-${role}-${index}-${randomUUID().slice(0, 8)}`;
  const prelude = preludeOf(client, account.who);
  return { name, role, account, client, prelude, clientId, step: 0, localId: 0, current: null };
}

async function openWorkers(stack: Stack, plan: LevelPlan): Promise<Worker[]> {
  const seen = new Map<Role, number>();
  return Promise.all(
    plan.roles.map(role => {
      const index = seen.get(role) ?? 0;
      seen.set(role, index + 1);
      return openWorker(stack, role, index);
    })
  );
}

/** 每档之前：清理死行、更新统计并做一次检查点，返回日志表的行数（按统计）。 */
async function settle(stack: Stack): Promise<number> {
  return stack.db.asSuperuser(async client => {
    if (config.vacuum) {
      await client.query('VACUUM (ANALYZE)');
      await client.query('CHECKPOINT');
    }
    const { rows } = await client.query<{ n: string }>(
      "SELECT reltuples::bigint AS n FROM pg_catalog.pg_class WHERE oid = 'public.rx_change'::regclass"
    );
    return Number(rows[0].n);
  });
}

/** 预热之后测量 `durationMs`：返回测量窗的长度、库容器平均用掉的核数与事件循环利用率。 */
async function measure(stack: Stack, window: Window, plan: LevelPlan) {
  await sleep(plan.warmupMs);
  const cpuBefore = await containerCpu(stack);
  const eluBefore = performance.eventLoopUtilization();
  const start = performance.now();
  window.measuring = true;
  await sleep(plan.durationMs);
  window.measuring = false;
  const windowMs = performance.now() - start;
  const elu = performance.eventLoopUtilization(eluBefore).utilization;
  const cpuAfter = await containerCpu(stack);
  return { windowMs, elu, cores: (cpuAfter.usec - cpuBefore.usec) / 1000 / (cpuAfter.at - cpuBefore.at) };
}

async function runLevel(stack: Stack, plan: LevelPlan): Promise<LevelResult> {
  const rxChangeRowsBefore = await settle(stack);
  const window = newWindow();
  const workers = await openWorkers(stack, plan);
  const publisher =
    plan.publishers ?
      { prep: publisherSlot(stack, 'bench:publish-prep:0'), merge: publisherSlot(stack, 'bench:publish:0') }
    : null;
  const slots = [...workers, ...(publisher ? [publisher.prep, publisher.merge] : [])];
  const sampler = new pg.Client({ ...stack.db.connection, user: 'supabase_admin', application_name: 'bench-sampler' });
  await sampler.connect();
  const tally = newLockTally();
  const sampling = sampleLoop(sampler, stack, new Map(slots.map(slot => [slot.name, slot])), window, tally);
  const loops = workers.map(async worker => {
    while (!window.stopping) await cycles[worker.role](stack, worker, window);
  });
  if (publisher) loops.push(publishLoop(stack, publisher, window, plan.publishIntervalMs));
  const measured = await measure(stack, window, plan);
  window.stopping = true;
  await Promise.all(loops);
  window.sampling = false;
  await sampling;
  await Promise.all([
    sampler.end(),
    ...workers.map(worker => worker.client.end()),
    ...(publisher ? [publisher.prep.pool.end(), publisher.merge.pool.end()] : [])
  ]);
  return levelResult(plan, window, tally, { ...measured, rxChangeRowsBefore });
}

function mergeStatements(plan: LevelPlan, window: Window): LevelResult['merges'] {
  const { merges } = window;
  if (!merges.length) return null;
  if (merges.some(merge => merge.sharedWrite < 0)) throw new Error(`${plan.label}：有合并没有写主干记录`);
  const average = (values: number[]) => round(values.reduce((total, value) => total + value, 0) / values.length, 1);
  return {
    count: merges.length,
    statements: average(merges.map(merge => merge.statements)),
    underLock: average(merges.map(merge => merge.statements - merge.sharedWrite))
  };
}

function levelResult(
  plan: LevelPlan,
  window: Window,
  tally: LockTally,
  measured: { windowMs: number; rxChangeRowsBefore: number; cores: number; elu: number }
): LevelResult {
  if (!tally.samples) throw new Error(`${plan.label}：测量窗里没有采到样本`);
  const { windowMs } = measured;
  const types = [...new Set(window.ops.map(op => op.type))].sort();
  const count = (role: Role) => plan.roles.filter(name => name === role).length;
  return {
    label: plan.label,
    clients: plan.roles.length,
    roles: { cart: count('cart'), checkout: count('checkout'), order: count('order') },
    publishers: plan.publishers,
    publishIntervalMs: plan.publishIntervalMs,
    windowMs: Math.round(windowMs),
    rxChangeRowsBefore: measured.rxChangeRowsBefore,
    sampler: {
      samples: tally.samples,
      meanIntervalMs: round(tally.elapsed / tally.samples, 2),
      p95IntervalMs: round(percentile(tally.intervals, 0.95), 2)
    },
    lock: { occupancy: round(tally.occupied / tally.elapsed, 3), meanQueue: round(tally.queue / tally.elapsed, 2) },
    containerCores: round(measured.cores, 2),
    eventLoopUtilization: round(measured.elu, 3),
    writes: summarize(
      window.ops.filter(op => op.type !== 'publish-prep'),
      windowMs
    ),
    merges: mergeStatements(plan, window),
    types: Object.fromEntries(
      types.map(type => [
        type,
        summarize(
          window.ops.filter(op => op.type === type),
          windowMs
        )
      ])
    ),
    errorMessages: Object.fromEntries(window.errorMessages)
  };
}

// ── 输出 ──────────────────────────────────────────────────────────────────────

const pct = (value: number | undefined) => (value === undefined ? '-' : `${Math.round(value * 100)}%`);

/** 一档一行总览、每类一行明细。 */
function printLevel(result: LevelResult): void {
  const { writes, lock, merges } = result;
  console.log(
    `[append-lock] ${result.label} clients=${result.clients} writes=${writes.throughput}/s ` +
      `p95=${writes.latencyMs?.p95 ?? '-'}ms appendWait=${pct(writes.share?.appendWait)} occupancy=${pct(lock.occupancy)} ` +
      `queue=${lock.meanQueue} cores=${result.containerCores} elu=${result.eventLoopUtilization} ` +
      `samples=${result.sampler.samples}@${result.sampler.meanIntervalMs}ms merges=${JSON.stringify(merges)}`
  );
  for (const [type, summary] of Object.entries(result.types)) {
    const { latencyMs: latency, holdShare } = summary;
    console.log(
      `  ${type.padEnd(13)} ${String(summary.throughput).padStart(7)}/s  p50=${latency?.p50 ?? '-'} ` +
        `p95=${latency?.p95 ?? '-'} p99=${latency?.p99 ?? '-'}ms ` +
        `wait=${summary.appendWaitMs ?? '-'}ms(${pct(summary.share?.appendWait)}) hold=${summary.holdMs ?? '-'}ms` +
        `(cpu ${pct(holdShare?.cpu)} io ${pct(holdShare?.io)} client ${pct(holdShare?.client)}) errors=${summary.errors}`
    );
  }
}

async function writeResult(result: Record<string, unknown>): Promise<string> {
  const file =
    config.out ?
      path.resolve(config.out)
    : path.join(import.meta.dirname, '..', 'test-output', 'append-lock', `append-lock-${Date.now()}.json`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(result, null, 2)}\n`);
  return file;
}

// ── 入口 ──────────────────────────────────────────────────────────────────────

/** 每档的预算：预热、测量，加上建连、清理与收尾的余量。 */
const budgetMs = plans.reduce((total, plan) => total + plan.warmupMs + plan.durationMs + 120_000, 0);

describe('全库咨询锁的并发基准', () => {
  let db: TestDatabase | null = null;
  let stack: Stack;

  beforeAll(async () => {
    const database = await startTestDatabase({
      name: 'admin-append-lock-bench',
      poolSize: 4,
      installOptions: withShop
    });
    db = database;
    stack = await prepareStack(database, catalog, accountsNeeded());
  }, 900_000);
  afterAll(async () => {
    await db?.stop();
  });

  it(
    '按并发数逐档测量每类写入的吞吐、耗时与排日志锁的时间',
    async () => {
      const env = await environment(stack.db);
      console.log(`[append-lock] ${JSON.stringify(env)}`);
      const results: LevelResult[] = [];
      for (const plan of plans) {
        const result = await runLevel(stack, plan);
        printLevel(result);
        results.push(result);
      }
      const file = await writeResult({
        generatedAt: new Date().toISOString(),
        label: config.label,
        config: { ...config, catalog },
        environment: env,
        solo: results.filter(result => result.label.startsWith('solo-')),
        levels: results.filter(result => !result.label.startsWith('solo-'))
      });
      console.log(`[append-lock] 结果写在 ${file}`);
    },
    budgetMs
  );
});
