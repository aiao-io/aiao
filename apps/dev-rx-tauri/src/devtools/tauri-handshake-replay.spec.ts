/**
 * @fileoverview 不开窗口，按 `devtools-smoke` 在 macOS 上偶发红的那次中继次序重放握手。
 *
 * @remarks
 * # 红日志里看得到的
 *
 * 中继时间线是 `PROTOCOL_HELLO`（面板）→ `HANDSHAKE`（主窗口，旧式）→ `PROTOCOL_HELLO`（面板补发），
 * 之后只剩面板的一条 `GET_BRANCHES`，到 2,324 ms 那一行被断言消息截断。两条 HELLO 在 Rust 侧都记成
 * 「已投递」。调试窗口里的驱动听到了 connector 的第一帧，此后 15 秒却没看到任何 v2 帧：要约一直没来。
 *
 * # 源码里查得到的：`listen()` resolve 之后仍有一段收不到
 *
 * 它只说明 Rust 侧登记好了。真正接事件的那段脚本要另外送进页面（以下按 tauri 2.13.0、
 * tao 0.38.0、wry 0.58.2 的源码）：
 *
 * - `plugin:event|listen` 是异步命令，在工作线程上跑。它把装监听的脚本排进事件循环队列，
 *   macOS 上这条队列要等主线程空闲才处理；它的应答不经过这条队列，所以可以先到页面。
 * - `devtools_message` 是同步命令，在主线程上跑，`emit_to` 当场执行，不排队。
 *
 * 主线程正忙时，后者就会越过前者：页面里还没有监听，那一帧直接消失，事件也不重放。
 *
 * # 只是推断的：那一次红就是这样来的
 *
 * 没有直接看到 HELLO 被丢掉，依据只有「要约一直没来」。监听登记直接失败也会是同样的表现：那时
 * transport 只打一条错误日志，握手照样出门。红日志被截断，这一种没能排除。
 * 所以下面的用例守的是「有这个次序，也要握得上 v2」，不证明那一次的成因。
 *
 * {@link FakeTauri} 只建模这一条性质，其余全是产品代码：两侧 transport、面板端点服务、connector 端点。
 */

import {
  createDevToolsConnectorEndpoint,
  createMessage,
  createSystemClock,
  type DevToolsConnectorEndpoint
} from '@aiao/rx-devtools';
import { createFakeProviders } from '@aiao/rx-devtools/testing-providers';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DEVTOOLS_TRANSPORT, DevToolsEndpointService } from '@modules/rx-devtools-panel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTauriConnectorTransport } from './tauri-connector-transport';
import { DEVTOOLS_WINDOW_LABEL, MAIN_WINDOW_LABEL } from './tauri-relay-nodes';
import { TauriTransportService } from './tauri-transport.service';

type Handler = (event: { payload: unknown }) => void;

/** Rust 侧登记表里的一行。 */
interface Registration {
  readonly id: number;
  readonly label: string;
  readonly event: string;
}

/** 替身运行时：登记表在 Rust 侧，监听在页面侧，两者之间隔着一条要等主线程空闲的队列。 */
class FakeTauri {
  readonly #registry: Registration[] = [];
  readonly #installed = new Map<number, Handler>();
  readonly #queue: (() => void)[] = [];
  #busy = false;
  #nextId = 1;

  /** 中继时间线，形如 `main:HANDSHAKE`；与真实探针的 `relay-received` 行一一对应。 */
  readonly relayed: string[] = [];

  /** 主线程忙起来：此后排队的脚本都不执行。 */
  block(): void {
    this.#busy = true;
  }

