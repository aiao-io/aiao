/**
 * @fileoverview 启用工作树之后调真实的同步入口：远端改了什么，工作树里就有什么（epic-006 发布门禁 10）。
 *
 * @remarks
 * 捕获套件只声明意图、直接调写原语；这里从 `syncManager` 的公开入口进去，走同步插件自己的分页、压缩、事务与声明。
 * 每条用例都核对三件事：条目与来源、`status()` 的计数、HEAD 加条目重放出来的行与业务表逐列相等。
 */
import {
  AiaoRx,
  AiaoRxSync,
  declareTrustedWrite,
  Entity,
  EntityBase,
  EntityRemoteUpdatedEvent,
  getEntityMetadata,
  PropertyType,
  RelationKind,
  SyncType,
  TrustedWriteIntent,
  uuid,
  type ConflictResolver,
  type EntityType,
  type RemoteChange
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import {
  aiaoRxPluginWorkingTree,
  assertColdReplayInvariant,
  UNTRACKED_BOOKKEEPING_FIELDS,
  type ColdReplaySnapshot,
  type WorkingTreeDiffEntry
} from '@aiao/rx-plugin-working-tree';
import { firstValueFrom } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { PGliteTransactionExecutor } from '../transaction/PGliteTransactionExecutor.js';
import { newScript, SCRIPTED_REMOTE_ADAPTER, ScriptedRemote, type RemoteScript } from './scripted-remote-fixture.js';

const title = { name: 'title', type: PropertyType.string } as const;

@Entity({ name: 'EntryDoc', properties: [title] })
class EntryDoc extends EntityBase {
  declare title: string;
}

/** 两个字段：别人和自己改的不是同一个 */
@Entity({ name: 'EntryCard', properties: [title, { name: 'note', type: PropertyType.string }] })
class EntryCard extends EntityBase {
  declare title: string;
  declare note: string;
}

/** 整数主键：变更日志里存的写法与字符串主键不同 */
@Entity({
  name: 'EntryNumbered',
  properties: [{ name: 'id', type: PropertyType.integer, primary: true }, title]
})
class EntryNumbered extends EntityBase {
  declare title: string;
}

/** 按条件同步；`cleanupExpired()` 删掉的是不再满足这个条件的行 */
@Entity({
  name: 'EntryMemo',
  properties: [title],
  sync: {
    type: SyncType.Filter,
    local: { adapter: 'pglite' },
    remote: {
      adapter: SCRIPTED_REMOTE_ADAPTER,
      filter: () => ({ combinator: 'and', rules: [{ field: 'title', operator: '!=', value: '过期' }] })
    }
  } as never
})
class EntryMemo extends EntityBase {
  declare title: string;
}

/** 删掉它时，文件的外键置空、附件一起删 */
@Entity({
  name: 'EntryFolder',
  properties: [title],
  relations: [
    { name: 'files', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'EntryFile', mappedProperty: 'folder' },
    { name: 'parts', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'EntryPart', mappedProperty: 'folder' }
  ]
})
class EntryFolder extends EntityBase {
  declare title: string;
}

@Entity({
  name: 'EntryFile',
  properties: [title],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'EntryFolder',
      mappedProperty: 'files',
      nullable: true
    }
  ]
})
class EntryFile extends EntityBase {
  declare title: string;
  declare folderId: string | null;
}

@Entity({
  name: 'EntryPart',
  properties: [title],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'EntryFolder',
      mappedProperty: 'parts',
      onDelete: 'CASCADE'
    }
  ]
})
class EntryPart extends EntityBase {
  declare title: string;
  declare folderId: string;
}

const ENTITIES = [EntryDoc, EntryCard, EntryNumbered, EntryMemo, EntryFolder, EntryFile, EntryPart];
const instances: AiaoRx[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const rx of instances.splice(0)) await rx.disconnectAll();
});

/** `beforeEnable` 在启用提交能力之前跑：那时写下的行，提交里没有记录 */
const open = async (script: RemoteScript, beforeEnable?: (rx: AiaoRx) => Promise<unknown>): Promise<AiaoRx> => {
  const rx = new AiaoRx({
    dbName: `working-tree-sync-entries-${crypto.randomUUID()}`,
    context: { userId: 'tester', clientId: 'me' },
    entities: ENTITIES,
    sync: { type: SyncType.Full, local: { adapter: 'pglite' }, remote: { adapter: SCRIPTED_REMOTE_ADAPTER } }
  });
  rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
  rx.adapter(SCRIPTED_REMOTE_ADAPTER, db => new ScriptedRemote(db, script));
  rx.use(aiaoRxPluginHistory);
  rx.use(aiaoRxPluginSync);
  rx.use(aiaoRxPluginWorkingTree);
  instances.push(rx);
  await rx.connect('pglite');
  await rx.connect(SCRIPTED_REMOTE_ADAPTER);
  await rx.versionManager.getCurrentBranch();
  await beforeEnable?.(rx);
  await rx.workingTree.enable();
  return rx;
};

/** 别的客户端推到远端的一条变更；与真实远端一样，INSERT 带整行，UPDATE 与 DELETE 带改之前的值 */
const remoteWrite = (
  script: RemoteScript,
  type: RemoteChange['type'],
  EntityClass: EntityType,
  entityId: string,
  values: Record<string, unknown> | null,
  before: Record<string, unknown> | null = null,
  branchId = 'main'
): void => {
  const { namespace, name } = getEntityMetadata(EntityClass);
  const id = script.log.length + 1;
  const now = new Date();
  script.log.push({
    id,
    namespace,
    entity: name,
    entityId,
    branchId,
    type,
    clientId: 'other',
    createdAt: now,
    updatedAt: now,
    transactionId: null,
    localId: id,
    patch:
      type === 'INSERT' ?
        { id: entityId, ...values, createdAt: now, updatedAt: now, createdBy: null, updatedBy: null }
      : values,
    inversePatch: before
  } as unknown as RemoteChange);
};

const excluded = new Set<string>(['id', ...UNTRACKED_BOOKKEEPING_FIELDS]);
const tracked = (fields: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(fields).filter(([column]) => !excluded.has(column)));

/** 两张业务表现在的行；工作树干净时它就是 HEAD */
const tablesOf = async (rx: AiaoRx): Promise<ColdReplaySnapshot> => {
  const adapter = await rx.getAdapter('pglite');
  return adapter.transaction(async executor => {
    const snapshot: ColdReplaySnapshot[number][] = [];
    for (const EntityClass of ENTITIES) {
      const { namespace, name } = getEntityMetadata(EntityClass);
      const { columns, rows } = await executor.query(`SELECT * FROM ${executor.tableRef(EntityClass)}`);
      for (const row of rows) {
        const fields = Object.fromEntries(columns.map((column, index) => [column, row[index]]));
        snapshot.push({ namespace, entity: name, entityId: String(fields['id']), fields: tracked(fields) });
      }
    }
    return snapshot;
  });
};

const entriesOf = async (rx: AiaoRx): Promise<WorkingTreeDiffEntry[]> => {
  const { entries } = await rx.workingTree.diff();
  return entries.map(entry => ({ ...entry, patch: entry.patch && tracked(entry.patch) }));
};

/** 放弃当前分支全部未提交的改动 */
const discardAll = async (rx: AiaoRx): Promise<void> => {
  const { branchId, activationRevision, headRevision, workingTreeRevision } = await rx.workingTree.status();
  const discarded = await rx.workingTree.discard({
    expectedBranch: { branchId, activationRevision },
    expectedHeadRevision: headRevision,
    expectedWorkingTreeRevision: workingTreeRevision
  });
  expect(discarded.ok).toBe(true);
};

