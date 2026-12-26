/**
 * @fileoverview 补丁统一成落库形态：三种来源的写法归到同一份，不会编两次，别的字段不动。
 *
 * @remarks
 * 在真库上走全程的用例在 `testing/special-values.suite.ts`；这里只核对归一函数本身。
 */

import type { EntityMetadata } from '@aiao/rx';
import { PropertyType } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import type { WorkingTreeDiff, WorkingTreeDiffEntry } from '../../working-tree/diff.js';
import { patchCodecOf, restoreStoredDiff, restoreStoredUnit, storedPatchOf } from '../../working-tree/stored-patch.js';
import { UnknownWorkingTreePatchEntityError } from '../../working-tree/working-tree-patch-codec.js';

const property = (name: string, type: PropertyType, encrypted?: true) =>
  [name, { name, columnName: name, type, encrypted }] as const;

const asset = {
  namespace: 'public',
  name: 'Asset',
  propertyMap: new Map([
    property('amount', PropertyType.bigint),
    property('payload', PropertyType.binary),
    property('secret', PropertyType.binary, true),
    property('takenAt', PropertyType.date),
    property('data', PropertyType.json),
    property('state', PropertyType.enum)
  ])
} as unknown as EntityMetadata;

const codec = patchCodecOf({
  getEntityMetadata: (entity: string, namespace: string) =>
    entity === asset.name && namespace === asset.namespace ? asset : undefined
} as never);

const target = { namespace: 'public', entity: 'Asset' };
const native = { amount: 9007199254740993n, payload: Uint8Array.of(9, 0, 255) };
const stored = {
  amount: { $rxdbChangeValue: { codecVersion: 1, schemaVersion: 1, type: 'bigint', value: '9007199254740993' } },
  payload: { $rxdbChangeValue: { codecVersion: 1, schemaVersion: 1, type: 'binary', value: '0900ff' } }
};

const entryOf = (entity: string, payload: unknown): WorkingTreeDiffEntry => ({
  unitId: 'unit-1',
  transactionId: 'tx-1',
  namespace: 'public',
  entity,
  entityId: 'asset-1',
  operation: 'update',
  patch: { payload },
  inversePatch: { payload: null },
  origin: 'local'
});

describe('补丁统一成落库形态', () => {
  it.each([
    ['原生值', native],
    ['已经是信封', stored],
    ['旧版本存坏的字节', { ...native, payload: { 0: 9, 1: 0, 2: 255 } }],
    ['混在一份里', { amount: stored.amount, payload: native.payload }]
  ])('%s 得到同一份', (_label, patch) => {
    expect(storedPatchOf(codec, target, patch)).toEqual(stored);
  });

  it('加密、日期、JSON、枚举与空值不动', () => {
    const patch = {
      amount: null,
      payload: null,
      secret: { 0: 9 },
      takenAt: '2026-01-02T03:04:05.000Z',
      data: { 0: 9, nested: stored.amount },
      state: 'open'
    };

    const result = storedPatchOf(codec, target, patch)!;

    expect(result).toEqual(patch);
    expect(result['secret']).toBe(patch.secret);
    expect(result['data']).toBe(patch.data);
  });

  it('没有补丁就是 null', () => {
    expect(storedPatchOf(codec, target, null)).toBeNull();
  });

  it('捕获遇到没注册的实体抛错，读出来的条目原样返回', () => {
    const unknown = entryOf('Other', { 0: 9 });

    expect(() => storedPatchOf(codec, unknown, unknown.patch)).toThrow(UnknownWorkingTreePatchEntityError);
    expect(restoreStoredUnit(codec, unknown)).toBe(unknown);
  });

  it('diff 的两种粒度都还原，别的字段照旧', () => {
    const spoiled = entryOf('Asset', { 0: 9, 1: 0, 2: 255 });
    const restored = { ...spoiled, patch: { payload: stored.payload } };
    const diff: WorkingTreeDiff = {
      branchId: 'main',
      baseHeadCommitId: null,
      workingTreeRevision: 3,
      granularity: 'entity',
      entries: [spoiled],
      transactions: [{ transactionId: 'tx-1', entries: [spoiled] }],
      nextCursor: 'next'
    };

    expect(restoreStoredDiff(codec, diff)).toEqual({
      ...diff,
      entries: [restored],
      transactions: [{ transactionId: 'tx-1', entries: [restored] }]
    });
  });
});