  /** 主线程空闲：按先进先出执行积压的脚本。 */
  idle(): void {
    this.#busy = false;
    for (const task of this.#queue.splice(0)) task();
  }

  /** `plugin:event|listen`：异步命令，装监听的脚本排队，应答不排队。 */
  listen(label: string, event: string, handler: Handler): Promise<() => void> {
    const id = this.#nextId++;
    this.#post(() => this.#installed.set(id, handler));
    this.#registry.push({ id, label, event });
    return Promise.resolve(() => void this.#installed.delete(id));
  }

  /** `plugin:event|emit_to`：异步命令，投递同样排队。 */
  emitTo(label: string, event: string, payload: unknown): Promise<void> {
    const deliver = this.#delivery(label, event, payload);
    this.#post(deliver);
    return Promise.resolve();
  }

  /** `devtools_message`：同步命令，在主线程上当场投递，不排队。 */
  relay(payload: string): Promise<void> {
    const frame = JSON.parse(payload) as { type: string; direction: string };
    const fromMain = frame.direction === 'page-to-devtools' || frame.direction === 'connector-to-panel';
    this.relayed.push(`${fromMain ? MAIN_WINDOW_LABEL : DEVTOOLS_WINDOW_LABEL}:${frame.type}`);
    this.#delivery(fromMain ? DEVTOOLS_WINDOW_LABEL : MAIN_WINDOW_LABEL, 'devtools:message', payload)();
    return Promise.resolve();
  }

  /** 收件名单在投递那一刻按登记表取；页面里还没装上的监听收不到，也没有报错。 */
  #delivery(label: string, event: string, payload: unknown): () => void {
    const ids = this.#registry.filter(row => row.label === label && row.event === event).map(row => row.id);
    return () => {
      for (const id of ids) this.#installed.get(id)?.({ payload });
    };
  }

  #post(task: () => void): void {
    if (this.#busy) this.#queue.push(task);
    else task();
  }
}

let tauri: FakeTauri;
/** 正在跑哪一扇窗口的代码；两侧都经 `getCurrentWebviewWindow()` 认自己。 */
let currentLabel: string;

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (_command: string, args: { payload: string }) => tauri.relay(args.payload)
}));
vi.mock('@tauri-apps/api/event', () => ({
  emitTo: (label: string, event: string, payload: unknown) => tauri.emitTo(label, event, payload)
}));
vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => {
    const label = currentLabel;
    return { label, listen: (event: string, handler: Handler) => tauri.listen(label, event, handler) };
  }
}));

/** 打开调试窗口：真实的 Tauri transport 加真实的面板端点服务。 */
const openPanel = (): DevToolsEndpointService => {
  currentLabel = DEVTOOLS_WINDOW_LABEL;
  return TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      { provide: DEVTOOLS_TRANSPORT, useExisting: TauriTransportService },
      DevToolsEndpointService
    ]
  }).inject(DevToolsEndpointService);
};

/** 主窗口里的 connector：接线与 `connector.ts` 相同，先订阅入站，再发旧式握手。 */
const startConnector = (): DevToolsConnectorEndpoint => {
  currentLabel = MAIN_WINDOW_LABEL;
  const transport = createTauriConnectorTransport();
  const endpoint = createDevToolsConnectorEndpoint({
    send: message => transport.send(message),
    clock: createSystemClock(),
    capability: 'full',
    mutationPolicy: 'allow',
    providers: createFakeProviders({ runtime: 'tauri' }),
    legacyHandshake: createMessage('HANDSHAKE', 'page-to-devtools', null, 0)
  });
  transport.subscribe(frame => endpoint.receive(frame));
  endpoint.start();
  return endpoint;
};

/** 排空微任务与零延时任务（Angular 的 effect 调度也在其中），不推进决策窗口。 */
const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(50);

/** 面板的 1,000 ms 决策窗口早已过去。 */
const pastNegotiationWindow = (): Promise<unknown> => vi.advanceTimersByTimeAsync(2_000);

describe('握手重放：监听脚本还没装进页面时的先后次序', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    tauri = new FakeTauri();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
  });

  it('红日志的中继次序，假定主窗口登记监听时主线程正忙：两端仍然协商到 v2', async () => {
    const panel = openPanel();
    await settle();
    expect(tauri.relayed, '面板就绪后的第一条 HELLO').toEqual(['rx-devtools:PROTOCOL_HELLO']);

    tauri.block();
    const connector = startConnector();
    await settle();
    tauri.idle();
    await pastNegotiationWindow();

    expect(panel.state(), `中继时间线：${tauri.relayed.join(' → ')}`).toBe('v2');
    expect(connector.sessionOpen).toBe(true);
    expect(tauri.relayed).toEqual([
      'rx-devtools:PROTOCOL_HELLO',
      'main:HANDSHAKE',
      'rx-devtools:PROTOCOL_HELLO',
      'main:HANDSHAKE',
      'rx-devtools:HANDSHAKE_ACK'
    ]);
  });

  it('镜像的次序：主窗口先就绪，调试窗口登记监听时主线程正忙，两端仍然协商到 v2', async () => {
    const connector = startConnector();
    await settle();

    tauri.block();
    const panel = openPanel();
    await settle();
    tauri.idle();
    await pastNegotiationWindow();

    expect(panel.state(), `中继时间线：${tauri.relayed.join(' → ')}`).toBe('v2');
    expect(connector.sessionOpen).toBe(true);
  });

  it('主线程一直空闲时，照常协商到 v2', async () => {
    const panel = openPanel();
    await settle();
    const connector = startConnector();
    await pastNegotiationWindow();

    expect(panel.state()).toBe('v2');
    expect(connector.sessionOpen).toBe(true);
  });
});