const commitAll = async (rx: AiaoRx): Promise<void> => {
  const { branchId, activationRevision, headRevision, workingTreeRevision } = await rx.workingTree.status();
  const result = await rx.workingTree.commit('同步之前', {
    expectedBranch: { branchId, activationRevision },
    expectedHeadRevision: headRevision,
    expectedWorkingTreeRevision: workingTreeRevision,
    authorId: 'tester',
    operationId: uuid()
  });
  expect(result.ok).toBe(true);
};

interface Rows {
  readonly changed: string;
  readonly removed: string;
  readonly added: string;
}

const rowsFor = (): Rows => ({ changed: uuid(), removed: uuid(), added: uuid() });

/** 两张表各有两行、已经提交、工作树干净；然后远端各改一行、删一行、加一行，还没拉 */
const scene = async () => {
  const script = newScript();
  const docs = rowsFor();
  const memos = rowsFor();
  const seeds = [
    [EntryDoc, docs],
    [EntryMemo, memos]
  ] as const;
  const rx = await open(script);
  for (const [EntityClass, { changed, removed }] of seeds) {
    remoteWrite(script, 'INSERT', EntityClass, changed, { title: '旧' });
    remoteWrite(script, 'INSERT', EntityClass, removed, { title: '要删' });
  }
  await rx.syncManager.pull();
  await commitAll(rx);
  const head = await tablesOf(rx);
  expect(head).toHaveLength(4);
  expect(await entriesOf(rx)).toEqual([]);
  for (const [EntityClass, { changed, removed, added }] of seeds) {
    remoteWrite(script, 'UPDATE', EntityClass, changed, { title: '新' }, { title: '旧' });
    remoteWrite(script, 'DELETE', EntityClass, removed, null, { title: '要删' });
    remoteWrite(script, 'INSERT', EntityClass, added, { title: '加' });
  }
  return { rx, script, head, docs, memos };
};

type Expected = readonly [entity: string, id: string, operation: string, origin: string, title: unknown];

const expectedOf = (entity: string, { changed, removed, added }: Rows): Expected[] => [
  [entity, changed, 'update', 'remote_sync', '新'],
  [entity, removed, 'delete', 'remote_sync', undefined],
  [entity, added, 'insert', 'remote_sync', '加']
];

/** 工作树恰好是这几条，计数对得上，HEAD 加条目重放出来就是业务表 */
const expectWorkingTree = async (rx: AiaoRx, head: ColdReplaySnapshot, expected: readonly Expected[]) => {
  const entries = await entriesOf(rx);
  const seen = entries.map(entry => [
    entry.entity,
    entry.entityId,
    entry.operation,
    entry.origin,
    entry.patch?.['title']
  ]);
  expect(seen.sort()).toEqual([...expected].sort());
  const local = expected.filter(([, , , origin]) => origin === 'local').length;
  expect(await rx.workingTree.status()).toMatchObject({
    entryCount: expected.length,
    clean: expected.length === 0,
    byOrigin: { local, remote_sync: expected.length - local }
  });
  assertColdReplayInvariant({ head, entries: entries as never, actual: await tablesOf(rx) });
};

type Entry = (rx: AiaoRx) => Promise<unknown>;

describe('同步入口写下的变化都进工作树', () => {
  const both: [string, Entry][] = [
    ['pull()', rx => rx.syncManager.pull()],
    ['sync()', rx => rx.syncManager.sync()],
    ["bulkSync({ operation: 'pull' })", rx => rx.syncManager.bulkSync({ operation: 'pull' })]
  ];
  it.each(both)('%s：全量与按条件同步的表都有条目', async (_name, sync) => {
    const { rx, head, docs, memos } = await scene();
    await sync(rx);
    await expectWorkingTree(rx, head, [...expectedOf('EntryDoc', docs), ...expectedOf('EntryMemo', memos)]);
  });

  const single: [string, Entry][] = [
    ['pullRepository()', rx => rx.syncManager.pullRepository('public', 'EntryDoc')],
    ['syncRepository()', rx => rx.syncManager.syncRepository('public', 'EntryDoc')],
    [
      'pull({ repositoryFilter })',
      rx => rx.syncManager.pull({ repositoryFilter: [{ namespace: 'public', entity: 'EntryDoc' }] })
    ]
  ];
  it.each(single)('%s：只有点名的表有条目', async (_name, sync) => {
    const { rx, head, docs } = await scene();
    await sync(rx);
    await expectWorkingTree(rx, head, expectedOf('EntryDoc', docs));
  });

  it('pullRepository()：按条件同步的表', async () => {
    const { rx, head, memos } = await scene();
    await rx.syncManager.pullRepository('public', 'EntryMemo');
    await expectWorkingTree(rx, head, expectedOf('EntryMemo', memos));
  });

  it('pullRepository() 一条一条地分页拉：同一行折叠成一条', async () => {
    const { rx, script, head, docs } = await scene();
    remoteWrite(script, 'UPDATE', EntryDoc, docs.added, { title: '加了又改' }, { title: '加' });
    await rx.syncManager.pullRepository('public', 'EntryDoc', { limit: 1, fetchAll: true });
    const [changed, removed] = expectedOf('EntryDoc', docs);
    await expectWorkingTree(rx, head, [
      changed,
      removed,
      ['EntryDoc', docs.added, 'insert', 'remote_sync', '加了又改']
    ]);
  });

  it('本地没提交的改动还在，来源分得开', async () => {
    const { rx, head, docs } = await scene();
    const mine = rx.entityManager.instantiate(EntryDoc, { title: '我写的' });
    await mine.save();
    await rx.syncManager.pullRepository('public', 'EntryDoc');
    await expectWorkingTree(rx, head, [
      ...expectedOf('EntryDoc', docs),
      ['EntryDoc', String(mine.id), 'insert', 'local', '我写的']
    ]);
  });

  it('再拉一次没有新变更：条目与修订号都不动', async () => {
    const { rx, head, docs, memos } = await scene();
    await rx.syncManager.pull();
    const before = await rx.workingTree.status();
    await rx.syncManager.pull();
    expect(await rx.workingTree.status()).toEqual(before);
    await expectWorkingTree(rx, head, [...expectedOf('EntryDoc', docs), ...expectedOf('EntryMemo', memos)]);
  });
});

