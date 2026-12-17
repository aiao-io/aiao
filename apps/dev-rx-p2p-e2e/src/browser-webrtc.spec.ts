import { expect, test, type Browser, type BrowserContext, type CDPSession, type Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { HARNESS_PORT, PROBE_PROTOCOL, type Harness, type HarnessOptions } from './browser/harness-api.ts';
import { CALL_DEADLINE_MS, withinDeadline } from './shared/deadline.ts';
import { credentialFor, PEERS, type FileSpec } from './shared/fixtures.ts';

const HARNESS_URL = `http://127.0.0.1:${HARNESS_PORT}/`;

/** 三个大小、块大小各不相同的文件；最大的一个跨六十多个块。 */
const FILES: readonly FileSpec[] = [
  { seed: 1, size: 3 * 1024 * 1024 + 123, chunkSize: 48 * 1024 },
  { seed: 2, size: 1024 * 1024 + 7, chunkSize: 64 * 1024 },
  { seed: 3, size: 512 * 1024, chunkSize: 1024 * 1024 }
];

/** 大文件（US-705 AC#8 浏览器半边）：256 MiB，按默认的 48 KiB 分块。 */
const LARGE: FileSpec = { seed: 21, size: 256 * 1024 * 1024, chunkSize: 48 * 1024 };

/** 大文件的一步（算清单、整份传完再逐块复核）的时限：远超普通夹具调用，但仍点名卡在哪一步。 */
const LARGE_CALL_MS = 5 * 60_000;

type Method = keyof Harness;
type Result<M extends Method> = Awaited<ReturnType<Harness[M]>>;

const invoke = <M extends Method>(
  page: Page,
  ms: number,
  method: M,
  args: Parameters<Harness[M]>
): Promise<Result<M>> =>
  withinDeadline(
    page.evaluate(
      ([name, params]) => (window.p2pHarness[name] as (...values: readonly unknown[]) => unknown)(...params),
      [method, args] as const
    ) as Promise<Result<M>>,
    `p2pHarness.${method}`,
    ms
  );

/** 在某个上下文的夹具页里调用 `window.p2pHarness[method]`；卡住时按 `withinDeadline` 的时限点名失败。 */
const call = <M extends Method>(page: Page, method: M, ...args: Parameters<Harness[M]>): Promise<Result<M>> =>
  invoke(page, CALL_DEADLINE_MS, method, args);

/** 同 {@link call}，时限放宽到 {@link LARGE_CALL_MS}：只给大文件的那几步用。 */
const callLong = <M extends Method>(page: Page, method: M, ...args: Parameters<Harness[M]>): Promise<Result<M>> =>
  invoke(page, LARGE_CALL_MS, method, args);

const pause = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

/** 页面此刻仍被引用的内存（字节）：先强制回收，再取 JS 堆与 ArrayBuffer 底层存储之和。 */
const liveBytes = async (cdp: CDPSession): Promise<number> => {
  await cdp.send('HeapProfiler.collectGarbage');
  const usage = (await cdp.send('Runtime.getHeapUsage')) as { usedSize: number; backingStorageSize?: number };
  if (usage.backingStorageSize === undefined) throw new Error('Runtime.getHeapUsage did not report backingStorageSize');
  return usage.usedSize + usage.backingStorageSize;
};

/** 传输期间每秒量一次各页面的存活内存，记下比开始时多出的峰值。 */
class MemoryProbe {
  readonly #sessions: readonly CDPSession[];
  readonly #baseline: readonly number[];
  readonly #peaks: number[];
  #stopped = false;
  #running: Promise<void> = Promise.resolve();

  private constructor(sessions: readonly CDPSession[], baseline: readonly number[]) {
    this.#sessions = sessions;
    this.#baseline = baseline;
    this.#peaks = [...baseline];
  }

  static async start(pages: readonly Page[]): Promise<MemoryProbe> {
    const sessions = await Promise.all(pages.map(page => page.context().newCDPSession(page)));
    const probe = new MemoryProbe(sessions, await Promise.all(sessions.map(liveBytes)));
    probe.#running = probe.#run();
    return probe;
  }

  /** 停下并返回各页面比开始时多出的峰值（MiB，保留一位小数）。 */
  async stop(): Promise<readonly number[]> {
    this.#stopped = true;
    await this.#running;
    return this.#peaks.map((peak, index) => Math.round(((peak - (this.#baseline[index] ?? 0)) / 2 ** 20) * 10) / 10);
  }

  async #run(): Promise<void> {
    while (!this.#stopped) {
      const now = await Promise.all(this.#sessions.map(liveBytes));
      now.forEach((value, index) => (this.#peaks[index] = Math.max(this.#peaks[index] ?? 0, value)));
      await pause(1000);
    }
  }
}

/** 一次大文件传输的计量：只作报告，不参与判定。 */
interface TransferMeasure {
  readonly elapsedMs: number;
  /** 这次实际传过来的字节。 */
  readonly bytes: number;
  /** 供块端、接收端的存活内存比开始时多出的峰值（MiB）。 */
  readonly liveMemoryGrowthMiB: readonly number[];
  /** 接收端同时持有的块最多几个。 */
  readonly maxHeldChunks: number;
  /** 供块端 DataChannel 排队字节的峰值：浏览器异步回报，比实际排队的偏大。 */
  readonly channelBufferedPeak?: number;
}

/** 把计量写进这个用例的输出目录（`transfer-report.json`，随 Playwright 产物归档）并记进注解。 */
const archive = async (measure: TransferMeasure): Promise<void> => {
  const mibPerSecond = Math.round((measure.bytes / 2 ** 20 / (measure.elapsedMs / 1000)) * 10) / 10;
  const path = test.info().outputPath('transfer-report.json');
  await writeFile(path, JSON.stringify({ ...measure, mibPerSecond }, null, 2));
  await test.info().attach('transfer-report', { path, contentType: 'application/json' });
  const [sender, receiver] = measure.liveMemoryGrowthMiB;
  test
    .info()
    .annotations.push(
      { type: 'elapsed', description: `${measure.elapsedMs} ms（${mibPerSecond} MiB/s）` },
      { type: 'live-memory-growth', description: `供块端 ${sender} MiB，接收端 ${receiver} MiB` }
    );
};

const contexts: BrowserContext[] = [];

test.afterEach(async () => {
  await Promise.all(contexts.splice(0).map(context => context.close()));
});

/** 新开一个浏览器上下文（模拟一台设备）并加载夹具页。 */
const openPeer = async (browser: Browser, options: HarnessOptions): Promise<Page> => {
  const context = await browser.newContext();
  contexts.push(context);
  const page = await context.newPage();
  await page.goto(HARNESS_URL);
  await page.waitForFunction(() => 'p2pHarness' in window);
  await call(page, 'configure', options);
  return page;
};

/** 在两个上下文之间搬运一次 SDP：offer → answer。 */
const connect = async (initiator: Page, responder: Page, connectionId: string, credential?: string): Promise<void> => {
  const offer = await call(initiator, 'createOffer', connectionId, credential);
  const answer = await call(responder, 'acceptOffer', connectionId, offer);
  await call(initiator, 'acceptAnswer', connectionId, answer);
};

/** alice 与 bob 两个上下文，经 c1 建立会话并都已就绪。 */
const connectedPair = async (
  browser: Browser,
  alice: Partial<HarnessOptions> = {},
  bob: Partial<HarnessOptions> = {}
): Promise<{ readonly alice: Page; readonly bob: Page }> => {
  const pages = await Promise.all([
    openPeer(browser, { ...alice, name: 'alice' }),
    openPeer(browser, { ...bob, name: 'bob' })
  ]);
  await connect(pages[0], pages[1], 'c1');
  await expect(Promise.all([call(pages[0], 'ready', 'c1'), call(pages[1], 'ready', 'c1')])).resolves.toEqual([
    { ok: true, peer: 'bob' },
    { ok: true, peer: 'alice' }
  ]);
  return { alice: pages[0], bob: pages[1] };
};

test.describe('US-708：两个浏览器上下文经真实 WebRTC DataChannel 建立会话', () => {
  test('AC#1：一条会话上并发拉取 3 个文件，字节与各自清单一致，全程只有 1 次 SDP 交换', async ({ browser }) => {
    const { alice, bob } = await connectedPair(browser);
    const manifests = await call(bob, 'hold', FILES);
    const pulled = await call(alice, 'pull', 'c1', manifests);
    expect(pulled.map(file => file.digest)).toEqual(manifests.map(manifest => manifest.contentHash));
    const [aliceStats, bobStats] = await Promise.all([call(alice, 'stats'), call(bob, 'stats')]);
    expect([aliceStats.offers + bobStats.offers, aliceStats.answers + bobStats.answers]).toEqual([1, 1]);
  });

  test('AC#2：同一条会话上，双方同时互相拉取对方持有的文件', async ({ browser }) => {
    const { alice, bob } = await connectedPair(browser);
    const [aliceHolds, bobHolds] = await Promise.all([call(alice, 'hold', [FILES[0]]), call(bob, 'hold', [FILES[1]])]);
    const [fromBob, fromAlice] = await Promise.all([
      call(alice, 'pull', 'c1', bobHolds),
      call(bob, 'pull', 'c1', aliceHolds)
    ]);
    expect(fromBob.map(file => file.digest)).toEqual(bobHolds.map(manifest => manifest.contentHash));
    expect(fromAlice.map(file => file.digest)).toEqual(aliceHolds.map(manifest => manifest.contentHash));
  });

  test('AC#3：请求对端不支持的协议得到 unsupported，会话保持，并行的文件传输照常完成', async ({ browser }) => {
    const { alice, bob } = await connectedPair(browser, { probe: true });
    const [file] = await call(bob, 'hold', [FILES[0]], 5);
    await call(alice, 'startPull', 'c1', [file]);
    await call(alice, 'waitPulledChunks', 1);
    expect(await call(alice, 'probe', 'c1', PROBE_PROTOCOL)).toMatchObject({ ok: false, code: 'unsupported' });
    const [pulled] = await call(alice, 'finishPull');
    expect(pulled.digest).toBe(file.contentHash);
    expect((await call(alice, 'stats')).states).toEqual({ c1: 'ready' });
  });

  test('AC#4：请求方取消后，供块端收到取消即不再读取该区间', async ({ browser }) => {
    const { alice, bob } = await connectedPair(browser);
    const [file] = await call(bob, 'hold', [FILES[1]]);
    await call(bob, 'gateAuthorize');
    await call(alice, 'startRequest', 'c1', file);
    await call(bob, 'authorizeWaiting');
    expect(await call(alice, 'cancelRequest')).toBe('cancelled by the acceptance test');
    // 取消帧经 DataChannel 到达供块端之后才开闸：验收的是「收到取消后」不再读盘。
    await call(bob, 'authorizeCancelled');
    await call(bob, 'releaseAuthorize');
    // 放行之后留出足够的时间：取消若没有生效，供块端会在这段时间里读盘并回包。
    await new Promise(resolve => setTimeout(resolve, 500));
    expect(await call(bob, 'stats')).toMatchObject({ reads: 0, authorizeCalls: 1 });
    const [pulled] = await call(alice, 'pull', 'c1', [file]);
    expect(pulled.digest).toBe(file.contentHash);
  });

  test('AC#5：对端卡死不再应答心跳，本端在心跳超时内以 peer_lost 结束会话并从会话列表移除', async ({ browser }) => {
    const heartbeat = { heartbeatIntervalMs: 200, heartbeatTimeoutMs: 800 };
    const { alice, bob } = await connectedPair(browser, heartbeat, heartbeat);
    expect((await call(alice, 'stats')).sessions).toEqual(['c1']);
    const started = Date.now();
    // 卡住对端页面的主线程：DataChannel 与 SCTP 都还在，只是再也没有心跳应答——等同于对端断网。
    void bob
      .evaluate(() => {
        const until = Date.now() + 20_000;
        while (Date.now() < until) {
          // 忙等
        }
      })
      .catch(() => undefined);
    expect(await call(alice, 'closed', 'c1')).toMatchObject({ code: 'peer_lost' });
    // 上限取心跳超时（800 ms）的数倍：验的是不靠请求、在心跳周期的量级内发现失联，倍数留给调度抖动。
    expect(Date.now() - started).toBeLessThan(5_000);
    expect((await call(alice, 'stats')).sessions).toEqual([]);
  });

  test('AC#5：关闭对端上下文，本端不等下一次请求失败即结束会话，并从会话列表移除', async ({ browser }) => {
    const heartbeat = { heartbeatIntervalMs: 200, heartbeatTimeoutMs: 800 };
    const { alice, bob } = await connectedPair(browser, heartbeat, heartbeat);
    await bob.context().close();
    const closed = await call(alice, 'closed', 'c1');
    expect(['peer_lost', 'transport_failed']).toContain(closed.code);
    expect((await call(alice, 'stats')).sessions).toEqual([]);
  });

  test('AC#6：对端凭据未通过认证，在 hello 阶段被拒，拒绝原因不含本端持有的任何内容', async ({ browser }) => {
    const [alice, bob] = await Promise.all([openPeer(browser, { name: 'alice' }), openPeer(browser, { name: 'bob' })]);
    const [file] = await call(bob, 'hold', [FILES[0]]);
    // 截获的凭据重放到另一条连接上：认证宿主签发给 another-connection 的 token。
    await connect(alice, bob, 'c1', credentialFor(PEERS.alice, 'another-connection'));
    const [aliceClosed, bobReady] = await Promise.all([call(alice, 'closed', 'c1'), call(bob, 'ready', 'c1')]);
    expect(bobReady).toMatchObject({ ok: false, code: 'unauthorized' });
    expect(aliceClosed).toMatchObject({ code: 'peer_closed', peerReason: 'unauthorized' });
    expect(JSON.stringify([aliceClosed, bobReady])).not.toContain(file.contentHash);
    expect(await call(bob, 'stats')).toMatchObject({ reads: 0, authorizeCalls: 0, sessions: [] });
  });

  test('AC#7：请求本端未持有、或未授权给对端的内容被拒并给出原因，会话不断，其它内容照常', async ({ browser }) => {
    const [alice, bob] = await Promise.all([openPeer(browser, { name: 'alice' }), openPeer(browser, { name: 'bob' })]);
    const [shared, secret] = await call(bob, 'hold', [FILES[0], FILES[1]]);
    const [missing] = await call(alice, 'hold', [FILES[2]]);
    await call(bob, 'configure', { name: 'bob', denied: [secret.contentHash] });
    await connect(alice, bob, 'c1');
    await expect(call(alice, 'ready', 'c1')).resolves.toEqual({ ok: true, peer: 'bob' });
    expect(await call(alice, 'requestChunk', 'c1', missing)).toMatchObject({ ok: false, code: 'not_holder' });
    expect(await call(alice, 'requestChunk', 'c1', secret)).toMatchObject({
      ok: false,
      code: 'unauthorized',
      message: 'content is not shared with this peer'
    });
    const [pulled] = await call(alice, 'pull', 'c1', [shared]);
    expect(pulled.digest).toBe(shared.contentHash);
    expect((await call(alice, 'stats')).states).toEqual({ c1: 'ready' });
  });

  test('AC#8：两端同时向对方发起连接，最终只保留一条会话，两端认定的是同一条', async ({ browser }) => {
    const [alice, bob] = await Promise.all([openPeer(browser, { name: 'alice' }), openPeer(browser, { name: 'bob' })]);
    await Promise.all([connect(alice, bob, 'alice-dials'), connect(bob, alice, 'bob-dials')]);
    await expect
      .poll(async () => [(await call(alice, 'stats')).sessions, (await call(bob, 'stats')).sessions])
      .toEqual([['alice-dials'], ['alice-dials']]);
    const losers = await Promise.all([call(alice, 'closed', 'bob-dials'), call(bob, 'closed', 'bob-dials')]);
    for (const loser of losers) expect([loser.code, loser.peerReason]).toContain('duplicate');
  });

  test('AC#9：大文件传输进行中，同一会话上后发的小请求先于已入队的批量块发出', async ({ browser }) => {
    // 心跳间隔远超用例时长：ping / pong 也是控制帧，心跳若恰在关闸后、首个批量应答之前发出，
    // 停在闸口的就是它，小应答随之排到第一位，帧序断言与被测的优先级无关地变红。
    const quiet = { probe: true, heartbeatIntervalMs: 600_000, heartbeatTimeoutMs: 1_200_000 };
    const { alice, bob } = await connectedPair(browser, quiet, quiet);
    const [big] = await call(bob, 'hold', [{ seed: 9, size: 16 * 1024 * 1024, chunkSize: 1024 * 1024 }]);
    // 关上 bob 的发送闸：第一个批量应答停在闸口，其余 7 个排进会话的发送队列（alice 并发 8 个块请求）。
    await call(bob, 'gateSends');
    await call(alice, 'startPull', 'c1', [big], 8);
    await expect.poll(async () => (await call(bob, 'stats')).reads).toBe(8);
    const probing = call(alice, 'probe', 'c1', PROBE_PROTOCOL);
    await expect.poll(async () => (await call(bob, 'stats')).probes).toBe(1);
    await call(bob, 'releaseSends');
    expect(await probing).toEqual({ ok: true });
    const [pulled] = await call(alice, 'finishPull');
    expect(pulled.digest).toBe(big.contentHash);
    // 按交给 DataChannel 的先后核对：闸口那一帧之后紧跟小应答，排在队列里的 7 个批量块都在它之后。
    const responses = (await call(bob, 'trace', 'c1')).filter(entry => entry.kind === 'response');
    const pong = responses.findIndex(entry => entry.result === 'pong');
    const pongId = Number(responses[pong]?.id);
    const overtaken = responses.slice(pong + 1).filter(entry => entry.payloadBytes > 0 && Number(entry.id) < pongId);
    expect(pong).toBe(1);
    expect(overtaken).toHaveLength(7);
  });
});

test.describe('US-706 AC#3：多源拉取时，持续发坏块的对端被退避', () => {
  test('carol 同时从 alice 与 bob 拉同一个文件，bob 每块都发坏字节：bob 连续失败后被隔离，文件由 alice 补齐', async ({
    browser
  }) => {
    const [alice, bob, carol] = await Promise.all([
      openPeer(browser, { name: 'alice' }),
      openPeer(browser, { name: 'bob', corrupt: true }),
      openPeer(browser, { name: 'carol' })
    ]);
    const [manifest] = await call(alice, 'hold', [FILES[0]]);
    await call(bob, 'hold', [FILES[0]]);
    await connect(carol, alice, 'to-alice');
    await connect(carol, bob, 'to-bob');
    await expect(Promise.all([call(carol, 'ready', 'to-alice'), call(carol, 'ready', 'to-bob')])).resolves.toEqual([
      { ok: true, peer: 'alice' },
      { ok: true, peer: 'bob' }
    ]);

    const pulled = await call(carol, 'pullFrom', ['to-alice', 'to-bob'], manifest);
    expect(pulled.digest).toBe(manifest.contentHash);
    expect(pulled.sourcesUsed).toEqual(['to-alice']);
    // bob 确实被问过，但连续失败几次后就不再被选中：读块次数远少于块数，其余块都由 alice 供出
    const chunks = manifest.chunkHashes.length;
    const bobReads = (await call(bob, 'stats')).reads;
    expect(bobReads).toBeGreaterThan(0);
    expect(bobReads).toBeLessThan(chunks / 4);
    expect((await call(alice, 'stats')).reads).toBeGreaterThanOrEqual(chunks);
    expect((await call(carol, 'stats')).states).toEqual({ 'to-alice': 'ready', 'to-bob': 'ready' });
  });
});

test.describe('US-705 阶段 A：两个浏览器上下文经 DataChannel 分块直传', () => {
  test('AC#1：字节全部由对端直传，每块按清单校验一次就通过，整文件哈希与清单一致', async ({ browser }) => {
    const { alice, bob } = await connectedPair(browser);
    const [manifest] = await call(alice, 'hold', [FILES[0]]);
    const [pulled] = await call(bob, 'pull', 'c1', [manifest]);
    const chunks = manifest.chunkHashes.length;
    expect(pulled).toEqual({ contentHash: manifest.contentHash, digest: manifest.contentHash, size: FILES[0].size });
    // 每块只读一次、只落盘一次：没有块因为校验不过被重拉
    expect((await call(alice, 'stats')).reads).toBe(chunks);
    expect((await call(bob, 'stats')).pulledChunks).toBe(chunks);
  });

  test('AC#2：传输中注入一个坏块：该块被丢弃并重拉，最终整文件哈希与清单一致', async ({ browser }) => {
    const { alice, bob } = await connectedPair(browser, { corruptOnce: [7] });
    const [manifest] = await call(alice, 'hold', [FILES[0]]);
    const [pulled] = await call(bob, 'pull', 'c1', [manifest]);
    const chunks = manifest.chunkHashes.length;
    expect(pulled.digest).toBe(manifest.contentHash);
    // 坏块多读了一次（重拉），落盘的仍是每块一次：坏字节没有写进文件；坏块不是会话错误，会话照常
    expect((await call(alice, 'stats')).reads).toBe(chunks + 1);
    expect((await call(bob, 'stats')).pulledChunks).toBe(chunks);
    expect((await call(bob, 'stats')).states).toEqual({ c1: 'ready' });
  });

  test('AC#3：传输到一半时对端断开，重连后只拉没落盘的块，最终一致', async ({ browser }) => {
    const [first, bob] = await Promise.all([openPeer(browser, { name: 'alice' }), openPeer(browser, { name: 'bob' })]);
    // 每块读盘前停 100 毫秒：断开时传输确实停在中途
    const [manifest] = await call(first, 'hold', [FILES[0]], 100);
    await connect(bob, first, 'c1');
    await expect(call(bob, 'ready', 'c1')).resolves.toEqual({ ok: true, peer: 'alice' });
    const chunks = manifest.chunkHashes.length;
    await call(bob, 'startPull', 'c1', [manifest]);
    await call(bob, 'waitPulledChunks', Math.ceil(chunks / 2));
    // 对端断开：alice 的页面直接关掉（掉线），不是会话层的正常结束
    await first.context().close();
    await expect(call(bob, 'finishPull')).rejects.toThrow();
    await expect.poll(async () => (await call(bob, 'stats')).states).toEqual({ c1: 'closed' });

    // 同一台设备重新上线、仍持有这个文件；bob 重新拨号后续传
    const again = await openPeer(browser, { name: 'alice' });
    await call(again, 'hold', [FILES[0]]);
    await connect(bob, again, 'c2');
    await expect(call(bob, 'ready', 'c2')).resolves.toEqual({ ok: true, peer: 'alice' });
    const resumed = await call(bob, 'resumePull', 'c2', manifest);
    expect(resumed.digest).toBe(manifest.contentHash);
    expect(resumed.resumedFrom).toBeGreaterThanOrEqual(Math.ceil(chunks / 2));
    expect(resumed.resumedFrom).toBeLessThan(chunks);
    expect(resumed.fetchedChunks).toBe(chunks - resumed.resumedFrom);
    // 重连后 alice 只被问到没落盘的那些块
    expect((await call(again, 'stats')).reads).toBe(resumed.fetchedChunks);
  });

  test('AC#4：两个持有者同时供块：两边都送达有效块，慢的一边不拖住另一边，块不重复，结果一致', async ({ browser }) => {
    const [alice, bob, carol] = await Promise.all([
      openPeer(browser, { name: 'alice' }),
      openPeer(browser, { name: 'bob' }),
      openPeer(browser, { name: 'carol' })
    ]);
    const [manifest] = await call(alice, 'hold', [FILES[0]]);
    // bob 每块读盘前停 200 毫秒：慢源
    await call(bob, 'hold', [FILES[0]], 200);
    await connect(carol, alice, 'to-alice');
    await connect(carol, bob, 'to-bob');
    await expect(Promise.all([call(carol, 'ready', 'to-alice'), call(carol, 'ready', 'to-bob')])).resolves.toEqual([
      { ok: true, peer: 'alice' },
      { ok: true, peer: 'bob' }
    ]);

    const started = Date.now();
    const pulled = await call(carol, 'pullFrom', ['to-alice', 'to-bob'], manifest);
    // 耗时只作报告：本机调度与 DataChannel 的吞吐不受控，不按墙钟判绿
    test.info().annotations.push({ type: 'elapsed', description: `${Date.now() - started} ms` });
    expect(pulled.digest).toBe(manifest.contentHash);
    expect([...pulled.sourcesUsed].sort()).toEqual(['to-alice', 'to-bob']);
    const chunks = manifest.chunkHashes.length;
    const aliceReads = (await call(alice, 'stats')).reads;
    const bobReads = (await call(bob, 'stats')).reads;
    // 每块只向一个来源要了一次、只落盘一次；慢源只分到少数块，其余都由 alice 供出
    expect(aliceReads + bobReads).toBe(chunks);
    expect((await call(carol, 'stats')).pulledChunks).toBe(chunks);
    expect(bobReads).toBeLessThan(aliceReads);
  });
});

test.describe('US-705 AC#8 浏览器半边：256 MiB 文件分块直传，接收端写进块存储', () => {
  // 一个用例里要算 256 MiB 的清单、传完再逐块复核：时限按大文件放宽，耗时只作报告
  test.setTimeout(15 * 60_000);

  test('慢接收端：字节一致；两端各至多持有 8 块，存活内存不随文件大小增长；传完复核之后才发布', async ({ browser }) => {
    const { alice, bob } = await connectedPair(browser);
    // 第 2000 块晚到 1.5 秒：后面的块先到，接收窗口挡住它们，接收端不会趁等的时候把后面的块堆进手里
    const manifest = await callLong(alice, 'holdStreamed', LARGE, { chunk: 2000, ms: 1500 });
    const chunks = manifest.chunkHashes.length;
    const probe = await MemoryProbe.start([alice, bob]);
    // 每块落盘前停 1 毫秒、请求并发开到上限 8：接收端是瓶颈，供块端只能等它要
    await call(bob, 'startDiskPull', 'c1', manifest, { writeDelayMs: 1, concurrency: 8 });
    await callLong(bob, 'waitPulledChunks', Math.ceil(chunks / 2));
    const halfway = await call(bob, 'diskState', manifest.contentHash);
    expect(halfway.published).toBe(false);
    expect(halfway.storedChunks).toBeGreaterThanOrEqual(Math.ceil(chunks / 2));

    const pulled = await callLong(bob, 'finishDiskPull');
    const growth = await probe.stop();
    const serving = await call(alice, 'servingStats');
    await archive({
      elapsedMs: pulled.elapsedMs,
      bytes: LARGE.size,
      liveMemoryGrowthMiB: growth,
      maxHeldChunks: pulled.maxHeldChunks,
      channelBufferedPeak: serving.maxChannelBuffered
    });
    expect(pulled).toMatchObject({ outcome: 'done', error: null, digest: manifest.contentHash, fetchedChunks: chunks });
    expect(await call(bob, 'diskState', manifest.contentHash)).toEqual({ published: true, storedChunks: chunks });
    // 接收端：在途与到了等着按序写入的块合计至多 8 块
    expect(pulled.maxInFlight).toBeLessThanOrEqual(8);
    expect(pulled.maxHeldChunks).toBeLessThanOrEqual(8);
    // 供块端：每块只读一次，已读出、尚未交给 DataChannel 的块至多 8 块。交出之后还在排队的应答都对应接收端还没收齐的
    // 请求，受上面的在途上限约束；DataChannel 的 bufferedAmount 由浏览器异步回报、比实际排队的偏大，只记进报告
    expect((await call(alice, 'stats')).reads).toBe(chunks);
    expect(serving.maxServing).toBeLessThanOrEqual(8);
    // 存活内存比开始时多出的峰值远小于文件：整份缓冲至少要 256 MiB
    for (const mib of growth) expect(mib).toBeLessThan(LARGE.size / 2 ** 20 / 8);
  });

  test('传到一半对端掉线：已落盘的块留在块存储里，重连后只拉其余的块，结果一致', async ({ browser }) => {
    const [first, bob] = await Promise.all([openPeer(browser, { name: 'alice' }), openPeer(browser, { name: 'bob' })]);
    const manifest = await callLong(first, 'holdStreamed', LARGE);
    const chunks = manifest.chunkHashes.length;
    await connect(bob, first, 'c1');
    await expect(call(bob, 'ready', 'c1')).resolves.toEqual({ ok: true, peer: 'alice' });
    await call(bob, 'startDiskPull', 'c1', manifest, { writeDelayMs: 1 });
    await callLong(bob, 'waitPulledChunks', Math.ceil(chunks / 2));
    // 对端断开：alice 的页面直接关掉（掉线），不是会话层的正常结束
    await first.context().close();
    const interrupted = await callLong(bob, 'finishDiskPull');
    expect(interrupted.outcome).toBe('failed');
    const kept = await call(bob, 'diskState', manifest.contentHash);
    expect(kept).toEqual({ published: false, storedChunks: interrupted.fetchedChunks });
    expect(kept.storedChunks).toBeGreaterThanOrEqual(Math.ceil(chunks / 2));

    // 同一台设备重新上线、仍持有这个文件；bob 重新拨号，从块存储里已有的块接着拉
    const again = await openPeer(browser, { name: 'alice' });
    await callLong(again, 'holdStreamed', LARGE);
    await connect(bob, again, 'c2');
    await expect(call(bob, 'ready', 'c2')).resolves.toEqual({ ok: true, peer: 'alice' });
    const probe = await MemoryProbe.start([again, bob]);
    await call(bob, 'startDiskPull', 'c2', manifest, { writeDelayMs: 1, resume: true, concurrency: 8 });
    const resumed = await callLong(bob, 'finishDiskPull');
    const growth = await probe.stop();
    await archive({
      elapsedMs: resumed.elapsedMs,
      bytes: LARGE.size - kept.storedChunks * LARGE.chunkSize,
      liveMemoryGrowthMiB: growth,
      maxHeldChunks: resumed.maxHeldChunks
    });
    expect(resumed).toMatchObject({
      outcome: 'done',
      digest: manifest.contentHash,
      resumedFrom: kept.storedChunks,
      fetchedChunks: chunks - kept.storedChunks
    });
    expect((await call(again, 'stats')).reads).toBe(resumed.fetchedChunks);
    expect(resumed.maxHeldChunks).toBeLessThanOrEqual(8);
    expect(await call(bob, 'diskState', manifest.contentHash)).toEqual({ published: true, storedChunks: chunks });
    for (const mib of growth) expect(mib).toBeLessThan(LARGE.size / 2 ** 20 / 8);
  });

  test('传输中取消：不再向对端要块，已落盘的块清掉，没有发布，会话照常', async ({ browser }) => {
    const { alice, bob } = await connectedPair(browser);
    const manifest = await callLong(alice, 'holdStreamed', LARGE);
    await call(bob, 'startDiskPull', 'c1', manifest, { cancelAfterChunks: 1000 });
    const cancelled = await callLong(bob, 'finishDiskPull');
    expect(cancelled).toMatchObject({ outcome: 'cancelled', digest: null });
    expect(cancelled.error).toBe('cancelled by the acceptance test');
    // 取消时已经到手、排在窗口里的块（至多 8 块）照样写完，之后不再写
    expect(cancelled.fetchedChunks).toBeGreaterThanOrEqual(1000);
    expect(cancelled.fetchedChunks).toBeLessThanOrEqual(1000 + 8);
    expect(await call(bob, 'diskState', manifest.contentHash)).toEqual({ published: false, storedChunks: 0 });
    // 传输结束时供块端被要过的块不超过取消时的窗口
    expect((await call(alice, 'stats')).reads).toBeLessThanOrEqual(1000 + 8);
    expect((await call(bob, 'stats')).states).toEqual({ c1: 'ready' });
  });

  test('传输中写失败：按存储故障结束、不再重拉，已落盘的块清掉，没有发布，会话照常', async ({ browser }) => {
    const { alice, bob } = await connectedPair(browser);
    const manifest = await callLong(alice, 'holdStreamed', LARGE);
    await call(bob, 'startDiskPull', 'c1', manifest, { failWriteAt: 1000 });
    const failed = await callLong(bob, 'finishDiskPull');
    expect(failed).toMatchObject({ outcome: 'failed', digest: null, fetchedChunks: 1000 });
    expect(failed.error).toBe('failed to persist chunk 1000: injected write failure at chunk 1000');
    expect(await call(bob, 'diskState', manifest.contentHash)).toEqual({ published: false, storedChunks: 0 });
    expect((await call(alice, 'stats')).reads).toBeLessThanOrEqual(1000 + 8);
    expect((await call(bob, 'stats')).states).toEqual({ c1: 'ready' });
  });
});
