import { describe, expect, it, vi } from 'vitest';
import { assetSchema } from '../schema.testing.js';
import { foldPending, type PendingUnit } from './pending-rows.js';
import {
  batchCount,
  commitLimit,
  currentPushLimits,
  oversizeReason,
  pushLimits,
  refusedPush,
  refusedReason,
  refusedVersion,
  splitLimit
} from './push-limits.js';
import { testPointsKey } from './test-points.js';

describe('推送的上限与分批（ADMIN-US-229 AC#7）', () => {
  /** 信封、版本头与空说明（一对引号）占去的字节；每项变更另占一个逗号。 */
  const reserved = 4096 + 512 + 2;

  it('批数按明细的先后贪心装箱：条数与字节数两条上限都不超；没有明细时为 0', () => {
    const limits = { changes: 2, bytes: 1_000_000 };
    expect(batchCount([], limits)).toBe(0);
    expect(batchCount([1, 2], limits)).toBe(1);
    expect(batchCount([1, 2, 3, 4, 5], limits)).toBe(3);
    const bytes = { changes: 100, bytes: reserved + 100 + 20 };
    expect(batchCount(['x'.repeat(8), 'y'.repeat(8), 'z'.repeat(8)], bytes)).toBe(2);
  });

  it('只有单条修改本身就超过字节上限时拆不开，写明原因；其余超限都能拆', () => {
    expect(oversizeReason([1, 2, 3], { changes: 1, bytes: 1_000_000 })).toBeNull();
    expect(oversizeReason(['x'.repeat(100)], { changes: 100, bytes: reserved + 100 + 10 })).toContain(
      '有一条修改超过单次推送的上限'
    );
  });

  it('一个版本装得下时不拆，装不下才交上限', () => {
    const limits = { changes: 2, bytes: 1_000_000 };
    expect(splitLimit([], limits)).toBeUndefined();
    expect(splitLimit([1, 2], limits)).toBeUndefined();
    expect(splitLimit([1, 2, 3], limits)).toEqual(commitLimit(limits));
    const bytes = { changes: 100, bytes: reserved + 100 + 20 };
    expect(splitLimit(['x'.repeat(8), 'y'.repeat(8)], bytes)).toBeUndefined();
    // 版本的说明也占字节
    expect(splitLimit(['x'.repeat(8), 'y'.repeat(8)], bytes, '说明')).toEqual(commitLimit(bytes, '说明'));
  });

  it('交给平台的拆分上限去掉信封、版本头、说明与变更之间的逗号；用例可经测试时限调小，生产里取默认值', () => {
    expect(commitLimit({ changes: 3, bytes: 10_000 })).toEqual({ maxEntries: 3, maxBytes: 10_000 - reserved - 3 });
    expect(commitLimit({ changes: 3, bytes: 10_000 }, '说明').maxBytes).toBe(10_000 - reserved - 3 - 6);
    expect(currentPushLimits()).toEqual(pushLimits);
    Reflect.set(globalThis, testPointsKey, { 'push-max-changes': 5 });
    try {
      expect(currentPushLimits()).toEqual({ changes: 5, bytes: pushLimits.bytes });
    } finally {
      Reflect.deleteProperty(globalThis, testPointsKey);
    }
  });
});

describe('服务端不收的文本：存版本之前写明是哪条记录的哪个字段（ADMIN-US-229 AC#7）', () => {
  const long = 'x'.repeat(10_001);
  const category = (patch: PendingUnit['patch'], inversePatch: PendingUnit['inversePatch'] = null): PendingUnit => ({
    namespace: 'public',
    entity: 'AssetCategory',
    entityId: 'c1',
    operation: inversePatch ? 'update' : 'insert',
    patch,
    inversePatch
  });
  const reasonOf = (units: PendingUnit[], message = '说明', schema: typeof assetSchema | undefined = assetSchema) =>
    refusedReason(foldPending(units), message, schema);

  it('恰好 10000 个字符收得下；多一个就写明记录、字段、长度与上限；改之前的取值过长同样写明', () => {
    expect(reasonOf([category({ name: '办公', description: 'x'.repeat(10_000) })])).toBeNull();
    const reason = reasonOf([category({ name: '办公', description: long })]);
    expect(reason).toContain('「办公」的「说明」有 10001 个字符，最多 10000 个');
    expect(reasonOf([category({ name: '新名' }, { name: long })])).toContain(
      '「新名」的「分类名」原来的内容云端收不下（最多 10000 个字符），对它的修改推送不上去：请联系管理员处理云端原来的内容'
    );
  });

  it('只改了几个字段的记录：标题从它此刻的字段里取，要读库时只读收不下的那一条', async () => {
    const units = [
      category({ name: '别的' }),
      { ...category({ description: long }, { description: '旧' }), entityId: 'c2' }
    ];
    const now = { name: '仓储', description: long };
    expect(refusedReason(foldPending(units), '说明', assetSchema, now)).toContain('「仓储」的「说明」有 10001');
    const readRecords = vi.fn(async () => ({ c2: { entity: 'AssetCategory', fields: now } }));
    expect(await refusedPush({ readRecords }, foldPending(units), '说明', assetSchema)).toContain('「仓储」的「说明」');
    expect(readRecords).toHaveBeenCalledExactlyOnceWith('AssetCategory', ['c2'], expect.arrayContaining(['name']));
    expect(await refusedPush({ readRecords }, foldPending(units.slice(0, 1)), '说明', assetSchema)).toBeNull();
    expect(readRecords).toHaveBeenCalledOnce();
  });

  it('标题字段自己过长时，记录名只写开头一段；没有清单时照样写明', () => {
    const reason = reasonOf([category({ name: long })])!;
    expect(reason.length).toBeLessThan(200);
    expect(reason).toContain(`「${'x'.repeat(40)}…」的「分类名」`);
    const bare = refusedReason(foldPending([category({ name: long })]), '说明', undefined)!;
    expect(bare.length).toBeLessThan(200);
    expect(bare).toContain('…」的「name」有 10001 个字符');
  });

  it('文本里有 U+0000 或不成对的代理项：写明记录与字段；成对的（表情）、数字、布尔与空值不受影响', () => {
    expect(reasonOf([category({ name: 'a\u0000b' })])).toContain('的「分类名」里有云端存不下的字符');
    expect(reasonOf([category({ name: '办公', description: 'a\ud83d' })])).toContain('的「说明」里有云端存不下');
    expect(reasonOf([category({ name: '办公 👍' })])).toBeNull();
    expect(reasonOf([category({ name: '办公', rank: 1, active: true, description: null })])).toBeNull();
  });

  it('版本说明过长或含 U+0000 同样拦下', () => {
    expect(reasonOf([category({ name: '办公' })], long)).toContain('版本说明有 10001 个字符，最多 10000 个');
    expect(reasonOf([category({ name: '办公' })], 'a\u0000b')).toContain('版本说明里有云端存不下的字符');
  });

  it('认出已存成的版本里有没有这样的文本：看说明与每条变更的改前、改后', () => {
    const ok = category({ name: '办公' }, { name: '旧' });
    expect(refusedVersion({ message: '说明', units: [ok] })).toBe(false);
    expect(refusedVersion({ message: long, units: [ok] })).toBe(true);
    expect(refusedVersion({ message: '说明', units: [ok, category({ name: long })] })).toBe(true);
    expect(refusedVersion({ message: '说明', units: [category({ name: '短' }, { name: long })] })).toBe(true);
  });
});
