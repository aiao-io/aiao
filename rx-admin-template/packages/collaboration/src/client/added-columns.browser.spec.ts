/**
 * ADMIN-US-292：旧副本补列的套件，真实浏览器里的 sqlite-wasm。
 *
 * 存储与插件照三端应用的工作台副本（`apps/<框架>/src/app/rx/team-database.ts`）：主线程 + IndexedDB，装全文搜索。
 */
import type { AiaoRx, EntityType } from '@aiao/rx';
import { AiaoRxAdapterSqlite } from '@aiao/rx-adapter-sqlite-wasm';
import { aiaoRxPluginSearch } from '@aiao/rx-plugin-search';
import wasmUrl from '@subframe7536/sqlite-wasm/wasm-async?url&inline';
import { filter, firstValueFrom, map } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addedColumnsSuite, note, updateAsset, upgradableCopy } from './added-columns.suite.testing.js';
import { CopyBench } from './copy-device.testing.js';
import { assetEntities, assetEntitiesWith } from './team-entities.testing.js';

const browserCopyBench = async () =>
  new CopyBench({
    adapter: 'sqlite-wasm',
    attach: (rx: AiaoRx) =>
      rx
        .use(aiaoRxPluginSearch, { debounce: 0, pageSize: 20, snippetLength: 64 })
        .adapter('sqlite-wasm', async db => new AiaoRxAdapterSqlite(db, { vfs: 'idb', wasmUrl })),
    // 库名里带着随机的用户，互不相干；浏览器上下文随用例文件一起销毁
    dispose: async () => undefined
  });

addedColumnsSuite(browserCopyBench);

describe('ADMIN-US-292：加的可空字段参与全文搜索', () => {
  let bench: CopyBench;
  beforeEach(async () => {
    bench = await browserCopyBench();
  });
  afterEach(() => bench.dispose());

  /** 搜到的记录标识。 */
  const found = (rx: AiaoRx, query: string) =>
    firstValueFrom(
      rx.search(query).results$.pipe(
        filter(results => results.length > 0),
        map(results => results.map(result => result.id))
      )
    );

  it('旧副本升级之后，旧记录照样搜得到，新字段里填的内容也搜得到', async () => {
    const searchable: readonly EntityType[] = assetEntitiesWith([{ ...note, searchable: true }]);
    const at = bench.device('col-search');
    const { a, b } = await upgradableCopy(at, assetEntities);
    const upgraded = await at.open(searchable);
    expect(await found(upgraded.rx, '乙')).toEqual([b]);
    await updateAsset(upgraded, a, { note: '借给前台' });
    expect(await found(upgraded.rx, '借给前台')).toEqual([a]);
  });
});
