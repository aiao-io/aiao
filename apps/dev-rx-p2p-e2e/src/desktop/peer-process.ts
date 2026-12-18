/** 用例侧的对端进程句柄：派生 `peer.ts`，经 IPC 下指令、收通知。 */
import { fork, type ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CALL_DEADLINE_MS, withinDeadline } from '../shared/deadline.ts';
import type { PeerName } from '../shared/fixtures.ts';
import type { PeerCommand, PeerEvent, PeerReply, PeerRequest, PeerResults } from './protocol.ts';

const PEER_SCRIPT = fileURLToPath(new URL('./peer.ts', import.meta.url));

type EventName = PeerEvent['event'];

interface Waiter<T> {
  readonly resolve: (value: T) => void;
  readonly reject: (error: Error) => void;
}

/** 一个对端进程，带一个只属于它的落盘目录（落盘拉取写在这里）。 */
export class PeerProcess {
  readonly #name: PeerName;
  readonly #disk: string;
  readonly #child: ChildProcess;
  readonly #exited: Promise<void>;
  readonly #replies = new Map<number, Waiter<unknown>>();
  readonly #received: PeerEvent[] = [];
  readonly #eventWaiters: Array<{ readonly event: EventName } & Waiter<PeerEvent>> = [];
  #sequence = 0;
  #failure: Error | undefined;

  /**
   * @param name - 设备名，决定对端进程的身份
   * @param flags - 透传给 `peer.ts` 的开关，例如 `--probe`
   */
  constructor(name: PeerName, flags: readonly string[] = []) {
    this.#name = name;
    this.#disk = mkdtempSync(join(tmpdir(), `p2p-acceptance-${name}-`));
    // 不继承 Playwright worker 的 execArgv（其中有它自己的模块加载器）：对端进程是一个干净的 node，
    // 只多开两个 V8 开关：量存活内存之前先强制回收，回收时当场释放死掉的 ArrayBuffer 底层存储。
    this.#child = fork(PEER_SCRIPT, [name, `--disk=${this.#disk}`, ...flags], {
      execArgv: ['--expose-gc', '--no-concurrent-array-buffer-sweeping'],
      stdio: ['ignore', 'inherit', 'inherit', 'ipc']
    });
    this.#exited = new Promise(resolve => this.#child.once('exit', () => resolve()));
    this.#child.on('message', message => this.#receive(message as PeerReply | PeerEvent));
    this.#child.once('exit', code => this.#fail(new Error(`peer ${name} exited with code ${code}`)));
  }

  /** 下一条指令并等结果；对端进程报错、退出，或 IPC 上超过 `ms` 没有回复时拒绝。 */
  call<M extends PeerCommand['method']>(
    command: Extract<PeerCommand, { method: M }>,
    ms = CALL_DEADLINE_MS
  ): Promise<PeerResults[M]> {
    if (this.#failure) return Promise.reject(this.#failure);
    const request: PeerRequest = { id: this.#sequence++, command };
    const reply = new Promise<PeerResults[M]>((resolve, reject) => {
      this.#replies.set(request.id, { resolve: value => resolve(value as PeerResults[M]), reject });
      this.#child.send(request);
    });
    return withinDeadline(reply, `peer ${this.#name}: ${command.method}`, ms);
  }

  /** 等下一条指定的通知；在等之前已经到达的也算，迟迟不来时拒绝。 */
  nextEvent<E extends EventName>(event: E): Promise<Extract<PeerEvent, { event: E }>> {
    const index = this.#received.findIndex(item => item.event === event);
    if (index >= 0) return Promise.resolve(this.#received.splice(index, 1)[0] as Extract<PeerEvent, { event: E }>);
    if (this.#failure) return Promise.reject(this.#failure);
    const arrival = new Promise<Extract<PeerEvent, { event: E }>>((resolve, reject) =>
      this.#eventWaiters.push({ event, resolve: value => resolve(value as Extract<PeerEvent, { event: E }>), reject })
    );
    return withinDeadline(arrival, `peer ${this.#name}: event ${event}`);
  }

  /** 结束对端进程（掉线）；可重复调用。 */
  kill(): void {
    this.#child.kill();
  }

  /** 结束对端进程，等它退出后删掉它的落盘目录；可重复调用。 */
  async dispose(): Promise<void> {
    this.#child.kill();
    await this.#exited;
    await rm(this.#disk, { recursive: true, force: true });
  }

  #receive(message: PeerReply | PeerEvent): void {
    if (message.kind === 'event') return this.#deliver(message);
    const waiter = this.#replies.get(message.id);
    this.#replies.delete(message.id);
    if ('error' in message) waiter?.reject(new Error(message.error));
    else waiter?.resolve(message.result);
  }

  #deliver(event: PeerEvent): void {
    const index = this.#eventWaiters.findIndex(waiter => waiter.event === event.event);
    if (index < 0) {
      this.#received.push(event);
      return;
    }
    this.#eventWaiters.splice(index, 1)[0].resolve(event);
  }

  #fail(error: Error): void {
    this.#failure ??= error;
    for (const waiter of this.#replies.values()) waiter.reject(this.#failure);
    this.#replies.clear();
    for (const waiter of this.#eventWaiters.splice(0)) waiter.reject(this.#failure);
  }
}
