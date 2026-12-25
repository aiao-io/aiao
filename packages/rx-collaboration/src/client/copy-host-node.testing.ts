/**
 * Node 里的副本存储：`@aiao/rx-adapter-electron` 的 SQLite 宿主进程内直连，库落在临时目录。建表、补表、补列与触发器走的是与 sqlite-wasm
 * 相同的 `rx-adapter-sqlite-core`。
 */
import { AiaoRxAdapterElectron, ELECTRON_ADAPTER_NAME } from '@aiao/rx-adapter-electron';
import { createElectronSqliteHost } from '@aiao/rx-adapter-electron/host';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CopyBench } from './copy-device.testing.js';

/** 建临时目录与 SQLite 宿主；目录随 {@link CopyBench.dispose} 删掉。 */
export async function nodeCopyBench(): Promise<CopyBench> {
  const directory = await mkdtemp(join(tmpdir(), 'admin-copy-'));
  const listeners = new Set<(message: unknown) => void>();
  const host = createElectronSqliteHost({
    resolveDatabasePath: name => join(directory, name),
    postChange: message => listeners.forEach(listener => listener(message))
  });
  const transport = {
    request: (payload: unknown) => host.handle(payload),
    subscribe: (listener: (message: unknown) => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    }
  };
  return new CopyBench({
    adapter: ELECTRON_ADAPTER_NAME,
    attach: rx => rx.adapter(ELECTRON_ADAPTER_NAME, async db => new AiaoRxAdapterElectron(db, { transport })),
    dispose: async () => {
      host.closeAll();
      await rm(directory, { recursive: true, force: true });
    }
  });
}
