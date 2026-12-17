import { describe, expect, it, vi } from 'vitest';
import { catalogSnapshotSource } from './catalog-snapshot';

const backendId = '8b0f4cbe-5d1c-4c35-9a1e-6a9b6e1a0001';
const manifest = { backendId, versions: { 'public:PublishedCatalogItem': 42 } };
const snapshot = { backendId, version: 42, page: { kind: 'snapshot', point: 42, rows: [], hasMore: false } };
const snapshotUrl = `/collaboration-api/catalog/snapshot?backend=${backendId}&version=42&limit=1000`;

/** 按地址应答的 fetch 桩 */
function stubFetch(answers: Record<string, { ok: boolean; status: number; body: unknown }>) {
  return vi.fn(async (url: string) => {
    const answer = answers[url] ?? { ok: false, status: 404, body: {} };
    return { ok: answer.ok, status: answer.status, json: async () => answer.body };
  });
}

describe('公开目录的共享快照与版本清单（US-248）', () => {
  it('清单与快照读协作服务的两个地址，快照地址带着远端身份、版本与每页行数', async () => {
    const fetch = stubFetch({
      '/collaboration-api/catalog/manifest': { ok: true, status: 200, body: manifest },
      [snapshotUrl]: { ok: true, status: 200, body: snapshot }
    });
    const source = catalogSnapshotSource('/collaboration-api/catalog', fetch);

    await expect(source.manifest()).resolves.toEqual(manifest);
    await expect(
      source.snapshot({ namespace: 'public', entity: 'PublishedCatalogItem', version: 42, backendId, limit: 1000 })
    ).resolves.toEqual(snapshot);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/collaboration-api/catalog/manifest', snapshotUrl]);
  });

  it('服务答不上来：报错，由同步那一轮按暂时连不上处理', async () => {
    const fetch = stubFetch({ '/collaboration-api/catalog/manifest': { ok: false, status: 503, body: {} } });
    const source = catalogSnapshotSource('/collaboration-api/catalog', fetch);

    await expect(source.manifest()).rejects.toThrow('503');
  });
});
