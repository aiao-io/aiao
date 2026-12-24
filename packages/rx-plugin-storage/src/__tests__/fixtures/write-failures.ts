/**
 * @fileoverview 元数据读写的失败：写入没提交、写入「已经提交、没写进持久存储」，以及连接或查询报没落盘。
 *
 * @module rx-plugin-storage/__tests__/fixtures/write-failures
 */

import { DURABILITY_LOST_ERROR_CODE } from '@aiao/rx';
import type { FakeRepository, MemoryStorageHarness } from './memory-storage.js';

/** 执行一次读写：`operation` 跑完即提交 */
type Execute = <T>(operation: () => Promise<T>) => Promise<T>;

/** 读或写换成什么做法；没给的照常 */
interface Interception {
  readonly write?: Execute;
  readonly read?: Execute;
}

const runAsUsual: Execute = operation => operation();

/** 接管假 adapter 的读写：公开仓库的每个方法、每笔事务各算一次提交，与真实适配器一致。 */
const interceptAdapter = (
  { adapter, repository }: MemoryStorageHarness,
  { write = runAsUsual, read = runAsUsual }: Interception
): void => {
  const transaction = adapter.transaction.getMockImplementation();
  if (!transaction) throw new Error('fake adapter has no transaction()');
  const intercepted: FakeRepository = Object.assign(Object.create(repository) as FakeRepository, {
    find: (...args: Parameters<FakeRepository['find']>) => read(() => repository.find(...args)),
    create: (...args: Parameters<FakeRepository['create']>) => write(() => repository.create(...args)),
    update: (...args: Parameters<FakeRepository['update']>) => write(() => repository.update(...args)),
    remove: (...args: Parameters<FakeRepository['remove']>) => write(() => repository.remove(...args))
  });
  adapter.getRepository.mockImplementation(() => intercepted);
  adapter.transaction.mockImplementation(fun => write(() => transaction(fun)));
};

/** 适配器「已经提交、没写进持久存储」时抛的错：只带错误码的替身，核心按错误码认它，不认类。 */
export const durabilityLost = (): Error =>
  Object.assign(new Error('not durable'), { code: DURABILITY_LOST_ERROR_CODE });

/**
 * 从现在起第 `skip + 1` 笔写入起，持久存储一直写不进去（配额用满）。
 *
 * @param harness - 要接管的装置
 * @param skip - 先放行几笔
 * @returns 头一笔没落盘的写入会抛的错误
 *
 * @remarks
 * 照 PGlite 的 IndexedDB 存储：头一笔没落盘的写入照常提交，再抛 `DURABILITY_LOST`；补写成功之前，
 * 读照常、看得见没落盘的提交，后面的写入一律不执行、抛 `STORAGE_NOT_WRITABLE`——所以一次操作分几笔提交的话，
 * 第二笔起全都做不成，也撤不回第一笔。
 */
export const exhaustQuota = (harness: MemoryStorageHarness, skip = 0): Error => {
  const lost = durabilityLost();
  let durable = skip;
  let unwritten = false;
  const commit: Execute = async operation => {
    if (unwritten) throw Object.assign(new Error('not writable'), { code: 'STORAGE_NOT_WRITABLE' });
    const result = await operation();
    if (durable > 0) {
      durable -= 1;
      return result;
    }
    unwritten = true;
    throw lost;
  };
  interceptAdapter(harness, { write: commit });
  return lost;
};

/**
 * 接下来 `count` 笔写入照常提交、再抛 `DURABILITY_LOST`，之后又写得进去。
 *
 * @param harness - 要接管的装置
 * @param count - 有几笔没落盘
 * @returns 那几笔写入会抛的错误
 */
export const loseCommits = (harness: MemoryStorageHarness, count: number): Error => {
  const lost = durabilityLost();
  let remaining = count;
  const commit: Execute = async operation => {
    const result = await operation();
    if (remaining === 0) return result;
    remaining -= 1;
    throw lost;
  };
  interceptAdapter(harness, { write: commit });
  return lost;
};

/**
 * 从现在起第 `skip + 1` 次 `connect()` 起一直抛 `DURABILITY_LOST`。
 *
 * @param harness - 要接管的装置
 * @param skip - 先放行几次
 * @returns `connect()` 会抛的错误
 *
 * @remarks
 * 连上之后才装的插件（例如搜索插件建索引）没落盘时就是这样：`connect()` 等它装好，装不上就把它的错误原样抛出，
 * 之后每次也都抛；存储自己的元数据这时还没提交。
 */
export const loseConnection = ({ adapter, rx }: MemoryStorageHarness, skip = 0): Error => {
  const lost = durabilityLost();
  let allowed = skip;
  rx.connect.mockImplementation(async () => {
    if (allowed === 0) throw lost;
    allowed -= 1;
    return adapter;
  });
  return lost;
};

/**
 * 从现在起每笔写入都没执行就抛 `DURABILITY_LOST`：真实适配器先等 `connect()` 走完，再开事务，事务体一行都没跑。
 *
 * @param harness - 要接管的装置
 * @returns 写入会抛的错误
 */
export const loseReadiness = (harness: MemoryStorageHarness): Error => {
  const lost = durabilityLost();
  interceptAdapter(harness, { write: () => Promise.reject(lost) });
  return lost;
};

/**
 * 从现在起第 `skip + 1` 次查询抛 `DURABILITY_LOST`，其余读写照常。
 *
 * @param harness - 要接管的装置
 * @param skip - 先放行几次
 * @returns 那次查询会抛的错误
 *
 * @remarks
 * PGlite 的查询也开事务，结束时也要等落盘，写不进去时抛的是同一个错误码；操作自己的元数据这时还没提交。
 */
export const loseQuery = (harness: MemoryStorageHarness, skip = 0): Error => {
  const lost = durabilityLost();
  let remaining = skip;
  const query: Execute = async operation => {
    const result = await operation();
    remaining -= 1;
    if (remaining === -1) throw lost;
    return result;
  };
  interceptAdapter(harness, { read: query });
  return lost;
};

/**
 * 从现在起第 `skip + 1` 笔写入起一律不提交。
 *
 * @param harness - 要接管的装置
 * @param skip - 先放行几笔
 * @returns 被拒的写入会抛的错误
 */
export const refuseWrites = (harness: MemoryStorageHarness, skip = 0): Error => {
  const refused = new Error('metadata write refused');
  let allowed = skip;
  const commit: Execute = async operation => {
    if (allowed === 0) throw refused;
    allowed -= 1;
    return operation();
  };
  interceptAdapter(harness, { write: commit });
  return refused;
};
