/**
 * 冲突位置与冲突选择在 Admin 与平台之间的翻译（ADMIN-US-290 阶段 E2，构建计划 T13）：浏览器、命令入口与测试用同一份。逐条规则另由
 * `server/team-keys.spec.ts` 钉住，这里核对搬到共用目录之后两边仍是同一个函数，以及往返不丢信息。
 */
import type { TeamConflict } from '@aiao/rx-plugin-team';
import { describe, expect, it } from 'vitest';
import type { Resolution } from '../model.js';
import * as keys from '../server/team-keys.js';
import * as shared from './resolutions.js';

const conflicts: TeamConflict[] = [
  { namespace: 'shop', entity: 'Price', entityId: 'p1', field: 'amount', base: 1, source: 2, target: 3 },
  { namespace: 'shop', entity: 'Product', entityId: 'q1', field: null, base: { name: '甲' }, source: { name: '乙' } }
];

describe('共用的冲突翻译', () => {
  it('命令入口用的就是共用目录里的函数，不是另一份', () => {
    expect(keys.recordIndexOf).toBe(shared.recordIndexOf);
    expect(keys.adminKeyOf).toBe(shared.adminKeyOf);
    expect(keys.platformResolutionOf).toBe(shared.platformResolutionOf);
    expect(keys.adminResolutionOf).toBe(shared.adminResolutionOf);
    expect(keys.adminConflictOf).toBe(shared.adminConflictOf);
  });

  it('按预览里的冲突位置把 Admin 的选择翻成平台的，再翻回来不变', () => {
    const index = shared.recordIndexOf(conflicts);
    const resolutions: Resolution[] = [
      { key: 'p1/amount', choice: 'custom', value: 5 },
      { key: 'q1/$record', choice: 'custom', value: { entity: 'Product', fields: { name: '丙' } } },
      { key: 'q1/$record', choice: 'custom', value: null },
      { key: 'p1/amount', choice: 'source' }
    ];
    const translated = resolutions.map(resolution => shared.platformResolutionOf(resolution, index));
    expect(translated).toEqual([
      { namespace: 'shop', entity: 'Price', entityId: 'p1', field: 'amount', choice: 'custom', value: 5 },
      { namespace: 'shop', entity: 'Product', entityId: 'q1', field: null, choice: 'custom', value: { name: '丙' } },
      { namespace: 'shop', entity: 'Product', entityId: 'q1', field: null, choice: 'custom', value: null },
      { namespace: 'shop', entity: 'Price', entityId: 'p1', field: 'amount', choice: 'source' }
    ]);
    expect(translated.map(shared.adminResolutionOf)).toEqual(resolutions);
  });

  it('不在冲突里的位置以 stale 拒绝：「冲突位置已变化，请刷新预览」', () => {
    const index = shared.recordIndexOf(conflicts);
    expect(() => shared.platformResolutionOf({ key: 'gone/amount', choice: 'source' }, index)).toThrow(
      expect.objectContaining({ code: 'stale', message: '冲突位置已变化，请刷新预览' })
    );
  });
});
