/**
 * 用例侧的「抓包」：夹在两个对端进程之间的 TCP 转发器，字节原样转发，同时按方向记下线上的全部字节。
 *
 * @remarks
 * 两个对端进程之间是真实的 TLS 连接，转发器不参与握手、也拿不到密钥：它看到的就是网络上的人能看到的。
 */
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';

/** TLS 记录的内容类型（RFC 5246 §6.2.1）。 */
export const TLS_CONTENT = {
  changeCipherSpec: 20,
  alert: 21,
  handshake: 22,
  applicationData: 23
} as const;

/** 一条 TLS 记录的记录头。 */
export interface TlsRecord {
  /** 内容类型，见 {@link TLS_CONTENT}。 */
  readonly type: number;
  /** 记录层版本号，例如 TLS 1.2 为 `0x0303`。 */
  readonly version: number;
  /** 记录体的字节数。 */
  readonly length: number;
}

/** 一条被转发的连接在两个方向上的字节。 */
export interface WireCapture {
  /** 拨号端 → 监听端。 */
  readonly fromDialer: Buffer;
  /** 监听端 → 拨号端。 */
  readonly fromListener: Buffer;
}

/**
 * 把一个方向上的字节按 TLS 记录切开。
 *
 * @throws Error 字节流不是首尾相接的 TLS 记录（尾部不足一个记录头，或记录体超出抓到的字节）
 */
export const tlsRecords = (stream: Buffer): TlsRecord[] => {
  const records: TlsRecord[] = [];
  let offset = 0;
  while (offset < stream.length) {
    if (stream.length - offset < 5) throw new Error(`${stream.length - offset} trailing bytes are not a TLS record`);
    const record = {
      type: stream[offset],
      version: stream.readUInt16BE(offset + 1),
      length: stream.readUInt16BE(offset + 3)
    };
    if (offset + 5 + record.length > stream.length)
      throw new Error(`TLS record at byte ${offset} runs past the capture`);
    records.push(record);
    offset += 5 + record.length;
  }
  return records;
};

/** TCP 转发器：拨号端连 {@link WireTap.listen} 返回的端口，字节原样转给监听端，两个方向都记下来。 */
export class WireTap {
  readonly #fromDialer: Buffer[] = [];
  readonly #fromListener: Buffer[] = [];
  readonly #sockets = new Set<Socket>();
  #server: Server | undefined;

  /** 开始监听，把收到的连接转发到本机的 `targetPort`；返回拨号端应连的端口。 */
  listen(targetPort: number): Promise<number> {
    const server = createServer(dialer => {
      const listener = connect(targetPort, '127.0.0.1');
      this.#relay(dialer, listener, this.#fromDialer);
      this.#relay(listener, dialer, this.#fromListener);
    });
    this.#server = server;
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
    });
  }

  /** 到目前为止线上的全部字节。 */
  captured(): WireCapture {
    return { fromDialer: Buffer.concat(this.#fromDialer), fromListener: Buffer.concat(this.#fromListener) };
  }

  /** 断开所有转发中的连接并停止监听；可重复调用。 */
  close(): void {
    for (const socket of this.#sockets) socket.destroy();
    this.#server?.close();
  }

  /** 单向转发并记录；一端出错或关闭时关掉另一端，两个对端看到的与真实链路断开时一样。 */
  #relay(from: Socket, to: Socket, record: Buffer[]): void {
    this.#sockets.add(from);
    from.on('data', (chunk: Buffer) => record.push(chunk));
    from.pipe(to);
    from.on('error', () => to.destroy());
    from.on('close', () => to.destroy());
  }
}
