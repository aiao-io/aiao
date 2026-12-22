import { uuid } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { IdbVfsLocks, SQLITE_BUSY, SQLITE_OK, type IdbLockManager, type IdbLockPolicy } from '../idb-vfs-locks.js';

/**
 * `idb` VFS 跨连接锁协议的单元用例（US-249）。用浏览器真实的 `navigator.locks`，每个用例一个独立的文件名。
 */
const NONE = 0;
const SHARED = 1;
const RESERVED = 2;
const EXCLUSIVE = 4;
const FILE = 1;

const connection = (policy: IdbLockPolicy = 'shared+hint', timeout = 50) =>
  new IdbVfsLocks({ policy, timeout, locks: navigator.locks });

/** 这个文件此刻被占着的锁：`<锁>:<模式>`，排好序。 */
async function held(baseName: string): Promise<string[]> {
  const { held = [] } = await navigator.locks.query();
  const prefix = `lock##${baseName}##`;
  return held
    .flatMap(lock => (lock.name?.startsWith(prefix) ? [`${lock.name.slice(prefix.length)}:${lock.mode}`] : []))
    .sort();
}

const fileName = () => `IDB(unit-${uuid()}):/unit.db`;

/** 放锁要经过浏览器的锁管理器，查询可能慢一拍：等占着的锁变成预期的样子。 */
const expectHeld = (baseName: string, expected: string[]) =>
  expect.poll(() => held(baseName), { timeout: 1000, interval: 5 }).toEqual(expected);

