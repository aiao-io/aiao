/**
 * @fileoverview 拉取时，别的设备把文件挪到新文件夹、又删了旧文件夹：文件要留在新文件夹下面。
 *
 * 旧文件夹的删除与文件的挪动分属两个仓库。删除先落库的话，还没挪走的文件被级联带走，后面的更新落空，而且不报错；
 * 外键是 `RESTRICT` 时则是文件夹这个仓库从此拉不下来。按仓库拉、分页拉、没点名子表时，两条改动不在同一次请求里，
 * 拉取要自己把它们凑进同一个事务。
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
  type EntityType,
  type RemoteChange,
  type UUID
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { afterEach, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { newScript, SCRIPTED_REMOTE_ADAPTER, ScriptedRemote, type RemoteScript } from './scripted-remote-fixture.js';

const title = { name: 'title', type: PropertyType.string } as const;
const everything = { where: { combinator: 'and', rules: [] } } as const;
const remoteOnly = { adapter: SCRIPTED_REMOTE_ADAPTER };

@Entity({
  name: 'PullFolder',
  properties: [title],
  relations: [
    { name: 'files', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'PullFile', mappedProperty: 'folder' },
    { name: 'notes', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'PullNote', mappedProperty: 'folder' },
    { name: 'pins', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'PullPin', mappedProperty: 'folder' }
  ]
})
class PullFolder extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
}

/** 文件的另一个上级 */
@Entity({
  name: 'PullOwner',
  properties: [title],
  relations: [{ name: 'files', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'PullFile', mappedProperty: 'owner' }]
})
class PullOwner extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
}

@Entity({
  name: 'PullFile',
  properties: [title],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'PullFolder',
      mappedProperty: 'files',
      onDelete: OnDeleteAction.CASCADE
    },
    {
      name: 'owner',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'PullOwner',
      mappedProperty: 'files',
      nullable: true
    },
    { name: 'comments', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'PullComment', mappedProperty: 'file' }
  ]
})
class PullFile extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
  declare title: string;
  declare folderId: UUID;
}

/** 挂在文件下面：文件夹删掉时隔着一层被带走 */
@Entity({
  name: 'PullComment',
  properties: [title],
  relations: [
    {
      name: 'file',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'PullFile',
      mappedProperty: 'comments',
      onDelete: OnDeleteAction.CASCADE
    }
  ]
})
class PullComment extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
}

/** 必填多对一，默认 `RESTRICT` */
@Entity({
  name: 'PullNote',
  properties: [title],
  relations: [{ name: 'folder', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'PullFolder', mappedProperty: 'notes' }]
})
class PullNote extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
}

/** 按条件同步：`pull()` 也是单独拉它 */
@Entity({
  name: 'PullPin',
  properties: [title],
  sync: {
    type: SyncType.Filter,
    local: { adapter: 'pglite' },
    remote: { ...remoteOnly, filter: () => ({ combinator: 'and', rules: [] }) }
  } as never,
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'PullFolder',
      mappedProperty: 'pins',
      onDelete: OnDeleteAction.CASCADE
    }
  ]
})
class PullPin extends EntityBase {
  static [ENTITY_STATIC_TYPES]: { idType: UUID };
}

const instances: AiaoRx[] = [];
afterEach(async () => {
  for (const rx of instances.splice(0)) await rx.disconnectAll();
});

