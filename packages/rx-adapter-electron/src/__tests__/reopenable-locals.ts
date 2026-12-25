/**
 * @fileoverview 能关掉再打开的两种本地库：库都落盘，跑「旧版本写下的库由新版本打开」一类用例。
 */
import type { AiaoRx, LocalAiaoRxAdapter, MigrationType, TransactionExecutor } from '@aiao/rx';
import type { DesktopHostTransport } from '@aiao/rx-adapter-sqlite-core/desktop-host';
import { PGlite } from '@electric-sql/pglite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AiaoRxAdapterElectron } from '../AiaoRxAdapterElectron.js';
import { ADAPTER_NAME as SQLITE } from '../electron-adapter.interface.js';
import { createElectronPgliteHost, type ElectronPgliteHost } from '../pglite-host/electron-pglite-host.js';
import { AiaoRxAdapterElectronPGlite } from '../pglite/AiaoRxAdapterElectronPGlite.js';
import { ADAPTER_NAME as PGLITE } from '../pglite/pglite-adapter.interface.js';
import { createElectronWorktreeAdapter, stopElectronTestHost } from './electron-adapter-factory.js';

export interface ReopenableLocal {
  readonly adapter: string;
  /** `observe` 收到发给宿主的每个请求 */
  readonly create: (rx: AiaoRx, observe?: (payload: unknown) => void) => LocalAiaoRxAdapter;
}

const workspace = mkdtempSync(join(tmpdir(), 'rx-reopenable-'));
const pgliteHosts = new Map<string, ElectronPgliteHost>();

const pgliteHostOf = (dbName: string): ElectronPgliteHost => {
  const known = pgliteHosts.get(dbName);
  if (known) return known;
  const host = createElectronPgliteHost({
    createRuntime: async () => new PGlite(join(workspace, dbName)),
    postNotify: () => undefined
  });
  pgliteHosts.set(dbName, host);
  return host;
};

export const REOPENABLE_LOCALS: Readonly<Record<'SQLite' | 'PGlite', ReopenableLocal>> = {
  SQLite: {
    adapter: SQLITE,
    create: (rx, observe) => {
      const adapter = createElectronWorktreeAdapter(rx);
      if (!observe) return adapter as unknown as LocalAiaoRxAdapter;
      const { transport } = adapter.options;
      const observed = {
        subscribe: listener => transport!.subscribe(listener),
        request: payload => {
          observe(payload);
          return transport!.request(payload);
        }
      } satisfies DesktopHostTransport;
      return new AiaoRxAdapterElectron(rx, { transport: observed }) as unknown as LocalAiaoRxAdapter;
    }
  },
  PGlite: {
    adapter: PGLITE,
    create: (rx, observe) => {
      const host = pgliteHostOf(rx.config.dbName);
      return new AiaoRxAdapterElectronPGlite(rx, {
        transport: {
          request: payload => {
            observe?.(payload);
            return host.handle(payload, 1);
          },
          subscribe: () => () => undefined
        }
      }) as unknown as LocalAiaoRxAdapter;
    }
  }
};

/** 一份用例文件跑完之后调用：关掉宿主、删掉库文件。 */
export const stopReopenableLocals = async (): Promise<void> => {
  await Promise.all([...pgliteHosts.values()].map(host => host.closeAll()));
  pgliteHosts.clear();
  stopElectronTestHost();
  rmSync(workspace, { recursive: true, force: true });
};

/** 一条不回退的迁移。 */
export const migration = <Executor extends TransactionExecutor>(
  name: string,
  up: (executor: Executor) => Promise<unknown>
): MigrationType => ({
  name,
  up: async executor => {
    await up(executor as Executor);
  },
  down: () => Promise.reject(new Error('用例不回退迁移'))
});
