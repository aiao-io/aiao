import type { RxDB } from '@aiao/rxdb';
import { RxDBAdapterTauri, TAURI_ADAPTER_NAME, createTauriHostTransport } from '@aiao/rxdb-adapter-tauri';
import type { StorageFilesystem } from '@aiao/rxdb-plugin-storage';
import { createDesktopStorageFilesystem } from '@aiao/rxdb-plugin-storage/desktop';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

import type { NativeDownloadHost, NativeDownloadNotice } from '../services/native-downloads';
import type { NativeDesktopExitHost, NativeExitRequest } from '../services/native-exit';
import type { NativeUpdateCheck, NativeUpdateHost, SavedNativeInstaller } from '../services/native-update';
import { dataLocation, requireRestoreGeneration } from './desktop-data-location';
import { type DesktopNativeBackend, createDesktopDatabase, loadDesktopSqlite } from './desktop-database';
import type { WorkspaceSelectionStorage } from './desktop-erase';
import { DATA_WRITE_LOCK, type DesktopLocationGuard } from './desktop-location-guard';
import { prepareNativeUpgrade } from './desktop-native-upgrade';
import { migrateDesktopSchema } from './desktop-schema-migration';
import { writeDesktopBodies } from './desktop-storage-io';
import { DESKTOP_ENTITIES } from './entities';
import type { SchemaGuard } from './schema-guard';
import { probeSchema } from './schema-probe';
import { type SchemaProbe, planSchema } from './schema-version';

type Transaction = Parameters<RxDBAdapterTauri['transaction']>[0];

class GuardedTauriAdapter extends RxDBAdapterTauri {
  constructor(
    db: RxDB,
    transport: ReturnType<typeof createTauriHostTransport>,
    private readonly guard: SchemaGuard,
    private readonly location: DesktopLocationGuard
  ) {
    super(db, { transport, databaseName: `${location.location.databaseName}.sqlite` });
  }

  override async transaction<T extends Transaction>(task: T, transactionLog = true): Promise<Awaited<ReturnType<T>>> {
    return await this.location.write(async () => {
      await this.guard.assertWritable();
      return super.transaction(task, transactionLog);
    });
  }
}

async function loadWorkspaceSelection(): Promise<WorkspaceSelectionStorage> {
  let snapshot: Map<string, string>;
  try {
    const state = await invoke<Record<string, string>>('desktop_workspace_metadata');
    snapshot = new Map(Object.entries(state));
  } catch (error) {
    const reject = (): never => {
      throw error instanceof Error ? error : new Error(String(error));
    };
    return { getItem: reject, setItem: reject, removeItem: reject };
  }
  return {
    getItem: key => snapshot.get(key) ?? null,
    setItem: async (key, value) => {
      await invoke('desktop_update_workspace_metadata', { key, value });
      snapshot.set(key, value);
    },
    removeItem: async key => {
      await invoke('desktop_update_workspace_metadata', { key, value: null });
      snapshot.delete(key);
    }
  };
}

async function saveBackup(filesystem: StorageFilesystem, archive: Blob): Promise<boolean> {
  const name = 'archive';
  try {
    await filesystem.ensureRoot();
    await writeDesktopBodies(filesystem, [{ path: [name], blob: archive }]);
    try {
      return await invoke<boolean>('desktop_save_backup');
    } finally {
      await filesystem.removeFile(name);
    }
  } finally {
    filesystem.dispose();
  }
}

/** SQLite 和文件体使用同一条定向到主窗口的宿主通道。 */
export async function createTauriDesktopBackend(): Promise<DesktopNativeBackend> {
  const transport = createTauriHostTransport({ invoke, listen, target: 'main' });
  const files = createDesktopStorageFilesystem({ transport });
  const filesystem = (root: string) => files(root, { localAdapterName: TAURI_ADAPTER_NAME });
  return {
    name: TAURI_ADAPTER_NAME,
    kind: 'tauri',
    selectionStorage: await loadWorkspaceSelection(),
    adapter: async (db, guard, location) => new GuardedTauriAdapter(db, transport, guard, location),
    filesystem,
    saveBackup: archive => saveBackup(filesystem('aiao-desktop-backup-export'), archive),
    workspacePath: () => invoke<string>('desktop_workspace_path'),
    discard: generation =>
      invoke<void>('desktop_discard_generation', { generation: requireRestoreGeneration(generation) }),
    erase: () => invoke<void>('desktop_erase_workspace')
  };
}

/** 在选择桌面数据库前处理迁移，失败交由桌面的数据恢复界面显示。 */
export async function prepareTauriDesktopBackend(): Promise<DesktopNativeBackend> {
  const backend = await createTauriDesktopBackend();
  const startupProblem = await prepareNativeUpgrade({
    storage: backend.selectionStorage,
    discard: backend.discard,
    probe: generation => invoke<Omit<SchemaProbe, 'missing'>>('desktop_probe_upgrade', { generation }),
    stage: (expected, generation) => invoke<void>('desktop_stage_upgrade', { expected, generation }),
    migrate: (generation, from) => migrateTauriGeneration(backend, generation, from),
    exclusiveWrite: task => navigator.locks.request(DATA_WRITE_LOCK, task),
    generation: () =>
      [...crypto.getRandomValues(new Uint8Array(6))].map(value => value.toString(16).padStart(2, '0')).join('')
  });
  return startupProblem ? { ...backend, startupProblem } : backend;
}

async function migrateTauriGeneration(backend: DesktopNativeBackend, generation: string, from: number): Promise<void> {
  const database = createDesktopDatabase(document.baseURI, { native: backend, location: dataLocation(generation) });
  try {
    const { adapterInspector, requireSqliteAdapter } = await loadDesktopSqlite();
    const adapter = requireSqliteAdapter(
      await database.getAdapter(backend.name),
      'The upgrade database is unavailable.'
    );
    await adapter.connect();
    const inspector = adapterInspector(adapter);
    const source = planSchema(await probeSchema(inspector, DESKTOP_ENTITIES));
    if (source.kind !== 'upgrade' || source.from !== from) throw new Error('The native upgrade source changed.');
    await database.connect(backend.name);
    await database.storage.init();
    await migrateDesktopSchema(database, adapter, from);
    const upgraded = planSchema(await probeSchema(inspector, DESKTOP_ENTITIES));
    const { results } = await adapter.internalQuery('PRAGMA quick_check');
    if (upgraded.kind !== 'current' || results[0]?.rows?.[0]?.[0] !== 'ok')
      throw new Error('The upgraded workspace did not pass database validation.');
  } finally {
    await database.destroy();
  }
}

export const tauriExitHost: NativeDesktopExitHost = {
  request: (intent = 'quit') => invoke<void>('desktop_request_exit', { intent }),
  listen: listener =>
    listen<NativeExitRequest>('desktop-exit-requested', event => listener(event.payload), { target: 'main' }),
  pending: () => invoke<NativeExitRequest | null>('desktop_exit_pending'),
  resolve: (request, approved) => invoke<void>('desktop_resolve_exit', { request, approved })
};

/** 宿主把 WebView 的下载存进系统「下载」文件夹（external.rs），结束时发 `desktop-download`。 */
export const tauriDownloadHost: NativeDownloadHost = {
  listen: listener =>
    listen<NativeDownloadNotice>('desktop-download', event => listener(event.payload), { target: 'main' })
};

export const tauriUpdateHost: NativeUpdateHost = {
  check: () => invoke<NativeUpdateCheck>('desktop_check_update'),
  save: id => invoke<SavedNativeInstaller | null>('desktop_save_update', { id })
};
