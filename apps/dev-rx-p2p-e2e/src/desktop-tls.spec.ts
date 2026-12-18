import type { P2PFileManifest } from '@aiao/rx-plugin-p2p';
import { expect, test } from '@playwright/test';
import { PeerProcess } from './desktop/peer-process.ts';
import { TLS_CONTENT, tlsRecords, WireTap, type TlsRecord } from './desktop/wire-tap.ts';
import type { DiskPullOptions } from './shared/disk-pull.ts';
import { CONNECTION_ID, credentialFor, patterned, PEERS, type FileSpec, type PeerName } from './shared/fixtures.ts';
import { archive, LIVE_GROWTH_LIMIT_MIB } from './transfer-report.ts';

/** 三个大小、块大小各不相同的文件；最大的一个跨六十多个块。 */
const FILES: readonly FileSpec[] = [
  { seed: 1, size: 3 * 1024 * 1024 + 123, chunkSize: 48 * 1024 },
  { seed: 2, size: 1024 * 1024 + 7, chunkSize: 64 * 1024 },
  { seed: 3, size: 512 * 1024, chunkSize: 1024 * 1024 }
];

/** 大文件（US-705 AC#8 桌面半边）：1 GiB，按默认的 48 KiB 分块。 */
const LARGE: FileSpec = { seed: 21, size: 1024 * 1024 * 1024, chunkSize: 48 * 1024 };

/** 大文件那几步（算清单、传到一半、整份传完再复核）的时限：远超普通指令，但仍点名卡在哪一步。 */
const LARGE_CALL_MS = 5 * 60_000;

const spawned: PeerProcess[] = [];
const taps: WireTap[] = [];

const spawn = (name: PeerName, flags: readonly string[] = []): PeerProcess => {
  const peer = new PeerProcess(name, flags);
  spawned.push(peer);
  return peer;
};

/** `listener` 为这条连接单开一个端口、`dialer` 拨过去；返回两端会话就绪后各自看到的对端（拨号端在前）。 */
const pair = async (
  listener: PeerProcess,
  dialer: PeerProcess,
  connectionId: string,
  route?: (port: number) => Promise<number>
) => {
  const { port } = await listener.call({ method: 'listen', connectionId });
  await dialer.call({ method: 'connect', port: route ? await route(port) : port, connectionId });
  return Promise.all([
    dialer.call({ method: 'ready', connectionId }),
    listener.call({ method: 'ready', connectionId })
  ]);
};

interface PairOptions {
  readonly alice?: readonly string[];
  readonly bob?: readonly string[];
  /** 由 bob 的监听端口得出 alice 实际拨的端口，用来在两端之间插入抓包转发器；不给就直连。 */
  readonly route?: (port: number) => Promise<number>;
}

/** 派生两个对端进程：bob 监听、alice 拨号，双方会话就绪后返回。 */
const connectedPair = async (options: PairOptions = {}) => {
  const bob = spawn('bob', options.bob);
  const alice = spawn('alice', options.alice);
  await expect(pair(bob, alice, CONNECTION_ID, options.route)).resolves.toEqual([{ peer: 'bob' }, { peer: 'alice' }]);
  return { alice, bob };
};

/** 拉进 `peer` 的磁盘并等到结束。 */
const pullToDisk = async (
  peer: PeerProcess,
  connectionIds: readonly string[],
  manifest: P2PFileManifest,
  options?: DiskPullOptions
) => {
  await peer.call({ method: 'start-disk-pull', connectionIds, manifest, ...(options ? { options } : {}) });
  return peer.call({ method: 'finish-disk-pull' }, LARGE_CALL_MS);
};

/** 停下几个进程的内存计量，按传入顺序返回各自的存活内存增量（MiB）。 */
const memoryGrowth = (peers: readonly PeerProcess[]): Promise<number[]> =>
  Promise.all(peers.map(async peer => (await peer.call({ method: 'memory-stop' })).growthMiB));

test.afterEach(async () => {
  for (const tap of taps.splice(0)) tap.close();
  await Promise.all(spawned.splice(0).map(peer => peer.dispose()));
});

