/**
 * @fileoverview 迁移跑完之后不见了、仍声明着的索引（US-045）：哪些要建回来。
 *
 * 真实库上的用例在 `rx-adapter-electron` 的 `entity-drop-column.spec.ts`。
 */
import { describe, expect, it } from 'vitest';
import { lostIndexes, type StoredNames } from '../../system/lost-indexes.js';

const names = (tables: Record<string, number>, ...indexes: string[]): StoredNames => ({
  tables: new Map(Object.entries(tables)),
  hasIndex: name => indexes.includes(name)
});
const indexesOn = (table: string) =>
  ['pair', 'by_kind'].map(name => ({
    name: `idx_${table}_${name}`,
    columns: ['title'],
    unique: name === 'pair',
    normalized: false
  }));
const lostOn = (table: string, before: StoredNames, after: StoredNames) =>
  lostIndexes(table, indexesOn, before, after).map(({ name }) => name);

describe('lostIndexes', () => {
  it('之前有、现在没有的才算；从来没有过的、还在的都不算', () => {
    const before = names({ note: 1 }, 'idx_note_pair');

    expect(lostOn('note', before, names({ note: 1 }))).toEqual(['idx_note_pair']);
    expect(lostOn('note', before, names({ note: 1 }, 'idx_note_pair'))).toEqual([]);
    expect(lostOn('note', names({ note: 1 }), names({ note: 1 }))).toEqual([]);
  });

  it('表这次改了名：按旧表名看丢没丢，列出来的是新名字；旧名字的还在不算丢', () => {
    const before = names({ note: 1, tag: 2 }, 'idx_note_pair', 'idx_note_by_kind', 'idx_tag_pair');
    const after = names({ memo: 1, label: 2 }, 'idx_note_by_kind', 'idx_tag_pair');

    expect(lostOn('memo', before, after)).toEqual(['idx_memo_pair']);
    expect(lostOn('label', before, after)).toEqual([]);
  });

  it('同名的表重建过、标识变了：按名字认；这次才有的表没有丢过什么', () => {
    const before = names({ note: 1 }, 'idx_note_pair');

    expect(lostOn('note', before, names({ note: 7 }))).toEqual(['idx_note_pair']);
    expect(lostOn('added', before, names({ note: 1, added: 8 }))).toEqual([]);
    expect(lostOn('absent', before, names({ note: 1 }))).toEqual([]);
  });
});
