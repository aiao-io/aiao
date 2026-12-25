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

type Card = LaterCard | LaterNumbered | LaterFiltered;
type Values = { title?: string; note?: string };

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
    entities: [LaterCard, LaterNumbered, LaterFiltered],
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
