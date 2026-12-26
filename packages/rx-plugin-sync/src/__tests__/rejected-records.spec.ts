/**
 * @fileoverview 被拒的行退回之后，变更日志里补哪一条
 */
import {
  AiaoRxBranch,
  type AiaoRxChange,
  Entity,
  EntityBase,
  getEntityMetadata,
  LOCAL_ONLY_REMOTE_ID,
  PropertyType
} from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { BranchReach } from '../branch-reach.js';
import type { RejectedRow, RowAlignment } from '../rejected-alignment.js';
import { recordOf } from '../rejected-records.js';
import { RowLog } from '../row-log.js';

@Entity({
  name: 'RecordedItem',
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'due', type: PropertyType.date, nullable: true },
    { name: 'size', type: PropertyType.bigint, nullable: true }
  ]
})
class RecordedItem extends EntityBase {}

const metadata = getEntityMetadata(RecordedItem);
const main = Object.assign(Object.create(AiaoRxBranch.prototype) as AiaoRxBranch, { id: 'main', parentId: null });
const reach = new BranchReach(main, new Map([['main', main]]));

const changesOf = (...given: readonly Partial<AiaoRxChange>[]): AiaoRxChange[] =>
  given.map(
    (change, index) =>
      ({
        id: index + 1,
        namespace: 'public',
        entity: 'RecordedItem',
        entityId: 'a',
        branchId: 'main',
        ...change
      }) as AiaoRxChange
  );

/** 一行的日志，最后一条被拒 */
const rowOf = (changes: readonly AiaoRxChange[]): RejectedRow => ({
  key: 'public:RecordedItem:a',
  refused: changes.slice(-1),
  standing: changes.slice(0, -1),
  pending: new Set(),
  remote: undefined,
  isOrphan: false,
  log: new RowLog(changes),
  refusedOn: reach
});

const DELETES: RowAlignment = { kind: 'deletes' };
const restores = (remote: Record<string, unknown>, own: Record<string, unknown> = {}): RowAlignment => ({
  kind: 'restores',
  remote,
  own
});

describe('recordOf', () => {
  it('修改被拒：只记被拒的那几个字段，从日志里的值退到远端的值', () => {
    const [change] = changesOf({ type: 'UPDATE', patch: { title: '我' }, inversePatch: { title: '旧' } });
    const remote = { id: 'a', title: '别人', size: 7 };
    expect(recordOf(metadata, rowOf([change]), restores(remote), reach, undefined)).toEqual({
      namespace: 'public',
      entity: 'RecordedItem',
      entityId: 'a',
      branchId: 'main',
      remoteId: LOCAL_ONLY_REMOTE_ID,
      type: 'UPDATE',
      patch: { title: '别人' },
      inversePatch: { title: '我' }
    });
  });

  it('日期、大整数两边写法不同、值一样：不用补', () => {
    const due = '2026-12-26T10:00:00.000Z';
    const [change] = changesOf({ type: 'UPDATE', patch: { due, size: 7n }, inversePatch: { due: null, size: null } });
    const remote = { id: 'a', due: '2026-12-26T11:00:00+01:00', size: '7' };
    expect(recordOf(metadata, rowOf([change]), restores(remote), reach, undefined)).toBeUndefined();
  });

  it('这条分支后来自己写过的字段不记', () => {
    const [change] = changesOf({ type: 'UPDATE', patch: { title: '我' }, inversePatch: { title: '旧' } });
    const alignment = restores({ id: 'a', title: '旧' }, { title: '又改' });
    expect(recordOf(metadata, rowOf([change]), alignment, reach, undefined)).toBeUndefined();
  });

  it('删除被拒：记成整行新建，不带主键与不认得的列', () => {
    const [change] = changesOf({ type: 'DELETE', patch: null, inversePatch: { title: '旧' } });
    const alignment = restores({ id: 'a', title: '旧', size: 1, rx_bucket: 'x' });
    expect(recordOf(metadata, rowOf([change]), alignment, reach, undefined)).toMatchObject({
      type: 'INSERT',
      patch: { title: '旧', size: 1 },
      inversePatch: null
    });
  });

  it('要删的行：业务表里有就照它记整行，没有就照日志里的新建', () => {
    const [change] = changesOf({ type: 'INSERT', patch: { title: '新', size: 1n }, inversePatch: null });
    const row = rowOf([change]);
    expect(recordOf(metadata, row, DELETES, reach, { id: 'a', title: '新', size: 2n })).toMatchObject({
      type: 'DELETE',
      patch: null,
      inversePatch: { title: '新', size: 2n }
    });
    expect(recordOf(metadata, row, DELETES, reach, undefined)).toMatchObject({
      inversePatch: { title: '新', size: 1n }
    });
  });

  it('拉取来的行，业务表里已经没有：不补，补了切到更早的分支会建出残缺的一行', () => {
    const [change] = changesOf({ type: 'UPDATE', patch: { title: '我' }, inversePatch: { title: '旧' } });
    expect(recordOf(metadata, rowOf([change]), DELETES, reach, undefined)).toBeUndefined();
  });

  it('日志里本来就已经没有这一行：不补', () => {
    const changes = changesOf(
      { type: 'INSERT', patch: { title: '新' } },
      { type: 'DELETE', inversePatch: { title: '新' } }
    );
    expect(recordOf(metadata, rowOf(changes), DELETES, reach, undefined)).toBeUndefined();
  });
});