/** 一个方向上的记录类型，以 ChangeCipherSpec 为界分成明文握手与加密之后两段。 */
const phases = (records: readonly TlsRecord[]) => {
  const types = records.map(record => record.type);
  const switchAt = types.indexOf(TLS_CONTENT.changeCipherSpec);
  return { handshake: types.slice(0, switchAt), encrypted: types.slice(switchAt + 1) };
};

test.describe('US-708 AC#10：两个桌面进程经 TLS socket 建立会话', () => {
  test('AC#1：一条会话上并发拉取 3 个文件，字节与各自清单一致，全程只有一条 TLS 连接', async () => {
    const { alice, bob } = await connectedPair();
    const { manifests } = await bob.call({ method: 'hold', files: FILES });
    const { files } = await alice.call({ method: 'pull', connectionId: CONNECTION_ID, manifests });
    expect(files.map(file => file.digest)).toEqual(manifests.map(manifest => manifest.contentHash));
    expect(files.map(file => file.size)).toEqual(FILES.map(spec => spec.size));
    expect((await bob.call({ method: 'stats' })).connections).toBe(1);
    expect((await alice.call({ method: 'stats' })).connections).toBe(1);
  });

  test('AC#2：同一条会话上，双方同时互相拉取对方持有的文件', async () => {
    const { alice, bob } = await connectedPair();
    const [aliceHolds, bobHolds] = await Promise.all([
      alice.call({ method: 'hold', files: [FILES[0]] }),
      bob.call({ method: 'hold', files: [FILES[1]] })
    ]);
    const [fromBob, fromAlice] = await Promise.all([
      alice.call({ method: 'pull', connectionId: CONNECTION_ID, manifests: bobHolds.manifests }),
      bob.call({ method: 'pull', connectionId: CONNECTION_ID, manifests: aliceHolds.manifests })
    ]);
    expect(fromBob.files.map(file => file.digest)).toEqual(bobHolds.manifests.map(manifest => manifest.contentHash));
    expect(fromAlice.files.map(file => file.digest)).toEqual(
      aliceHolds.manifests.map(manifest => manifest.contentHash)
    );
  });

  test('AC#3：请求对端不支持的协议得到 unsupported，会话保持，并行的文件传输照常完成', async () => {
    const { alice, bob } = await connectedPair({ alice: ['--probe'] });
    const { manifests } = await bob.call({ method: 'hold', files: [FILES[0]], readDelayMs: 5 });
    const pulling = alice.call({ method: 'pull', connectionId: CONNECTION_ID, manifests });
    await expect(
      alice.call({ method: 'probe', connectionId: CONNECTION_ID, protocol: 'acceptance.probe' })
    ).resolves.toEqual({ code: 'unsupported' });
    const { files } = await pulling;
    expect(files[0].digest).toBe(manifests[0].contentHash);
    expect((await alice.call({ method: 'stats' })).states).toEqual({ [CONNECTION_ID]: 'ready' });
  });

  test('AC#4：请求方取消后，供块端收到取消即不再读取该区间', async () => {
    const { alice, bob } = await connectedPair();
    const { manifests } = await bob.call({ method: 'hold', files: [FILES[1]] });
    await bob.call({ method: 'gate-authorize' });
    await alice.call({ method: 'start-request', connectionId: CONNECTION_ID, manifest: manifests[0] });
    await bob.nextEvent('authorize-waiting');
    await expect(alice.call({ method: 'cancel-request' })).resolves.toEqual({
      outcome: 'cancelled by the acceptance test'
    });
    // 取消帧经 TLS 到达供块端之后才开闸：验收的是「收到取消后」不再读盘。
    await bob.nextEvent('authorize-cancelled');
    await bob.call({ method: 'release-authorize' });
    // 放行之后留出足够的时间：取消若没有生效，供块端会在这段时间里读盘并回包。
    await new Promise(resolve => setTimeout(resolve, 500));
    expect(await bob.call({ method: 'stats' })).toMatchObject({
      reads: 0,
      authorizeCalls: 1,
      states: { [CONNECTION_ID]: 'ready' }
    });
    const { files } = await alice.call({ method: 'pull', connectionId: CONNECTION_ID, manifests });
    expect(files[0].digest).toBe(manifests[0].contentHash);
  });
});

