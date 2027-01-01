import { RX_DEVTOOLS_MESSAGE, type DevToolsConnectorNegotiationMessage } from '@aiao/rx-devtools';
import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTauriConnectorTransport } from './tauri-connector-transport';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
// 监听走的是**本窗口**的 `listen` 而不是全局 `listen`：全局那个注册的 target 是
// `EventTarget::Any`，会无视 Rust 侧的定向投递过滤收到所有帧（含本窗口自己发出的）。
// 桩跟着真实调用面走，否则单测会把一条已经修掉的缺陷继续当成正确行为钉住。
const listenMock = vi.fn();
vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: vi.fn(() => ({ label: 'main', listen: listenMock }))
}));
const emitToMock = vi.fn();
vi.mock('@tauri-apps/api/event', () => ({ emitTo: (...args: unknown[]) => emitToMock(...args) }));
/** 真实运行时会把 `emitTo(自己)` 送回本窗口已登记的监听；桩照做，transport 才认得出监听已经收得到。 */
const echoToSelf = (_label: string, event: string, payload: unknown): Promise<void> => {
  for (const [name, handler] of listenMock.mock.calls) if (name === event) handler({ payload });
  return Promise.resolve();
};

const invokeMock = vi.mocked(invoke);

describe('createTauriConnectorTransport', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(undefined);
    listenMock.mockReset();
    emitToMock.mockReset();
    emitToMock.mockImplementation(echoToSelf);
  });

  /**
   * connector 侧与面板侧走同一条 Rust 中继（`devtools_message` 命令），只是方向相反。
   * 命令名与参数形状必须与 Rust 侧逐字一致。
   */
  it('send 把消息序列化成 JSON 字符串交给 devtools_message 命令', async () => {
    const transport = createTauriConnectorTransport();
    // transport 只做 JSON 序列化、不解释 payload，这里给一帧最小 v2 信封即可。
    const message = { protocol: 2, type: 'PROTOCOL_HELLO', payload: { supportedVersions: [2] } };

    transport.send(message as unknown as DevToolsConnectorNegotiationMessage);
    // 没 `subscribe` 过时闸门是一个已 settle 的 promise，出站只差一个微任务。
    await vi.waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('devtools_message', { payload: JSON.stringify(message) })
    );
  });

  /**
   * # 出站不得早于入站登记（2026-09-09 的 devtools-smoke 红）
   *
   * `listen()` 是一条 IPC 往返；登记落定前 Rust 侧 `emit_to("main", …)` 找不到监听者，
   * 那一帧就地丢掉（事件不重放）。而 connector 的第一条出站帧是 eager legacy `HANDSHAKE`，
   * 面板收到它就补发 `PROTOCOL_HELLO` 并开 1,000 ms 决策窗口——空窗里丢掉那条 HELLO，
   * connector 就永远不发 v2 要约，面板落进**终态** `v1-facade`，v2 数据面整条不可用。
   *
   * 空窗宽度由**对端**的往返决定，本端无从预判，所以判据只能是「登记之前一帧都没出门」，
   * 而不是某个时长。
   */
  it('入站监听登记落定之前，一帧都不出门', async () => {
    const resolvers = new Map<string, (fn: () => void) => void>();
    listenMock.mockImplementation((event: string) => new Promise<() => void>(resolve => resolvers.set(event, resolve)));

    const transport = createTauriConnectorTransport();
    transport.subscribe(() => undefined);
    const handshake = { protocol: 1, type: 'HANDSHAKE', payload: null };
    transport.send(handshake as unknown as DevToolsConnectorNegotiationMessage);

    // 微任务排干：闸门没放行的话，这里 invoke 必须仍是零次。
    await Promise.resolve();
    await Promise.resolve();
    expect(invokeMock, 'eager 握手抢在入站监听登记之前出门了').not.toHaveBeenCalled();

    resolvers.get('devtools:message')?.(() => undefined);
    resolvers.get('devtools:peer-gone')?.(() => undefined);
    await vi.waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('devtools_message', { payload: JSON.stringify(handshake) })
    );
  });

  /**
   * 登记落定只说明 Rust 侧有了这一行，接事件的脚本可能还在等主线程空闲。
   * 次序与后果见 `tauri-handshake-replay.spec.ts`。
   */
  it('登记落定但还没证实收得到时，仍然一帧都不出门', async () => {
    listenMock.mockResolvedValue(() => undefined);
    emitToMock.mockResolvedValue(undefined);

    const transport = createTauriConnectorTransport();
    transport.subscribe(() => undefined);
    const handshake = { protocol: 1, type: 'HANDSHAKE', payload: null };
    transport.send(handshake as unknown as DevToolsConnectorNegotiationMessage);

    await vi.waitFor(() => expect(emitToMock).toHaveBeenCalledTimes(2));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(invokeMock, 'eager 握手抢在监听装好之前出门了').not.toHaveBeenCalled();

    for (const call of emitToMock.mock.calls) void echoToSelf(call[0], call[1], call[2]);
    await vi.waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('devtools_message', { payload: JSON.stringify(handshake) })
    );
  });

  /** 登记失败时闸门照样放行：发不出去只是把「监听挂了」变成第二种沉默。 */
  it('监听登记失败时仍然放行出站', async () => {
    listenMock.mockRejectedValue(new Error('listen failed'));

    const transport = createTauriConnectorTransport();
    transport.subscribe(() => undefined);
    const message = { protocol: 2, type: 'PROTOCOL_HELLO', payload: { supportedVersions: [2] } };
    transport.send(message as unknown as DevToolsConnectorNegotiationMessage);

    await vi.waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('devtools_message', { payload: JSON.stringify(message) })
    );
  });

  /**
   * subscribe 是异步注册：退订可能在注册完成前就来（init 后立刻 disconnect）。
   * 退订后 `listen` 才 settle 时，那一端必须立刻摘除。
   *
   * subscribe 现在注册**两条**监听：`devtools:message`（帧）与 `devtools:peer-gone`
   * （调试窗口销毁的讣告，US-905 AC#4/#5）。两条都必须被这同一个退订函数摘掉——
   * 漏掉后者的表征是窗口重开后收到两份讣告，而 connector 会据此关掉一个刚建好的 session。
   */
  it('subscribe 返回退订函数，注册完成前退订也能摘除两条监听', async () => {
    const unlistenFrames = vi.fn();
    const unlistenPeerGone = vi.fn();
    // 让两条 listen 都挂起，先拿到 subscribe 的退订函数再让它们 settle。
    const resolvers = new Map<string, (fn: () => void) => void>();
    listenMock.mockImplementation((event: string) => new Promise<() => void>(resolve => resolvers.set(event, resolve)));

    const transport = createTauriConnectorTransport();
    const unsubscribe = transport.subscribe(() => undefined);
    unsubscribe();

    resolvers.get('devtools:message')?.(unlistenFrames);
    resolvers.get('devtools:peer-gone')?.(unlistenPeerGone);
    await vi.waitFor(() => {
      expect(unlistenFrames).toHaveBeenCalledTimes(1);
      expect(unlistenPeerGone).toHaveBeenCalledTimes(1);
    });
  });

  it('subscribe 注册成功后，入站 payload 被解析回对象再交给回调', async () => {
    const unlisten = vi.fn();
    listenMock.mockResolvedValue(unlisten);

    const transport = createTauriConnectorTransport();
    const received: unknown[] = [];
    transport.subscribe(message => received.push(message));

    await vi.waitFor(() => expect(listenMock).toHaveBeenCalledWith('devtools:message', expect.any(Function)));
    const callback = listenMock.mock.calls[0][1] as (event: { payload: string }) => void;

    const frame = { protocol: 2, type: 'HANDSHAKE_ACK' };
    callback({ payload: JSON.stringify(frame) });
    expect(received).toEqual([frame]);
  });

  /**
   * # 握手之后的 v1 命令走「会话私有信道」，而不是总线（GET_BRANCHES 被丢弃的那条告警）
   *
   * connector 在总线上只放行 `PING`，其余 v1 命令必须从 `createSessionPort` 交出去的那个
   * 回调进来，否则就地丢弃并告警。Tauri 没有 `MessageChannel`，但 Rust 中继只认白名单 label，
   * 入站信道本来就是点对点的——所以「私有端口」在这里是一个**分流**：端口开着时，入站的
   * v1 帧交给端口回调；v2 帧不属于 v1 命令面，仍走总线回调。
   */
  describe('会话私有信道的分流', () => {
    const v1Command = {
      source: RX_DEVTOOLS_MESSAGE,
      direction: 'devtools-to-page',
      type: 'GET_BRANCHES',
      payload: null,
      timestamp: 0,
      sequence: 0
    };
    const v2Frame = { protocol: 2, type: 'REQUEST', sessionId: 's', payload: {} };

    async function subscribed() {
      listenMock.mockResolvedValue(() => undefined);
      const transport = createTauriConnectorTransport();
      const bus: unknown[] = [];
      transport.subscribe(message => bus.push(message));
      await vi.waitFor(() => expect(listenMock).toHaveBeenCalledWith('devtools:message', expect.any(Function)));
      const deliver = listenMock.mock.calls[0][1] as (event: { payload: string }) => void;
      return { transport, bus, emit: (frame: unknown) => deliver({ payload: JSON.stringify(frame) }) };
    }

    it('端口开着时，v1 命令交给端口回调，不进总线', async () => {
      const { transport, bus, emit } = await subscribed();
      const port: unknown[] = [];
      transport.createSessionPort(message => port.push(message));

      emit(v1Command);
      expect(port).toEqual([v1Command]);
      expect(bus).toEqual([]);
    });

    it('端口开着时，v2 帧仍走总线回调', async () => {
      const { transport, bus, emit } = await subscribed();
      const port: unknown[] = [];
      transport.createSessionPort(message => port.push(message));

      emit(v2Frame);
      expect(bus).toEqual([v2Frame]);
      expect(port).toEqual([]);
    });

    it('端口关掉之后，v1 命令回到总线（由 connector 的白名单裁决）', async () => {
      const { transport, bus, emit } = await subscribed();
      const port: unknown[] = [];
      transport.createSessionPort(message => port.push(message));
      transport.closeSessionPort();

      emit(v1Command);
      expect(bus).toEqual([v1Command]);
      expect(port).toEqual([]);
    });

    it('重建端口后，v1 命令只交给最新的那个回调', async () => {
      const { transport, emit } = await subscribed();
      const stale: unknown[] = [];
      const fresh: unknown[] = [];
      transport.createSessionPort(message => stale.push(message));
      transport.closeSessionPort();
      transport.createSessionPort(message => fresh.push(message));

      emit(v1Command);
      expect(fresh).toEqual([v1Command]);
      expect(stale).toEqual([]);
    });
  });

  /**
   * AC#3 / AC#4：Tauri 没有 `MessageChannel`，隔离由 Rust 按窗口 label 路由提供。
   * `createSessionPort` 恒返 `undefined`（握手不随附 transfer），`closeSessionPort` 幂等——
   * 不能伪造一个端口；「私有信道」只体现在入站分流上，见上面那组用例。
   */
  it('createSessionPort 恒返 undefined，closeSessionPort 幂等', () => {
    const transport = createTauriConnectorTransport();
    expect(transport.createSessionPort(() => undefined)).toBeUndefined();
    expect(() => transport.closeSessionPort()).not.toThrow();
    expect(() => transport.closeSessionPort()).not.toThrow();
  });
});
