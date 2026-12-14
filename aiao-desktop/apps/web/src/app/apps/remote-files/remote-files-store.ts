import { Entity, EntityBase, PropertyType, RxDB, SyncType, type TransactionExecutor } from '@aiao/rxdb';

import { DESKTOP_ADAPTER, loadDesktopSqlite, localOptions } from '../../data/desktop-database';
import type { DesktopLocationGuard } from '../../data/desktop-location-guard';
import { USER_PROFILE } from '../../shared/user-profile';
import { entryKey, type RemoteFileEntry, type RemoteIndexPage, type RemoteRoot } from './remote-files-protocol';
import type { RemoteIndexState, RemoteIndexStore } from './remote-files-session';

@Entity({
  name: 'RemoteFileRow',
  tableName: 'remote_file',
  namespace: 'remotefiles',
  properties: [
    { name: 'scope', type: PropertyType.string, required: true },
    { name: 'key', type: PropertyType.string, required: true },
    { name: 'entry', type: PropertyType.json, required: true }
  ],
  indexes: [{ name: 'remote_file_key', properties: ['scope', 'key'], unique: true }]
})
class RemoteFileRow extends EntityBase {
  declare scope: string;
  declare key: string;
  declare entry: RemoteFileEntry;
}

@Entity({
  name: 'RemoteIndexMeta',
  tableName: 'remote_index',
  namespace: 'remotefiles',
  properties: [
    { name: 'scope', type: PropertyType.string, required: true },
    { name: 'cursor', type: PropertyType.string, required: true },
    { name: 'roots', type: PropertyType.json, required: true },
    { name: 'truncated', type: PropertyType.boolean, required: true }
  ],
  indexes: [{ name: 'remote_index_scope', properties: ['scope'], unique: true }]
})
class RemoteIndexMeta extends EntityBase {
  declare scope: string;
  declare cursor: string;
  declare roots: RemoteRoot[];
  declare truncated: boolean;
}

export type RemoteTransferStatus = 'running' | 'done' | 'failed' | 'cancelled' | 'interrupted';

/** 一次复制或下载任务；进度只在内存，库里只落状态与结果，窗口重开后仍能看到失败原因并重试。 */
export interface RemoteTransfer {
  readonly id: string;
  readonly kind: 'download' | 'copy' | 'upload';
  readonly source: RemoteFileEntry;
  /** 下载为本地 Finder 目录（路径段以 `/` 相连），远程复制为同一授权目录内的相对目录（空串为顶层）。 */
  readonly destination: string;
  /** 下载落成的文件名与是否覆盖同名文件（保存面板里确认过）；上传的远程文件名。重试沿用。 */
  readonly name?: string;
  readonly replace?: boolean;
  /** 上传的本机来源（Finder 路径段以 `/` 相连）与覆盖时读到的远程版本。 */
  readonly local?: string;
  readonly version?: string;
  readonly status: RemoteTransferStatus;
  readonly error: string | null;
  readonly result: string | null;
  readonly zeroTransfer: boolean;
  readonly updatedAt: number;
}

@Entity({
  name: 'RemoteTransferRow',
  tableName: 'remote_transfer',
  namespace: 'remotefiles',
  properties: [
    { name: 'scope', type: PropertyType.string, required: true },
    { name: 'transfer', type: PropertyType.json, required: true }
  ],
  indexes: [{ name: 'remote_transfer_scope', properties: ['scope'] }]
})
class RemoteTransferRow extends EntityBase {
  declare scope: string;
  declare transfer: RemoteTransfer;
}

/** 本窗口经手过的内容：哈希 → 本地 Finder 文件与当时的版本戳（`modified:size`）。 */
export interface RemoteBlob {
  readonly hash: string;
  readonly path: readonly string[];
  readonly stamp: string;
}

@Entity({
  name: 'RemoteBlobRow',
  tableName: 'remote_blob',
  namespace: 'remotefiles',
  properties: [
    { name: 'hash', type: PropertyType.string, required: true },
    { name: 'blob', type: PropertyType.json, required: true }
  ],
  indexes: [{ name: 'remote_blob_hash', properties: ['hash'], unique: true }]
})
class RemoteBlobRow extends EntityBase {
  declare hash: string;
  declare blob: RemoteBlob;
}

const byScope = (scope: string) => ({
  combinator: 'and' as const,
  rules: [{ field: 'scope' as const, operator: '=' as const, value: scope }]
});

const EMPTY: RemoteIndexState = { cursor: null, roots: [], entries: [], truncated: false };

/**
 * 远程文件的本地库（D-35）：与覆盖层一样放在独立的 SQLite 库里，桌面卷的数据库归档、文件体枚举与备份都不包含它。
 * 索引在内存里留一份，按页落库后直接从内存给出新状态，不在每页之后整表回读。
 */