const open = async (script: RemoteScript): Promise<AiaoRx> => {
  const rx = new AiaoRx({
    dbName: `pull-reparent-${crypto.randomUUID()}`,
    context: { userId: 'tester', clientId: 'me' },
    entities: [PullFolder, PullOwner, PullFile, PullComment, PullNote, PullPin],
    sync: { type: SyncType.Full, local: { adapter: 'pglite' }, remote: remoteOnly }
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

const idOf = (index: number): string => `00000000-0000-7000-8000-${String(index).padStart(12, '0')}`;
const [OLD, NEW, CHILD, OWNER, COMMENT, KEPT] = [1, 2, 3, 4, 5, 6].map(idOf);

type Values = Record<string, unknown>;

/** 别的客户端推到远端的变更：按写下的先后编号 */
const writerOf = (script: RemoteScript) => {
  const append = (
    type: RemoteChange['type'],
    entity: string,
    entityId: string,
    patch: Values | null,
    inversePatch: Values | null
  ): void => {
    const id = script.log.length + 1;
    const now = new Date();
    script.log.push({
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
      patch: type === 'INSERT' ? { id: entityId, ...patch, createdAt: now, updatedAt: now } : patch,
      inversePatch
    } as unknown as RemoteChange);
  };
  return {
    insert: (entity: string, id: string, values: Values) => append('INSERT', entity, id, values, null),
    update: (entity: string, id: string, values: Values, before: Values) =>
      append('UPDATE', entity, id, values, before),
    remove: (entity: string, id: string) => append('DELETE', entity, id, null, { id })
  };
};

const rowsOf = async (rx: AiaoRx, EntityClass: EntityType, field: string): Promise<unknown[]> => {
  const adapter = await rx.getAdapter('pglite');
  const rows = await adapter.getRepository(EntityClass).find(everything);
  return rows.map(row => [Reflect.get(row, 'id'), Reflect.get(row, field)]).sort();
};

/** 两个文件夹，旧的下面挂一行；都已经拉到本机 */
const pulled = async (childEntity: string) => {
  const script = newScript();
  const rx = await open(script);
  const remote = writerOf(script);
  remote.insert('PullFolder', OLD, { title: '旧' });
  remote.insert('PullFolder', NEW, { title: '新' });
  remote.insert(childEntity, CHILD, { title: '子', folderId: OLD });
  await rx.syncManager.pull({ fetchAll: true });
  return { rx, script, remote };
};

/** 挪走再删旧文件夹 */
const moveThenRemove = (remote: ReturnType<typeof writerOf>, childEntity: string): void => {
  remote.update(childEntity, CHILD, { folderId: NEW }, { folderId: OLD });
  remote.remove('PullFolder', OLD);
};

const PULLS: ReadonlyArray<readonly [string, (rx: AiaoRx) => Promise<unknown>]> = [
  ['pull()', rx => rx.syncManager.pull()],
  ['pull() 点名父子两个仓库', rx => rx.syncManager.pull({ repositoryFilter: ['PullFolder', 'PullFile'] })],
  ['pullRepository(文件)', rx => rx.syncManager.pullRepository('public', 'PullFile')],
  ['pullRepository(文件夹)，没有点名文件', rx => rx.syncManager.pullRepository('public', 'PullFolder')]
];

describe('拉取：文件挪到新文件夹，旧文件夹删掉', () => {
  it.each(PULLS)('%s：文件留在新文件夹下面', async (_name, pull) => {
    const { rx, remote } = await pulled('PullFile');
    moveThenRemove(remote, 'PullFile');
    await pull(rx);
    expect(await rowsOf(rx, PullFile, 'folderId')).toEqual([[CHILD, NEW]]);
    expect(await rowsOf(rx, PullFolder, 'title')).toEqual([[NEW, '新']]);

    // 一起拉过的不再拉第二遍，后面的照常拉
    remote.update('PullFile', CHILD, { title: '改名' }, { title: '子' });
    expect(await rx.syncManager.pull()).toMatchObject({ pulled: 1, applied: 1, failures: [] });
    expect(await rowsOf(rx, PullFile, 'title')).toEqual([[CHILD, '改名']]);
  });

  it('文件的改动排在下一页，旧文件夹的删除在这一页', async () => {
    const { rx, remote } = await pulled('PullFile');
    remote.update('PullFile', CHILD, { title: '改名' }, { title: '子' });
    moveThenRemove(remote, 'PullFile');
    await rx.syncManager.pull({ limit: 1, fetchAll: true });
    expect(await rowsOf(rx, PullFile, 'folderId')).toEqual([[CHILD, NEW]]);
  });

  it('按仓库分页拉：删除之前的几页照常落库，轮到删除时文件已经挪走', async () => {
    const { rx, remote } = await pulled('PullFile');
    remote.update('PullFolder', NEW, { title: '新二' }, { title: '新' });
    remote.update('PullFile', CHILD, { title: '改名' }, { title: '子' });
    moveThenRemove(remote, 'PullFile');
    const result = await rx.syncManager.pullRepository('public', 'PullFolder', { limit: 1, fetchAll: true });
    expect(result).toMatchObject({ hasMore: false, persistedProgress: true, historyInvalidated: true });
    expect(await rowsOf(rx, PullFile, 'folderId')).toEqual([[CHILD, NEW]]);
    expect(await rowsOf(rx, PullFolder, 'title')).toEqual([[NEW, '新二']]);
  });

  it('挪走的文件同时换到新建的归属人名下：归属人一起拉下来', async () => {
    const { rx, remote } = await pulled('PullFile');
    remote.insert('PullOwner', OWNER, { title: '归属人' });
    remote.update('PullFile', CHILD, { folderId: NEW, ownerId: OWNER }, { folderId: OLD, ownerId: null });
    remote.remove('PullFolder', OLD);
    await rx.syncManager.pullRepository('public', 'PullFolder');
    expect(await rowsOf(rx, PullFile, 'ownerId')).toEqual([[CHILD, OWNER]]);
    expect(await rowsOf(rx, PullOwner, 'title')).toEqual([[OWNER, '归属人']]);
  });

  it('隔着一层：评论挪到别的文件，原来的文件跟着旧文件夹删掉', async () => {
    const { rx, remote } = await pulled('PullFile');
    remote.insert('PullFile', KEPT, { title: '留下的', folderId: NEW });
    remote.insert('PullComment', COMMENT, { title: '评论', fileId: CHILD });
    await rx.syncManager.pull();
    remote.update('PullComment', COMMENT, { fileId: KEPT }, { fileId: CHILD });
    remote.remove('PullFile', CHILD);
    remote.remove('PullFolder', OLD);
    await rx.syncManager.pullRepository('public', 'PullFolder');
    expect(await rowsOf(rx, PullComment, 'fileId')).toEqual([[COMMENT, KEPT]]);
    expect(await rowsOf(rx, PullFile, 'folderId')).toEqual([[KEPT, NEW]]);
  });

  it('子表按条件同步：pull() 单独拉它，也不丢', async () => {
    const { rx, remote } = await pulled('PullPin');
    expect(await rowsOf(rx, PullPin, 'folderId')).toEqual([[CHILD, OLD]]);
    moveThenRemove(remote, 'PullPin');
    await rx.syncManager.pull();
    expect(await rowsOf(rx, PullPin, 'folderId')).toEqual([[CHILD, NEW]]);
  });
});

describe('拉取：外键是 RESTRICT 的便签', () => {
  const folderOnly = (rx: AiaoRx): Promise<unknown> => rx.syncManager.pullRepository('public', 'PullFolder');
  const all = (rx: AiaoRx): Promise<unknown> => rx.syncManager.pull();

  it.each([
    ['pull()', all],
    ['只拉文件夹', folderOnly]
  ])('便签挪走再删旧文件夹，%s', async (_name, pull) => {
    const { rx, remote } = await pulled('PullNote');
    moveThenRemove(remote, 'PullNote');
    await pull(rx);
    expect(await rowsOf(rx, PullNote, 'folderId')).toEqual([[CHILD, NEW]]);
    expect(await rowsOf(rx, PullFolder, 'title')).toEqual([[NEW, '新']]);
  });

  it.each([
    ['pull()', all],
    ['只拉文件夹', folderOnly]
  ])('便签删掉再删旧文件夹，%s', async (_name, pull) => {
    const { rx, remote } = await pulled('PullNote');
    remote.remove('PullNote', CHILD);
    remote.remove('PullFolder', OLD);
    await pull(rx);
    expect(await rowsOf(rx, PullNote, 'folderId')).toEqual([]);
    expect(await rowsOf(rx, PullFolder, 'title')).toEqual([[NEW, '新']]);
  });
});

describe('拉取：没有挪走的照旧跟着删', () => {
  it('远端把文件夹连同文件一起删了：两行都没了，子表随后照常拉', async () => {
    const { rx, remote } = await pulled('PullFile');
    remote.remove('PullFile', CHILD);
    remote.remove('PullFolder', OLD);
    await rx.syncManager.pullRepository('public', 'PullFolder');
    expect(await rowsOf(rx, PullFile, 'folderId')).toEqual([]);
    expect(await rx.syncManager.pull()).toMatchObject({ failures: [] });
  });

  it('本机刚建在旧文件夹下、还没推送的文件：旧文件夹留着，文件也在里面', async () => {
    const { rx, remote } = await pulled('PullFile');
    const mine = await new PullFile({ title: '本机的', folderId: OLD } as never).save();
    moveThenRemove(remote, 'PullFile');
    await rx.syncManager.pull();
    const files = [
      [CHILD, NEW],
      [mine.id, OLD]
    ];
    const folders = [
      [NEW, '新'],
      [OLD, '旧']
    ];
    expect(await rowsOf(rx, PullFile, 'folderId')).toEqual(files.sort());
    expect(await rowsOf(rx, PullFolder, 'title')).toEqual(folders.sort());
  });
});
