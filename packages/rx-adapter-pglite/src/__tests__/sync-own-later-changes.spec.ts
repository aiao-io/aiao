/**
 * @fileoverview 拉到别人更早的变更时，本机后来的改动不被盖掉：批量与逐仓两条路径，真实本地库。
 *
 * @remarks
 * 启用工作树时条目与重放的核对在 `working-tree-sync-entries.spec.ts`；按分区拉取在同步插件的 `bucketed-pull.spec.ts`。
 */
import {
  AiaoRx,
  AiaoRxChange,
  Entity,
  EntityBase,
  getEntityMetadata,
  PropertyType,
  RelationKind,
  SyncType,
  uuid,
  type Conflict,
  type ConflictResolver,
  type EntityType,
  type RemoteChange
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { firstValueFrom } from 'rxjs';
import { afterEach, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { newScript, SCRIPTED_REMOTE_ADAPTER, ScriptedRemote, type RemoteScript } from './scripted-remote-fixture.js';

const fields = [
  { name: 'title', type: PropertyType.string },
  { name: 'note', type: PropertyType.string }
] as const;

@Entity({ name: 'LaterCard', properties: [...fields] })
class LaterCard extends EntityBase {
  declare title: string;
  declare note: string;
}

/** `code` 建好之后不能改 */
@Entity({
  name: 'LaterCoded',
  properties: [...fields, { name: 'code', type: PropertyType.string, readonly: true, nullable: true }]
})
class LaterCoded extends EntityBase {
  declare title: string;
  declare note: string;
  declare code: string | null;
}

/** 整数主键：远端日志里的行 id 是字符串，本地变更表记的是数字 */
@Entity({
  name: 'LaterNumbered',
  properties: [{ name: 'id', type: PropertyType.integer, primary: true }, ...fields]
})
class LaterNumbered extends EntityBase {
  declare title: string;
  declare note: string;
}

/** 按条件同步 */
@Entity({
  name: 'LaterFiltered',
  properties: [...fields],
  sync: {
    type: SyncType.Filter,
    local: { adapter: 'pglite' },
    remote: {
      adapter: SCRIPTED_REMOTE_ADAPTER,
      filter: () => ({ combinator: 'and', rules: [{ field: 'note', operator: '!=', value: '条件之外' }] })
    }
  } as never
})
class LaterFiltered extends EntityBase {
  declare title: string;
  declare note: string;
}

/** 条目可空地挂在清单下面，删除动作是默认的 `SET NULL` */
@Entity({
  name: 'LaterList',
  properties: [...fields],
  relations: [{ name: 'items', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'LaterItem', mappedProperty: 'list' }]
})
class LaterList extends EntityBase {}

@Entity({
  name: 'LaterItem',
  properties: [...fields],
  relations: [
    {
      name: 'list',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'LaterList',
      mappedProperty: 'items',
      nullable: true
    }
  ]
})
class LaterItem extends EntityBase {
  declare title: string;
  declare note: string;
  declare listId: string | null;
}

type Card = LaterCard | LaterNumbered | LaterFiltered | LaterItem;
type Values = { title?: string; note?: string; listId?: string | null; code?: string };

/** 带条件读取时交不出 `outsideFilter` 里的变更，与真实远端一样；记下每次读取 */
class FilteringRemote extends ScriptedRemote {
  readonly outsideFilter = new Set<number>();
  readonly reads: number[] = [];

  override async pullChanges(
    sinceId: number,
    limit?: number,
    repositories?: string[],
    filter?: unknown,
    branchId?: string
  ) {
    this.reads.push(sinceId);
    const all = await super.pullChanges(sinceId, undefined, repositories, filter, branchId);
    const visible = filter ? all.filter(change => !this.outsideFilter.has(change.id)) : all;
    return visible.slice(0, limit);
  }
}

const instances: AiaoRx[] = [];
afterEach(async () => {
  for (const rx of instances.splice(0)) await rx.disconnectAll();
});

/** 打开一个库：推上去的变更照真实远端记进日志，行 id 一律是字符串 */
const open = async () => {
  const script = newScript();
  script.receipt = change => {
    const remoteId = script.log.length + 1;
    script.log.push({
      ...change,
      id: remoteId,
      localId: change.id,
      entityId: String(change.entityId),
      clientId: 'me'
    } as never);
    return { localId: change.id, status: 'applied', remoteId };
  };
  const rx = new AiaoRx({
    dbName: `sync-own-later-${crypto.randomUUID()}`,
    context: { userId: 'tester', clientId: 'me' },
    entities: [LaterCard, LaterCoded, LaterNumbered, LaterFiltered, LaterList, LaterItem],
    sync: { type: SyncType.Full, local: { adapter: 'pglite' }, remote: { adapter: SCRIPTED_REMOTE_ADAPTER } }
  });
  let remote: FilteringRemote | undefined;
  rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
  rx.adapter(SCRIPTED_REMOTE_ADAPTER, db => (remote = new FilteringRemote(db, script)));
  rx.use(aiaoRxPluginHistory);
  rx.use(aiaoRxPluginSync);
  instances.push(rx);
  await rx.connect('pglite');
  await rx.connect(SCRIPTED_REMOTE_ADAPTER);
  await rx.versionManager.getCurrentBranch();
  return { rx, script, remote: remote! };
};

/** 别的客户端在 main 上写的一条变更 */
const theirs = (
  script: RemoteScript,
  EntityClass: EntityType,
  entityId: string,
  values: Values,
  type: RemoteChange['type'] = 'UPDATE'
): number => {
  const { namespace, name } = getEntityMetadata(EntityClass);
  const id = script.log.length + 1;
  const now = new Date();
  script.log.push({
    id,
    namespace,
    entity: name,
    entityId,
    branchId: 'main',
    type,
    clientId: 'other',
    createdAt: now,
    updatedAt: now,
    transactionId: null,
    localId: id,
    patch: type === 'INSERT' ? { id: entityId, ...values, createdAt: now, updatedAt: now } : values,
    inversePatch: null
  } as unknown as RemoteChange);
  return id;
};

const find = async (EntityClass: EntityType, id: string | number): Promise<Card> =>
  (await firstValueFrom(
    (EntityClass as unknown as { get(id: unknown): never }).get(id) as Parameters<typeof firstValueFrom>[0]
  )) as Card;

const edit = async (EntityClass: EntityType, id: string | number, values: Values): Promise<void> => {
  await Object.assign(await find(EntityClass, id), values).save();
};

/** 本地库里的行，不经实体缓存 */
const rowsOf = async (rx: AiaoRx, EntityClass: EntityType): Promise<unknown[][]> => {
  const adapter = await rx.getAdapter('pglite');
  return adapter.transaction(async executor => {
    const { rows } = await executor.query(`SELECT "title", "note" FROM ${executor.tableRef(EntityClass)}`);
    return rows as unknown[][];
  });
};

const codesOf = async (rx: AiaoRx): Promise<unknown[][]> => {
  const adapter = await rx.getAdapter('pglite');
  return adapter.transaction(async executor => {
    const { rows } = await executor.query(`SELECT "code" FROM ${executor.tableRef(LaterCoded)}`);
    return rows as unknown[][];
  });
};

type Pull = (rx: AiaoRx, entity: string, options?: object) => Promise<unknown>;
const pulls: [string, Pull][] = [
  ['pull()', (rx, _entity, options) => rx.syncManager.pull(options)],
  ['pullRepository()', (rx, entity, options) => rx.syncManager.pullRepository('public', entity, options)]
];

/** main 上拉到一行；别人改一次；本机没拉就改同一行推上去 */
const pushedOver = async (their: Values, mine: Values) => {
  const { rx, script, remote } = await open();
  const id = uuid();
  theirs(script, LaterCard, id, { title: '旧标题', note: '旧备注' }, 'INSERT');
  await rx.syncManager.pull();
  theirs(script, LaterCard, id, their);
  await edit(LaterCard, id, mine);
  await rx.syncManager.push();
  return { rx, script, remote, id };
};

describe('子分支：分出来之前，祖先分支上还没推的改动', () => {
  it.each(pulls)('%s：没推的改动留下，别人改的字段也落下来；推完与远端日志一致', async (_name, pull) => {
    const { rx, script, id } = await pushedOver({ note: '别人的备注' }, { title: '推过的' });
    await edit(LaterCard, id, { title: '还没推的' });
    await rx.versionManager.createBranch('work');
    await rx.versionManager.switchBranch('work');
    await pull(rx, 'LaterCard');
    expect(await rowsOf(rx, LaterCard)).toEqual([['还没推的', '别人的备注']]);
    await rx.syncManager.push();
    expect(script.log.at(-1)?.patch).toMatchObject({ title: '还没推的' });
  });

  it.each(pulls)('%s：没推的是删除，行不会冒出来', async (_name, pull) => {
    const { rx, id } = await pushedOver({ note: '别人的备注' }, { title: '推过的' });
    await (await find(LaterCard, id)).remove();
    await rx.versionManager.createBranch('work');
    await rx.versionManager.switchBranch('work');
    await pull(rx, 'LaterCard');
    expect(await rowsOf(rx, LaterCard)).toEqual([]);
  });

  it.each(pulls)('%s：中间那条分支没有自己的变更，main 上推过的照样算数', async (_name, pull) => {
    const { rx } = await pushedOver({ title: '别人的' }, { title: '我后推的' });
    for (const branchId of ['mid', 'leaf']) {
      await rx.versionManager.createBranch(branchId);
      await rx.versionManager.switchBranch(branchId);
    }
    await pull(rx, 'LaterCard');
    expect(await rowsOf(rx, LaterCard)).toEqual([['我后推的', '旧备注']]);
  });
});

describe('推送永远不会带上的改动，不挡别人的', () => {
  it.each(pulls)('%s：祖先分支上没推的新建又删除，别人用同一个 id 建的行照样落下来', async (_name, pull) => {
    const { rx, script } = await open();
    const mine = await Object.assign(new LaterCard(), { title: '建了又删', note: '' }).save();
    const { id } = mine as LaterCard;
    await mine.remove();
    await rx.versionManager.createBranch('work');
    await rx.versionManager.switchBranch('work');
    theirs(script, LaterCard, id, { title: '别人的', note: '别人的备注' }, 'INSERT');
    await pull(rx, 'LaterCard');
    expect(await rowsOf(rx, LaterCard)).toEqual([['别人的', '别人的备注']]);
    await rx.syncManager.push();
    expect(script.log).toHaveLength(1);
  });
});

describe('别人删掉又用同一个 id 重建，本机没拉就改了推上去', () => {
  it.each(pulls)('%s：只读字段也换成重建之后的', async (_name, pull) => {
    const { rx, script } = await open();
    const id = uuid();
    theirs(script, LaterCoded, id, { title: '旧标题', note: '旧备注', code: 'X1' }, 'INSERT');
    await rx.syncManager.pull();
    theirs(script, LaterCoded, id, {}, 'DELETE');
    theirs(script, LaterCoded, id, { title: '重建的', note: '重建的备注', code: 'X2' }, 'INSERT');
    await edit(LaterCoded, id, { title: '我后推的' });
    await rx.syncManager.push();
    await pull(rx, 'LaterCoded');
    expect(await rowsOf(rx, LaterCoded)).toEqual([['我后推的', '重建的备注']]);
    expect(await codesOf(rx)).toEqual([['X2']]);
  });
});

describe('自定义冲突裁决', () => {
  /** 改了同一个字段才算远端赢 */
  const byField = (seen: Conflict[]): ConflictResolver => ({
    resolve: async conflict => {
      seen.push(conflict);
      const remote = Object.keys(conflict.remote.patch ?? {});
      const overlaps = Object.keys(conflict.local.patch ?? {}).some(
        field => field !== 'updatedAt' && remote.includes(field)
      );
      return { type: overlaps ? 'KEEP_REMOTE' : 'KEEP_LOCAL' };
    }
  });

  it.each(pulls)('%s：看到的是别人那条，不混进本机推过的字段', async (_name, pull) => {
    const { rx, script, id } = await pushedOver({ note: '别人的备注' }, { title: '推过的' });
    await edit(LaterCard, id, { title: '还没推的' });
    const seen: Conflict[] = [];
    await pull(rx, 'LaterCard', { conflictResolver: byField(seen) });
    expect(seen.map(({ remote }) => remote.patch)).toEqual([{ note: '别人的备注' }]);
    await rx.syncManager.push();
    expect(script.log.at(-1)?.patch).toMatchObject({ title: '还没推的' });
  });

  it.each(pulls)('%s：判远端赢时，写进来的叠上本机推过的值', async (_name, pull) => {
    const { rx, id } = await pushedOver({ title: '别人的', note: '别人的备注' }, { title: '推过的' });
    await edit(LaterCard, id, { title: '还没推的' });
    await pull(rx, 'LaterCard', { conflictResolver: byField([]) });
    expect(await rowsOf(rx, LaterCard)).toEqual([['推过的', '别人的备注']]);
  });
});

describe('本机推的落在后面几页', () => {
  it.each(pulls)('%s：整数主键也找得到', async (_name, pull) => {
    const { rx, script } = await open();
    theirs(script, LaterNumbered, '7', { title: '旧标题', note: '旧备注' }, 'INSERT');
    await rx.syncManager.pull();
    theirs(script, LaterNumbered, '7', { title: '别人的' });
    await edit(LaterNumbered, 7, { title: '我后推的' });
    await rx.syncManager.push();
    expect(script.log.at(-1)).toMatchObject({ entityId: '7', type: 'UPDATE' });
    await pull(rx, 'LaterNumbered', { limit: 1 });
    expect(await rowsOf(rx, LaterNumbered)).toEqual([['我后推的', '旧备注']]);
  });

  it.each(pulls)('%s：很多页时，核对过的不再重读', async (_name, pull) => {
    const { rx, script, remote, id } = await pushedOver({ title: '别人第 1 次' }, { title: '我推的' });
    const own = script.log.pop()!;
    for (let round = 2; round <= 6; round += 1) theirs(script, LaterCard, id, { title: `别人第 ${round} 次` });
    script.log.push({ ...own, id: script.log.length + 1 });
    const { changeRepository } = await rx.versionManager.getLocalRepositories();
    const [pushed] = await changeRepository.find({
      where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: own.localId! }] }
    });
    await changeRepository.update(pushed as AiaoRxChange, { remoteId: script.log.length });
    remote.reads.length = 0;
    await pull(rx, 'LaterCard', { limit: 1, fetchAll: true });
    expect(await rowsOf(rx, LaterCard)).toEqual([['我推的', '旧备注']]);
    expect(remote.reads.filter(sinceId => sinceId === script.log.length - 1)).toHaveLength(2);
  });
});