test.describe('US-706 AC#4：桌面两 peer 之间抓包', () => {
  test('线上只有 TLS 记录，握手之后全是加密的应用数据；文件块、清单哈希与凭据都不以明文出现', async () => {
    const tap = new WireTap();
    taps.push(tap);
    const { alice, bob } = await connectedPair({ route: port => tap.listen(port) });
    const { manifests } = await bob.call({ method: 'hold', files: FILES });
    const { files } = await alice.call({ method: 'pull', connectionId: CONNECTION_ID, manifests });
    expect(files.map(file => file.digest)).toEqual(manifests.map(manifest => manifest.contentHash));

    const { fromDialer, fromListener } = tap.captured();
    for (const stream of [fromDialer, fromListener]) {
      const { handshake, encrypted } = phases(tlsRecords(stream));
      expect(handshake.length).toBeGreaterThan(0);
      expect(new Set(handshake)).toEqual(new Set([TLS_CONTENT.handshake]));
      // 切换密钥之后：第一条是加密的 Finished，其余全是应用数据
      expect(encrypted[0]).toBe(TLS_CONTENT.handshake);
      expect(new Set(encrypted.slice(1))).toEqual(new Set([TLS_CONTENT.applicationData]));
    }
    // 三个文件确实从这条线上过：供块端 bob 发出的应用数据多于三个文件的总字节数
    const sent = tlsRecords(fromListener)
      .filter(record => record.type === TLS_CONTENT.applicationData)
      .reduce((sum, record) => sum + record.length, 0);
    expect(sent).toBeGreaterThan(FILES.reduce((sum, spec) => sum + spec.size, 0));

    const wire = Buffer.concat([fromDialer, fromListener]);
    for (const spec of FILES) {
      const content = Buffer.from(patterned(spec.size, spec.seed));
      // 探针取文件开头 32 字节。内容以 251 字节为周期，任何一段不短于 282 字节的明文都含有它：先在明文末尾确认
      const probe = content.subarray(0, 32);
      expect(content.subarray(content.length - 282).includes(probe)).toBe(true);
      expect(wire.includes(probe)).toBe(false);
    }
    for (const manifest of manifests) expect(wire.includes(manifest.contentHash)).toBe(false);
    for (const identity of Object.values(PEERS))
      expect(wire.includes(credentialFor(identity, CONNECTION_ID))).toBe(false);
  });
});

