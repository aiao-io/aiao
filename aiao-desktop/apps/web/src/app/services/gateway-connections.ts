import { Injectable, signal } from '@angular/core';

export type GatewayFrame = Record<string, unknown> & { kind: string };
export type GatewayLoss = 'rejected' | 'unreachable' | 'disconnected' | 'failed';
type Channel = 'coding' | 'terminal' | 'files';
interface Listener {
  receive(frame: GatewayFrame): void;
  lost(reason: GatewayLoss): void;
}
export interface GatewayConnection {
  readonly opened: Promise<void>;
  send(frame: object): boolean;
  reconnect(): boolean;
  close(): void;
}

/** 帧按前缀分派：`shell_` 给终端，`files_` 给远程文件（ADESK-US-219），其余给编码会话。 */
export function channelOf(kind: string): Channel {
  if (kind.startsWith('shell_')) return 'terminal';
  if (kind.startsWith('files_')) return 'files';
  return 'coding';
}

function readFrame(value: unknown): value is GatewayFrame {
  return value !== null && typeof value === 'object' && 'kind' in value && typeof value.kind === 'string';
}

class GatewayTransport {
  private readonly listeners = new Map<Channel, Listener>();
  private lifetime?: AbortController;
  private timeout?: ReturnType<typeof setTimeout>;
  private socket?: WebSocket;
  private token?: string;
  readonly ready = signal<GatewayFrame | null>(null);

  constructor(
    private readonly origin: string,
    private readonly release: () => void
  ) {}

  add(channel: Channel, listener: Listener, code: string): GatewayConnection | undefined {
    if (this.listeners.has(channel)) return;
    const existing = this.listeners.size > 0;
    if (existing && !this.ready()) return;
    this.listeners.set(channel, listener);
    const opened =
      existing ?
        Promise.resolve().then(() => {
          const ready = this.ready();
          if (ready && this.listeners.get(channel) === listener) listener.receive(ready);
        })
      : this.pair(code);
    return {
      opened,
      send: frame => this.listeners.get(channel) === listener && this.send(frame),
      reconnect: () => this.listeners.get(channel) === listener && this.reconnect(),
      close: () => {
        if (this.listeners.get(channel) !== listener) return;
        this.listeners.delete(channel);
        if (!this.listeners.size) {
          this.token = undefined;
          this.release();
          this.stop();
        } else if (channel === 'coding') this.send({ kind: 'coding_detach' });
      }
    };
  }

  private send(frame: object): boolean {
    const socket = this.socket;
    if (!socket || !this.ready() || socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 128 * 1024)
      return false;
    try {
      socket.send(JSON.stringify(frame));
      return true;
    } catch {
      return false;
    }
  }

  private stop(reason?: GatewayLoss): void {
    clearTimeout(this.timeout);
    this.lifetime?.abort();
    this.lifetime = undefined;
    this.socket?.close();
    this.socket = undefined;
    this.ready.set(null);
    if (reason === 'rejected') this.token = undefined;
    if (reason) for (const listener of this.listeners.values()) listener.lost(reason);
  }

  private begin(): AbortSignal {
    const lifetime = (this.lifetime = new AbortController());
    this.timeout = setTimeout(() => this.stop('unreachable'), 8000);
    return lifetime.signal;
  }

  private async pair(code: string) {
    const signal = this.begin();
    try {
      const response = await fetch(`${this.origin}/pair`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${code}` },
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        signal
      });
      if (signal.aborted) return;
      if (!response.ok) return this.stop(response.status === 401 ? 'rejected' : 'unreachable');
      const payload: { token?: unknown } | null = await response.json();
      if (signal.aborted) return;
      if (!payload || typeof payload.token !== 'string' || !payload.token || payload.token.length > 128)
        return this.stop('rejected');
      this.token = payload.token;
      this.openSocket(payload.token, signal);
    } catch {
      await Promise.resolve();
      if (!signal.aborted) this.stop('unreachable');
    }
  }

  private reconnect(): boolean {
    if (!this.token || this.lifetime) return false;
    try {
      this.openSocket(this.token, this.begin());
      return true;
    } catch {
      this.stop('unreachable');
      return false;
    }
  }

  private openSocket(token: string, signal: AbortSignal): void {
    const url = new URL('/chat', this.origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = (this.socket = new WebSocket(url.href));
    socket.addEventListener('open', () => socket.send(JSON.stringify({ kind: 'auth', token })), { once: true, signal });
    socket.addEventListener(
      'close',
      event => {
        const reason =
          event.code === 1008 ? 'rejected'
          : this.ready() ? 'disconnected'
          : 'unreachable';
        this.stop(reason);
      },
      { once: true, signal }
    );
    socket.addEventListener(
      'message',
      event => {
        try {
          const frame: unknown = JSON.parse(event.data);
          if (!readFrame(frame)) return this.stop('failed');
          if (frame.kind === 'ready') {
            clearTimeout(this.timeout);
            this.ready.set(frame);
            for (const listener of this.listeners.values()) listener.receive(frame);
          } else if (this.ready()) {
            this.listeners.get(channelOf(frame.kind))?.receive(frame);
          }
        } catch {
          this.stop('failed');
        }
      },
      { signal }
    );
  }
}

/** 同一桌面实例内，同一网关的聊天、终端与远程文件共享一条已授权的连接。 */
@Injectable({ providedIn: 'root' })
export class GatewayConnections {
  private readonly transports = signal<ReadonlyMap<string, GatewayTransport>>(new Map());

  isPaired(origin: string): boolean {
    return !!this.transports().get(origin)?.ready();
  }

  join(
    origin: string,
    code: string,
    channel: Channel,
    listener: Listener,
    reuse = true
  ): GatewayConnection | undefined {
    const existing = this.transports().get(origin);
    if (existing) return reuse ? existing.add(channel, listener, code) : undefined;
    if (!code) return;
    const transport = new GatewayTransport(origin, () =>
      this.transports.update(previous => {
        const next = new Map(previous);
        next.delete(origin);
        return next;
      })
    );
    this.transports.update(previous => new Map(previous).set(origin, transport));
    return transport.add(channel, listener, code);
  }
}