describe('按条件同步：本机推的那条不满足条件，远端按条件交不出来', () => {
  it.each(
    pulls.flatMap(([name, pull]) => [
      [`${name}，同一页`, pull, {}] as const,
      [`${name}，跨页`, pull, { limit: 1 }] as const
    ])
  )('%s', async (_name, pull, options) => {
    const { rx, script, remote } = await open();
    const id = uuid();
    theirs(script, LaterFiltered, id, { title: '旧标题', note: '旧备注' }, 'INSERT');
    await rx.syncManager.pull();
    theirs(script, LaterFiltered, id, { title: '别人的', note: '条件之外' });
    await edit(LaterFiltered, id, { title: '我后推的' });
    await rx.syncManager.push();
    remote.outsideFilter.add(script.log.length);
    await pull(rx, 'LaterFiltered', options);
    expect(await rowsOf(rx, LaterFiltered)).toEqual([['我后推的', '条件之外']]);
  });
});

describe('父行在后面被删掉，外键是 SET NULL：远端只记下删除，子行的置空不进日志', () => {
  const listed = async () => {
    const opened = await open();
    const [item, from, to] = [uuid(), uuid(), uuid()];
    for (const list of [from, to]) theirs(opened.script, LaterList, list, { title: '清单', note: '' }, 'INSERT');
    theirs(opened.script, LaterItem, item, { title: '旧标题', note: '旧备注', listId: from }, 'INSERT');
    await opened.rx.syncManager.pull();
    /** 远端业务表里条目现在挂在谁下面 */
    const remotely = (id: string, listId: string | null): void =>
      void opened.script.rows.set(`public:LaterItem:${id}`, { id, listId });
    return { ...opened, item, to, remotely };
  };
  const listOf = async (rx: AiaoRx): Promise<unknown[]> => {
    const adapter = await rx.getAdapter('pglite');
    return adapter.transaction(async executor => {
      const { rows } = await executor.query(`SELECT "title", "listId" FROM ${executor.tableRef(LaterItem)}`);
      return rows as unknown[];
    });
  };
  const orders: [string, (rx: AiaoRx) => Promise<unknown>][] = [
    ['pull()', rx => rx.syncManager.pull()],
    ['pull()，每页一条', rx => rx.syncManager.pull({ limit: 1, fetchAll: true })],
    [
      '逐仓，先拉父表',
      async rx => {
        await rx.syncManager.pullRepository('public', 'LaterList');
        await rx.syncManager.pullRepository('public', 'LaterItem');
      }
    ],
    [
      '逐仓，先拉子表',
      async rx => {
        await rx.syncManager.pullRepository('public', 'LaterItem');
        await rx.syncManager.pullRepository('public', 'LaterList');
      }
    ]
  ];

  it.each(orders)('本机把它挪过去推了，%s', async (_name, pull) => {
    const { rx, script, item, to, remotely } = await listed();
    remotely(item, null);
    theirs(script, LaterItem, item, { title: '别人的' });
    await edit(LaterItem, item, { listId: to });
    await rx.syncManager.push();
    theirs(script, LaterList, to, {}, 'DELETE');
    await pull(rx);
    expect(await listOf(rx)).toEqual([['别人的', null]]);
  });

  it.each(orders)('两个别人：一个挪过去，另一个没看到就删了，%s', async (_name, pull) => {
    const { rx, script, item, to, remotely } = await listed();
    remotely(item, null);
    theirs(script, LaterItem, item, { title: '别人的', listId: to });
    theirs(script, LaterList, to, {}, 'DELETE');
    await pull(rx);
    expect(await listOf(rx)).toEqual([['别人的', null]]);
  });

  it.each(orders)('两个别人：一个在下面新建，另一个没看到就删了，%s', async (_name, pull) => {
    const { rx, script, to, remotely } = await listed();
    const created = uuid();
    remotely(created, null);
    theirs(script, LaterItem, created, { title: '新建的', note: '', listId: to }, 'INSERT');
    theirs(script, LaterList, to, {}, 'DELETE');
    await pull(rx);
    expect((await listOf(rx)).at(-1)).toEqual(['新建的', null]);
  });
});

