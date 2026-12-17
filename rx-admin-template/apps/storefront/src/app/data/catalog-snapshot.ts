import type {
  SupabasePublicSnapshot,
  SupabasePublicSnapshotManifest,
  SupabasePublicSnapshotSource
} from '@aiao/rx-adapter-supabase';

/** 读共享快照用的 fetch（浏览器的 `fetch`，单测换成假的） */
export type CatalogFetch = (url: string) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

/**
 * 公开目录的共享快照与版本清单（US-248）：协作服务上的两个地址，清单由共享缓存短时间缓存，快照按远端身份、版本与每页行数缓存
 *
 * @param path - 协作服务上目录的地址前缀（`app.config.json` 的 `catalogPath`）
 * @param fetcher - 发请求
 * @returns 交给访客库适配器的 `publicSnapshot`：平台先看清单，本机已是最新就不发请求，本机还没有快照就取这里的快照
 *
 * @remarks
 * 形状由平台适配器按批读的规则校验；服务答不上来时照样报错，那一轮同步按暂时连不上处理，不换成别的读法。
 */
export function catalogSnapshotSource(
  path: string,
  fetcher: CatalogFetch = defaultFetch
): SupabasePublicSnapshotSource {
  const read = async (url: string): Promise<unknown> => {
    const response = await fetcher(url);
    if (!response.ok) throw new Error(`Public catalog ${url} answered ${response.status}`);
    return response.json();
  };
  return {
    manifest: async () => (await read(`${path}/manifest`)) as SupabasePublicSnapshotManifest,
    snapshot: async ({ backendId, version, limit }) => {
      const query = new URLSearchParams({ backend: backendId, version: String(version), limit: String(limit) });
      return (await read(`${path}/snapshot?${query}`)) as SupabasePublicSnapshot;
    }
  };
}

const defaultFetch: CatalogFetch = url => fetch(url, { headers: { accept: 'application/json' } });
