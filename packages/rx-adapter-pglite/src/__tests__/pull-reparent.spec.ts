/**
 * @fileoverview 拉取时，别的设备把文件挪到新文件夹、又删了旧文件夹：文件要留在新文件夹下面。
 *
 * 拉取按「父表先、子表后」逐个仓库整理变更。旧文件夹的删除与文件的挪动分属两个仓库，分两批落库的话，
 * 删除先把还没挪走的文件级联带走，后面的更新落空，而且不报错。
 */
import {
  AiaoRx,
  Entity,
  ENTITY_STATIC_TYPES,
  EntityBase,
  OnDeleteAction,
  PropertyType,
  RelationKind,
  SyncType,
  type RemoteChange,
  type UUID
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { afterEach, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { newScript, SCRIPTED_REMOTE_ADAPTER, ScriptedRemote, type RemoteScript } from './scripted-remote-fixture.js';

@Entity({
  name: 'PullFolder',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [{ name: 'files', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'PullFile', mappedProperty: 'folder' }]
})
class PullFolder extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
  declare title: string;
}

@Entity({
  name: 'PullFile',
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'PullFolder',
      mappedProperty: 'files',
      onDelete: OnDeleteAction.CASCADE
    }
  ]
})
class PullFile extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
  declare title: string;
  declare folderId: UUID;
}

const instances: AiaoRx[] = [];
afterEach(async () => {
  for (const rx of instances.splice(0)) await rx.disconnectAll();
});

const open = async (script: RemoteScript): Promise<AiaoRx> => {
  const rx = new AiaoRx({
    dbName: `pull-reparent-${crypto.randomUUID()}`,
    context: { userId: 'tester', clientId: 'me' },
    entities: [PullFolder, PullFile],
    sync: { type: SyncType.Full, local: { adapter: 'pglite' }, remote: { adapter: SCRIPTED_REMOTE_ADAPTER } }
  });
  rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
  rx.adapter(SCRIPTED_REMOTE_ADAPTER, db => new ScriptedRemote(db, script));
  rx.use(aiaoRxPluginSync);
  rx.use(aiaoRxPluginHistory);
  instances.push(rx);
  await rx.connect('pglite');
  await rx.connect(SCRIPTED_REMOTE_ADAPTER);
  await rx.versionManager.getCurrentBranch();
  return rx;
};

const OLD = '00000000-0000-7000-8000-000000000001';
const NEW = '00000000-0000-7000-8000-000000000002';
const FILE = '00000000-0000-7000-8000-000000000003';

/** 别的客户端推到远端的一条变更 */
const remote = (
  id: number,
  type: 'INSERT' | 'UPDATE' | 'DELETE',
  entity: string,
  entityId: string,
  patch: Record<string, unknown> | null,
  inversePatch: Record<string, unknown> | null = null
): RemoteChange => {
  const now = new Date();
  const stamped = type === 'INSERT' ? { id: entityId, ...patch, createdAt: now, updatedAt: now } : patch;
  return {
    id,
    namespace: 'public',
    entity,
    entityId,
    branchId: 'main',
    type,
    clientId: 'other',
    createdAt: now,
    updatedAt: now,
    transactionId: null,
    localId: id,
    patch: stamped,
    inversePatch
  } as unknown as RemoteChange;
};

const everything = { where: { combinator: 'and', rules: [] } } as const;

const filesOf = async (rx: AiaoRx): Promise<unknown[]> => {
  const adapter = await rx.getAdapter('pglite');
  const rows = await adapter.getRepository(PullFile).find(everything);
  return rows.map(({ id, folderId }) => [id, folderId]);
};

describe('拉取：文件挪到新文件夹，旧文件夹删掉', () => {
  it('pull()：文件留在新文件夹下面', async () => {
    const script = newScript();
    const rx = await open(script);
    script.log.push(
      remote(1, 'INSERT', 'PullFolder', OLD, { title: '旧' }),
      remote(2, 'INSERT', 'PullFile', FILE, { title: '子', folderId: OLD })
    );
    await rx.syncManager.pull();
    expect(await filesOf(rx)).toEqual([[FILE, OLD]]);

    script.log.push(
      remote(3, 'INSERT', 'PullFolder', NEW, { title: '新' }),
      remote(4, 'UPDATE', 'PullFile', FILE, { folderId: NEW }, { folderId: OLD }),
      remote(5, 'DELETE', 'PullFolder', OLD, null, { id: OLD, title: '旧' })
    );
    await rx.syncManager.pull();
    expect(await filesOf(rx)).toEqual([[FILE, NEW]]);
  });
});
