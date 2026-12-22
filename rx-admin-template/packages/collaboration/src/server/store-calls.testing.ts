/**
 * @fileoverview 记下整套服务端（`AdminTestStack`）上的命令对存储的每次调用（测试用，由它的内存库接上，ADMIN-US-290 阶段 E2，T46）：平台与 Admin 两边存储的方法各对应
 * PostgreSQL 上的一次往返（或固定的几次），用来断言读取成本不随历史、主干记录与别的分支增长，以及写了哪些行。
 */
import type { TeamTaskChain } from '@aiao/rx-plugin-team/server';
import type { AdminAppStore } from './team-app-store.js';
import { writeInSteps } from './team-finish-writes.js';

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
 * 每次调用都记进 `calls` 的存储，其余照常；由它建出的加载器同样记着，收尾的 `writeFinish()` 拆成它的定义 `writeInSteps()`，里面的每一样
 * 照样记着。
 *
 * @param store - 平台或 Admin 的存储
 * @param calls - 记到这里，按发出的先后
 * @returns 同样的存储
 */
export function recordedStore<T extends object>(store: T, calls: StoreCall[]): T {
  return new Proxy(store, {
    get(target, name, recording: T) {
      if (name === 'writeFinish')
        return (...args: Parameters<AdminAppStore['writeFinish']>) =>
          writeInSteps(recording as unknown as AdminAppStore, ...args);
      const value: unknown = Reflect.get(target, name, target);
      if (typeof value !== 'function') return value;
      return (...args: readonly unknown[]) => {
        const call = { name: String(name), args, result: undefined as unknown };
        calls.push(call);
        const result: unknown = Reflect.apply(value, target, args);
        call.result = result;
        if (name === 'loader') return recordedStore(result as object, calls);
        if (!(result instanceof Promise)) return result;
        return result.then((answer: unknown) => {
          call.result = answer;
          return answer;
        });
      };
    }
  });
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
 * @param calls - 记下的调用（`AdminTestStack.database` 的 `lastCalls`）
 * @returns 方法名与读到的行数
 *
 * @example
 * ```ts
 * await stack.run(admin, command, env());
 * readsOf(stack.database.lastCalls).records; // 这条命令读到的主干记录数
 * ```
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
