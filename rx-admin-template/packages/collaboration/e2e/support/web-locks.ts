import { test, type Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

/**
 * 页面上 Web Locks 请求的记录（根 US-249 AC#6 的诊断）：CI 偶发开库时装变更触发器那一批的 `COMMIT;` 报 `database is locked`，
 * 要分清撞上的是同一页面对同一库文件的第二条连接，还是本连接某一步漏放的锁。`idb` 档 VFS 的父类锁名带每个实例独占的随机后缀，
 * 锁名里出现几种后缀就是开了几条连接；跨连接的锁（`lock##<库文件>##<种类>`）看请求、批下与放开的先后。
 */
const lockLogKey = '__adminE2eWebLockLog';

/** 记录只留最近的这么多条：一次开库有几百笔事务，每笔取放好几把锁。 */
const lockLogLimit = 5000;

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
}

/**
 * 页面脚本运行之前包一层 `navigator.locks.request`：参数与返回值原样转交，锁的语义不变，只按请求记下锁名、模式与时刻。
 * 交给 `addInitScript`，必须自包含。
 */
const recordWebLocks = ({ key, limit }: { key: string; limit: number }) => {
  const locks = globalThis.navigator?.locks;
  if (!locks || Reflect.has(globalThis, key)) return;
  const log: LockRequestRecord[] = [];
  Reflect.set(globalThis, key, log);
  const request = locks.request.bind(locks) as (
    name: string,
    options: LockOptions,
    callback: LockGrantedCallback<unknown>
  ) => Promise<unknown>;
  const recorded = (name: string, ...rest: unknown[]): Promise<unknown> => {
    const callback = rest.at(-1) as LockGrantedCallback<unknown>;
    const options = (rest.length > 1 ? rest[0] : {}) as LockOptions;
    const record: LockRequestRecord = {
      name,
      mode: options.mode ?? 'exclusive',
      ifAvailable: options.ifAvailable === true,
      requestedAt: performance.now()
    };
    log.push(record);
    if (log.length > limit) log.shift();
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
    return request(name, options, granted).then(undefined, (error: unknown) => {
      if (record.grantedAt === undefined)
        record.ended = error instanceof DOMException && error.name === 'AbortError' ? 'aborted' : 'error';
      throw error;
    });
  };
  Reflect.set(locks, 'request', recorded);
};

/** 在这个浏览器上下文之后载入的每个页面上记下 Web Locks 请求（见 {@link attachWebLocks}）。 */
export async function recordWebLocksIn(page: Page): Promise<void> {
  await page.context().addInitScript(recordWebLocks, { key: lockLogKey, limit: lockLogLimit });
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