test.describe('US-705 AC#7：两个桌面进程经 TLS TCP 跑同一套块协议（AC#1～#4）', () => {
  test('AC#1：字节全部由对端直传，每块按清单校验一次就通过，整文件哈希与清单一致', async () => {
    const { alice, bob } = await connectedPair();
    const {
      manifests: [manifest]
    } = await alice.call({ method: 'hold', files: [FILES[0]] });
    const pulled = await pullToDisk(bob, [CONNECTION_ID], manifest);
    const chunks = manifest.chunkHashes.length;
    expect(pulled).toMatchObject({ outcome: 'done', digest: manifest.contentHash, fetchedChunks: chunks });
    // 每块只读一次、只落盘一次：没有块因为校验不过被重拉
    expect((await alice.call({ method: 'stats' })).reads).toBe(chunks);
    expect((await bob.call({ method: 'stats' })).pulledChunks).toBe(chunks);
    expect(await bob.call({ method: 'disk-state', contentHash: manifest.contentHash })).toEqual({
      published: true,
      partial: false,
      storedChunks: chunks
    });
  });

  test('AC#2：传输中注入一个坏块：该块被丢弃并重拉，最终整文件哈希与清单一致', async () => {
    const { alice, bob } = await connectedPair();
    const {
      manifests: [manifest]
    } = await alice.call({ method: 'hold', files: [FILES[0]], corruptOnce: [7] });
    const pulled = await pullToDisk(bob, [CONNECTION_ID], manifest);
    const chunks = manifest.chunkHashes.length;
    expect(pulled).toMatchObject({ outcome: 'done', digest: manifest.contentHash });
    // 坏块多读了一次（重拉），落盘的仍是每块一次：坏字节没有写进文件；坏块不是会话错误，会话照常
    expect((await alice.call({ method: 'stats' })).reads).toBe(chunks + 1);
    const receiver = await bob.call({ method: 'stats' });
    expect(receiver.pulledChunks).toBe(chunks);
    expect(receiver.states).toEqual({ [CONNECTION_ID]: 'ready' });
  });

  test('AC#3：传输到一半时对端掉线，重新拨号后只拉没落盘的块，最终一致', async () => {
    const first = spawn('alice');
    const bob = spawn('bob');
    // 每块读盘前停 100 毫秒：掉线时传输确实停在中途
    const {
      manifests: [manifest]
    } = await first.call({ method: 'hold', files: [FILES[0]], readDelayMs: 100 });
    await expect(pair(first, bob, 'c1')).resolves.toEqual([{ peer: 'alice' }, { peer: 'bob' }]);
    const chunks = manifest.chunkHashes.length;
    await bob.call({ method: 'start-disk-pull', connectionIds: ['c1'], manifest });
    await bob.call({ method: 'wait-pulled-chunks', chunks: Math.ceil(chunks / 2) });
    // 对端掉线：alice 的进程直接结束，不是会话层的正常结束
    first.kill();
    const interrupted = await bob.call({ method: 'finish-disk-pull' });
    expect(interrupted.outcome).toBe('failed');
    expect(await bob.call({ method: 'disk-state', contentHash: manifest.contentHash })).toEqual({
      published: false,
      partial: true,
      storedChunks: interrupted.fetchedChunks
    });
    await expect.poll(async () => (await bob.call({ method: 'stats' })).states).toEqual({ c1: 'closed' });

    // 同一台设备重新上线、仍持有这个文件；bob 重新拨号后续传
    const again = spawn('alice');
    await again.call({ method: 'hold', files: [FILES[0]] });
    await expect(pair(again, bob, 'c2')).resolves.toEqual([{ peer: 'alice' }, { peer: 'bob' }]);
    const resumed = await pullToDisk(bob, ['c2'], manifest, { resume: true });
    expect(resumed).toMatchObject({
      outcome: 'done',
      digest: manifest.contentHash,
      resumedFrom: interrupted.fetchedChunks,
      fetchedChunks: chunks - interrupted.fetchedChunks
    });
    expect(resumed.resumedFrom).toBeGreaterThanOrEqual(Math.ceil(chunks / 2));
    expect(resumed.resumedFrom).toBeLessThan(chunks);
    // 重连后 alice 只被问到没落盘的那些块
    expect((await again.call({ method: 'stats' })).reads).toBe(resumed.fetchedChunks);
  });

  test('AC#4：两个持有者同时供块：两边都送达有效块，慢的一边不拖住另一边，块不重复，结果一致', async () => {
    const [alice, bob, carol] = [spawn('alice'), spawn('bob'), spawn('carol')];
    const {
      manifests: [manifest]
    } = await alice.call({ method: 'hold', files: [FILES[0]] });
    // bob 每块读盘前停 200 毫秒：慢源
    await bob.call({ method: 'hold', files: [FILES[0]], readDelayMs: 200 });
    await expect(pair(alice, carol, 'to-alice')).resolves.toEqual([{ peer: 'alice' }, { peer: 'carol' }]);
    await expect(pair(bob, carol, 'to-bob')).resolves.toEqual([{ peer: 'bob' }, { peer: 'carol' }]);

    const pulled = await pullToDisk(carol, ['to-alice', 'to-bob'], manifest);
    // 耗时只作报告：本机调度与 socket 吞吐不受控，不按墙钟判绿
    test.info().annotations.push({ type: 'elapsed', description: `${pulled.elapsedMs} ms` });
    expect(pulled).toMatchObject({ outcome: 'done', digest: manifest.contentHash });
    expect(new Set(pulled.sourcesUsed)).toEqual(new Set(['to-alice', 'to-bob']));
    const chunks = manifest.chunkHashes.length;
    const aliceReads = (await alice.call({ method: 'stats' })).reads;
    const bobReads = (await bob.call({ method: 'stats' })).reads;
    // 每块只向一个来源要了一次、只落盘一次；慢源只分到少数块，其余都由 alice 供出
    expect(aliceReads + bobReads).toBe(chunks);
    expect((await carol.call({ method: 'stats' })).pulledChunks).toBe(chunks);
    expect(bobReads).toBeLessThan(aliceReads);
  });
});