export function remoteFilesDatabase(baseHref: string, location: DesktopLocationGuard) {
  const db = new RxDB({
    dbName: `${location.location.databaseName}-remote-files-v1`,
    context: { userId: USER_PROFILE.shortName },
    entities: [RemoteFileRow, RemoteIndexMeta, RemoteTransferRow, RemoteBlobRow],
    sync: { local: { adapter: DESKTOP_ADAPTER }, type: SyncType.None }
  });
  db.adapter(DESKTOP_ADAPTER, async rxdb => {
    const [{ RxDBAdapterSqlite }, options] = await Promise.all([loadDesktopSqlite(), localOptions(baseHref, {})]);
    return new RxDBAdapterSqlite(rxdb, options);
  });
  db.init();
  const cache = new Map<string, Map<string, RemoteFileEntry>>();
  const metas = new Map<string, RemoteIndexState>();
  async function transaction<T>(work: (executor: TransactionExecutor) => Promise<T>): Promise<T> {
    const adapter = await db.connect(DESKTOP_ADAPTER);
    return adapter.transaction(work);
  }
  const stateOf = (scope: string): RemoteIndexState => ({
    ...(metas.get(scope) ?? EMPTY),
    entries: [...(cache.get(scope)?.values() ?? [])]
  });

  const index: RemoteIndexStore = {
    async load(scope) {
      if (cache.has(scope)) return stateOf(scope);
      const { rows, meta } = await transaction<{ rows: RemoteFileRow[]; meta: RemoteIndexMeta | undefined }>(
        async executor => ({
          rows: await executor.getRepository(RemoteFileRow).find({ where: byScope(scope) }),
          meta: (await executor.getRepository(RemoteIndexMeta).find({ where: byScope(scope) }))[0]
        })
      );
      cache.set(scope, new Map(rows.map(row => [row.key, row.entry])));
      metas.set(
        scope,
        meta ? { cursor: meta.cursor || null, roots: meta.roots, entries: [], truncated: meta.truncated } : EMPTY
      );
      return stateOf(scope);
    },
    async apply(scope, page: RemoteIndexPage) {
      await index.load(scope);
      const entries = cache.get(scope)!;
      await location.write(() =>
        transaction(async executor => {
          const files = executor.getRepository(RemoteFileRow);
          const existing = new Map((await files.find({ where: byScope(scope) })).map(row => [row.key, row]));
          if (page.reset) {
            for (const row of existing.values()) await files.remove(row);
            existing.clear();
          }
          for (const entry of page.upserts) {
            const key = entryKey(entry);
            const prior = existing.get(key);
            if (prior) await files.update(prior, { entry });
            else await files.create(db.entityManager.instantiate(RemoteFileRow, { scope, key, entry }));
          }
          for (const removal of page.removals) {
            const prior = existing.get(entryKey(removal));
            if (prior) await files.remove(prior);
          }
          const metaRepository = executor.getRepository(RemoteIndexMeta);
          const meta = (await metaRepository.find({ where: byScope(scope) }))[0];
          const values = { cursor: page.cursor, roots: [...page.roots], truncated: page.truncated };
          if (meta) await metaRepository.update(meta, values);
          else await metaRepository.create(db.entityManager.instantiate(RemoteIndexMeta, { scope, ...values }));
        })
      );
      if (page.reset) entries.clear();
      for (const entry of page.upserts) entries.set(entryKey(entry), entry);
      for (const removal of page.removals) entries.delete(entryKey(removal));
      metas.set(scope, { cursor: page.cursor, roots: page.roots, entries: [], truncated: page.truncated });
      return stateOf(scope);
    }
  };

  const transfers = {
    /** 列出任务；上次没跑完（窗口关闭、刷新或断线）的标为中断，可重试，不静默重放。 */
    async list(scope: string): Promise<RemoteTransfer[]> {
      return location.write(() =>
        transaction(async executor => {
          const repository = executor.getRepository(RemoteTransferRow);
          const rows = await repository.find({ where: byScope(scope) });
          for (const row of rows) {
            if (row.transfer.status !== 'running') continue;
            await repository.update(row, {
              transfer: { ...row.transfer, status: 'interrupted', updatedAt: Date.now() }
            });
          }
          return (await repository.find({ where: byScope(scope) }))
            .map(row => row.transfer)
            .sort((a, b) => b.updatedAt - a.updatedAt);
        })
      );
    },
    async save(scope: string, transfer: RemoteTransfer): Promise<void> {
      await location.write(() =>
        transaction(async executor => {
          const repository = executor.getRepository(RemoteTransferRow);
          const prior = (await repository.find({ where: byScope(scope) })).find(row => row.transfer.id === transfer.id);
          if (prior) await repository.update(prior, { transfer });
          else await repository.create(db.entityManager.instantiate(RemoteTransferRow, { scope, transfer }));
        })
      );
    },
    async remove(scope: string, id: string): Promise<void> {
      await location.write(() =>
        transaction(async executor => {
          const repository = executor.getRepository(RemoteTransferRow);
          const prior = (await repository.find({ where: byScope(scope) })).find(row => row.transfer.id === id);
          if (prior) await repository.remove(prior);
        })
      );
    }
  };

  const blobs = {
    async find(hash: string): Promise<RemoteBlob | null> {
      const rows = await transaction<RemoteBlobRow[]>(executor =>
        executor.getRepository(RemoteBlobRow).find({
          where: { combinator: 'and', rules: [{ field: 'hash', operator: '=', value: hash }] }
        })
      );
      return rows[0]?.blob ?? null;
    },
    async record(blob: RemoteBlob): Promise<void> {
      await location.write(() =>
        transaction(async executor => {
          const repository = executor.getRepository(RemoteBlobRow);
          const where = {
            combinator: 'and' as const,
            rules: [{ field: 'hash' as const, operator: '=' as const, value: blob.hash }]
          };
          const prior = (await repository.find({ where }))[0];
          if (prior) await repository.update(prior, { blob });
          else await repository.create(db.entityManager.instantiate(RemoteBlobRow, { hash: blob.hash, blob }));
        })
      );
    },
    async forget(hash: string): Promise<void> {
      await location.write(() =>
        transaction(async executor => {
          const repository = executor.getRepository(RemoteBlobRow);
          const where = {
            combinator: 'and' as const,
            rules: [{ field: 'hash' as const, operator: '=' as const, value: hash }]
          };
          for (const row of await repository.find({ where })) await repository.remove(row);
        })
      );
    }
  };

  return { index, transfers, blobs, close: () => db.destroy() };
}

export type RemoteFilesDatabase = ReturnType<typeof remoteFilesDatabase>;
