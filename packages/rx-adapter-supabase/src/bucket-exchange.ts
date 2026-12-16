import {
  RX_ANONYMOUS_SUBJECT,
  type BucketReadPage,
  type BucketReadRequest,
  type BucketReadResult,
  type RemoteChange
} from '@aiao/rx';
import { SupabaseDataError } from './errors.js';

type Row = Record<string, unknown>;
const record = (value: unknown): value is Row => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = (): never => {
  throw new SupabaseDataError('Invalid bucket exchange response');
};

function validRow(value: unknown, bucket: string): value is Row {
  if (!record(value) || (typeof value['id'] !== 'string' && typeof value['id'] !== 'number')) return false;
  return (value['rx_bucket'] ?? value['rxdb_bucket']) === bucket;
}

function changes(rows: Row[], request: BucketReadRequest): RemoteChange[] {
  let previous = request.cursor ?? 0;
  return rows.map(row => {
    const { id, entityId, type, createdAt } = row;
    if (
      typeof id !== 'number' ||
      !Number.isSafeInteger(id) ||
      id <= previous ||
      row['branchId'] !== 'main' ||
      row['entity'] !== request.entity ||
      row['namespace'] !== request.namespace ||
      row['bucket'] !== request.bucket ||
      typeof entityId !== 'string' ||
      !entityId ||
      typeof createdAt !== 'string' ||
      !Number.isFinite(Date.parse(createdAt)) ||
      !['INSERT', 'UPDATE', 'DELETE'].includes(String(type)) ||
      row['snapshotComplete'] !== true
    )
      return invalid();
    if (type === 'DELETE' && (row['afterData'] !== null || row['patch'] !== null)) return invalid();
    if (
      type !== 'DELETE' &&
      (!validRow(row['afterData'], request.bucket) || String(row['afterData']['id']) !== entityId)
    )
      return invalid();
    previous = id;
    return {
      ...row,
      patch: row['afterData'],
      createdAt: new Date(createdAt),
      updatedAt: row['updatedAt'] ? new Date(String(row['updatedAt'])) : null
    } as RemoteChange;
  });
}

function pageOf(page: unknown, request: BucketReadRequest, limit: number): BucketReadPage {
  if (
    !record(page) ||
    page['namespace'] !== request.namespace ||
    page['entity'] !== request.entity ||
    page['bucket'] !== request.bucket
  )
    return invalid();
  if (page['kind'] === 'error' && typeof page['code'] === 'string') return { kind: 'error', code: page['code'] };
  if (page['kind'] === 'revoked') return { kind: 'revoked' };
  const { rows, hasMore, point } = page;
  if (
    !Array.isArray(rows) ||
    !rows.every(record) ||
    rows.length > limit ||
    typeof hasMore !== 'boolean' ||
    (hasMore && rows.length !== limit)
  )
    return invalid();
  if (page['kind'] === 'changes' && request.cursor !== null)
    return { kind: 'changes', rows: changes(rows, request), hasMore };
  if (
    page['kind'] !== 'snapshot' ||
    request.cursor !== null ||
    typeof point !== 'number' ||
    !Number.isSafeInteger(point) ||
    point < 0 ||
    rows.some(row => !validRow(row, request.bucket)) ||
    new Set(rows.map(row => row['id'])).size !== rows.length
  )
    return invalid();
  return { kind: 'snapshot', point, rows, hasMore };
}

/** 先验证整个批次与调用者，防止缺页、串页或过期身份被当作空拉。 */
export function parseBucketExchange(
  data: unknown,
  backendId: string,
  subject: string,
  requests: readonly BucketReadRequest[],
  limit: number
): BucketReadResult {
  if (!record(data) || typeof data['backendId'] !== 'string' || !data['backendId']) return invalid();
  if (data['backendId'] !== backendId) return { mismatch: true, backendId: data['backendId'] };
  const { buckets, pages } = data;
  if (
    data['subject'] !== (subject === RX_ANONYMOUS_SUBJECT ? null : subject) ||
    !Array.isArray(buckets) ||
    !buckets.every(bucket => typeof bucket === 'string' && bucket.length > 0) ||
    !Array.isArray(pages) ||
    pages.length !== requests.length
  )
    return invalid();
  const parsed = requests.map((request, i) => {
    const page = pageOf(pages[i], request, limit);
    if (page.kind !== 'revoked' && page.kind !== 'error' && !buckets.includes(request.bucket)) return invalid();
    return page;
  });
  return { mismatch: false, backendId, buckets, pages: parsed };
}
