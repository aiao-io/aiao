/**
 * @fileoverview 记下整套服务端（`AdminTestStack`）上的命令对存储的每次调用（测试用，ADMIN-US-290 阶段 E2，T46）：平台与 Admin 两边存储的方法各对应
 * PostgreSQL 上的一次往返（或固定的几次），用来断言读取成本不随历史、主干记录与别的分支增长，以及写了哪些行。
 */
import type { TeamAppBinding, TeamTaskChain } from '@aiao/rx-plugin-team/server';
import { vi } from 'vitest';
import type { AdminTestStack } from './admin-stack.testing.js';
import type { AdminCommandStore } from './team-app-store.js';

/** 对存储的一次调用。 */
export interface StoreCall {
  /** 方法名 */
  readonly name: string;
  /** 收到的参数 */
  readonly args: readonly unknown[];
  /** 交回的值；异步的是兑现之后的 */
  readonly result: unknown;
}

/**
 * 从现在起记下命令在事务里对平台与 Admin 两边存储的每次调用；由 Admin 的存储建出的加载器也记。
 *
 * @param stack - 整套服务端
 * @returns 各次调用，按发出的先后；之后的命令接着往里加，每条命令之前清空用 `length = 0`
 *
 * @example
 * ```ts
 * const calls = storeCalls(stack);
 * await stack.run(admin, command, env());
 * readsOf(calls).records; // 读到的主干记录数
 * ```
 */
export function storeCalls({ database }: AdminTestStack): StoreCall[] {
  const calls: StoreCall[] = [];
  const recorded = <T extends object>(store: T): T =>
    new Proxy(store, {
      get(target, name) {
        const value: unknown = Reflect.get(target, name, target);
        if (typeof value !== 'function') return value;
        return (...args: readonly unknown[]) => {
          const result: unknown = Reflect.apply(value, target, args);
          if (name === 'loader') return recorded(result as object);
          const call = { name: String(name), args, result };
          calls.push(call);
          if (!(result instanceof Promise)) return result;
          return result.then((answer: unknown) => {
            call.result = answer;
            return answer;
          });
        };
      }
    });
  const bound = (app: TeamAppBinding<AdminCommandStore>) => ({
    read: () => recorded(app.read()),
    write: () => recorded(app.write())
  });
  // 走平台的命令开自己的事务，Admin 自己的命令绑在 Admin 持有的事务上
  const transaction = database.transaction.bind(database);
  vi.spyOn(database, 'transaction').mockImplementation(work =>
    transaction((store, app) => work(recorded(store), bound(app)))
  );
  const boundTransaction = database.boundTransaction.bind(database);
  vi.spyOn(database, 'boundTransaction').mockImplementation(work =>
    boundTransaction((inner, store, app) => work(inner, recorded(store), bound(app)))
  );
  return calls;
}

/** 一段调用读了多少（{@link readsOf}）。 */
export interface StoreReads {
  /** 调用了哪些方法，按先后，写法也在内 */
  readonly calls: readonly string[];
  /** 每次读分支自己的版本链各读到几个版本；主干上找不到起点时是平台说的原因 */
  readonly chains: readonly (number | string)[];
  /** 另外按标识或按主干次序读到的版本数 */
  readonly commits: number;
  /** 读到的主干记录数 */
  readonly records: number;
}

/**
 * 一段调用读了多少版本与主干记录。
 *
 * @param calls - {@link storeCalls} 记下的调用
 * @returns 方法名与读到的行数
 */
export function readsOf(calls: readonly StoreCall[]): StoreReads {
  const rows = (...names: string[]) =>
    calls.filter(call => names.includes(call.name)).flatMap(call => call.result as readonly unknown[]).length;
  const chains = calls.filter(call => call.name === 'readTaskChain').map(call => call.result as TeamTaskChain);
  return {
    calls: calls.map(call => call.name),
    chains: chains.map(chain => (chain.kind === 'mainline' ? chain.commits.length : chain.kind)),
    commits: rows('readCommits', 'readCommitRecords', 'readMainlineAfter'),
    records: rows('readRecords', 'findRecords', 'allRecords')
  };
}
