/**
 * 服务器副本的续传读取（POOL-US-501）：本机已有的块从本机读，只向服务器请求缺的那几段。
 *
 * @remarks
 * `downloadP2PFile` 的回退契约要一条从 0 号块开始的完整流，由它逐块复核并累计整份哈希。
 * 这里把两边拼成那条流，协议层不需要知道哪些字节没有经过网络。没有在线来源时协议层直接走服务器、不先复核本机的块，
 * 所以本机的块在拼进去之前由 {@link KeptChunks.read} 复核，不符的当作缺块向服务器要。
 */

/** 连续的一段块：`[first, end)`。 */
export interface ChunkRun {
  readonly first: number;
  readonly end: number;
}

/** 本机已有的块。 */
export interface KeptChunks {
  has(index: number): boolean;
  /** 读一块并复核；不符时抛错，并且 {@link KeptChunks.has} 随即为 false。 */
  read(index: number): Promise<Uint8Array>;
}

/** 字节区间：`[start, end)`。 */
export interface ByteRange {
  readonly start: number;
  readonly end: number;
}

/** 服务器副本的请求。 */
export interface ServerCopyRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

/**
 * 读本机的一块；没有，或复核不过时为 null。
 *
 * @throws 读盘故障：这时块仍算在本机，换服务器重下救不回磁盘
 */
const readKept = async (kept: KeptChunks, index: number): Promise<Uint8Array | null> => {
  if (!kept.has(index)) return null;
  try {
    return await kept.read(index);
  } catch (error) {
    if (kept.has(index)) throw error;
    return null;
  }
};

/**
 * 拼出整份文件的明文流。
 *
 * @param chunkCount - 文件的块数
 * @param kept - 本机已有的块；连续几块没有或复核不过时合成一段，只请求一次（每次请求都占下载额度）
 * @param open - 取服务器副本里连续的一段块（明文）；读到那一段时才调用
 */
export const resumedContent = (
  chunkCount: number,
  kept: KeptChunks,
  open: (run: ChunkRun) => Promise<ReadableStream<Uint8Array>>
): ReadableStream<Uint8Array> => {
  let position = 0;
  /** 已复核、排在服务器那一段后面的本机块。 */
  let ahead: Uint8Array | null = null;
  let remote: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let stopped = false;

  const openRemote = async (run: ChunkRun): Promise<void> => {
    const stream = await open(run);
    // 等响应的时候已经取消：没有人会读它，直接放掉
    if (stopped) await stream.cancel();
    else remote = stream.getReader();
  };
  /** 往后找下一块复核通过的本机块；一直没有就到文件末尾。 */
  const takeKept = async (): Promise<Uint8Array | null> => {
    while (position < chunkCount) {
      const bytes = await readKept(kept, position);
      position += 1;
      if (bytes) return bytes;
    }
    return null;
  };
  const readRemote = async (reader: ReadableStreamDefaultReader<Uint8Array>): Promise<Uint8Array | null> => {
    const { done, value } = await reader.read();
    if (!done) return value;
    remote = null;
    return null;
  };
  const next = async (): Promise<Uint8Array | null> => {
    while (!stopped) {
      const bytes = remote && (await readRemote(remote));
      if (bytes) return bytes;
      if (ahead) {
        const local = ahead;
        ahead = null;
        return local;
      }
      if (position >= chunkCount) return null;
      const first = position;
      ahead = await takeKept();
      const end = ahead ? position - 1 : position;
      if (end > first) await openRemote({ first, end });
    }
    return null;
  };

  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const bytes = await next();
        if (stopped) return;
        if (bytes) controller.enqueue(bytes);
        else controller.close();
      },
      async cancel(reason) {
        stopped = true;
        await remote?.cancel(reason);
      }
    },
    { highWaterMark: 0 }
  );
};

/** 应答哪里不对；没问题时为 null。整份或错位的应答拼进来只会得到一份坏文件，所以要求正好是这一段。 */
const problemOf = (response: Response, span: string | null): string | null => {
  if (!response.ok) return `server fallback responded ${response.status}`;
  if (!span) return null;
  if (response.status !== 206) return `server fallback ignored the requested range (${response.status})`;
  const actual = response.headers.get('content-range');
  if (!actual) return 'server fallback sent a partial response without content-range';
  return actual.startsWith(`bytes ${span}/`) ? null : `server fallback sent ${actual} instead of bytes ${span}`;
};

/**
 * 取服务器副本，或其中的一段字节。
 *
 * @param range - 只要这一段；null 为整份
 * @throws Error 服务器拒绝，或回的不是要的那一段
 */
export const fetchServerRange = async (
  { url, headers, signal }: ServerCopyRequest,
  range: ByteRange | null,
  fetcher: typeof fetch = fetch
): Promise<ReadableStream<Uint8Array>> => {
  const span = range && `${range.start}-${range.end - 1}`;
  const response = await fetcher(url, {
    headers: span ? { ...headers, range: `bytes=${span}` } : headers,
    signal,
    redirect: 'error'
  });
  const problem = problemOf(response, span);
  if (!problem && response.body) return response.body;
  await response.body?.cancel();
  throw new Error(problem ?? 'server fallback responded without a body');
};
