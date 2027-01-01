import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listenWhenLive } from './tauri-live-listener';

type Handler = (event: { payload: unknown }) => void;

const listenMock = vi.fn<(event: string, handler: Handler) => Promise<() => void>>();
vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => ({ label: 'main', listen: listenMock })
}));
const emitToMock = vi.fn<(label: string, event: string, payload: string) => Promise<void>>();
vi.mock('@tauri-apps/api/event', () => ({
  emitTo: (label: string, event: string, payload: string) => emitToMock(label, event, payload)
}));

/** 第 `index` 次登记收到的回调。 */
const handlerOf = (index = 0): Handler => listenMock.mock.calls[index][1];

/** 第 `index` 次发出的回声载荷。 */
const echoOf = (index = 0): string => emitToMock.mock.calls[index][2];

describe('listenWhenLive', () => {
  const unlisten = vi.fn();

  beforeEach(() => {
    unlisten.mockReset();
    listenMock.mockReset();
    listenMock.mockResolvedValue(unlisten);
    emitToMock.mockReset();
    emitToMock.mockResolvedValue(undefined);
  });

  it('回声到手之前不返回，到手之后交出退订函数', async () => {
    let settled = false;
    const pending = listenWhenLive('devtools:message', () => undefined).finally(() => {
      settled = true;
    });
    await vi.waitFor(() => expect(emitToMock).toHaveBeenCalledWith('main', 'devtools:message', expect.any(String)));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(settled, '只凭 listen() resolve 就当成收得到了').toBe(false);

    handlerOf()({ payload: echoOf() });
    await expect(pending).resolves.toBe(unlisten);
  });

  /** 回声排在真实帧之后到达时，先到的帧也不能丢。 */
  it('回声不交给回调，等待期间到达的真实帧照常交付', async () => {
    const received: string[] = [];
    const pending = listenWhenLive('devtools:message', payload => received.push(payload));
    await vi.waitFor(() => expect(emitToMock).toHaveBeenCalledTimes(1));

    handlerOf()({ payload: '{"type":"PROTOCOL_HELLO"}' });
    handlerOf()({ payload: echoOf() });
    await pending;
    expect(received).toEqual(['{"type":"PROTOCOL_HELLO"}']);
  });

  /** 握手探针与 wire 驱动挂在同一个事件上：回声必须是它们解析得了、又认得出不属于协议的 JSON。 */
  it('回声是不带 source 与 type 的 JSON', async () => {
    void listenWhenLive('devtools:message', () => undefined);
    await vi.waitFor(() => expect(emitToMock).toHaveBeenCalledTimes(1));

    const echo = JSON.parse(echoOf()) as Record<string, unknown>;
    expect(echo).not.toHaveProperty('source');
    expect(echo).not.toHaveProperty('type');
  });

  /** 重新订阅时，旧监听可能还没摘掉；它收到新监听的回声不能当成一帧交出去。 */
  it('同一事件上另一次登记的回声，也不交给回调', async () => {
    const received: string[] = [];
    void listenWhenLive('devtools:message', payload => received.push(payload));
    void listenWhenLive('devtools:message', () => undefined);
    await vi.waitFor(() => expect(emitToMock).toHaveBeenCalledTimes(2));

    handlerOf(0)({ payload: echoOf(1) });
    expect(received).toEqual([]);
  });

  it('登记失败时以原始原因 reject，不发回声', async () => {
    const reason = new Error('listen failed');
    listenMock.mockRejectedValue(reason);

    await expect(listenWhenLive('devtools:message', () => undefined)).rejects.toBe(reason);
    expect(emitToMock).not.toHaveBeenCalled();
  });

  it('回声发不出去时撤掉登记，再以原始原因 reject', async () => {
    const reason = new Error('emit_to not allowed');
    emitToMock.mockRejectedValue(reason);

    await expect(listenWhenLive('devtools:message', () => undefined)).rejects.toBe(reason);
    expect(unlisten).toHaveBeenCalledTimes(1);
  });
});