describe('从已提交的分支分出来、第一次在上面拉取', () => {
  /** 拉了两行、提交、分出 `forked` 并切过去；`before` 在分出来之前跑 */
  const forked = async (before?: (rx: AiaoRx, script: RemoteScript, changed: string) => Promise<void>) => {
    const script = newScript();
    const [changed, removed] = [uuid(), uuid()];
    const rx = await open(script);
    remoteWrite(script, 'INSERT', EntryDoc, changed, { title: '旧' });
    remoteWrite(script, 'INSERT', EntryDoc, removed, { title: '要删' });
    await rx.syncManager.pull();
    await before?.(rx, script, changed);
    await commitAll(rx);
    const head = await tablesOf(rx);
    await rx.versionManager.createBranch('forked');
    await rx.versionManager.switchBranch('forked');
    await expectWorkingTree(rx, head, []);
    return { rx, script, head, changed, removed };
  };

  const pulls: [string, Entry][] = [
    ['pull()', rx => rx.syncManager.pull()],
    ['pullRepository()', rx => rx.syncManager.pullRepository('public', 'EntryDoc')]
  ];

  it.each(pulls)('%s：远端没有新变更，一条不拉，工作树还是干净的', async (_name, pull) => {
    const { rx, head } = await forked();
    expect(await pull(rx)).toMatchObject({ pulled: 0 });
    await expectWorkingTree(rx, head, []);
  });

  it.each(pulls)('%s：远端改了一行、删了一行，记成修改与删除', async (_name, pull) => {
    const { rx, script, head, changed, removed } = await forked();
    remoteWrite(script, 'UPDATE', EntryDoc, changed, { title: '新' }, { title: '旧' });
    remoteWrite(script, 'DELETE', EntryDoc, removed, null, { title: '要删' });
    expect(await pull(rx)).toMatchObject({ pulled: 2 });
    await expectWorkingTree(rx, head, [
      ['EntryDoc', changed, 'update', 'remote_sync', '新'],
      ['EntryDoc', removed, 'delete', 'remote_sync', undefined]
    ]);
  });

  it('本机改过、已经推上去的值不被远端更早的值盖回去', async () => {
    const { rx, head, changed } = await forked(async (opened, script, id) => {
      const doc = (await firstValueFrom(EntryDoc.get(id as never))) as EntryDoc;
      doc.title = '我改的';
      await doc.save();
      script.receipt = change => {
        const remoteId = script.log.length + 1;
        script.log.push({ ...change, id: remoteId, localId: change.id, clientId: 'me', branchId: 'main' } as never);
        return { localId: change.id, status: 'applied', remoteId };
      };
      await opened.syncManager.push();
    });
    await rx.syncManager.pull();
    await expectWorkingTree(rx, head, []);
    expect(head.find(row => row.entityId === changed)?.fields['title']).toBe('我改的');
  });

  it('旧版本建的分支没有接过进度：第一次拉取之前补上', async () => {
    const { rx, script, head, changed } = await forked();
    const adapter = await rx.getAdapter('pglite');
    await adapter.transaction(async executor => {
      const repository = executor.getRepository(AiaoRxSync);
      await executor.removeMany(
        await repository.find({
          where: { combinator: 'and', rules: [{ field: 'branchId', operator: '=', value: 'forked' }] }
        })
      );
    });
    remoteWrite(script, 'UPDATE', EntryDoc, changed, { title: '新' }, { title: '旧' });
    await rx.syncManager.pull();
    await expectWorkingTree(rx, head, [['EntryDoc', changed, 'update', 'remote_sync', '新']]);
  });

  /** 旧版本留下的样子：`work` 上推过、从没拉过，`main` 后来又往前拉；`onWork` 是别的设备接着往 `work` 推的 */
  const oldForkPushed = async (onWork?: (script: RemoteScript) => void) => {
    const script = newScript();
    const mine = uuid();
    const rx = await open(script);
    remoteWrite(script, 'INSERT', EntryDoc, mine, { title: '旧' });
    await rx.syncManager.pull();
    await commitAll(rx);
    await rx.versionManager.createBranch('work');
    await rx.versionManager.switchBranch('work');
    const doc = (await firstValueFrom(EntryDoc.get(mine as never))) as EntryDoc;
    doc.title = '我改的';
    await doc.save();
    script.receipt = change => {
      const remoteId = script.log.length + 1;
      script.log.push({ ...change, id: remoteId, localId: change.id, clientId: '刷新前的我' } as never);
      return { localId: change.id, status: 'applied', remoteId };
    };
    await rx.syncManager.push();
    expect(script.log.at(-1)).toMatchObject({ branchId: 'work', type: 'UPDATE' });
    await commitAll(rx);
    onWork?.(script);
    await rx.versionManager.switchBranch('main');
    remoteWrite(script, 'INSERT', EntryDoc, uuid(), { title: '主干上更晚的一条' });
    await rx.syncManager.pull();
    const adapter = await rx.getAdapter('pglite');
    await adapter.transaction(async executor => {
      const repository = executor.getRepository(AiaoRxSync);
      const records = await repository.find({
        where: { combinator: 'and', rules: [{ field: 'branchId', operator: '=', value: 'work' }] }
      });
      for (const record of records) {
        await repository.update(record, { lastPullRemoteChangeId: null, lastPulledAt: null });
      }
    });
    await rx.versionManager.switchBranch('work');
    return { rx, mine };
  };

  const titleOf = async (rx: AiaoRx, id: string) =>
    (await tablesOf(rx)).find(row => row.entityId === id)?.fields['title'];

  it('旧版本建的分支上自己推过：不当成别人的变更，推过的值不被盖回去', async () => {
    const { rx, mine } = await oldForkPushed();
    expect(await rx.syncManager.pull()).toMatchObject({ pulled: 0 });
    expect(await titleOf(rx, mine)).toBe('我改的');
  });

  it('旧版本建的分支上自己推过、别的设备也推过：拉得到别人的，推过的值也还在', async () => {
    const theirs = uuid();
    const { rx, mine } = await oldForkPushed(script => {
      remoteWrite(script, 'INSERT', EntryDoc, theirs, { title: '别的设备推到 work 的' });
      Object.assign(script.log.at(-1)!, { branchId: 'work' });
    });
    await rx.syncManager.pull();
    expect(await titleOf(rx, theirs)).toBe('别的设备推到 work 的');
    expect(await titleOf(rx, mine)).toBe('我改的');
  });

  it('远端早就有同名分支：它更早的变更照样拉得到', async () => {
    const theirs = uuid();
    const { rx } = await forked(async (opened, script) => {
      remoteWrite(script, 'INSERT', EntryDoc, theirs, { title: '别人在同名分支上写的' });
      Object.assign(script.log.at(-1)!, { branchId: 'forked' });
      remoteWrite(script, 'INSERT', EntryMemo, uuid(), { title: '主干上更晚的一条' });
      remoteWrite(script, 'INSERT', EntryDoc, uuid(), { title: '主干上更晚的一条' });
      await opened.syncManager.pull();
    });
    await rx.syncManager.pull();
    expect((await tablesOf(rx)).map(row => row.entityId)).toContain(theirs);
  });
});

