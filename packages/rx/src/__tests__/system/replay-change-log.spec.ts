/**
 * @fileoverview 经临时值写完一批之后，新增的变更日志按行合并成「写之前 → 写之后」。
 */
import { describe, expect, it } from 'vitest';
import { mergeRowChanges, type LoggedRowChange } from '../../system/replay-change-log.js';

const change = (
  id: number,
  type: string,
  row: string,
  patch: LoggedRowChange['patch'],
  inversePatch: LoggedRowChange['inversePatch']
): LoggedRowChange => ({ id, type, row, patch, inversePatch });
const update = (id: number, row: string, patch: object, inversePatch: object) =>
  change(id, 'UPDATE', row, { ...patch }, { ...inversePatch });

describe('mergeRowChanges', () => {
  it('哪一行都只记了一条：一条不动', () => {
    expect(
      mergeRowChanges([
        update(1, 'a', { code: '2' }, { code: '1' }),
        change(2, 'INSERT', 'c', { code: '3' }, null),
        change(3, 'DELETE', 'd', null, { code: '4' })
      ])
    ).toEqual({ removed: [], rewritten: [] });
  });

  it('先占临时值、再写成最终的值：合到后一条，写之前的值取最早的', () => {
    expect(
      mergeRowChanges([
        update(1, 'b', { code: '2~x' }, { code: '2' }),
        update(2, 'a', { code: '2' }, { code: '1' }),
        update(3, 'b', { code: '1', note: 'n' }, { code: '2~x', note: 'm' })
      ])
    ).toEqual({ removed: [1], rewritten: [update(3, 'b', { code: '1', note: 'n' }, { code: '2', note: 'm' })] });
  });

  it('跟着上级走、又写回原来的号：留一条，两份补丁都是原来的号', () => {
    expect(
      mergeRowChanges([
        update(1, 'child', { code: '2~x' }, { code: '2' }),
        update(2, 'child', { code: '2' }, { code: '2~x' }),
        update(3, 'b', { line: 9, ext: { k: 1 } }, { line: 7, ext: { k: 0 } }),
        update(4, 'b', { line: 7 }, { line: 9 })
      ])
    ).toEqual({
      removed: [1, 3],
      rewritten: [
        update(2, 'child', { code: '2' }, { code: '2' }),
        update(4, 'b', { line: 7, ext: { k: 1 } }, { line: 7, ext: { k: 0 } })
      ]
    });
  });

  it('占过临时值的行随后删掉：删除记下的是写这一批之前的样子', () => {
    expect(
      mergeRowChanges([
        update(1, 'a', { code: '1~x' }, { code: '1' }),
        change(2, 'DELETE', 'a', null, { id: 'a', code: '1~x', note: 'm' })
      ])
    ).toEqual({ removed: [1], rewritten: [change(2, 'DELETE', 'a', null, { id: 'a', code: '1', note: 'm' })] });
  });

  it('插入自成一条，后面的修改不并进去', () => {
    const changes = [
      change(1, 'INSERT', 'c', { code: '3' }, null),
      update(2, 'c', { code: '4' }, { code: '3' }),
      update(3, 'c', { code: '5' }, { code: '4' })
    ];
    expect(mergeRowChanges(changes)).toEqual({
      removed: [2],
      rewritten: [update(3, 'c', { code: '5' }, { code: '3' })]
    });
  });
});
