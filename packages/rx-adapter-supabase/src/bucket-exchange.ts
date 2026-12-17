import {
  RX_ANONYMOUS_SUBJECT,
  type BucketReadPage,
  type BucketReadRequest,
  type BucketReadResult,
  type RemoteChange,
  type RemoteMergeResult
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

/**
 * `rx_mutations_reconcile` 的应答（US-044、US-247）：写入与读取同一个事务
 *
 * @param data - 应答体
 * @param expectedBackendId - 请求里带的远端身份
 * @param parseRead - 按批读的规则校验读回的那一页（{@link parseBucketExchange}）
 * @param parseReceipts - 按 `rx_mutations` 的规则校验回执
 * @returns 写成：回执与读到的页；条件不满足：空回执、`conflict` 与读到的页；远端换了身份：空回执与远端当前的身份
 * @throws {@link SupabaseDataError} 应答形状不对：既没写也没说冲突、冲突却带了回执、缺了读取，或读回的页不合批读的规则
 */
export function parseMergeAndRead(
  data: unknown,
  expectedBackendId: string,
  parseRead: (read: unknown) => BucketReadResult,
  parseReceipts: (mutations: unknown) => RemoteMergeResult
): RemoteMergeResult {
  if (!record(data)) return invalid();
  const { backendId, conflict, mutations, exchange } = data;
  if (backendId !== undefined) {
    // 远端换了身份：服务端只回身份、一行不写
    if (typeof backendId !== 'string' || !backendId || backendId === expectedBackendId) return invalid();
    if (conflict !== undefined || mutations !== undefined || exchange !== undefined) return invalid();
    return { results: [], backendId };
  }
  const read = parseRead(exchange);
  if (read.mismatch) return invalid();
  if (conflict === true) {
    if (mutations !== undefined) return invalid();
    return { results: [], backendId: expectedBackendId, conflict: true, reconcile: read };
  }
  if (conflict !== undefined || mutations === undefined) return invalid();
  return { ...parseReceipts(mutations), reconcile: read };
}
