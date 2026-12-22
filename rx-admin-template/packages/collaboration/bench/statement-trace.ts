/**
 * 按命令记下发出的语句（ADMIN-US-290 构建计划 §8）：几条、各等了多久，以及两条执行路径的耗时之比。语句条数与机器忙不忙无关，毫秒数只在
 * 安静的机器上作数；机器忙时看交替着量出来的比值（{@link ratioOf}）。用在 `team-storage.bench.ts`。
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';
import type { Pool, PoolClient } from 'pg';
import { percentile, round } from './append-lock-stats.js';

/** 发出的一条语句：文本，发出与答复的时间（`performance.now()`）。 */
export interface StatementSpan {
  readonly text: string;
  readonly start: number;
  end: number;
}

/** 一段工作的耗时（毫秒）与期间发出的语句，按发出的先后。 */
export interface WorkTrace {
  readonly elapsedMs: number;
  readonly statements: readonly StatementSpan[];
}

/** 语句的文本：`query()` 的第一个参数是文本或带 `text` 的对象。 */
const textOf = (query: unknown) => (typeof query === 'string' ? query : (query as { readonly text: string }).text);

/**
 * 包一层连接池，把每条语句记到发出它的那段工作名下（{@link StatementTracer.run}）；语句原样发出，不在任何一段工作里的不记。并发的几段工作
 * 各记各的，一段工作里整笔重试的几次都算在它名下。
 *
 * @example
 * ```ts
 * const tracer = new StatementTracer(pool);
 * const repository = new CollaborationRepository(tracer.pool);
 * const { value, trace } = await tracer.run(() => repository.operation(user, teamId, appId, command));
 * trace.statements.length; // 往返次数：同一条连接上的语句一条一条地发
 * ```
 */
export class StatementTracer {
  readonly #current = new AsyncLocalStorage<StatementSpan[]>();
  /** 交给被测一方的连接池；只有 `connect()`，别的用法直接报错，不会漏记 */
  readonly pool: Pool;

  /** @param pool - 真正的连接池 */
  constructor(pool: Pool) {
    this.pool = { connect: async () => this.#traced(await pool.connect()) } as unknown as Pool;
  }

  /**
   * 执行一段工作，记下它的耗时与发出的语句。
   *
   * @param work - 要量的工作
   * @returns 它的结果与 {@link WorkTrace}；抛出的错误原样抛出
   */
  async run<T>(work: () => Promise<T>): Promise<{ readonly value: T; readonly trace: WorkTrace }> {
    const statements: StatementSpan[] = [];
    const started = performance.now();
    const value = await this.#current.run(statements, work);
    return { value, trace: { elapsedMs: performance.now() - started, statements } };
  }

  #traced(client: PoolClient): PoolClient {
    return new Proxy(client, {
      get: (target, name) => {
        const value: unknown = Reflect.get(target, name, target);
        if (typeof value !== 'function') return value;
        const call = (...args: unknown[]) => Reflect.apply(value, target, args) as unknown;
        return name === 'query' ? (...args: unknown[]) => this.#sent(textOf(args[0]), () => call(...args)) : call;
      }
    });
  }

  #sent(text: string, send: () => unknown): unknown {
    const statements = this.#current.getStore();
    if (statements === undefined) return send();
    const start = performance.now();
    const span: StatementSpan = { text, start, end: start };
    statements.push(span);
    const answer = send() as Promise<unknown>;
    const answered = () => {
      span.end = performance.now();
    };
    answer.then(answered, answered);
    return answer;
  }
}

/** 等数据库的时间（毫秒）：各条语句从发出到答复的并集，同时在途的不重复计。 */
export function waitingMs(statements: readonly StatementSpan[]): number {
  let total = 0;
  let until = Number.NEGATIVE_INFINITY;
  for (const { start, end } of [...statements].sort((a, b) => a.start - b.start)) {
    total += Math.max(0, end - Math.max(start, until));
    until = Math.max(until, end);
  }
  return total;
}

/** 一类命令的语句汇总：每条命令发出几条，等数据库与其余（本进程的计算）各多少毫秒（中位数）。 */
export interface StatementSummary {
  readonly statements: { readonly p50: number; readonly max: number };
  readonly databaseMs: number;
  readonly processMs: number;
}

/** 汇总一类命令（不能为空）。 */
export function statementSummary(traces: readonly WorkTrace[]): StatementSummary {
  const counts = traces.map(trace => trace.statements.length);
  const waits = traces.map(trace => waitingMs(trace.statements));
  return {
    statements: { p50: percentile(counts, 0.5), max: Math.max(...counts) },
    databaseMs: round(percentile(waits, 0.5), 2),
    processMs: round(
      percentile(
        traces.map((trace, index) => trace.elapsedMs - waits[index]),
        0.5
      ),
      2
    )
  };
}

/** 一种语句在一类命令里：平均每条命令发几次，每次等多久，占这类命令等数据库时间的几成。 */
export interface StatementShare {
  readonly text: string;
  readonly perCommand: number;
  readonly meanMs: number;
  readonly share: number;
}

/** 一类命令（不能为空）的时间花在哪些语句上：同样文本（空白并成一个空格）的合在一起，等得最久的在前。 */
export function statementShares(traces: readonly WorkTrace[]): StatementShare[] {
  const kinds = new Map<string, { count: number; ms: number }>();
  let total = 0;
  for (const { text, start, end } of traces.flatMap(trace => trace.statements)) {
    const key = text.replace(/\s+/g, ' ').trim();
    const kind = kinds.get(key) ?? { count: 0, ms: 0 };
    kinds.set(key, { count: kind.count + 1, ms: kind.ms + end - start });
    total += end - start;
  }
  return [...kinds]
    .sort(([, a], [, b]) => b.ms - a.ms)
    .map(([text, { count, ms }]) => ({
      text,
      perCommand: round(count / traces.length, 2),
      meanMs: round(ms / count, 3),
      share: round(ms / total, 3)
    }));
}

/** 两条执行路径的耗时之比（新 ÷ 旧）：各自中位数与 p95 之比，以及挨着量的一对对之比的分布。 */
export interface LatencyRatio {
  readonly p50: number;
  readonly p95: number;
  readonly pairs: number;
  /** 一对对之比的四分位数：机器的快慢对挨着的两次影响相近，中位数比整段的分位之比稳 */
  readonly paired: { readonly p25: number; readonly p50: number; readonly p75: number };
}

/**
 * 两组交替着量出来的耗时之比：第 n 次对第 n 次，多出来的不成对。
 *
 * @param current - 新路径的耗时，按先后；不能为空
 * @param previous - 旧路径的耗时，按先后；不能为空
 * @returns 见 {@link LatencyRatio}
 */
export function ratioOf(current: readonly number[], previous: readonly number[]): LatencyRatio {
  const pairs = Math.min(current.length, previous.length);
  const ratios = Array.from({ length: pairs }, (_, index) => current[index] / previous[index]);
  const between = (p: number) => round(percentile(current, p) / percentile(previous, p), 3);
  const paired = (p: number) => round(percentile(ratios, p), 3);
  return {
    p50: between(0.5),
    p95: between(0.95),
    pairs,
    paired: { p25: paired(0.25), p50: paired(0.5), p75: paired(0.75) }
  };
}
