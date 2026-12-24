// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { fetchServerRange, resumedContent, type ChunkRun, type KeptChunks } from './server-copy';

const CHUNKS = [[1, 2], [3, 4], [5, 6], [7, 8], [9]].map(values => new Uint8Array(values));

const streamOf = (...parts: readonly Uint8Array[]): ReadableStream<Uint8Array> =>
  new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    }
  });
const kept = (...indexes: readonly number[]): KeptChunks => ({
  has: index => indexes.includes(index),
  read: vi.fn(async (index: number) => CHUNKS[index] as Uint8Array)
});
const server = () =>
  vi.fn(async ({ first, end }: ChunkRun): Promise<ReadableStream<Uint8Array>> => streamOf(...CHUNKS.slice(first, end)));
const collect = async (stream: ReadableStream<Uint8Array>): Promise<number[]> => [
  ...new Uint8Array(await new Response(stream as ReadableStream<Uint8Array<ArrayBuffer>>).arrayBuffer())
];
const WHOLE = [1, 2, 3, 4, 5, 6, 7, 8, 9];

describe('resumedContent 拼出整份文件', () => {
  it('本机一块都没有：只向服务器要一次整份', async () => {
    const open = server();
    expect(await collect(resumedContent(5, kept(), open))).toEqual(WHOLE);
    expect(open.mock.calls).toEqual([[{ first: 0, end: 5 }]]);
  });

  it('本机有的块从本机读，缺的每一段各向服务器要一次', async () => {
    const open = server();
    const local = kept(0, 1, 3);
    expect(await collect(resumedContent(5, local, open))).toEqual(WHOLE);
    expect(open.mock.calls).toEqual([[{ first: 2, end: 3 }], [{ first: 4, end: 5 }]]);
    expect(vi.mocked(local.read).mock.calls).toEqual([[0], [1], [3]]);
  });

  it('全都在本机时不找服务器', async () => {
    const open = server();
    expect(await collect(resumedContent(5, kept(0, 1, 2, 3, 4), open))).toEqual(WHOLE);
    expect(open).not.toHaveBeenCalled();
  });

  it('本机的一块复核不过：当作缺块向服务器要，和后面缺的连成一段', async () => {
    const open = server();
    const present = new Set([0, 1, 4]);
    const local: KeptChunks = {
      has: index => present.has(index),
      read: async index => {
        if (index !== 1) return CHUNKS[index] as Uint8Array;
        present.delete(index);
        throw new Error('chunk 1 on this device does not match the manifest');
      }
    };
    expect(await collect(resumedContent(5, local, open))).toEqual(WHOLE);
    expect(open.mock.calls).toEqual([[{ first: 1, end: 4 }]]);
  });

  it('相邻两块都复核不过：合成一段只请求一次，后面复核通过的块仍用本机的', async () => {
    const open = server();
    const present = new Set([0, 1, 2, 3, 4]);
    const local: KeptChunks = {
      has: index => present.has(index),
      read: async index => {
        if (index !== 1 && index !== 2) return CHUNKS[index] as Uint8Array;
        present.delete(index);
        throw new Error(`chunk ${index} on this device does not match the manifest`);
      }
    };
    expect(await collect(resumedContent(5, local, open))).toEqual(WHOLE);
    expect(open.mock.calls).toEqual([[{ first: 1, end: 3 }]]);
  });

  it('读本机的块时磁盘出错：流报错，不拿服务器的字节掩盖', async () => {
    const open = server();
    const failing: KeptChunks = { has: () => true, read: () => Promise.reject(new Error('磁盘读取失败')) };
    await expect(collect(resumedContent(5, failing, open))).rejects.toThrow('磁盘读取失败');
    expect(open).not.toHaveBeenCalled();
  });

  it('服务器中途断开：流报错，已经给出的块不收回', async () => {
    let reads = 0;
    const broken = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          reads += 1;
          if (reads === 1) controller.enqueue(CHUNKS[1] as Uint8Array);
          else controller.error(new Error('连接中断'));
        }
      },
      { highWaterMark: 0 }
    );
    const reader = resumedContent(3, kept(0), async () => broken).getReader();
    expect((await reader.read()).value).toEqual(CHUNKS[0]);
    expect((await reader.read()).value).toEqual(CHUNKS[1]);
    await expect(reader.read()).rejects.toThrow('连接中断');
  });

  it('取消时释放正在读的服务器响应，也不再开下一段', async () => {
    const cancel = vi.fn();
    const open = vi.fn(async () => new ReadableStream<Uint8Array>({ cancel }));
    const reader = resumedContent(3, kept(1), open).getReader();
    const pending = reader.read();
    await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());
    await reader.cancel('停止');
    await expect(pending).resolves.toEqual({ done: true, value: undefined });
    expect(cancel).toHaveBeenCalledExactlyOnceWith('停止');
    expect(open).toHaveBeenCalledOnce();
  });

  it('取消发生在响应到达之前：到了也立刻放掉', async () => {
    const cancel = vi.fn();
    let respond: (stream: ReadableStream<Uint8Array>) => void = () => undefined;
    const open = vi.fn(() => new Promise<ReadableStream<Uint8Array>>(resolve => (respond = resolve)));
    const reader = resumedContent(3, kept(), open).getReader();
    const pending = reader.read();
    await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());
    await reader.cancel('停止');
    respond(new ReadableStream<Uint8Array>({ cancel }));
    await pending;
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
  });
});

describe('fetchServerRange', () => {
  const request = { url: '/api/files/x', headers: { authorization: 'Bearer t' } } as const;
  const respond = (status: number, body: Uint8Array<ArrayBuffer>, headers: HeadersInit = {}) =>
    vi.fn<typeof fetch>(async () => new Response(body, { status, headers }));
  const bytes = new Uint8Array([3, 4]);

  it('整份：不带 Range，不跟随重定向', async () => {
    const fetcher = respond(200, bytes);
    expect(await collect(await fetchServerRange(request, null, fetcher))).toEqual([3, 4]);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('/api/files/x', {
      headers: { authorization: 'Bearer t' },
      redirect: 'error',
      signal: undefined
    });
  });

  it('一段：带 Range，要求 206 且正好是这一段', async () => {
    const fetcher = respond(206, bytes, { 'content-range': 'bytes 2-3/9' });
    expect(await collect(await fetchServerRange(request, { start: 2, end: 4 }, fetcher))).toEqual([3, 4]);
    expect(fetcher.mock.calls[0]?.[1]?.headers).toEqual({ authorization: 'Bearer t', range: 'bytes=2-3' });
  });

  it.each([
    [200, {}, '200'],
    [206, { 'content-range': 'bytes 0-1/9' }, 'bytes 0-1/9'],
    [206, {}, 'content-range']
  ])('回的不是要的那一段（%i %o）：报错并放掉响应', async (status, headers, reason) => {
    const fetcher = respond(status, bytes, headers as Record<string, string>);
    await expect(fetchServerRange(request, { start: 2, end: 4 }, fetcher)).rejects.toThrow(reason);
    const response = (await fetcher.mock.results[0]?.value) as Response;
    expect(response.bodyUsed).toBe(true);
  });

  it('服务器拒绝时报出状态码', async () => {
    await expect(fetchServerRange(request, null, respond(429, bytes))).rejects.toThrow('server fallback responded 429');
  });
});
