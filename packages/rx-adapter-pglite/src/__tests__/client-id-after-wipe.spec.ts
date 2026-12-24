/**
 * @fileoverview 同一个 AiaoRx 实例断开、清掉本地库、再连上之后，同步照常：新写入到得了服务器，以前推过的拉得回来。
 *
 * @remarks
 * 本地是真实的 PGlite，只有远端是替身。替身与 `rx_mutations` 同一口径：按「客户端编号 + 本机变更编号」去重，
 * 重复的不再写，交回第一次的编号。
 */
import {
  AiaoRx,
  cloneEntityClasses,
  Entity,
  ENTITY_STATIC_TYPES,
  EntityBase,
  PropertyType,
  removeAiaoRxIdentityData,
  SyncType,
  type AiaoRxIdentity,
  type IAiaoRxChange,
  type RemoteChange,
  type RemoteChangeResult,
  type RemoteMergeResult,
  type UUID
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { firstValueFrom } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { newScript, SCRIPTED_REMOTE_ADAPTER, ScriptedRemote, type RemoteScript } from './scripted-remote-fixture.js';

const IDENTITY: AiaoRxIdentity = { scope: 'https://client-id.test', subject: 'user-a' };
const EVERYTHING = { where: { combinator: 'and', rules: [] } } as const;

@Entity({ name: 'WipeNote', properties: [{ name: 'text', type: PropertyType.string }] })
class WipeNote extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
  declare text: string;
}

/** 服务器收下一条变更：没见过的写进日志，见过的只交回第一次的编号 */
const receive = (
  { log }: RemoteScript,
  clientId: string | undefined,
  change: IAiaoRxChange
): RemoteChangeResult & { status: 'applied' } => {
  const known = log.find(entry => entry.clientId === clientId && entry.localId === change.id);
  if (known) return { localId: change.id, status: 'applied', remoteId: known.id };
  const { namespace, entity, entityId, type, branchId, transactionId, patch, inversePatch, createdAt } = change;
  const id = log.length + 1;
  log.push({
    ...structuredClone({ namespace, entity, entityId, type, branchId, transactionId, patch, inversePatch, createdAt }),
    id,
    clientId,
    localId: change.id,
    updatedAt: new Date()
  } as unknown as RemoteChange);
  return { localId: change.id, status: 'applied', remoteId: id };
};

/** 按客户端编号去重的服务器，编号在请求发出时取；声明了 `identity` 的库会核对它报告的会话身份 */
class DedupingRemote extends ScriptedRemote {
  override callerIdentity(): Promise<AiaoRxIdentity> {
    return Promise.resolve(IDENTITY);
  }

  override async mergeChanges(
    _actions: unknown,
    branchId?: string,
    changes: IAiaoRxChange[] = []
  ): Promise<RemoteMergeResult> {
    const { clientId } = this.rx.context;
    const results = changes.map(change => receive(this.script, clientId, change));
    await this.script.beforeReply?.({ branchId, changes });
    return { results };
  }
}

/** 一个标签页里的实例；几个实例共用同一个 `script` 就是连着同一个服务器 */
interface Tab {
  readonly rx: AiaoRx;
  readonly script: RemoteScript;
  connect(): Promise<void>;
  /** 写一条 */
  save(text: string): Promise<void>;
  /** 本地库里的全部 */
  texts(): Promise<string[]>;
  dropStorage(): Promise<void>;
}

const instances: AiaoRx[] = [];

afterEach(async () => {
  for (const rx of instances.splice(0)) await rx.disconnectAll();
});

const uniqueDbName = (): string => `wipe-${crypto.randomUUID()}`;

interface TabOptions {
  readonly script?: RemoteScript;
  readonly store?: 'idb' | 'memory';
  readonly identity?: AiaoRxIdentity;
}

const openTab = (dbName: string, { script = newScript(), store = 'idb', identity }: TabOptions = {}): Tab => {
  const [Note] = cloneEntityClasses([WipeNote]) as [typeof WipeNote];
  const rx = new AiaoRx({
    dbName,
    entities: [Note],
    sync: { type: SyncType.Full, local: { adapter: 'pglite' }, remote: { adapter: SCRIPTED_REMOTE_ADAPTER } },
    ...(identity ? { identity } : {})
  });
  rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store }));
  rx.adapter(SCRIPTED_REMOTE_ADAPTER, db => new DedupingRemote(db, script));
  rx.use(aiaoRxPluginHistory);
  rx.use(aiaoRxPluginSync);
  instances.push(rx);
  return {
    rx,
    script,
    connect: async () => {
      await rx.connect('pglite');
      await rx.connect(SCRIPTED_REMOTE_ADAPTER);
      await rx.versionManager.getCurrentBranch();
    },
    save: async text => {
      const note = new Note();
      note.text = text;
      await note.save();
    },
    texts: async () => {
      const adapter = await rx.getAdapter('pglite');
      const rows = await adapter.getRepository(Note).find(EVERYTHING);
      return rows.map(row => row.text).sort();
    },
    dropStorage: async () => ((await rx.getAdapter('pglite')) as AiaoRxAdapterPGlite).dropStorage()
  };
};

