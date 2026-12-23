/**
 * 行内改动落库（US-403 AC#14）：三端默认列表的 `onUpdateMany` 共用，规则与默认列表原来的合并写入一致。
 */
import { describe, expect, it, vi } from 'vitest';
import { applyEntityRowChanges, type EntityInstance } from '../../index.js';

class Row implements EntityInstance {
  [key: string]: unknown;
  constructor(
    readonly id: string,
    public title = 'old',
    public done = false
  ) {}
  async save(): Promise<void> {
    return;
  }
  async remove(): Promise<void> {
    return;
  }
}

describe('applyEntityRowChanges', () => {
  it('只把真正变化的字段写进实例，有变化的实例一次交给落库', async () => {
    const a = new Row('a');
    const b = new Row('b');
    const persist = vi.fn<(records: ReadonlySet<Row>) => Promise<void>>(async () => undefined);

    await applyEntityRowChanges(
      [
        { record: a, changes: { title: 'new', done: false } },
        { record: b, changes: { title: 'old' } }
      ],
      persist
    );

    expect(a.title).toBe('new');
    expect(persist).toHaveBeenCalledOnce();
    expect([...persist.mock.calls[0][0]]).toEqual([a]);
  });

  it('没有任何变化时不落库', async () => {
    const persist = vi.fn(async () => undefined);
    await applyEntityRowChanges([{ record: new Row('a'), changes: { title: 'old' } }], persist);
    expect(persist).not.toHaveBeenCalled();
  });

  it('落库失败时把字段还原再抛出', async () => {
    const a = new Row('a');
    const failure = new Error('denied');
    await expect(
      applyEntityRowChanges([{ record: a, changes: { title: 'new', done: true } }], () => Promise.reject(failure))
    ).rejects.toBe(failure);
    expect(a.title).toBe('old');
    expect(a.done).toBe(false);
  });
});
