import { nodeEntry as collaborationEntry, collaborationRuntime } from '@aiao/rx-collaboration/server';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { edgeEntry, nodeEntry, shopService } from './service.js';
import { backendId, environment, exchange, healthy, page, postgrest, Upstream } from './upstream.testing.js';

/**
 * 与协作服务里原来的两个目录接口逐项比对（ADMIN-US-293）：同一组请求、同一个假上游，状态、内容、响应头、发给上游的调用与上报都相同。
 * 协作服务的那两个接口删掉时，这个文件随之删掉，预期结果以 `service.spec.ts` 为准。
 */
const origin = 'https://shop.example';
const snapshot = `/catalog/snapshot?backend=${backendId}&version=42&limit=1000`;
const requests: [string, string, RequestInit, Record<string, unknown>][] = [
  ['清单', '/catalog/manifest', {}, healthy],
  ['清单，跨源', '/catalog/manifest', { headers: { origin } }, healthy],
  ['清单，未获授权的来源', '/catalog/manifest', { headers: { origin: 'https://evil.example' } }, healthy],
  ['清单的预检', '/catalog/manifest', { method: 'OPTIONS', headers: { origin } }, healthy],
  ['清单，不带来源的预检', '/catalog/manifest', { method: 'OPTIONS' }, healthy],
  ['清单，带着多余的参数', '/catalog/manifest?x=1', {}, healthy],
  ['清单，上游 503', '/catalog/manifest', { headers: { origin } }, { ...healthy, rx_backend_id: new Upstream(503) }],
  ['清单，上游 429', '/catalog/manifest', {}, { ...healthy, rx_bucket_snapshot_point: new Upstream(429) }],
  ['清单，连不上上游', '/catalog/manifest', {}, { ...healthy, rx_backend_id: new TypeError('fetch failed') }],
  ['清单，上游 401', '/catalog/manifest', { headers: { origin } }, { ...healthy, rx_backend_id: new Upstream(401) }],
  ['清单，水位的形状不对', '/catalog/manifest', {}, { ...healthy, rx_bucket_snapshot_point: null }],
  ['快照', snapshot, {}, healthy],
  ['快照，跨源', snapshot, { headers: { origin } }, healthy],
  ['快照，版本已前进', snapshot, {}, { rx_sync_exchange: exchange({ ...page, point: 50 }) }],
  ['快照，远端身份已换', snapshot, {}, { rx_sync_exchange: { backendId: 'other' } }],
  ['快照，答的不是快照', snapshot, {}, { rx_sync_exchange: exchange({ ...page, kind: 'changes' }) }],
  ['快照，上游答 null', snapshot, {}, { rx_sync_exchange: null }],
  ['快照，上游 404', snapshot, {}, {}],
  ['快照，缺参数', '/catalog/snapshot', { headers: { origin } }, healthy],
  ['快照，多带了参数', `${snapshot}&x=1`, {}, healthy]
];

/**
 * 与原来不同的请求，都是有意收紧的：地址逐字匹配，末尾多斜杠或百分号编码的不再认；GET 与预检之外的方法原来要先登录。
 */
const differences: [string, string, number][] = [
  ['GET', '/catalog/manifest/', 200],
  ['GET', '/catalog/%6Danifest', 200],
  ['HEAD', '/catalog/manifest', 401],
  ['POST', '/catalog/manifest', 401],
  ['DELETE', '/catalog/manifest', 401]
];

/** 耗时每次不同，只留形状。 */
const comparable = (headers: Headers) => ({
  ...Object.fromEntries(headers),
  'server-timing': headers.get('server-timing')?.replace(/[\d.]+$/, '<ms>')
});
const pools: { end(): Promise<void> }[] = [];
afterAll(() => Promise.all(pools.map(pool => pool.end())));

describe.each([
  ['Node', nodeEntry, collaborationEntry],
  ['Edge', edgeEntry, { ...collaborationEntry, basePath: '/admin-collaboration' }]
])('与协作服务原来的目录接口相同，%s 入口', (_name, entry, previousEntry) => {
  /** 发一个请求，记下看得见的全部结果；错误报告只留错误本身，入口名与前缀本来就不同。 */
  async function observe(previous: boolean, path: string, init: RequestInit, answers: Record<string, unknown>) {
    const { calls, fetch } = postgrest(answers);
    const report = vi.fn<(report: { error: { name: string; message: string } }) => Promise<void>>(
      async () => undefined
    );
    const options = { fetch, reporter: { report } };
    const handlers = {
      current: () => shopService(environment, entry, options),
      previous: () => {
        const runtime = collaborationRuntime(
          { ...environment, ADMIN_DATABASE_URL: 'postgres://admin_collaboration@127.0.0.1:1/postgres' },
          previousEntry,
          { ...options, verifier: { verify: () => Promise.reject(new Error('unused')) } }
        );
        pools.push(runtime.pool);
        return runtime.handler;
      }
    };
    const { basePath } = previous ? previousEntry : entry;
    const handler = previous ? handlers.previous() : handlers.current();
    const response = await handler(new Request(`http://service.test${basePath}${path}`, init));
    return {
      status: response.status,
      headers: comparable(response.headers),
      body: await response.text(),
      calls,
      reports: report.mock.calls.map(([{ error }]) => [error.name, error.message])
    };
  }

  it.each(requests)('%s', async (_case, path, init, answers) => {
    expect(await observe(false, path, init, answers)).toEqual(await observe(true, path, init, answers));
  });

  it.each(differences)('不同的只有这些：%s %s，原来答 %i，现在 404', async (method, path, previous) => {
    const statuses = [await observe(true, path, { method }, healthy), await observe(false, path, { method }, healthy)];
    expect(statuses.map(({ status }) => status)).toEqual([previous, 404]);
  });
});
