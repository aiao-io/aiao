import { describe, expect, it } from 'vitest';
import { parseBucketExchange } from '../bucket-exchange.js';
import { SupabaseDataError } from '../errors.js';

const scope = { namespace: 'public', entity: 'CartItem', bucket: 'user:u' };
const request = { ...scope, cursor: 3 };
const row = {
  ...scope,
  id: 5,
  type: 'INSERT',
  branchId: 'main',
  entityId: 'r',
  createdAt: '2026-01-01T00:00:00Z',
  snapshotComplete: true,
  afterData: { id: 'r', rx_bucket: scope.bucket }
};
const page = { ...scope, kind: 'changes', rows: [row], hasMore: false };
const data = { backendId: 'db', subject: 'u', buckets: [scope.bucket], pages: [page] };
const parse = (response: unknown) => parseBucketExchange(response, 'db', 'u', [request], 2);

describe('分区批读响应', () => {
  it('逐项核对游标、权限与日期，远端变化单独报告', () => {
    expect(parse(data)).toMatchObject({ pages: [{ rows: [{ createdAt: new Date(row.createdAt) }] }] });
    expect(parse({ backendId: 'next' })).toEqual({ backendId: 'next', mismatch: true });
    expect(parse({ ...data, pages: [{ ...scope, kind: 'revoked' }] })).toMatchObject({ pages: [{ kind: 'revoked' }] });
    expect(parse({ ...data, pages: [{ ...scope, kind: 'error', code: '42501' }] })).toMatchObject({
      pages: [{ kind: 'error', code: '42501' }]
    });
  });

  it('匿名快照的水位可为零', () => {
    const catalog = { namespace: 'public', entity: 'Product', bucket: 'public', cursor: null };
    const snapshot = { ...catalog, kind: 'snapshot', rows: [], hasMore: false, point: 0 };
    const result = parseBucketExchange(
      { ...data, subject: null, buckets: ['public'], pages: [snapshot] },
      'db',
      'anon',
      [catalog],
      2
    );
    expect(result).toMatchObject({ pages: [{ kind: 'snapshot', point: 0 }] });
  });

  it.each([
    null,
    {},
    { ...data, subject: 'other' },
    { ...data, buckets: [] },
    { ...data, pages: [] },
    { ...data, pages: [page, page] },
    ...[
      { entity: 'Other' },
      { bucket: 'user:other' },
      { hasMore: true },
      { kind: 'snapshot' },
      { rows: [row, row] },
      { rows: [null] },
      { rows: [{ ...row, id: 3 }] },
      { rows: [{ ...row, branchId: 'dev' }] },
      { rows: [{ ...row, afterData: { id: 'r', rx_bucket: 'user:other' } }] },
      { rows: [{ ...row, type: 'DELETE' }] },
      { rows: [{ ...row, afterData: { id: 'other', rx_bucket: 'user:u' } }] }
    ].map(change => ({ ...data, pages: [{ ...page, ...change }] }))
  ])('拒绝损坏、换号、越界或不完整的响应 %#', response => {
    expect(() => parse(response)).toThrow(SupabaseDataError);
  });
});