describe('先推送、后拉取：落库后就是远端日志放完的结果', () => {
  /** 推上去的变更照真实远端记进日志 */
  const echoPushes = (script: RemoteScript): void => {
    script.receipt = change => {
      const remoteId = script.log.length + 1;
      script.log.push({ ...change, id: remoteId, localId: change.id, clientId: 'me' } as never);
      return { localId: change.id, status: 'applied', remoteId };
    };
  };

  /** 一张卡片拉下来、提交；别人先改一次，自己没拉就改同一行并推上去 */
  const pushedOver = async (
    theirs: (script: RemoteScript, id: string) => void,
    mine: (card: EntryCard) => Promise<unknown>
  ) => {
    const script = newScript();
    const id = uuid();
    const rx = await open(script);
    remoteWrite(script, 'INSERT', EntryCard, id, { title: '旧标题', note: '旧备注' });
    await rx.syncManager.pull();
    await commitAll(rx);
    const head = await tablesOf(rx);
    theirs(script, id);
    const card = (await firstValueFrom(EntryCard.get(id as never))) as EntryCard;
    await mine(card);
    echoPushes(script);
    await rx.syncManager.push();
    return { rx, script, id, head, card };
  };

  const theirTitle = (script: RemoteScript, id: string): void =>
    remoteWrite(script, 'UPDATE', EntryCard, id, { title: '别人的标题' }, { title: '旧标题' });
  const myTitle = (card: EntryCard): Promise<unknown> => Object.assign(card, { title: '我的标题' }).save();

  /** 卡片的行，与 HEAD 加条目重放的结果逐列相等 */
  const cardsOf = async (rx: AiaoRx, head: ColdReplaySnapshot) => {
    const actual = await tablesOf(rx);
    const entries = await entriesOf(rx);
    assertColdReplayInvariant({ head, entries: entries as never, actual });
    return actual.map(({ fields }) => ({ title: fields['title'], note: fields['note'] }));
  };

  const pulls: [string, Entry][] = [
    ['pull()', rx => rx.syncManager.pull()],
    ['pull() 一页一条，只拉一页', rx => rx.syncManager.pull({ limit: 1 })],
    ['pullRepository()', rx => rx.syncManager.pullRepository('public', 'EntryCard')],
    [
      'pullRepository() 一页一条',
      rx => rx.syncManager.pullRepository('public', 'EntryCard', { limit: 1, fetchAll: true })
    ]
  ];

  it.each(pulls)('%s：同一个字段，留自己后推的', async (_name, pull) => {
    const { rx, head } = await pushedOver(theirTitle, myTitle);
    await pull(rx);
    expect(await cardsOf(rx, head)).toEqual([{ title: '我的标题', note: '旧备注' }]);
  });

  it.each(pulls)('%s：不同字段，两边的都在', async (_name, pull) => {
    const { rx, head } = await pushedOver(
      (script, id) => remoteWrite(script, 'UPDATE', EntryCard, id, { note: '别人的备注' }, { note: '旧备注' }),
      myTitle
    );
    await pull(rx);
    expect(await cardsOf(rx, head)).toEqual([{ title: '我的标题', note: '别人的备注' }]);
  });

  it.each(pulls)('%s：推完又改了还没推，没推的值不丢', async (_name, pull) => {
    const { rx, head, card, script } = await pushedOver(theirTitle, myTitle);
    await Object.assign(card, { title: '还没推的' }).save();
    await pull(rx);
    expect(await cardsOf(rx, head)).toEqual([{ title: '还没推的', note: '旧备注' }]);
    await rx.syncManager.push();
    expect(script.log.at(-1)?.patch).toMatchObject({ title: '还没推的' });
  });

  it.each(pulls)('%s：别人先删、自己后推修改，行没了', async (_name, pull) => {
    const { rx, head } = await pushedOver(
      (script, id) => remoteWrite(script, 'DELETE', EntryCard, id, null, { title: '旧标题', note: '旧备注' }),
      myTitle
    );
    await pull(rx);
    expect(await cardsOf(rx, head)).toEqual([]);
  });

  it.each(pulls)('%s：别人先改、自己后推删除，行没了', async (_name, pull) => {
    const { rx, head } = await pushedOver(theirTitle, card => card.remove());
    await pull(rx);
    expect(await cardsOf(rx, head)).toEqual([]);
  });

  it.each(pulls)('%s：提交之后放弃拉来的，回到提交时的样子', async (_name, pull) => {
    const { rx, script, id } = await pushedOver(
      (script, id) =>
        remoteWrite(
          script,
          'UPDATE',
          EntryCard,
          id,
          { title: '别人的标题', note: '别人的备注' },
          { title: '旧标题', note: '旧备注' }
        ),
      myTitle
    );
    await commitAll(rx);
    const head = await tablesOf(rx);
    await pull(rx);
    expect(await cardsOf(rx, head)).toEqual([{ title: '我的标题', note: '别人的备注' }]);
    const [entry] = await entriesOf(rx);
    expect([entry.patch, entry.inversePatch]).toEqual([{ note: '别人的备注' }, { note: '旧备注' }]);
    await discardAll(rx);
    expect(await tablesOf(rx)).toEqual(head);
    expect(script.log.filter(change => change.entityId === id)).toHaveLength(3);
  });

  describe('提交之后拉取、再放弃：回到提交时的样子，不看别人日志里记的旧值', () => {
    const keepRemote: ConflictResolver = { resolve: async () => ({ type: 'KEEP_REMOTE' }) };
    const scenes: [string, (script: RemoteScript, id: string) => void, Scene][] = [
      [
        '别人没拉到我的就改了同一个字段',
        () => undefined,
        {
          later: (script, id) =>
            remoteWrite(script, 'UPDATE', EntryCard, id, { title: '别人的标题' }, { title: '旧标题' }),
          landed: [['别人的标题', '旧备注']]
        }
      ],
      [
        '别人没拉到我的就删了',
        () => undefined,
        {
          later: (script, id) =>
            remoteWrite(script, 'DELETE', EntryCard, id, null, { title: '旧标题', note: '旧备注' }),
          landed: []
        }
      ],
      [
        '别人先删掉又重建，我后推了标题',
        (script, id) => {
          remoteWrite(script, 'DELETE', EntryCard, id, null, { title: '旧标题', note: '旧备注' });
          remoteWrite(script, 'INSERT', EntryCard, id, { title: '重建的', note: '重建的备注' });
        },
        { landed: [['我的标题', '重建的备注']] }
      ],
      [
        '我推完之后别人删掉又重建',
        () => undefined,
        {
          later: (script, id) => {
            remoteWrite(script, 'DELETE', EntryCard, id, null, { title: '旧标题', note: '旧备注' });
            remoteWrite(script, 'INSERT', EntryCard, id, { title: '重建的', note: '重建的备注' });
          },
          landed: [['重建的', '重建的备注']]
        }
      ],
      [
        '没推的改动判给远端',
        (script, id) => remoteWrite(script, 'UPDATE', EntryCard, id, { note: '别人的备注' }, { note: '很早的备注' }),
        { unpushed: '还没推的', landed: [['我的标题', '别人的备注']] }
      ]
    ];

    /** 自己推完之后的事 */
    interface Scene {
      readonly later?: (script: RemoteScript, id: string) => void;
      /** 又改了标题，提交了、没推 */
      readonly unpushed?: string;
      /** 拉取之后的标题与备注 */
      readonly landed: string[][];
    }

    /** `updatedBy` 是只读列，放弃时的修改写不回去（插件文档「簿记字段不跟着回写」） */
    const withoutUpdatedBy = (rows: ColdReplaySnapshot) =>
      rows.map(({ fields, ...row }) => ({
        ...row,
        fields: Object.fromEntries(Object.entries(fields).filter(([column]) => column !== 'updatedBy'))
      }));

    const options = { conflictResolver: keepRemote };
    const entrances: [string, Entry][] = [
      ['pull()', rx => rx.syncManager.pull(options)],
      ['pull() 一页一条', rx => rx.syncManager.pull({ ...options, limit: 1, fetchAll: true })],
      ['pullRepository()', rx => rx.syncManager.pullRepository('public', 'EntryCard', options)],
      [
        'pullRepository() 一页一条',
        rx => rx.syncManager.pullRepository('public', 'EntryCard', { ...options, limit: 1, fetchAll: true })
      ]
    ];

    it.each(
      scenes.flatMap(([name, before, scene]) =>
        entrances.map(([entrance, pull]) => [`${name}，${entrance}`, before, scene, pull] as const)
      )
    )('%s', async (_name, before, { later, unpushed, landed }, pull) => {
      const { rx, script, id, card } = await pushedOver(before, myTitle);
      if (unpushed) await Object.assign(card, { title: unpushed }).save();
      await commitAll(rx);
      const head = await tablesOf(rx);
      later?.(script, id);
      await pull(rx);
      expect((await cardsOf(rx, head)).map(({ title, note }) => [title, note])).toEqual(landed);
      await discardAll(rx);
      expect(withoutUpdatedBy(await tablesOf(rx))).toEqual(withoutUpdatedBy(head));
      expect(await entriesOf(rx)).toEqual([]);
    });
  });

  describe('子分支：父分支已经先拉过，带过来的行里就是新值', () => {
    it.each([
      ['改了', [['UPDATE', { title: '别人的' }]], 'update'],
      ['删了', [['DELETE', null]], 'delete'],
      [
        '删掉又重建',
        [
          ['DELETE', null],
          ['INSERT', { title: '重建的', note: '重建的备注' }]
        ],
        'update'
      ]
    ] as const)('别人把它%s：照远端日志的旧值记，放弃退回提交时的样子', async (_name, writes, operation) => {
      const script = newScript();
      const id = uuid();
      const rx = await open(script);
      const old = { title: '旧标题', note: '旧备注' };
      remoteWrite(script, 'INSERT', EntryCard, id, old);
      await rx.syncManager.pull();
      await commitAll(rx);
      const head = await tablesOf(rx);
      await rx.versionManager.createBranch('work');
      for (const [type, values] of writes) {
        remoteWrite(script, type, EntryCard, id, values, type === 'INSERT' ? null : old);
      }
      await rx.syncManager.pull();
      await rx.versionManager.switchBranch('work');
      await rx.syncManager.pull();
      expect((await entriesOf(rx)).map(entry => entry.operation)).toEqual([operation]);
      assertColdReplayInvariant({ head, entries: (await entriesOf(rx)) as never, actual: await tablesOf(rx) });
      await discardAll(rx);
      expect((await tablesOf(rx)).map(({ fields }) => [fields['title'], fields['note']])).toEqual([
        ['旧标题', '旧备注']
      ]);
    });
  });

  describe('来回切分支：旧值照这条分支自己的提交记，不看别的分支拉到了哪里', () => {
    const OLD = { title: '旧标题', note: '旧备注' };
    const titlesOf = (rows: ColdReplaySnapshot) => rows.map(({ fields }) => [fields['title'], fields['note']]);

    /** `main` 上一张卡片，拉下来、提交了；分出子分支，还在 `main` 上 */
    const committedCard = async () => {
      const script = newScript();
      const id = uuid();
      const rx = await open(script);
      remoteWrite(script, 'INSERT', EntryCard, id, OLD);
      await rx.syncManager.pull();
      await commitAll(rx);
      const head = await tablesOf(rx);
      await rx.versionManager.createBranch('work');
      const pullOn = async (branchId: string): Promise<void> => {
        if ((await rx.workingTree.status()).branchId !== branchId) await rx.versionManager.switchBranch(branchId);
        await rx.syncManager.pull();
      };
      return { rx, script, id, head, pullOn };
    };

    it('别人只改在子分支上的值带到了 main：main 上记的旧值不是它', async () => {
      const { rx, script, id, pullOn } = await committedCard();
      remoteWrite(script, 'UPDATE', EntryCard, id, { title: '子分支的' }, { title: '旧标题' }, 'work');
      await pullOn('work');
      // main 自己的进度越过子分支
      remoteWrite(script, 'INSERT', EntryDoc, uuid(), { title: '不相干的' });
      remoteWrite(script, 'UPDATE', EntryCard, id, { note: '先改备注' }, { note: '旧备注' });
      await pullOn('main');
      remoteWrite(script, 'UPDATE', EntryCard, id, { title: '别人的' }, { title: '旧标题' });
      await pullOn('main');
      const card = (await entriesOf(rx)).find(({ entityId }) => entityId === id);
      expect(card).toMatchObject({ operation: 'update', inversePatch: OLD });
      await discardAll(rx);
      expect(titlesOf(await tablesOf(rx))).toEqual([['旧标题', '旧备注']]);
    });

    it('先拉的那条分支删掉了：带过来的新增、修改、删除照样都有条目', async () => {
      const { rx, script, id, pullOn } = await committedCard();
      const [removed, added] = [uuid(), uuid()];
      remoteWrite(script, 'INSERT', EntryCard, removed, { title: '要删', note: '要删的备注' });
      await pullOn('main');
      await commitAll(rx);
      const head = await tablesOf(rx);
      remoteWrite(script, 'UPDATE', EntryCard, id, { title: '别人的' }, { title: '旧标题' });
      remoteWrite(script, 'DELETE', EntryCard, removed, null, { title: '要删', note: '要删的备注' });
      remoteWrite(script, 'INSERT', EntryCard, added, { title: '加', note: '加的备注' });
      await pullOn('work');
      await rx.versionManager.switchBranch('main');
      await rx.versionManager.removeBranch('work');
      await pullOn('main');
      const entries = await entriesOf(rx);
      expect(entries.map(({ entityId, operation }) => [entityId, operation]).sort()).toEqual(
        [
          [id, 'update'],
          [removed, 'delete'],
          [added, 'insert']
        ].sort()
      );
      assertColdReplayInvariant({ head, entries: entries as never, actual: await tablesOf(rx) });
      await discardAll(rx);
      expect(titlesOf(await tablesOf(rx)).sort()).toEqual(titlesOf(head).sort());
    });

    it('子分支拉得更靠前，但没碰过这一行：旧值还是本机提交过的，不是别人很早以前的', async () => {
      const { rx, script, id, pullOn } = await committedCard();
      const card = (await firstValueFrom(EntryCard.get(id as never))) as EntryCard;
      await myTitle(card);
      await commitAll(rx);
      echoPushes(script);
      await rx.syncManager.push();
      remoteWrite(script, 'INSERT', EntryCard, uuid(), { title: '不相干的', note: '' });
      await pullOn('work');
      await rx.versionManager.switchBranch('main');
      remoteWrite(script, 'UPDATE', EntryCard, id, { title: '别人的' }, { title: '很早的标题' });
      await pullOn('main');
      const entry = (await entriesOf(rx)).find(({ entityId }) => entityId === id);
      expect(entry).toMatchObject({ operation: 'update', inversePatch: { title: '我的标题' } });
    });

    /** 停在子分支上放弃了 `main` 上推过的一行新建，那条删除还没推；之后别人再动它 */
    const discardedOnChild = async (type: 'UPDATE' | 'DELETE') => {
      const { rx, script, pullOn } = await committedCard();
      const created = (await Object.assign(new EntryCard(), { title: '没提交的', note: '' }).save()).id;
      echoPushes(script);
      await rx.syncManager.push();
      await rx.versionManager.createBranch('child');
      await rx.versionManager.switchBranch('child');
      await discardAll(rx);
      expect(await entriesOf(rx)).toEqual([]);
      remoteWrite(script, type, EntryCard, created, type === 'UPDATE' ? { title: '别人的' } : null, {
        title: '没提交的',
        note: ''
      });
      await pullOn('child');
      return { rx, created };
    };

    it('在子分支上放弃过的新建，别人后来删了它：提交里没有这一行，不记', async () => {
      const { rx } = await discardedOnChild('DELETE');
      expect(await entriesOf(rx)).toEqual([]);
    });

    it('在子分支上放弃过的新建，别人后来改了它：后改的赢，这一行回来，记成来自同步的新建', async () => {
      const { rx, created } = await discardedOnChild('UPDATE');
      expect(await entriesOf(rx)).toMatchObject([
        { entityId: created, operation: 'insert', origin: 'remote_sync', patch: { title: '别人的' } }
      ]);
    });

    it.each([
      ['字符串', EntryCard, { note: '' }],
      ['整数', EntryNumbered, { id: 7 }]
    ])(
      '在子分支上放弃过的新建，main 先拉到别人删了它：子分支再拉到，也不记（%s主键）',
      async (_name, EntityClass, own) => {
        const { rx, script, pullOn } = await committedCard();
        const row: EntityBase = Object.assign(new EntityClass(), { title: '没提交的', ...own });
        const created = String((await row.save()).id);
        echoPushes(script);
        await rx.syncManager.push();
        await rx.versionManager.createBranch('child');
        await rx.versionManager.switchBranch('child');
        await discardAll(rx);
        remoteWrite(script, 'DELETE', EntityClass, created, null, { title: '没提交的', ...own });
        await pullOn('main');
        expect(await entriesOf(rx)).toEqual([]);
        await pullOn('child');
        expect(await entriesOf(rx)).toEqual([]);
      }
    );

    it.each([
      ['还在', false],
      ['移除了', true]
    ])(
      '启用提交能力之前就有的行，先在别的分支上拉到它的删除，那条分支%s：切过来再拉，照样记成删除',
      async (_name, isRemoved) => {
        const script = newScript();
        const known = uuid();
        remoteWrite(script, 'INSERT', EntryCard, known, { title: '早就有', note: '备注' });
        const rx = await open(script, db => db.syncManager.pull());
        await rx.versionManager.createBranch('work');
        await rx.versionManager.switchBranch('work');
        remoteWrite(script, 'DELETE', EntryCard, known, null, { title: '早就有', note: '备注' });
        await rx.syncManager.pull();
        await rx.versionManager.switchBranch('main');
        if (isRemoved) await rx.versionManager.removeBranch('work');
        await rx.syncManager.pull();
        const entries = await entriesOf(rx);
        expect(entries.map(({ entityId, operation }) => [entityId, operation])).toEqual([[known, 'delete']]);
        await discardAll(rx);
        expect(titlesOf(await tablesOf(rx))).toEqual([['早就有', '备注']]);
      }
    );

    describe('改绑远端之后从头重拉：早就有的行又以新建的样子来一遍', () => {
      const KEPT = { title: '早就有', note: '备注' };
      const pull = (db: AiaoRx) => db.syncManager.pull();

      const visit = async (rx: AiaoRx, branchId: string, during: () => Promise<unknown> = async () => undefined) => {
        await rx.versionManager.createBranch(branchId);
        await rx.versionManager.switchBranch(branchId);
        await during();
        await rx.versionManager.switchBranch('main');
      };

      const rebind = async (rx: AiaoRx) => {
        vi.spyOn(ScriptedRemote.prototype, 'backendId').mockResolvedValue('rebuilt');
        await rx.syncManager.rebindRemoteBackend();
      };

      /** 启用提交能力之前就拉到了一行；`visited` 是启用之后切走又切回来过 */
      const known = async (visited = true) => {
        const script = newScript();
        const id = uuid();
        remoteWrite(script, 'INSERT', EntryCard, id, KEPT);
        const rx = await open(script, pull);
        if (visited) await visit(rx, 'work');
        return { rx, script, id };
      };

      const operationsOf = async (rx: AiaoRx) =>
        (await entriesOf(rx)).map(({ entityId, operation }) => [entityId, operation]).sort();

      const expectKept = async (rx: AiaoRx) => {
        expect(await entriesOf(rx)).toEqual([]);
        await discardAll(rx);
        expect(titlesOf(await tablesOf(rx))).toEqual([[KEPT.title, KEPT.note]]);
      };

      it('从没切过分支：不算新增，放弃不会删掉它', async () => {
        const { rx } = await known(false);
        await rebind(rx);
        await pull(rx);
        await expectKept(rx);
      });

      it('切过分支、提交过的：不算新增，放弃不会删掉它', async () => {
        const script = newScript();
        remoteWrite(script, 'INSERT', EntryCard, uuid(), KEPT);
        const rx = await open(script);
        await pull(rx);
        await commitAll(rx);
        await visit(rx, 'work');
        await rebind(rx);
        await pull(rx);
        await expectKept(rx);
      });

      it.each([
        ['pull()', (db: AiaoRx) => db.syncManager.pull({ limit: 1 })],
        ['pullRepository()', (db: AiaoRx) => db.syncManager.pullRepository('public', 'EntryCard', { limit: 1 })]
      ])(
        '切过分支、启用提交能力之前就有的，%s 一页一条：只拉了一页、拉完了，都不算新增，放弃与推送都不删它',
        async (_name, pullPage) => {
          const { rx, script, id } = await known();
          const [second, added] = [uuid(), uuid()];
          remoteWrite(script, 'INSERT', EntryCard, second, { title: '提交过', note: '' });
          await pull(rx);
          await commitAll(rx);
          remoteWrite(script, 'INSERT', EntryCard, added, { title: '真的新增', note: '' });
          await rebind(rx);
          expect(await entriesOf(rx)).toEqual([]);
          await pullPage(rx);
          expect(await entriesOf(rx)).toEqual([]);
          await pullPage(rx);
          await pullPage(rx);
          expect(await operationsOf(rx)).toEqual([[added, 'insert']]);

          await discardAll(rx);
          expect((await tablesOf(rx)).map(({ entityId }) => entityId).sort()).toEqual([id, second].sort());
          echoPushes(script);
          await rx.syncManager.push();
          const deleted = script.log.filter(({ type }) => type === 'DELETE').map(({ entityId }) => entityId);
          expect(deleted).toEqual([added]);
        }
      );

      it('远端重建时值变了：记成修改，放弃回到原来的值', async () => {
        const { rx, script, id } = await known();
        await rebind(rx);
        Object.assign(script.log[0].patch!, { title: '重建后的' });
        await pull(rx);
        const [entry] = await entriesOf(rx);
        expect(entry).toMatchObject({ entityId: id, operation: 'update', inversePatch: { title: KEPT.title } });
        await discardAll(rx);
        expect(titlesOf(await tablesOf(rx))).toEqual([[KEPT.title, KEPT.note]]);
      });

      it('重拉之后提交过，再恢复到改绑之前的提交：早就有的行还在、回到原来的值，只退掉真的新增', async () => {
        const { rx, script, id } = await known();
        const [second, added] = [uuid(), uuid()];
        remoteWrite(script, 'INSERT', EntryCard, second, { title: '提交过', note: '' });
        await pull(rx);
        await commitAll(rx);
        const before = await tablesOf(rx);
        const [{ commitId }] = (await rx.workingTree.listCommits()).entries;

        await rebind(rx);
        Object.assign(script.log[0].patch!, { title: '重建后的' });
        remoteWrite(script, 'INSERT', EntryCard, added, { title: '真的新增', note: '' });
        await pull(rx);
        await commitAll(rx);
        expect(await tablesOf(rx)).toHaveLength(3);

        const { branchId, activationRevision, headRevision, workingTreeRevision } = await rx.workingTree.status();
        const restored = await rx.workingTree.restore(
          { commitId },
          {
            expectedBranch: { branchId, activationRevision },
            expectedHeadRevision: headRevision,
            expectedWorkingTreeRevision: workingTreeRevision
          }
        );
        expect(restored).toMatchObject({ ok: true, restoredCount: 2 });
        expect(await operationsOf(rx)).toEqual(
          [
            [id, 'update'],
            [added, 'delete']
          ].sort()
        );
        const titles = (rows: ColdReplaySnapshot) => titlesOf(rows).sort();
        expect(titles(await tablesOf(rx))).toEqual(titles(before));
        echoPushes(script);
        await rx.syncManager.push();
        const deleted = script.log.filter(({ type }) => type === 'DELETE').map(({ entityId }) => entityId);
        expect(deleted).toEqual([added]);
      });

      it.each([
        ['重拉之前', true],
        ['重拉之后', false]
      ])('没提交的修改，%s改的：还在，放弃只退掉它', async (_name, isEarlier) => {
        const { rx, id } = await known();
        const edit = async () => {
          const card = (await firstValueFrom(EntryCard.get(id as never))) as EntryCard;
          await Object.assign(card, { title: '我改的' }).save();
        };
        await rebind(rx);
        if (isEarlier) await edit();
        await pull(rx);
        if (!isEarlier) await edit();
        expect(titlesOf(await tablesOf(rx))).toEqual([['我改的', KEPT.note]]);
        expect((await entriesOf(rx))[0]).toMatchObject({ operation: 'update', origin: 'local' });
        await discardAll(rx);
        expect(titlesOf(await tablesOf(rx))).toEqual([[KEPT.title, KEPT.note]]);
      });

      it('别的分支拉来、还没提交的行：在 main 上仍是新增，放弃撤得掉', async () => {
        const { rx, script, id } = await known(false);
        const added = uuid();
        await visit(rx, 'work', async () => {
          remoteWrite(script, 'INSERT', EntryCard, added, { title: '新来的', note: '' });
          await pull(rx);
        });
        await rebind(rx);
        await pull(rx);
        expect(await operationsOf(rx)).toEqual([[added, 'insert']]);
        await discardAll(rx);
        expect((await tablesOf(rx)).map(({ entityId }) => entityId)).toEqual([id]);
      });

      it('改绑之后先在别的分支上重拉：两边都不算新增', async () => {
        const { rx, script } = await known(false);
        const added = uuid();
        await rx.versionManager.createBranch('work');
        await rebind(rx);
        remoteWrite(script, 'INSERT', EntryCard, added, { title: '新来的', note: '' });
        for (const branchId of ['work', 'main']) {
          await rx.versionManager.switchBranch(branchId);
          await pull(rx);
          expect(await operationsOf(rx)).toEqual([[added, 'insert']]);
        }
      });

      it('带过来的那条分支删掉了，没有证据说是新增：不记，放弃也不删它', async () => {
        const { rx, script } = await known(false);
        await visit(rx, 'work', async () => {
          remoteWrite(script, 'INSERT', EntryCard, uuid(), { title: '新来的', note: '' });
          await pull(rx);
        });
        await rx.versionManager.removeBranch('work');
        await rebind(rx);
        await pull(rx);
        expect(await entriesOf(rx)).toEqual([]);
        await discardAll(rx);
        expect(await tablesOf(rx)).toHaveLength(2);
      });
    });

    /** 整张扫过几遍提交单元表 */
    const countScans = () => {
      const queries = vi.spyOn(PGliteTransactionExecutor.prototype, 'query');
      return () => {
        const scans = queries.mock.calls.filter(([sql]) => sql.includes('commit_change_set') && !/ WHERE /i.test(sql));
        queries.mockClear();
        return scans.length;
      };
    };

    it('从没切过分支：本地的行和别人日志里的旧值对不上，也一次都不扫提交', async () => {
      const { rx, script, id } = await committedCard();
      const scansSoFar = countScans();
      remoteWrite(script, 'UPDATE', EntryCard, id, { title: '别人的' }, { title: '很早的标题' });
      await rx.syncManager.pull();
      expect((await entriesOf(rx))[0]).toMatchObject({ operation: 'update', inversePatch: { title: '旧标题' } });
      expect(scansSoFar()).toBe(0);
    });

    it('切过分支：翻了几页也只扫一遍，提交之后再扫一遍；对得上的一次都不扫', async () => {
      const { rx, script, id, pullOn } = await committedCard();
      await pullOn('work');
      await rx.versionManager.switchBranch('main');
      const scansSoFar = countScans();
      const pullPages = () => rx.syncManager.pullRepository('public', 'EntryCard', { limit: 1, fetchAll: true });
      remoteWrite(script, 'UPDATE', EntryCard, id, { title: '一' }, { title: '旧标题' });
      await pullPages();
      expect(scansSoFar()).toBe(0);
      for (const [title, before] of ['二', '三', '四'].map(next => [next, '对不上'])) {
        remoteWrite(script, 'UPDATE', EntryCard, id, { title }, { title: before });
      }
      await pullPages();
      expect(scansSoFar()).toBe(1);
      expect((await entriesOf(rx))[0]).toMatchObject({ patch: { title: '四' }, inversePatch: { title: '旧标题' } });
      await commitAll(rx);
      remoteWrite(script, 'UPDATE', EntryCard, id, { title: '五' }, { title: '对不上' });
      await pullPages();
      expect(scansSoFar()).toBe(1);
      expect((await entriesOf(rx))[0]).toMatchObject({ patch: { title: '五' }, inversePatch: { title: '四' } });
    });

    /** 按分区同步的快照落一行：没有旧值的新建 */
    const applySnapshotRow = async (rx: AiaoRx, id: string, title: string): Promise<void> => {
      const adapter = await rx.getAdapter('pglite');
      const { namespace, name } = getEntityMetadata(EntryCard);
      const now = new Date();
      const row = { id, title, note: '快照', createdAt: now, updatedAt: now, createdBy: null, updatedBy: null };
      await adapter.transaction(async executor => {
        declareTrustedWrite(executor, {
          file: 'bucketed-pull.ts',
          symbol: 'applyScopedBatch',
          intent: TrustedWriteIntent.remote_sync
        });
        await executor.mergeChanges(
          {
            deletes: new Map(),
            updates: new Map(),
            inserts: new Map([[`${namespace}:${name}:${id}` as never, { patch: row, inversePatch: null }]])
          },
          undefined,
          true
        );
      });
    };

    it('按分区同步的快照：早就有的行再给一遍不算新建，别的分支新拉来的才算', async () => {
      let known = '';
      const rx = await open(newScript(), async () => {
        known = (await Object.assign(new EntryCard(), { title: '早就有', note: '备注' }).save()).id;
      });
      await rx.versionManager.createBranch('work');
      await rx.versionManager.switchBranch('work');
      const added = uuid();
      await applySnapshotRow(rx, added, '新的');
      await rx.versionManager.switchBranch('main');
      await applySnapshotRow(rx, known, '早就有');
      await applySnapshotRow(rx, added, '新的');
      const operations = (await entriesOf(rx)).map(({ entityId, operation }) => [entityId, operation]);
      expect(operations.filter(([, operation]) => operation === 'insert')).toEqual([[added, 'insert']]);
      await discardAll(rx);
      expect((await tablesOf(rx)).map(({ entityId }) => entityId)).toEqual([known]);
    });
  });

  it('自己推完别人又改：留别人后改的', async () => {
    const { rx, head, script, id } = await pushedOver(theirTitle, myTitle);
    remoteWrite(script, 'UPDATE', EntryCard, id, { title: '别人又改的' }, { title: '我的标题' });
    await rx.syncManager.pull();
    expect(await cardsOf(rx, head)).toEqual([{ title: '别人又改的', note: '旧备注' }]);
  });

  it('sync()：先拉后推，本机没推的改动照冲突规则留下，再推上去', async () => {
    const script = newScript();
    const id = uuid();
    const rx = await open(script);
    remoteWrite(script, 'INSERT', EntryCard, id, { title: '旧标题', note: '旧备注' });
    await rx.syncManager.pull();
    theirTitle(script, id);
    echoPushes(script);
    await myTitle((await firstValueFrom(EntryCard.get(id as never))) as EntryCard);
    await rx.syncManager.sync();
    await rx.syncManager.pull();
    expect(await cardsOf(rx, [])).toEqual([{ title: '我的标题', note: '旧备注' }]);
    expect(script.log.at(-1)?.patch).toMatchObject({ title: '我的标题' });
  });

  it('没推的改动遇上别人时钟更快的：那个字段远端已经是自己后推的了，没有输给谁，照留', async () => {
    const { rx, head, script, card } = await pushedOver(theirTitle, myTitle);
    script.log[1].createdAt = new Date(Date.now() + 3_600_000);
    await Object.assign(card, { title: '还没推的' }).save();
    await rx.syncManager.pull();
    expect(await cardsOf(rx, head)).toEqual([{ title: '还没推的', note: '旧备注' }]);
  });

  it.each(pulls)('%s：别人先删、自己后推重建，留重建的行', async (_name, pull) => {
    const { rx, id } = await pushedOver(
      (script, id) => remoteWrite(script, 'DELETE', EntryCard, id, null, { title: '旧标题', note: '旧备注' }),
      async card => {
        await card.remove();
        await Object.assign(new EntryCard(), { id: card.id, title: '重建的', note: '新备注' }).save();
      }
    );
    await pull(rx);
    expect((await tablesOf(rx)).map(row => [row.entityId, row.fields['title']])).toEqual([[id, '重建的']]);
  });

  it('子分支上：分出来之后在 main 上推的不在这条分支里，不拿来盖', async () => {
    const script = newScript();
    const id = uuid();
    const rx = await open(script);
    remoteWrite(script, 'INSERT', EntryCard, id, { title: '旧标题', note: '旧备注' });
    await rx.syncManager.pull();
    await commitAll(rx);
    await rx.versionManager.createBranch('work');
    theirTitle(script, id);
    echoPushes(script);
    await Object.assign((await firstValueFrom(EntryCard.get(id as never))) as EntryCard, {
      title: 'main 上后推的',
      note: 'main 上的备注'
    }).save();
    await rx.syncManager.push();
    await commitAll(rx);
    await rx.versionManager.switchBranch('work');
    await rx.syncManager.pull();
    expect((await tablesOf(rx)).map(({ fields }) => [fields['title'], fields['note']])).toEqual([
      ['别人的标题', '旧备注']
    ]);
  });

  it('回执对不上远端日志（远端重建过）：不挡别人的变更', async () => {
    const { rx, head, script, id } = await pushedOver(theirTitle, myTitle);
    const { changeRepository } = await rx.versionManager.getLocalRepositories();
    const pushed = await changeRepository.find({
      where: { combinator: 'and', rules: [{ field: 'remoteId', operator: '!=', value: null }] }
    });
    for (const change of pushed) await changeRepository.update(change, { remoteId: 5000 });
    script.log.splice(1);
    theirTitle(script, id);
    await rx.syncManager.pull();
    expect(await cardsOf(rx, head)).toEqual([{ title: '别人的标题', note: '旧备注' }]);
  });
});