describe('IdbVfsLocks：shared+hint 协议', () => {
  it('写者按 SHARED → RESERVED → EXCLUSIVE 升级，降回 SHARED 再降回 NONE，每一步占着的锁与 wa-sqlite 相同', async () => {
    const name = fileName();
    const writer = connection();
    writer.hint(FILE, name);

    expect(await writer.lock(FILE, name, SHARED)).toBe(SQLITE_OK);
    await expectHeld(name, ['access:shared', 'hint:exclusive']);
    expect(await writer.lock(FILE, name, RESERVED)).toBe(SQLITE_OK);
    await expectHeld(name, ['hint:exclusive', 'reserved:exclusive']);
    expect(await writer.lock(FILE, name, EXCLUSIVE)).toBe(SQLITE_OK);
    await expectHeld(name, ['access:exclusive', 'gate:exclusive', 'hint:exclusive', 'reserved:exclusive']);
    await writer.unlock(FILE, SHARED);
    await expectHeld(name, ['access:shared']);
    await writer.unlock(FILE, NONE);
    await expectHeld(name, []);
  });

  it('同级或更低的请求不动锁；没打开过的文件解锁什么也不做', async () => {
    const name = fileName();
    const reader = connection();
    expect(await reader.lock(FILE, name, SHARED)).toBe(SQLITE_OK);
    expect(await reader.lock(FILE, name, SHARED)).toBe(SQLITE_OK);
    await reader.unlock(FILE, SHARED);
    await expectHeld(name, ['access:shared']);
    await reader.unlock(2, NONE);
    await reader.unlock(FILE, NONE);
    await expectHeld(name, []);
  });

  it('另一条连接占着写提示：开写事务等过上限交回 BUSY，不留任何锁', async () => {
    const name = fileName();
    const first = connection();
    first.hint(FILE, name);
    await first.lock(FILE, name, SHARED);
    await first.lock(FILE, name, RESERVED);

    const second = connection();
    second.hint(FILE, name);
    expect(await second.lock(FILE, name, SHARED)).toBe(SQLITE_BUSY);
    await expectHeld(name, ['hint:exclusive', 'reserved:exclusive']);

    await first.unlock(FILE, NONE);
    expect(await second.lock(FILE, name, SHARED)).toBe(SQLITE_OK);
    await second.unlock(FILE, NONE);
    await expectHeld(name, []);
  });

  it('另一条连接正在提交（占着闸门与访问锁）：读者开读等过上限交回 BUSY，不留任何锁', async () => {
    const name = fileName();
    const writer = connection();
    writer.hint(FILE, name);
    await writer.lock(FILE, name, SHARED);
    await writer.lock(FILE, name, RESERVED);
    await writer.lock(FILE, name, EXCLUSIVE);

    const reader = connection();
    expect(await reader.lock(FILE, name, SHARED)).toBe(SQLITE_BUSY);
    await expectHeld(name, ['access:exclusive', 'gate:exclusive', 'hint:exclusive', 'reserved:exclusive']);
    await writer.unlock(FILE, NONE);
  });

  it('读者占着共享访问锁：写者提交时等过上限交回 BUSY，放开闸门，仍停在 RESERVED', async () => {
    const name = fileName();
    const reader = connection();
    await reader.lock(FILE, name, SHARED);
    const writer = connection();
    writer.hint(FILE, name);
    await writer.lock(FILE, name, SHARED);
    await writer.lock(FILE, name, RESERVED);

    expect(await writer.lock(FILE, name, EXCLUSIVE)).toBe(SQLITE_BUSY);
    await expectHeld(name, ['access:shared', 'hint:exclusive', 'reserved:exclusive']);
    await reader.unlock(FILE, NONE);
    expect(await writer.lock(FILE, name, EXCLUSIVE)).toBe(SQLITE_OK);
    await writer.unlock(FILE, NONE);
    await expectHeld(name, []);
  });

  it('没发写提示的连接升保留锁：别人占着写提示就当场交回 BUSY，不等待', async () => {
    const name = fileName();
    const writer = connection();
    writer.hint(FILE, name);
    await writer.lock(FILE, name, SHARED);
    const reader = connection();
    await reader.lock(FILE, name, SHARED);

    expect(await reader.lock(FILE, name, RESERVED)).toBe(SQLITE_BUSY);
    await writer.unlock(FILE, NONE);
    expect(await reader.lock(FILE, name, RESERVED)).toBe(SQLITE_OK);
    await expectHeld(name, ['hint:exclusive', 'reserved:exclusive']);
    await reader.unlock(FILE, SHARED);
    await expectHeld(name, ['access:shared']);
    await reader.unlock(FILE, NONE);
  });

  it('回滚热日志的 SHARED → EXCLUSIVE：拿到闸门与独占访问锁', async () => {
    const name = fileName();
    const recovering = connection();
    await recovering.lock(FILE, name, SHARED);
    expect(await recovering.lock(FILE, name, EXCLUSIVE)).toBe(SQLITE_OK);
    await expectHeld(name, ['access:exclusive', 'gate:exclusive']);
    await recovering.unlock(FILE, NONE);
    await expectHeld(name, []);
  });

  it('回滚热日志时有别的读者：交回 BUSY、放开闸门，自己仍持共享访问锁，写者提交不了', async () => {
    const name = fileName();
    const other = connection();
    await other.lock(FILE, name, SHARED);
    const recovering = connection();
    await recovering.lock(FILE, name, SHARED);

    expect(await recovering.lock(FILE, name, EXCLUSIVE)).toBe(SQLITE_BUSY);
    await expectHeld(name, ['access:shared', 'access:shared']);
    await other.unlock(FILE, NONE);
    const writer = connection();
    await writer.lock(FILE, name, SHARED);
    await writer.lock(FILE, name, RESERVED);
    expect(await writer.lock(FILE, name, EXCLUSIVE)).toBe(SQLITE_BUSY);

    await recovering.unlock(FILE, NONE);
    expect(await writer.lock(FILE, name, EXCLUSIVE)).toBe(SQLITE_OK);
    await writer.unlock(FILE, NONE);
    await expectHeld(name, []);
  });

  it('协议之外的升级路径直接抛错', async () => {
    const name = fileName();
    await expect(connection().lock(FILE, name, RESERVED)).rejects.toThrow('unsupported lock transition 0 -> 2');
  });

  it('查保留锁：别的连接占着时为 true，没人占时为 false', async () => {
    const name = fileName();
    const writer = connection();
    const observer = connection();
    expect(await observer.checkReserved(FILE, name)).toBe(false);
    writer.hint(FILE, name);
    await writer.lock(FILE, name, SHARED);
    await writer.lock(FILE, name, RESERVED);
    expect(await observer.checkReserved(FILE, name)).toBe(true);
    await writer.unlock(FILE, NONE);
    await expectHeld(name, []);
  });

  it('文件关闭时放开它还占着的锁', async () => {
    const name = fileName();
    const writer = connection();
    writer.hint(FILE, name);
    await writer.lock(FILE, name, SHARED);
    writer.forget(FILE);
    writer.forget(FILE);
    await expectHeld(name, []);
  });
});