test.describe('US-705 AC#8 桌面半边：1 GiB 文件经 TLS TCP 分块直传，接收端写进磁盘', () => {
  // 一个用例里要算 1 GiB 的清单、传完再整文件复核：时限按大文件放宽，耗时只作报告
  test.setTimeout(15 * 60_000);

  test('慢接收端：字节一致；两端各至多持有 8 块，存活内存不随文件大小增长；传完复核之后才改名发布', async () => {
    const { alice, bob } = await connectedPair();
    // 第 2000 块晚到 1.5 秒：后面的块先到，接收窗口挡住它们，接收端不会趁等的时候把后面的块堆进手里
    const { manifest } = await alice.call(
      { method: 'hold-streamed', file: LARGE, stall: { chunk: 2000, ms: 1500 } },
      LARGE_CALL_MS
    );
    const chunks = manifest.chunkHashes.length;
    await Promise.all([alice.call({ method: 'memory-start' }), bob.call({ method: 'memory-start' })]);
    // 每块落盘前停 1 毫秒、请求并发开到上限 8：接收端是瓶颈，供块端只能等它要
    await bob.call({
      method: 'start-disk-pull',
      connectionIds: [CONNECTION_ID],
      manifest,
      options: { writeDelayMs: 1, concurrency: 8 }
    });
    await bob.call({ method: 'wait-pulled-chunks', chunks: Math.ceil(chunks / 2) }, LARGE_CALL_MS);
    const halfway = await bob.call({ method: 'disk-state', contentHash: manifest.contentHash });
    expect(halfway).toMatchObject({ published: false, partial: true });
    expect(halfway.storedChunks).toBeGreaterThanOrEqual(Math.ceil(chunks / 2));

    const pulled = await bob.call({ method: 'finish-disk-pull' }, LARGE_CALL_MS);
    const growth = await memoryGrowth([alice, bob]);
    const serving = await alice.call({ method: 'serving-stats' });
    await archive({
      elapsedMs: pulled.elapsedMs,
      bytes: LARGE.size,
      liveMemoryGrowthMiB: growth,
      maxHeldChunks: pulled.maxHeldChunks,
      channelBufferedPeak: serving.maxSocketQueued,
      channelHighWaterMark: serving.writableHighWaterMark
    });
    expect(pulled).toMatchObject({ outcome: 'done', error: null, digest: manifest.contentHash, fetchedChunks: chunks });
    expect(await bob.call({ method: 'disk-state', contentHash: manifest.contentHash })).toEqual({
      published: true,
      partial: false,
      storedChunks: chunks
    });
    // 接收端：在途与到了等着按序写入的块合计至多 8 块
    expect(pulled.maxInFlight).toBeLessThanOrEqual(8);
    expect(pulled.maxHeldChunks).toBeLessThanOrEqual(8);
    // 供块端：每块只读一次，已读出、尚未交给 socket 的块至多 8 块。交出之后还在 socket 写缓冲里的应答都对应接收端还没
    // 收到的请求，受上面的在途上限约束；写缓冲的排队字节只记进报告
    expect((await alice.call({ method: 'stats' })).reads).toBe(chunks);
    expect(serving.maxServing).toBeLessThanOrEqual(8);
    for (const mib of growth) expect(mib).toBeLessThan(LIVE_GROWTH_LIMIT_MIB);
  });

  test('传到一半对端掉线：半成品文件留在磁盘上，重新拨号后只拉其余的块，结果一致', async () => {
    const first = spawn('alice');
    const bob = spawn('bob');
    const { manifest } = await first.call({ method: 'hold-streamed', file: LARGE }, LARGE_CALL_MS);
    const chunks = manifest.chunkHashes.length;
    await expect(pair(first, bob, 'c1')).resolves.toEqual([{ peer: 'alice' }, { peer: 'bob' }]);
    await bob.call({ method: 'start-disk-pull', connectionIds: ['c1'], manifest, options: { writeDelayMs: 1 } });
    await bob.call({ method: 'wait-pulled-chunks', chunks: Math.ceil(chunks / 2) }, LARGE_CALL_MS);
    // 对端掉线：alice 的进程直接结束，不是会话层的正常结束
    first.kill();
    const interrupted = await bob.call({ method: 'finish-disk-pull' }, LARGE_CALL_MS);
    expect(interrupted.outcome).toBe('failed');
    const kept = await bob.call({ method: 'disk-state', contentHash: manifest.contentHash });
    expect(kept).toEqual({ published: false, partial: true, storedChunks: interrupted.fetchedChunks });
    expect(kept.storedChunks).toBeGreaterThanOrEqual(Math.ceil(chunks / 2));

    // 同一台设备重新上线、仍持有这个文件；bob 重新拨号，从磁盘上已有的块接着拉
    const again = spawn('alice');
    await again.call({ method: 'hold-streamed', file: LARGE }, LARGE_CALL_MS);
    await expect(pair(again, bob, 'c2')).resolves.toEqual([{ peer: 'alice' }, { peer: 'bob' }]);
    await Promise.all([again.call({ method: 'memory-start' }), bob.call({ method: 'memory-start' })]);
    const resumed = await pullToDisk(bob, ['c2'], manifest, { writeDelayMs: 1, resume: true, concurrency: 8 });
    const growth = await memoryGrowth([again, bob]);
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
    expect((await again.call({ method: 'stats' })).reads).toBe(resumed.fetchedChunks);
    expect(resumed.maxHeldChunks).toBeLessThanOrEqual(8);
    expect(await bob.call({ method: 'disk-state', contentHash: manifest.contentHash })).toEqual({
      published: true,
      partial: false,
      storedChunks: chunks
    });
    for (const mib of growth) expect(mib).toBeLessThan(LIVE_GROWTH_LIMIT_MIB);
  });

  test('传输中取消：不再向对端要块，半成品文件删掉，没有发布，会话照常', async () => {
    const { alice, bob } = await connectedPair();
    const { manifest } = await alice.call({ method: 'hold-streamed', file: LARGE }, LARGE_CALL_MS);
    const cancelled = await pullToDisk(bob, [CONNECTION_ID], manifest, { cancelAfterChunks: 1000 });
    expect(cancelled).toMatchObject({ outcome: 'cancelled', digest: null, error: 'cancelled by the acceptance test' });
    // 取消时已经到手、排在窗口里的块（至多 8 块）照样写完，之后不再写
    expect(cancelled.fetchedChunks).toBeGreaterThanOrEqual(1000);
    expect(cancelled.fetchedChunks).toBeLessThanOrEqual(1000 + 8);
    expect(await bob.call({ method: 'disk-state', contentHash: manifest.contentHash })).toEqual({
      published: false,
      partial: false,
      storedChunks: 0
    });
    // 传输结束时供块端被要过的块不超过取消时的窗口
    expect((await alice.call({ method: 'stats' })).reads).toBeLessThanOrEqual(1000 + 8);
    expect((await bob.call({ method: 'stats' })).states).toEqual({ [CONNECTION_ID]: 'ready' });
  });

  test('传输中写失败：按存储故障结束、不再重拉，半成品文件删掉，没有发布，会话照常', async () => {
    const { alice, bob } = await connectedPair();
    const { manifest } = await alice.call({ method: 'hold-streamed', file: LARGE }, LARGE_CALL_MS);
    const failed = await pullToDisk(bob, [CONNECTION_ID], manifest, { failWriteAt: 1000 });
    expect(failed).toMatchObject({
      outcome: 'failed',
      digest: null,
      fetchedChunks: 1000,
      error: 'failed to persist chunk 1000: injected write failure at chunk 1000'
    });
    expect(await bob.call({ method: 'disk-state', contentHash: manifest.contentHash })).toEqual({
      published: false,
      partial: false,
      storedChunks: 0
    });
    expect((await alice.call({ method: 'stats' })).reads).toBeLessThanOrEqual(1000 + 8);
    expect((await bob.call({ method: 'stats' })).states).toEqual({ [CONNECTION_ID]: 'ready' });
  });
});