describe('父行更早就删掉了，远端又读不到子行', () => {
  /** 父行拉下来又删掉；子行挂过去的那条才拉到，远端已经读不到子行 */
  const unreadable = async (removedLater: boolean) => {
    const { rx, script } = await open();
    const [item, list] = [uuid(), uuid()];
    theirs(script, LaterList, list, { title: '清单', note: '' }, 'INSERT');
    theirs(script, LaterItem, item, { title: '条目', note: '', listId: list }, 'INSERT');
    theirs(script, LaterList, list, {}, 'DELETE');
    if (removedLater) theirs(script, LaterItem, item, {}, 'DELETE');
    await rx.syncManager.pullRepository('public', 'LaterList');
    const items = (limit: number) =>
      rx.syncManager.pullRepository('public', 'LaterItem', { includeRelated: false, limit, fetchAll: true });
    return { rx, items };
  };

  it('日志后面有子行自己的删除：一页一条也不卡，最后没有这一行', async () => {
    const { rx, items } = await unreadable(true);
    await items(1);
    expect(await rowsOf(rx, LaterItem)).toEqual([]);
  });

  it('看不到它的删除（可能是没有读权限）：照旧撞外键，不悄悄置空', async () => {
    const { rx, items } = await unreadable(false);
    await expect(items(1000)).rejects.toThrow(/foreign key/);
    expect(await rowsOf(rx, LaterItem)).toEqual([]);
  });
});

