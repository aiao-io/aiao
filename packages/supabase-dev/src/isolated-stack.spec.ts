import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { runIsolatedStack, type StackStep } from './isolated-stack.js';

/** 记下每一步的执行顺序。 */
function recorder() {
  const calls: string[] = [];
  const step = (name: string, outcome: 'ok' | 'fail' = 'ok', options: Partial<StackStep> = {}): StackStep => ({
    name,
    ...options,
    run: async () => {
      calls.push(name);
      if (outcome === 'fail') throw new Error(`${name} failed`);
    }
  });
  return { calls, step };
}

describe('一次性隔离栈：起栈 → 装 → 验收 → 删除（AC#2）', () => {
  it('成功路径：按顺序执行每一步，最后删栈，结果为通过', async () => {
    const { calls, step } = recorder();
    const result = await runIsolatedStack({
      up: async () => void calls.push('up'),
      down: async () => void calls.push('down'),
      steps: [step('install', 'ok', { required: true }), step('accept'), step('verify')],
      signals: new EventEmitter()
    });
    expect(calls).toEqual(['up', 'install', 'accept', 'verify', 'down']);
    expect(result).toEqual({ ok: true, failures: [] });
  });
  it('必需步骤（装迁移）失败：后面的步骤不再执行，照样删栈，结果为失败', async () => {
    const { calls, step } = recorder();
    const result = await runIsolatedStack({
      up: async () => void calls.push('up'),
      down: async () => void calls.push('down'),
      steps: [step('install', 'fail', { required: true }), step('accept')],
      signals: new EventEmitter()
    });
    expect(calls).toEqual(['up', 'install', 'down']);
    expect(result.ok).toBe(false);
    expect(result.failures).toEqual(['install: install failed']);
  });
  it('非必需步骤失败：其余核对照常执行，一次报全，照样删栈', async () => {
    const { calls, step } = recorder();
    const result = await runIsolatedStack({
      up: async () => void calls.push('up'),
      down: async () => void calls.push('down'),
      steps: [step('accept', 'fail'), step('parity', 'fail'), step('verify')],
      signals: new EventEmitter()
    });
    expect(calls).toEqual(['up', 'accept', 'parity', 'verify', 'down']);
    expect(result.failures).toEqual(['accept: accept failed', 'parity: parity failed']);
  });
  it('起栈本身失败：不执行任何步骤，照样删栈（起到一半的容器也清掉）', async () => {
    const { calls, step } = recorder();
    const result = await runIsolatedStack({
      up: async () => {
        calls.push('up');
        throw new Error('compose up failed');
      },
      down: async () => void calls.push('down'),
      steps: [step('install')],
      signals: new EventEmitter()
    });
    expect(calls).toEqual(['up', 'down']);
    expect(result).toEqual({ ok: false, failures: ['up: compose up failed'] });
  });
  it('删栈失败也报出来，不报成通过', async () => {
    const result = await runIsolatedStack({
      up: async () => undefined,
      down: async () => {
        throw new Error('rm failed');
      },
      steps: [],
      signals: new EventEmitter()
    });
    expect(result).toEqual({ ok: false, failures: ['down: rm failed'] });
  });
  it('收到 SIGINT / SIGTERM：先删栈再按信号退出，只删一次；正常结束后不再监听信号', async () => {
    const signals = new EventEmitter();
    const calls: string[] = [];
    const exits: number[] = [];
    let release: () => void = () => undefined;
    const running = runIsolatedStack({
      up: async () => void calls.push('up'),
      down: async () => void calls.push('down'),
      steps: [
        {
          name: 'accept',
          run: () =>
            new Promise<void>(resolve => {
              release = resolve;
              signals.emit('SIGTERM');
              signals.emit('SIGINT');
            })
        }
      ],
      signals,
      exit: code => void exits.push(code)
    });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(calls).toEqual(['up', 'down']);
    expect(exits).toEqual([143]);
    release();
    await running;
    expect(calls).toEqual(['up', 'down']);
    expect(signals.listenerCount('SIGINT')).toBe(0);
    expect(signals.listenerCount('SIGTERM')).toBe(0);
  });
});
