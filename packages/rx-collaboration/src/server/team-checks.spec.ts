import type { TeamRecord } from '@aiao/rx-plugin-team/server';
import { describe, expect, it, vi } from 'vitest';
import { twinSchema } from '../client/team-entities.testing.js';
import { adminChecksOf } from './team-checks.js';

const partition = { teamId: 'team', appId: 'assets' };
const category: TeamRecord = {
  namespace: 'assets',
  entity: 'AssetCategory',
  entityId: 'c',
  fields: { name: '电脑' }
};
const asset = (entityId: string, twinId: string | null, name = entityId): TeamRecord => ({
  namespace: 'assets',
  entity: 'Asset',
  entityId,
  fields: { name, categoryId: 'c', twinId }
});

/** 主干上有这几条记录时，查一份增量；另交回读过哪些字段的持有者。 */
async function checked(trunk: readonly TeamRecord[], delta: Partial<Parameters<typeof adminChecksOf>[3]>) {
  const rows = [category, ...trunk];
  const findRecords = vi.fn(
    async (_partition: unknown, target: { readonly entity: string }, field: string, values: readonly unknown[]) =>
      rows.filter(row => row.entity === target.entity && values.includes(row.fields[field]))
  );
  const readRecords = async (_partition: unknown, keys: readonly { entity: string; entityId: string }[]) =>
    rows.filter(row => keys.some(key => key.entity === row.entity && key.entityId === row.entityId));
  const checks = await adminChecksOf(
    { findRecords, readRecords } as unknown as Parameters<typeof adminChecksOf>[0],
    partition as Parameters<typeof adminChecksOf>[1],
    twinSchema,
    { inserts: [], updates: [], deletes: [], ...delta },
    undefined
  );
  return {
    checks: checks.map(check => `${check.recordId}.${check.field}: ${check.message}`),
    asked: findRecords.mock.calls.map(([, , field]) => field)
  };
}

describe('合并预览的检查：一对一关联的外键也是唯一的（ADMIN-US-221）', () => {
  it('新增的、改过的记录与主干上没改动的记录关联同一条：都报出来', async () => {
    const trunk = [asset('a', 'spare'), asset('b', null), asset('spare', null)];
    const inserted = await checked(trunk, { inserts: [asset('z', 'spare')] });
    expect(inserted.checks).toEqual(['z.twinId: 取值必须唯一']);
    const updated = await checked(trunk, { updates: [{ before: asset('b', null), after: asset('b', 'spare') }] });
    expect(updated.checks).toEqual(['b.twinId: 取值必须唯一']);
  });

  it('同一次合并里的两条关联同一条：报排在后面的；让出来再用上、没有取值的都通过', async () => {
    const trunk = [asset('a', 'spare'), asset('spare', null)];
    const both = await checked([asset('spare', null)], { inserts: [asset('y', 'spare'), asset('z', 'spare')] });
    expect(both.checks).toEqual(['z.twinId: 取值必须唯一']);
    const handed = await checked(trunk, {
      inserts: [asset('z', 'spare')],
      updates: [{ before: asset('a', 'spare'), after: asset('a', null) }]
    });
    expect(handed.checks).toEqual([]);
  });

  it('没有动关联的修改不必到主干去找谁还占着它', async () => {
    const { checks, asked } = await checked([asset('a', 'spare'), asset('spare', null)], {
      updates: [{ before: asset('a', 'spare', '旧名'), after: asset('a', 'spare', '新名') }]
    });
    expect(checks).toEqual([]);
    expect(asked).toEqual(['name']);
  });
});
