import { afterEach, describe, expect, it } from 'vitest';
import { offerSaveBoundary, testPointsKey } from './test-points.js';

/** 一个只记录调用的实体管理器替身 */
const recordingManager = () => {
  const calls: unknown[][] = [];
  return {
    calls,
    async save(...args: unknown[]): Promise<string> {
      calls.push(args);
      return 'saved';
    }
  };
};

describe('落库边界的保存注入点 save-boundary（ADMIN-US-250 AC#8）', () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, testPointsKey);
  });

  it('生产页面（没挂注入对象）不动实体管理器的保存', () => {
    const manager = recordingManager();
    const original = manager.save;
    offerSaveBoundary(manager);
    expect(manager.save).toBe(original);
  });

  it('挂了注入对象：保存先走到 save-boundary 并等它结束，再把原参数交给原来的保存、交回它的结果', async () => {
    let release: () => void = () => undefined;
    const points: Record<string, unknown> = {};
    Reflect.set(globalThis, testPointsKey, points);
    const manager = recordingManager();
    offerSaveBoundary(manager);
    points['save-boundary'] = () =>
      new Promise<void>(resolve => {
        release = resolve;
      });
    const pending = manager.save('entity', { expectedBranch: { branchId: 'b', activationRevision: 1 } });
    await Promise.resolve();
    expect(manager.calls).toEqual([]);
    release();
    await expect(pending).resolves.toBe('saved');
    expect(manager.calls).toEqual([['entity', { expectedBranch: { branchId: 'b', activationRevision: 1 } }]]);
  });

  it('挂了注入对象但没放 save-boundary 函数：保存即刻照常进行', async () => {
    Reflect.set(globalThis, testPointsKey, {});
    const manager = recordingManager();
    offerSaveBoundary(manager);
    await expect(manager.save('entity')).resolves.toBe('saved');
    expect(manager.calls).toEqual([['entity']]);
  });
});