describe('cleanupExpired()', () => {
  /** 已提交的一行远端改成了「过期」并拉了下来，再提交一次：此时它在 HEAD 里，但不再满足条件 */
  const expired = async () => {
    const { rx, script, memos } = await scene();
    remoteWrite(script, 'UPDATE', EntryMemo, memos.changed, { title: '过期' }, { title: '新' });
    await rx.syncManager.pull();
    await commitAll(rx);
    return { rx, head: await tablesOf(rx), id: memos.changed };
  };

  it('清掉的行记成来自同步的删除', async () => {
    const { rx, head, id } = await expired();
    expect(await rx.syncManager.cleanupExpired('public', 'EntryMemo')).toMatchObject({ removed: 1 });
    await expectWorkingTree(rx, head, [['EntryMemo', id, 'delete', 'remote_sync', undefined]]);
  });

  it('只预览不删：工作树不动', async () => {
    const { rx, head } = await expired();
    expect(await rx.syncManager.cleanupExpired('public', 'EntryMemo', { dryRun: true })).toMatchObject({ removed: 1 });
    await expectWorkingTree(rx, head, []);
  });
});

it('远端实时事件只提示有新变更：不写业务表，也不记条目，拉取之后才记', async () => {
  const { rx, script, head, docs, memos } = await scene();
  const change = script.log.find(({ entityId, type }) => entityId === docs.changed && type === 'UPDATE');
  rx.dispatchEvent(new EntityRemoteUpdatedEvent([change] as never));
  await expect.poll(() => firstValueFrom(rx.versionManager.pullableCount$)).toBe(1);
  await expectWorkingTree(rx, head, []);
  await rx.syncManager.pull();
  await expectWorkingTree(rx, head, [...expectedOf('EntryDoc', docs), ...expectedOf('EntryMemo', memos)]);
});

