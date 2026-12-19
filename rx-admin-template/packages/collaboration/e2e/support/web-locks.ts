import { test, type Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

/**
 * 页面上 Web Locks 请求的记录（根 US-249 AC#6 的诊断）：CI 偶发开库时装变更触发器那一批的 `COMMIT;` 报 `database is locked`，
 * 要分清撞上的是同一页面对同一库文件的第二条连接，还是本连接某一步漏放的锁。`idb` 档 VFS 的父类锁名带每个实例独占的随机后缀，
 * 锁名里出现几种后缀就是开了几条连接；跨连接的锁（`lock##<库文件>##<种类>`）看请求、批下与放开的先后。
 *
 * 只记得到本页文档里的请求：别的文档（装记录脚本之前载入的登录页）与 worker 里的请求不在记录里。CI 一例里 `COMMIT` 等的独占 `gate`
 * 在本页记录里没人持有，所以请求被中止的那一刻另抓一份 `navigator.locks.query()`：它列出这个源里所有客户端持有与排队的锁，
 * 挡住它的是谁（哪个 clientId、持有还是排在前面）直接写在那条记录上。
 */
const lockLogKey = '__adminE2eWebLockLog';

/** 记录只留最近的这么多条：一次开库有几百笔事务，每笔取放好几把锁。 */
const lockLogLimit = 5000;

/** 跨连接的锁等了这么久还没批下，开始抓等待期间的快照（正常的一笔提交 1～15 毫秒内就批下） */
const waitingSnapshotAfterMs = 50;

/** 一次锁请求：页面时钟上的请求、批下与放开时刻（毫秒）；没批下的写明怎么结束的。 */
interface LockRequestRecord {
  readonly name: string;
  readonly mode: LockMode;
  readonly ifAvailable: boolean;
  readonly requestedAt: number;
  grantedAt?: number;
  releasedAt?: number;
  /** `ifAvailable` 没拿到（回调收到 `null`），或请求被中止 / 出错 */
  ended?: 'unavailable' | 'aborted' | 'error';
  /** 跨连接的独占 `gate` 申请的调用栈：CI 一例里本页自己拿着它却不在记录里，要看是谁申请的 */
  stack?: string;
  /** 经 `LockManager.prototype.request` 而不是 `navigator.locks.request` 申请的 */
  viaPrototype?: true;
  /** 被中止的那一刻同名锁的持有者与排队者（含 clientId），以及本页文档自己的 clientId */
  blockers?: { readonly held: readonly LockInfo[]; readonly pending: readonly LockInfo[]; readonly self?: string };
  /**
   * 跨连接的锁等了超过 {@link waitingSnapshotAfterMs} 还没批下时，等待期间最近一次的同名锁快照。中止之后的 `blockers`
   * 可能看到的是这次请求自己迟到批下的锁（CI 第三例：持有者正是本页），挡住它的那个持有者要在中止之前抓
   */
  waiting?: { readonly at: number; readonly held: readonly LockInfo[]; readonly pending: readonly LockInfo[] };
}

/**
 * 页面脚本运行之前包一层 `navigator.locks.request`：参数与返回值原样转交，锁的语义不变，只按请求记下锁名、模式与时刻。
 * 交给 `addInitScript`，必须自包含。
 */
const recordWebLocks = ({ key, limit, waitingAfterMs }: { key: string; limit: number; waitingAfterMs: number }) => {
  const locks = globalThis.navigator?.locks;
  if (!locks || Reflect.has(globalThis, key)) return;
  const log: LockRequestRecord[] = [];
  Reflect.set(globalThis, key, log);
  // 等待期间两次快照的间隔（脚本交给 addInitScript 序列化，常量要写在函数里）
  const waitingSnapshotEveryMs = 25;
  const original = LockManager.prototype.request as (
    this: LockManager,
    name: string,
    options: LockOptions,
    callback: LockGrantedCallback<unknown>
  ) => Promise<unknown>;
  const request = (name: string, options: LockOptions, callback: LockGrantedCallback<unknown>) =>
    original.call(locks, name, options, callback);
  const recordVia =
    (viaPrototype: boolean) =>
    (name: string, ...rest: unknown[]): Promise<unknown> => {
      const callback = rest.at(-1) as LockGrantedCallback<unknown>;
      const options = (rest.length > 1 ? rest[0] : {}) as LockOptions;
      const record: LockRequestRecord = {
        name,
        mode: options.mode ?? 'exclusive',
        ifAvailable: options.ifAvailable === true,
        requestedAt: performance.now()
      };
      if (viaPrototype) record.viaPrototype = true;
      if (name.endsWith('##gate') && !name.includes('##rx-private-') && record.mode === 'exclusive')
        record.stack = new Error('gate').stack?.split('\n').slice(2, 12).join('\n');
      log.push(record);
      if (log.length > limit) log.shift();
      const settled = () => record.grantedAt !== undefined || record.ended !== undefined;
      const same = (info: LockInfo) => info.name === name;
      // 跨连接的锁等久了：等待期间每隔一会儿抓一次同名锁的持有者与排队者，批下或结束就停
      const watchWaiting = () => {
        if (settled()) return;
        void locks.query().then(
          snapshot => {
            if (settled()) return;
            record.waiting = {
              at: performance.now(),
              held: (snapshot.held ?? []).filter(same),
              pending: (snapshot.pending ?? []).filter(same)
            };
            setTimeout(watchWaiting, waitingSnapshotEveryMs);
          },
          () => undefined
        );
      };
      if (name.startsWith('lock##') && !name.includes('##rx-private-') && !record.ifAvailable)
        setTimeout(watchWaiting, waitingAfterMs);
      const released = () => {
        record.releasedAt = performance.now();
      };
      const granted = (lock: Lock | null) => {
        if (!lock) {
          record.ended = 'unavailable';
          return callback(lock);
        }
        record.grantedAt = performance.now();
        const result = callback(lock);
        void Promise.resolve(result).then(released, released);
        return result;
      };
      const snapshotBlockers = () =>
        locks.query().then(
          snapshot => {
            const self = snapshot.held?.find(info => info.name?.includes('##rx-private-'))?.clientId;
            record.blockers = {
              held: (snapshot.held ?? []).filter(same),
              pending: (snapshot.pending ?? []).filter(same),
              self
            };
          },
          () => undefined
        );
      return request(name, options, granted).then(undefined, (error: unknown) => {
        if (record.grantedAt === undefined)
          record.ended = error instanceof DOMException && error.name === 'AbortError' ? 'aborted' : 'error';
        if (record.ended === 'aborted') void snapshotBlockers();
        throw error;
      });
    };
  const recorded = recordVia(false);
  Reflect.set(locks, 'request', recorded);
  // 绕过实例方法、直接调原型上的 request 的申请同样记下（CI 一例里本页拿着的 gate 不在记录里）
  const viaPrototype = recordVia(true);
  LockManager.prototype.request = function (this: LockManager, name: string, ...rest: unknown[]) {
    return this === locks ? viaPrototype(name, ...rest) : original.apply(this, [name, ...rest] as never);
  } as LockManager['request'];
};

/** 在这个浏览器上下文之后载入的每个页面上记下 Web Locks 请求（见 {@link attachWebLocks}）。 */
export async function recordWebLocksIn(page: Page): Promise<void> {
  await page
    .context()
    .addInitScript(recordWebLocks, { key: lockLogKey, limit: lockLogLimit, waitingAfterMs: waitingSnapshotAfterMs });
}

/**
 * 把页面上记下的锁请求与此刻 `navigator.locks.query()` 的快照写进这个用例的输出目录（`web-locks.json`）并附进报告。
 * 写文件而不是只附正文：本机拓扑只用 list 报告器，正文附件不落盘；输出目录随 CI 的 Playwright 产物上传。
 * 取不到时（页面已关、崩溃）写下取不到的原因，不顶替用例本来的失败。
 */
export async function attachWebLocks(page: Page): Promise<void> {
  const report = await page
    .evaluate(
      async key => ({
        now: performance.now(),
        requests: Reflect.get(globalThis, key) ?? null,
        query: await navigator.locks.query()
      }),
      lockLogKey
    )
    .catch((error: unknown) => ({ unavailable: String(error) }));
  const path = test.info().outputPath('web-locks.json');
  await writeFile(path, JSON.stringify(report, null, 2));
  await test.info().attach('web-locks', { path, contentType: 'application/json' });
}