describe('父行只是本地没有，远端还在', () => {
  it('逐仓只拉子表：照旧撞外键，不悄悄置空；父表拉过来之后就能落', async () => {
    const { rx, script } = await open();
    const [item, list] = [uuid(), uuid()];
    theirs(script, LaterList, list, { title: '清单', note: '' }, 'INSERT');
    theirs(script, LaterItem, item, { title: '条目', note: '', listId: list }, 'INSERT');
    script.rows.set(`public:LaterItem:${item}`, { id: item, listId: list });
    const only = () => rx.syncManager.pullRepository('public', 'LaterItem', { includeRelated: false });
    await expect(only()).rejects.toThrow(/foreign key/);
    await rx.syncManager.pullRepository('public', 'LaterList');
    await only();
    expect(await rowsOf(rx, LaterItem)).toEqual([['条目', '']]);
  });
});

describe('本机删了父行还没推，别人又往它下面加了子行', () => {
  type Opened = Awaited<ReturnType<typeof open>>;
  const origins: [string, (opened: Opened) => Promise<string>][] = [
    [
      '父行是别人建的',
      async ({ rx, script }) => {
        const list = uuid();
        theirs(script, LaterList, list, { title: '清单', note: '' }, 'INSERT');
        await rx.syncManager.pull();
        return list;
      }
    ],
    [
      '父行是本机建的，推上去之后没再拉过：建和删在同一批里回来',
      async ({ rx }) => {
        const list = Object.assign(new LaterList(), { title: '清单', note: '' });
        await list.save();
        await rx.syncManager.push();
        return list.id;
      }
    ]
  ];

  /** 本机删掉父行，别人往它下面加一条子行 */
  const removedThenFilled = async (build: (opened: Opened) => Promise<string>) => {
    const opened = await open();
    const { script } = opened;
    const item = uuid();
    const list = await build(opened);
    await (await find(LaterList, list)).remove();
    theirs(script, LaterItem, item, { title: '条目', note: '', listId: list }, 'INSERT');
    script.rows.set(`public:LaterItem:${item}`, { id: item, listId: list });
    return { ...opened, item, list };
  };

  it.each(origins)('%s：父行补回来，本机的删除不再推', async (_name, build) => {
    const { rx, script, item, list } = await removedThenFilled(build);
    await rx.syncManager.pull();
    expect(await rowsOf(rx, LaterList)).toEqual([['清单', '']]);
    expect(await rowsOf(rx, LaterItem)).toEqual([['条目', '']]);
    expect(await find(LaterItem, item)).toMatchObject({ listId: list });
    await rx.syncManager.push();
    expect(script.log.at(-1)).toMatchObject({ entity: 'LaterItem', type: 'INSERT' });
  });

  it.each(origins)('%s：先推再拉，父行已经没有了，落下来的外键是空的', async (_name, build) => {
    const { rx, script, item } = await removedThenFilled(build);
    await rx.syncManager.push();
    expect(script.log.at(-1)).toMatchObject({ entity: 'LaterList', type: 'DELETE' });
    script.rows.set(`public:LaterItem:${item}`, { id: item, listId: null });
    await rx.syncManager.pull();
    expect(await rowsOf(rx, LaterItem)).toEqual([['条目', '']]);
    expect(await rowsOf(rx, LaterList)).toEqual([]);
  });
});

describe('当前分支上还没推的改动，整数主键', () => {
  it.each(pulls)('%s：照样走冲突裁决', async (_name, pull) => {
    const { rx, script } = await open();
    theirs(script, LaterNumbered, '7', { title: '旧标题', note: '旧备注' }, 'INSERT');
    await rx.syncManager.pull();
    theirs(script, LaterNumbered, '7', { title: '别人的' });
    await edit(LaterNumbered, 7, { title: '还没推的' });
    const seen: Conflict[] = [];
    const conflictResolver: ConflictResolver = {
      resolve: async conflict => (seen.push(conflict), { type: 'KEEP_LOCAL' })
    };
    await pull(rx, 'LaterNumbered', { conflictResolver });
    expect(seen).toHaveLength(1);
    expect(await rowsOf(rx, LaterNumbered)).toEqual([['还没推的', '旧备注']]);
  });
});