describe('父行在远端删掉，本地外键连带改掉的子行', () => {
  const entrances: [string, Entry][] = [
    ['pull()', rx => rx.syncManager.pull()],
    ['pullRepository()', rx => rx.syncManager.pullRepository('public', 'EntryFolder')]
  ];
  const byId = (rows: ColdReplaySnapshot) => [...rows].sort((a, b) => a.entityId.localeCompare(b.entityId));

  /** 文件夹里一个文件（外键置空）、一个附件（级联），都提交了；`isOccupied` 时本机还有一个没推送的附件在里面 */
  const removedFolder = async (pull: Entry, isOccupied: boolean) => {
    const script = newScript();
    const rx = await open(script);
    const [folder, file, part] = [uuid(), uuid(), uuid()];
    remoteWrite(script, 'INSERT', EntryFolder, folder, { title: '文件夹' });
    remoteWrite(script, 'INSERT', EntryFile, file, { title: '文件', folderId: folder });
    remoteWrite(script, 'INSERT', EntryPart, part, { title: '附件', folderId: folder });
    await rx.syncManager.pull();
    if (isOccupied) await Object.assign(new EntryPart(), { title: '提交了、没推送', folderId: folder }).save();
    await commitAll(rx);
    const head = await tablesOf(rx);

    // 级联删掉的，远端日志里只有远端自己那一条；置空的外键一条都没有
    remoteWrite(script, 'DELETE', EntryPart, part, null, { title: '附件', folderId: folder });
    remoteWrite(script, 'DELETE', EntryFolder, folder, null, { title: '文件夹' });
    await pull(rx);
    return { rx, head, folder, file, part };
  };

  it.each(entrances)('%s：都进工作树，放弃之后回到 HEAD', async (_name, pull) => {
    const { rx, head, folder, file, part } = await removedFolder(pull, false);
    await expectWorkingTree(rx, head, [
      ['EntryFolder', folder, 'delete', 'remote_sync', undefined],
      ['EntryFile', file, 'update', 'remote_sync', undefined],
      ['EntryPart', part, 'delete', 'remote_sync', undefined]
    ]);
    await discardAll(rx);
    expect(byId(await tablesOf(rx))).toEqual(byId(head));
  });

  it.each(entrances)('%s：里面有本机没推送的，文件夹留着；进工作树的只有换了作者，不是新建', async (name, pull) => {
    const { rx, head, folder, part } = await removedFolder(pull, true);
    const reauthored: Expected = ['EntryFolder', folder, 'update', 'remote_sync', undefined];
    // 只拉文件夹时，附件自己的删除还没到
    const removed: Expected = ['EntryPart', part, 'delete', 'remote_sync', undefined];
    await expectWorkingTree(rx, head, name === 'pull()' ? [reauthored, removed] : [reauthored]);
    // 重新建到远端的行，远端记在推的人名下
    const authors = { createdBy: 'tester', updatedBy: 'tester' };
    expect((await entriesOf(rx)).find(({ entityId }) => entityId === folder)?.patch).toEqual(authors);

    await discardAll(rx);
    // 作者是只读的，放弃写不回去；别的都回到 HEAD
    const discarded = head.map(row =>
      row.entityId === folder ? { ...row, fields: { ...row.fields, ...authors } } : row
    );
    expect(byId(await tablesOf(rx))).toEqual(byId(discarded));
  });
});