/** 服务器收到的全部新建，按到达顺序 */
const received = ({ log }: RemoteScript): string[] => log.map(change => (change.patch as { text: string }).text);

/** 清库之前写一条并推上去 */
const pushFirst = async (tab: Tab): Promise<void> => {
  await tab.connect();
  await tab.save('before');
  expect(await tab.rx.syncManager.push()).toMatchObject({ pushed: 1, failures: [] });
  expect(received(tab.script)).toEqual(['before']);
};

/** 清库、重新连上之后：新写入到服务器，以前推过的拉回来 */
const expectSyncing = async (tab: Tab): Promise<void> => {
  await tab.save('after');
  expect(await tab.rx.syncManager.push()).toMatchObject({ pushed: 1, failures: [] });
  expect(received(tab.script)).toEqual(['before', 'after']);
  expect(await tab.rx.syncManager.pull()).toMatchObject({ applied: 1, failures: [] });
  expect(await tab.texts()).toEqual(['after', 'before']);
};

describe('同一个实例清掉本地库再连上（PGlite）', () => {
  it('IndexedDB 库：全部断开、删库、再连上', async () => {
    const tab = openTab(uniqueDbName());
    await pushFirst(tab);

    await tab.rx.disconnectAll();
    await tab.dropStorage();
    await tab.connect();

    await expectSyncing(tab);
  });

  it('内存库：断开就清空了', async () => {
    const tab = openTab(uniqueDbName(), { store: 'memory' });
    await pushFirst(tab);

    await tab.rx.disconnectAll();
    await tab.connect();

    await expectSyncing(tab);
  });

  it('只断开本地库，远端一直连着', async () => {
    const tab = openTab(uniqueDbName());
    await pushFirst(tab);

    await tab.rx.disconnect('pglite');
    await tab.dropStorage();
    await tab.rx.connect('pglite');

    await expectSyncing(tab);
  });

  it('removeAiaoRxIdentityData() 移除之后，被它断开的那个实例再连上', async () => {
    const dbName = uniqueDbName();
    const tab = openTab(dbName, { identity: IDENTITY });
    await pushFirst(tab);

    const removal = await removeAiaoRxIdentityData({
      identity: IDENTITY,
      databases: [openTab(dbName, { identity: IDENTITY }).rx]
    });
    expect(removal.status).toBe('removed');
    expect(await firstValueFrom(tab.rx.connected$)).toBe(false);
    await tab.connect();

    await expectSyncing(tab);
  });

  it('清库之后别的标签页先把库建了出来、写过了', async () => {
    const dbName = uniqueDbName();
    const tab = openTab(dbName);
    await pushFirst(tab);

    await tab.rx.disconnectAll();
    await tab.dropStorage();
    const other = openTab(dbName, { script: tab.script });
    await other.connect();
    await other.save('other tab');
    await other.rx.disconnectAll();
    await tab.connect();

    expect(await tab.rx.syncManager.push()).toMatchObject({ pushed: 1, failures: [] });
    expect(received(tab.script)).toEqual(['before', 'other tab']);
    await tab.rx.syncManager.pull();
    expect(await tab.texts()).toEqual(['before', 'other tab']);
  });
});

describe('推送途中清掉本地库再连上（PGlite）', () => {
  it('没发完的批次停下，不占用新库的变更编号', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const tab = openTab(uniqueDbName());
    await tab.connect();
    await tab.save('old 1');
    await tab.save('old 2');
    tab.script.beforeReply = async () => {
      tab.script.beforeReply = undefined;
      await tab.rx.disconnect('pglite');
      await tab.dropStorage();
      await tab.rx.connect('pglite');
    };

    const interrupted = await tab.rx.syncManager.push({ batchSize: 1 });
    expect(interrupted.failures).toHaveLength(1);

    await tab.save('new 1');
    await tab.save('new 2');
    expect(await tab.rx.syncManager.push()).toMatchObject({ pushed: 2, failures: [] });
    expect(received(tab.script)).toEqual(['old 1', 'new 1', 'new 2']);
  });
});

describe('库没清，只是断开再连上（PGlite）', () => {
  it('没推的照常推一次，推过的不重推，拉取也不把自己推的再写一遍', async () => {
    const tab = openTab(uniqueDbName());
    await pushFirst(tab);
    await tab.save('pending');

    await tab.rx.disconnectAll();
    await tab.connect();
    await tab.save('after');

    expect(await tab.rx.syncManager.push()).toMatchObject({ pushed: 2, failures: [] });
    expect(received(tab.script)).toEqual(['before', 'pending', 'after']);
    expect(await tab.rx.syncManager.pull()).toMatchObject({ applied: 0, failures: [] });
    expect(await tab.texts()).toEqual(['after', 'before', 'pending']);
  });
});