describe('IdbVfsLocks：exclusive 与 shared 策略', () => {
  it('exclusive：第一次加锁就拿独占访问锁，一直占到 NONE；另一条连接等过上限交回 BUSY', async () => {
    const name = fileName();
    const first = connection('exclusive');
    first.hint(FILE, name);
    expect(await first.lock(FILE, name, SHARED)).toBe(SQLITE_OK);
    expect(await first.lock(FILE, name, RESERVED)).toBe(SQLITE_OK);
    expect(await first.lock(FILE, name, EXCLUSIVE)).toBe(SQLITE_OK);
    await first.unlock(FILE, SHARED);
    await expectHeld(name, ['access:exclusive']);
    expect(await connection('exclusive').lock(FILE, name, SHARED)).toBe(SQLITE_BUSY);
    expect(await connection('exclusive').checkReserved(FILE, name)).toBe(false);
    await first.unlock(FILE, NONE);
    await expectHeld(name, []);
  });

  it('shared：不取写提示锁，写提示被忽略', async () => {
    const name = fileName();
    const writer = connection('shared');
    writer.hint(FILE, name);
    await writer.lock(FILE, name, SHARED);
    await expectHeld(name, ['access:shared']);
    await writer.lock(FILE, name, RESERVED);
    await expectHeld(name, ['reserved:exclusive']);
    await writer.unlock(FILE, NONE);
  });
});

describe('IdbVfsLocks：超时之后迟到的锁', () => {
  /** 按调用顺序记下每次回调的返回值：`undefined` 表示锁当场放开。 */
  function lateManager(delays: Record<string, number>) {
    const returned: Array<{ name: string; result: unknown }> = [];
    const manager: IdbLockManager = {
      request(name, options, callback) {
        const kind = name.slice(name.lastIndexOf('##') + 2);
        const lock = { name, mode: options.mode ?? 'exclusive' } as Lock;
        return new Promise(resolve => setTimeout(resolve, delays[kind] ?? 0)).then(() => {
          const result = callback(lock);
          returned.push({ name: kind, result });
          return result;
        });
      }
    };
    return { manager, returned };
  }

  it('访问锁迟于上限才批下：交回 BUSY，放开闸门与写提示；迟到的访问锁当场放开', async () => {
    // 迟得比机器偶尔的卡顿久：否则锁先于「再问一次」的答复批下，就不算迟到
    const { manager, returned } = lateManager({ access: 500 });
    const locks = new IdbVfsLocks({ policy: 'shared+hint', timeout: 10, locks: manager });
    locks.hint(FILE, 'late');
    expect(await locks.lock(FILE, 'late', SHARED)).toBe(SQLITE_BUSY);
    // 到点先问一次锁管理器（fence），它答了、访问锁还没批下才放弃
    await expect
      .poll(() => returned.map(entry => entry.name), { timeout: 2000 })
      .toEqual(['hint', 'gate', 'fence', 'access']);
    expect(returned.at(-1)?.result).toBeUndefined();
  });

  it('LockManager 抛出中止以外的错误：加锁原样拒绝', async () => {
    const manager: IdbLockManager = { request: () => Promise.reject(new TypeError('locks unavailable')) };
    const locks = new IdbVfsLocks({ policy: 'shared+hint', timeout: 10, locks: manager });
    await expect(locks.lock(FILE, 'broken', SHARED)).rejects.toThrow('locks unavailable');
  });

  it.each([Infinity, 2 ** 31])('等待上限为 %s（不设上限，或超过定时器能表示的最大值）时一直等到批下', async timeout => {
    const { manager } = lateManager({ gate: 30 });
    const locks = new IdbVfsLocks({ policy: 'shared', timeout, locks: manager });
    expect(await locks.lock(FILE, 'patient', SHARED)).toBe(SQLITE_OK);
  });
});

