/**
 * 发布包的 `/testing` 入口在使用方自己的 vitest 里能用。
 *
 * 由发布消费门禁（`scripts/audit/release-consumers.mjs`）的 `testing-vitest-*` 组合拷到工作区外，
 * 装真实 tgz 与组合指定版本的 vitest 后，先类型检查再运行。
 *
 * 每个对外的套件都收集一遍：`describe` / 钩子的写法被某个 vitest 版本删掉，收集阶段就会报错。
 * 真正执行的只挑几秒内跑完的，其余放在 `describe.skip` 里；全量由各适配器包自己的测试跑。
 */

import { AiaoRx, SyncType, type EntityType, type Plugin } from '@aiao/rx';
import { AiaoRxAdapterElectron, DesktopSqliteClient, ELECTRON_ADAPTER_NAME } from '@aiao/rx-adapter-electron';
import { createElectronSqliteHost } from '@aiao/rx-adapter-electron/host';
import type { AdapterFactory } from '@aiao/rx-adapter-sqlite-core/testing';
import * as sqliteTesting from '@aiao/rx-adapter-sqlite-core/testing';
import {
  createFakeEndpointFactory,
  createJsonConformanceDriver,
  runDevToolsControlPlaneSuite,
  runDevToolsDataPlaneSuite,
  runDevToolsWireHygieneSuite
} from '@aiao/rx-devtools/testing';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { storageBackendParitySuite } from '@aiao/rx-plugin-storage/testing';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import * as workingTreeTesting from '@aiao/rx-plugin-working-tree/testing';
import * as checkConstraint from '@aiao/rx-test/check-constraint';
import * as encrypted from '@aiao/rx-test/encrypted';
import { runQueryCacheRowContractSuite } from '@aiao/rx-test/query-cache-contract';
import { runManualOrderSuite } from '@aiao/rx-test/sortable';
import * as transaction from '@aiao/rx-test/transaction';
import { runTreeSiblingUniqueSuite } from '@aiao/rx-test/tree-unique';
import { runUniqueViolationSuite } from '@aiao/rx-test/unique-violation';
import { collectEmissions, createHarnessQueryTask } from '@aiao/rx/testing';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { of } from 'rxjs';
import { afterAll, describe, expect, it, vi } from 'vitest';

const workspace = mkdtempSync(join(tmpdir(), 'rx-testing-entries-'));
const listeners = new Set<(message: unknown) => void>();
const host = createElectronSqliteHost({
  resolveDatabasePath: databaseName => join(workspace, databaseName),
  postChange: message => listeners.forEach(listener => listener(message))
});
const transport = {
  request: (payload: unknown) => host.handle(payload),
  subscribe: (listener: (message: unknown) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }
};

afterAll(() => {
  host.closeAll();
  rmSync(workspace, { recursive: true, force: true });
});

let databases = 0;

const createAdapter = async (options: { entities?: EntityType[]; plugins?: Plugin[] } = {}) => {
  const rx = new AiaoRx({
    dbName: `testing-entries-${databases++}`,
    context: { userId: 'userId' },
    entities: options.entities ?? [],
    sync: { local: { adapter: ELECTRON_ADAPTER_NAME }, type: SyncType.None }
  });
  rx.adapter(ELECTRON_ADAPTER_NAME, async db => new AiaoRxAdapterElectron(db, { transport }));
  for (const plugin of [aiaoRxPluginHistory, ...(options.plugins ?? [])]) rx.use(plugin);
  await rx.connect(ELECTRON_ADAPTER_NAME);
  return (await rx.getAdapter(ELECTRON_ADAPTER_NAME)) as AiaoRxAdapterElectron;
};

const factory: AdapterFactory = {
  name: ELECTRON_ADAPTER_NAME,
  createAdapter: async <T>(options?: Record<string, unknown>) => (await createAdapter(options)) as T,
  createClient: async <T>(dbName: string) =>
    (await DesktopSqliteClient.connect(transport, { engine: 'sqlite', databaseName: `${dbName}.sqlite3` })) as T
};

const executed = [
  sqliteTesting.adapterConstructionSuite,
  sqliteTesting.bigintBinaryEntitySuite,
  sqliteTesting.sqliteRepositorySuite,
  sqliteTesting.storageUsageSuite,
  sqliteTesting.transactionSqliteResultSuite,
  sqliteTesting.undoRedoSuite
];

for (const suite of executed) suite(factory);

workingTreeTesting.workingTreeBranchesConformanceSuite({
  name: ELECTRON_ADAPTER_NAME,
  createDatabase: async () => {
    const { rx } = await createAdapter({
      entities: [workingTreeTesting.ConformanceNote],
      plugins: [aiaoRxPluginWorkingTree]
    });
    await rx.workingTree.enable();
    return rx;
  }
});

encrypted.runBigIntBinaryEncryptedSuite({
  factory: factory as unknown as encrypted.EncryptedAdapterFactory
});

const devtools = createJsonConformanceDriver(createFakeEndpointFactory());
runDevToolsControlPlaneSuite(devtools);
runDevToolsDataPlaneSuite(devtools);
runDevToolsWireHygieneSuite(devtools);

describe('不成套件的测试工具', () => {
  it('@aiao/rx/testing 的查询任务测试台', () => {
    class Note {
      id = '';
    }
    const task = createHarnessQueryTask(Note as EntityType, {
      type: 'findAll',
      options: { where: { combinator: 'and', rules: [] } },
      runner: () => of([{ id: 'a' }])
    });
    expect(collectEmissions(task)).toEqual([[{ id: 'a' }]]);
  });

  it('@aiao/rx-plugin-working-tree/testing 的桩是当前这份 vitest 的 mock', async () => {
    const { checkouts } = workingTreeTesting.createWorktreeHookStubs();
    checkouts.prune.mockResolvedValue(['a']);
    await expect(checkouts.prune()).resolves.toEqual(['a']);
    expect(vi.isMockFunction(checkouts.prune)).toBe(true);
    expect(checkouts.prune).toHaveBeenCalledTimes(1);
  });
});

describe.skip('只收集', () => {
  const name = ELECTRON_ADAPTER_NAME;
  const unsupported = { unsupported: '只收集' };
  const backup = {
    adapterName: name,
    storageKinds: ['persistent'],
    unsupportedConfiguration: unsupported,
    interruptWorker: unsupported,
    foreignHost: unsupported,
    channelHost: unsupported
  };
  const collect = (suites: object, input: (suite: string) => unknown) => {
    for (const [suite, run] of Object.entries(suites))
      if (/Suite$/.test(suite) && !executed.includes(run)) run(input(suite));
  };

  collect(sqliteTesting, suite => (/^(?:backup|legacyUpgrade)/.test(suite) ? backup : factory));
  collect(workingTreeTesting, () => ({ name }));
  collect({ storageBackendParitySuite, runQueryCacheRowContractSuite }, () => ({ name }));
  for (const suites of [checkConstraint, encrypted, transaction]) collect(suites, () => ({ factory: { name } }));
  collect({ runManualOrderSuite, runTreeSiblingUniqueSuite, runUniqueViolationSuite }, () => ({ factory: { name } }));
});