describe('IdbVfsLocks：自己这边卡过等待上限，锁其实没人占', () => {
  /** 占住线程：锁在浏览器里已经批下，回调要排在到点的定时器之后。 */
  function block(ms: number): void {
    const end = performance.now() + ms;
    while (performance.now() < end);
  }

  /** 浏览器真实的 `navigator.locks`，只是一以 `mode` 请求 `kind` 这把锁就占住线程，比等待上限久。 */
  const stallingOn = (kind: string, mode: LockMode) =>
    new IdbVfsLocks({
      policy: 'shared+hint',
      timeout: 50,
      locks: {
        request(name, options, callback) {
          const request = navigator.locks.request(name, options, callback);
          if (name.endsWith(`##${kind}`) && options.mode === mode) block(100);
          return request;
        }
      }
    });

  it.each([
    ['写提示', 'hint', 'exclusive'],
    ['开读的闸门', 'gate', 'shared'],
    ['开读的访问锁', 'access', 'shared'],
    ['提交的闸门', 'gate', 'exclusive'],
    ['提交的访问锁', 'access', 'exclusive']
  ] as const)('请求%s之后线程卡过等待上限：照常拿到，不当成被占', async (_, kind, mode) => {
    const name = fileName();
    const locks = stallingOn(kind, mode);
    locks.hint(FILE, name);
    expect(await locks.lock(FILE, name, SHARED)).toBe(SQLITE_OK);
    expect(await locks.lock(FILE, name, RESERVED)).toBe(SQLITE_OK);
    expect(await locks.lock(FILE, name, EXCLUSIVE)).toBe(SQLITE_OK);
    await locks.unlock(FILE, NONE);
    await expectHeld(name, []);
  });

  it('锁真被另一条连接占着时线程卡过等待上限：仍交回 BUSY，不接着等，也不留锁', async () => {
    const name = fileName();
    const writer = connection();
    writer.hint(FILE, name);
    await writer.lock(FILE, name, SHARED);
    await writer.lock(FILE, name, RESERVED);
    await writer.lock(FILE, name, EXCLUSIVE);

    const reader = stallingOn('gate', 'shared');
    const startedAt = performance.now();
    expect(await reader.lock(FILE, name, SHARED)).toBe(SQLITE_BUSY);
    expect(performance.now() - startedAt).toBeLessThan(1000);
    await writer.unlock(FILE, NONE);
    await expectHeld(name, []);
  });

  /** 按请求的先后答复的锁管理器：`latency` 毫秒之后才答，`failing` 这个种类报错，`held` 这个种类一直批不下来，撤回时才报中止。 */
  function slowManager(
    latency: number,
    { failing, held, withdrawn }: { failing?: string; held?: string; withdrawn?: string[] } = {}
  ): IdbLockManager {
    return {
      async request(name, options, callback) {
        const kind = name.slice(name.lastIndexOf('##') + 2);
        await new Promise(resolve => setTimeout(resolve, latency));
        if (kind === failing) throw new TypeError('locks unavailable');
        if (kind === held)
          return new Promise((_, reject) =>
            options.signal?.addEventListener('abort', () => {
              withdrawn?.push(kind);
              reject(new DOMException('withdrawn', 'AbortError'));
            })
          );
        return callback({ name, mode: options.mode ?? 'exclusive' } as Lock);
      }
    };
  }

  it('锁管理器自己答得比等待上限慢（浏览器进程忙）：等它答复，照常拿到', async () => {
    const locks = new IdbVfsLocks({ policy: 'shared+hint', timeout: 10, locks: slowManager(40) });
    expect(await locks.lock(FILE, 'slow', SHARED)).toBe(SQLITE_OK);
  });

  it('到点之后再问锁管理器时它报错：加锁原样拒绝，不一直等，还排着的那条请求也撤回', async () => {
    const withdrawn: string[] = [];
    const manager = slowManager(0, { failing: 'fence', held: 'gate', withdrawn });
    const locks = new IdbVfsLocks({ policy: 'shared+hint', timeout: 10, locks: manager });
    await expect(locks.lock(FILE, 'fence-broken', SHARED)).rejects.toThrow('locks unavailable');
    expect(withdrawn).toEqual(['gate']);
  });
});

describe('IdbVfsLocks：LockManager 在升级途中报错', () => {
  /** 浏览器真实的 `navigator.locks`，只是以 `mode` 请求 `kind` 这把锁时报错。 */
  const failingOn = (kind: string, mode: LockMode) =>
    new IdbVfsLocks({
      policy: 'shared+hint',
      timeout: 50,
      locks: {
        request: (name, options, callback) =>
          name.endsWith(`##${kind}`) && options.mode === mode ?
            Promise.reject(new TypeError('locks unavailable'))
          : navigator.locks.request(name, options, callback)
      }
    });

  it('开读时拿共享访问锁报错：已拿的写提示与闸门都放开，停在 NONE', async () => {
    const name = fileName();
    const locks = failingOn('access', 'shared');
    locks.hint(FILE, name);
    await expect(locks.lock(FILE, name, SHARED)).rejects.toThrow('locks unavailable');
    await expectHeld(name, []);
    expect(locks.level(FILE)).toBe(NONE);
  });

  it('升保留锁报错：这一轮拿到的写提示放开，仍停在 SHARED', async () => {
    const name = fileName();
    const locks = failingOn('reserved', 'exclusive');
    await locks.lock(FILE, name, SHARED);
    await expect(locks.lock(FILE, name, RESERVED)).rejects.toThrow('locks unavailable');
    await expectHeld(name, ['access:shared']);
    expect(locks.level(FILE)).toBe(SHARED);
    await locks.unlock(FILE, NONE);
  });

  it('提交时拿独占访问锁报错：闸门放开，仍停在 RESERVED', async () => {
    const name = fileName();
    const locks = failingOn('access', 'exclusive');
    locks.hint(FILE, name);
    await locks.lock(FILE, name, SHARED);
    await locks.lock(FILE, name, RESERVED);
    await expect(locks.lock(FILE, name, EXCLUSIVE)).rejects.toThrow('locks unavailable');
    await expectHeld(name, ['hint:exclusive', 'reserved:exclusive']);
    expect(locks.level(FILE)).toBe(RESERVED);
    await locks.unlock(FILE, NONE);
    await expectHeld(name, []);
  });

  it('回滚热日志时拿独占访问锁报错：拿回共享访问锁、放开闸门，仍停在 SHARED', async () => {
    const name = fileName();
    const locks = failingOn('access', 'exclusive');
    await locks.lock(FILE, name, SHARED);
    await expect(locks.lock(FILE, name, EXCLUSIVE)).rejects.toThrow('locks unavailable');
    await expectHeld(name, ['access:shared']);
    expect(locks.level(FILE)).toBe(SHARED);
    await locks.unlock(FILE, NONE);
  });
});
