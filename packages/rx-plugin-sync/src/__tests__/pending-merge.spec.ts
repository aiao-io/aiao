/**
 * @fileoverview 别人的改动拉下来时，本机还有没推的：两边都尽量留住，留不住的按哪条规则定。
 *
 * 跑的是真的 {@link pullBatch}，业务表与变更日志用内存里的小表顶替。外键、唯一约束、检查规则由数据库把关的部分
 * 在适配器的集成测试里；这里断言落库的行、和还等着推的改动。
 */
import {
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxSync,
  createEntitySyncResolver,
  decodeAiaoRxChangeEntityId,
  Entity,
  EntityBase,
  getEntityMetadata,
  OnDeleteAction,
  parseAiaoRxChangeKey,
  PropertyType,
  RelationKind,
  repositoryKey,
  SyncType,
  takeDeclaredWrite,
  WorktreeTableSet,
  type ConflictResolver,
  type EntityForeignKeyMetadataOptions,
  type EntityType,
  type RemoteChange,
  type SwitchVersionActions,
  type WriteEntrance
} from '@aiao/rx';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { foreignKeysTo } from '../bucket-cleanup-references.js';
import { postponed } from '../log-time.js';
import { pullBatch } from '../pull-batch.js';
import { pullRepository } from '../pull-repository.js';
import type { SyncManager } from '../SyncManager.js';
import { STATUS } from './fixtures/private-symbols.js';
import { createTransactionExecutorStub } from './fixtures/transaction-executor-stub.js';

const text = (name: Uncapitalize<string>) => ({ name, type: PropertyType.string, nullable: true }) as const;

@Entity({
  name: 'Dir',
  properties: [{ ...text('name'), unique: true }, text('note')],
  relations: [{ name: 'files', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'File', mappedProperty: 'dir' }]
})
class Dir extends EntityBase {}

@Entity({
  name: 'File',
  properties: [text('title'), text('note')],
  relations: [
    {
      name: 'dir',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'Dir',
      mappedProperty: 'files',
      nullable: true,
      onDelete: OnDeleteAction.CASCADE
    }
  ]
})
class File extends EntityBase {}

/** 一层套一层；外面的删掉，里面的跟着删 */
@Entity({
  name: 'Tree',
  properties: [text('name')],
  relations: [
    {
      name: 'parent',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'Tree',
      mappedProperty: 'children',
      nullable: true,
      onDelete: OnDeleteAction.CASCADE
    },
    { name: 'children', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'Tree', mappedProperty: 'parent' }
  ]
})
class Tree extends EntityBase {}

/** 开始不能晚于结束 */
@Entity({
  name: 'Span',
  properties: [
    { name: 'from', type: PropertyType.integer },
    { name: 'to', type: PropertyType.integer }
  ],
  checks: [{ name: 'order', rule: { combinator: 'and', rules: [{ field: 'from', operator: '<=', ref: 'to' }] } }]
})
class Span extends EntityBase {}

@Entity({
  name: 'Shelf',
  properties: [{ name: 'org', type: PropertyType.string }, text('code')],
  indexes: [{ name: 'org_code', properties: ['org', 'code'], unique: true }]
})
class Shelf extends EntityBase {}

/** 外键有两列，指着的不是 `id` */
@Entity({
  name: 'Book',
  properties: [{ name: 'org', type: PropertyType.string }, text('shelf'), text('title')],
  foreignKeys: [
    {
      name: 'shelf',
      properties: ['org', 'shelf'],
      mappedEntity: 'Shelf',
      mappedProperties: ['org', 'code'],
      onDelete: OnDeleteAction.CASCADE
    }
  ]
})
class Book extends EntityBase {}

@Entity({
  name: 'Page',
  properties: [text('body')],
  relations: [
    {
      name: 'book',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'Book',
      mappedProperty: 'id',
      nullable: false,
      onDelete: OnDeleteAction.CASCADE
    }
  ]
})
class Page extends EntityBase {}

/** 外键指着文件夹的名字；文件夹删掉时置空，自己留下 */
@Entity({
  name: 'Label',
  properties: [text('body'), text('dirName')],
  foreignKeys: [
    {
      name: 'dir',
      properties: ['dirName'],
      mappedEntity: 'Dir',
      mappedProperties: ['name'],
      onDelete: OnDeleteAction.SET_NULL
    }
  ]
})
class Label extends EntityBase {}

/** 文件夹删掉时外键置空，自己留下 */
@Entity({
  name: 'Memo',
  properties: [text('body'), text('dirId')],
  foreignKeys: [
    {
      name: 'dir',
      properties: ['dirId'],
      mappedEntity: 'Dir',
      mappedProperties: ['id'],
      onDelete: OnDeleteAction.SET_NULL
    }
  ]
})
class Memo extends EntityBase {}

/** 一层套一层；外面的删掉，里面的留下，不在谁里面 */
@Entity({
  name: 'Shed',
  properties: [text('name'), text('shedId')],
  foreignKeys: [
    {
      name: 'outer',
      properties: ['shedId'],
      mappedEntity: 'Shed',
      mappedProperties: ['id'],
      onDelete: OnDeleteAction.SET_NULL
    }
  ]
})
class Shed extends EntityBase {}

/** 文件夹里有它时不许删文件夹；`dirId` 能空 */
@Entity({
  name: 'Card',
  properties: [text('body'), text('dirId')],
  foreignKeys: [
    {
      name: 'dir',
      properties: ['dirId'],
      mappedEntity: 'Dir',
      mappedProperties: ['id'],
      onDelete: OnDeleteAction.NO_ACTION
    }
  ]
})
class Card extends EntityBase {}

/** 同上，一定要在文件夹里 */
@Entity({
  name: 'Slip',
  properties: [text('body')],
  relations: [
    {
      name: 'dir',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'Dir',
      mappedProperty: 'id',
      nullable: false,
      onDelete: OnDeleteAction.NO_ACTION
    }
  ]
})
class Slip extends EntityBase {}

/** 只留在本机，从来不推也不拉 */
const onlyHere = { type: SyncType.None, local: { adapter: 'local' } } as const;

const inDir: Omit<EntityForeignKeyMetadataOptions, 'name'> = {
  properties: ['dirId'],
  mappedEntity: 'Dir',
  mappedProperties: ['id']
};

/** 只留在本机的便签；文件夹删掉时跟着删 */
@Entity({
  name: 'Note',
  sync: onlyHere,
  properties: [text('body'), text('dirId')],
  foreignKeys: [{ name: 'dir', ...inDir, onDelete: OnDeleteAction.CASCADE }]
})
class Note extends EntityBase {}

/** 只留在本机的；文件夹删掉时外键置空 */
@Entity({
  name: 'Mark',
  sync: onlyHere,
  properties: [text('body'), text('dirId')],
  foreignKeys: [{ name: 'dir', ...inDir, onDelete: OnDeleteAction.SET_NULL }]
})
class Mark extends EntityBase {}

/** 只留在本机的；文件夹里有它时不许删文件夹，`dirId` 能空 */
@Entity({
  name: 'Pin',
  sync: onlyHere,
  properties: [text('body'), text('dirId')],
  foreignKeys: [{ name: 'dir', ...inDir, onDelete: OnDeleteAction.NO_ACTION }]
})
class Pin extends EntityBase {}

/** 同上，一定要在文件夹里 */
@Entity({
  name: 'Nail',
  sync: onlyHere,
  properties: [text('body'), { name: 'dirId', type: PropertyType.string }],
  foreignKeys: [{ name: 'dir', ...inDir, onDelete: OnDeleteAction.NO_ACTION }]
})
class Nail extends EntityBase {}

/** 贴在便签上的，也只留在本机 */
@Entity({
  name: 'Clip',
  sync: onlyHere,
  properties: [text('body'), text('noteId')],
  foreignKeys: [
    {
      name: 'note',
      properties: ['noteId'],
      mappedEntity: 'Note',
      mappedProperties: ['id'],
      onDelete: OnDeleteAction.CASCADE
    }
  ]
})
class Clip extends EntityBase {}

type Row = Record<string, unknown>;
type ChangeType = RemoteChange['type'];
interface Rule {
  readonly field: string;
  readonly operator: '=' | '>' | 'in';
  readonly value: unknown;
}
interface Rules {
  readonly combinator: 'and' | 'or';
  readonly rules: readonly (Rule | Rules)[];
}

const matches = (row: Row, rule: Rule | Rules): boolean => {
  if ('rules' in rule) {
    const results = rule.rules.map(each => matches(row, each));
    return rule.combinator === 'and' ? results.every(Boolean) : results.some(Boolean);
  }
  const value = row[rule.field] ?? null;
  if (value instanceof Date) return value.getTime() === (rule.value as Date).getTime();
  if (rule.operator === 'in') return (rule.value as unknown[]).includes(value);
  return rule.operator === '>' ? (value as number) > (rule.value as number) : value === rule.value;
};

/** 一张小表；`shape` 决定读出来的样子 */
const tableOf = <T extends Row>(rows: T[], shape: (row: T) => object = row => row) => ({
  find: async ({ where, limit }: { where: Rules; limit?: number }) =>
    rows
      .filter(row => matches(row, where))
      .slice(0, limit)
      .map(shape),
  update: async (row: T, patch: Partial<T>) => Object.assign(row, patch),
  create: async (row: T) => {
    rows.push(Object.assign(row, { id: row['id'] ?? Math.max(0, ...rows.map(({ id }) => id as number)) + 1 }));
    return row;
  }
});

/** 第几分钟 */
const at = (minute: number): Date => new Date(Date.UTC(2026, 0, 1, 0, minute));

/** 一台设备：业务表、变更日志，和一个只会交回给定变更的远端 */
class Device {
  readonly #rows = new Map<EntityType, Row[]>();
  readonly #log: Row[] = [];
  #arrived = 0;
  /** 拉取的事务体返回时还没取走的声明：启用提交能力的库照它判这个事务里新写的变更 */
  declared: WriteEntrance | undefined;
  /** 删掉的行带着的旧值；父行先删的，数据库已经把它级联删掉，事件只有靠它 */
  readonly removed: unknown[] = [];
  /** 从变更日志里一共读出来几条 */
  read = 0;
  /** 登录的人；远端把新建的记在他名下 */
  userId: string | undefined;
  /** 早就拉到了远端的哪一条；没有的是从头拉 */
  readonly pulledThrough = new Map<EntityType, number>();

  constructor(
    readonly entities: EntityType[],
    readonly conflictResolver?: ConflictResolver
  ) {}

  rows(EntityClass: EntityType): Row[] {
    const rows = this.#rows.get(EntityClass) ?? [];
    this.#rows.set(EntityClass, rows);
    return rows;
  }

  /** 库里本来就有的一行，两边都知道 */
  has(EntityClass: EntityType, id: string, values: Row = {}): void {
    this.rows(EntityClass).push({ id, ...values });
  }

  /** 本机改了一行，还没推 */
  own(EntityClass: EntityType, id: string, type: ChangeType, minute: number, patch: Row = {}): void {
    const rows = this.rows(EntityClass);
    const row = rows.find(each => each['id'] === id) ?? {};
    const before = Object.fromEntries(Object.entries(row).filter(([field]) => field !== 'id'));
    this.#log.push({
      ...this.#change(EntityClass, id, type, minute),
      id: this.#log.length + 1,
      patch: type === 'DELETE' ? null : patch,
      inversePatch:
        type === 'DELETE' ? before
        : type === 'INSERT' ? null
        : Object.fromEntries(Object.keys(patch).map(field => [field, row[field] ?? null])),
      remoteId: null,
      rejectedAt: null,
      revertChangeId: null
    });
    this.#write(EntityClass, id, type, patch);
  }

  /** 还没推的都推了上去，排在远端日志的末尾 */
  pushed(): void {
    for (const change of this.#log.filter(({ remoteId }) => remoteId === null)) change['remoteId'] = ++this.#arrived;
  }

  /** 拉下来一条别人的改动 */
  theirs(
    EntityClass: EntityType,
    id: string,
    type: ChangeType,
    minute: number,
    patch: Row | null = null
  ): RemoteChange {
    return {
      ...this.#change(EntityClass, id, type, minute),
      id: ++this.#arrived,
      clientId: 'other',
      patch,
      inversePatch: type === 'INSERT' ? null : {}
    } as RemoteChange;
  }

  /** 拉下来别人重新建的一行：以前有过，新建的那一条是补记的，没有人刚建它 */
  recreated(EntityClass: EntityType, id: string, patch: Row): RemoteChange {
    return { ...this.theirs(EntityClass, id, 'INSERT', 0, patch), createdAt: new Date(0) };
  }

  /** 还等着推的改动，各是什么时候改的；补记的是 0 */
  times(EntityClass: EntityType): number[] {
    const { name } = getEntityMetadata(EntityClass);
    return this.#log
      .filter(({ entity, remoteId }) => entity === name && remoteId === null)
      .map(({ createdAt }) => (createdAt as Date).getTime());
  }

  /** 还等着推的改动 */
  pending(EntityClass: EntityType): [ChangeType, string, Row | null][] {
    const { name } = getEntityMetadata(EntityClass);
    return this.#log
      .filter(({ entity, remoteId }) => entity === name && remoteId === null)
      .map(({ type, entityId, patch }) => [type as ChangeType, String(entityId), patch as Row | null]);
  }

  /** 作废的改动：不再推，切分支也不会放回来 */
  undone(): Row[] {
    return this.#log.filter(({ id, revertChangeId }) => revertChangeId === id);
  }

  /** 一次拉完 */
  pull(...changes: RemoteChange[]) {
    return this.#pull(changes);
  }

  /** 一页一页地拉，每页这么多条，各自落库 */
  pullPages(limit: number, ...changes: RemoteChange[]) {
    return this.#pull(changes, { limit, fetchAll: true });
  }

  /** 只拉一张表 */
  pullOnly(EntityClass: EntityType, ...changes: RemoteChange[]) {
    const { namespace, entity } = this.#repository(EntityClass);
    return pullRepository(this.#manager(changes), namespace, entity, { includeRelated: false });
  }

  #pull(changes: RemoteChange[], options: { limit?: number; fetchAll?: boolean } = {}) {
    return pullBatch(this.#manager(changes), { conflictResolver: this.conflictResolver, ...options });
  }

  #manager(changes: readonly RemoteChange[]): SyncManager {
    const syncs: Row[] = this.entities.map(EntityClass => ({
      id: `${repositoryKey(this.#repository(EntityClass))}:main`,
      ...this.#repository(EntityClass),
      branchId: 'main',
      syncType: 'full',
      lastPushedChangeId: null,
      lastPullRemoteChangeId: this.pulledThrough.get(EntityClass) ?? 0,
      lastPulledAt: this.pulledThrough.has(EntityClass) ? at(0) : null,
      enabled: true
    }));
    const getRepository = (EntityClass: unknown) => {
      if (EntityClass === AiaoRxSync) return tableOf(syncs);
      if (EntityClass === AiaoRxChange) return this.#changes();
      if (EntityClass === AiaoRxBranch) return tableOf([{ id: 'main', parentId: null, activated: true }]);
      return tableOf(this.rows(EntityClass as EntityType), row => ({ ...row, [STATUS]: { origin: { ...row } } }));
    };
    const mergeChanges = async (actions: SwitchVersionActions) => {
      takeDeclaredWrite(executor);
      this.#merge(actions);
    };
    const executor = createTransactionExecutorStub({ getRepository, mergeChanges } as never);
    const sync = { type: SyncType.Full, local: { adapter: 'local' }, remote: { adapter: 'remote' } } as const;
    const rx = {
      entitySync: createEntitySyncResolver(sync),
      config: { entities: this.entities, sync },
      context: { clientId: 'me', userId: this.userId },
      dispatchEvent: vi.fn(),
      entityManager: { instantiate: () => ({ remoteId: null, rejectedAt: null, revertChangeId: null }) }
    };
    const transaction = async (run: (each: unknown) => Promise<unknown>) => {
      const tables = [this.#log, syncs, ...this.entities.map(EntityClass => this.rows(EntityClass))];
      const before = tables.map(rows => rows.map(row => ({ ...row })));
      try {
        const result = await run(executor);
        this.declared = takeDeclaredWrite(executor)?.entrance;
        return result;
      } catch (error) {
        tables.forEach((rows, index) => rows.splice(0, rows.length, ...before[index]));
        throw error;
      }
    };
    const pullChangesBatch = async (requests: { entity: string; sinceId: number }[], limit: number) =>
      changes
        .filter(({ entity, id }) => requests.some(each => each.entity === entity && id > each.sinceId))
        .slice(0, limit);
    const pullChanges = async (sinceId: number, limit: number, [repository]: string[]) =>
      changes
        .filter(({ namespace, entity, id }) => repository === `${namespace}:${entity}` && id > sinceId)
        .slice(0, limit);
    const local = { getRepository, mergeChanges, transaction };
    return {
      rx: { ...rx, localAdapter$: of(local), worktreeTableSet: WorktreeTableSet.MAIN },
      getRemoteRepositories: async () => ({ adapter: { pullChangesBatch, pullChanges } }),
      getLocalRepositories: async () => ({ adapter: local }),
      getCurrentBranch: async () => ({ id: 'main' }),
      verifyRemoteBackend: async () => undefined
    } as unknown as SyncManager;
  }

  /** 变更日志；行编号写进去时编过码，读出来是原来的样子 */
  #changes() {
    const table = tableOf(this.#log);
    const decoded = (change: Row) =>
      Object.assign(change, { entityId: decodeAiaoRxChangeEntityId(change['entityId'] as string) });
    const find = async (options: Parameters<typeof table.find>[0]) => {
      const found = await table.find(options);
      this.read += found.length;
      return found;
    };
    return { ...table, find, create: (change: Row) => table.create(decoded(change)) };
  }

  #repository(EntityClass: EntityType) {
    const { namespace, name } = getEntityMetadata(EntityClass);
    return { namespace, entity: name };
  }

  #change(EntityClass: EntityType, entityId: string, type: ChangeType, minute: number) {
    const createdAt = at(minute);
    return { ...this.#repository(EntityClass), branchId: 'main', type, entityId, createdAt, updatedAt: createdAt };
  }

  #write(EntityClass: EntityType, id: string, type: ChangeType, patch: Row): void {
    const rows = this.rows(EntityClass);
    const index = rows.findIndex(row => row['id'] === id);
    if (type === 'DELETE') rows.splice(index, index < 0 ? 0 : 1);
    else if (index < 0) rows.push({ id, ...patch });
    else Object.assign(rows[index], patch);
  }

  /** 删一行；数据库照外键把它里面的一起删掉、置空 */
  #remove(EntityClass: EntityType, id: unknown): void {
    const rows = this.rows(EntityClass);
    const index = rows.findIndex(row => row['id'] === id);
    if (index < 0) return;
    const [parent] = rows.splice(index, 1);
    for (const key of foreignKeysTo(this.entities, this.#repository(EntityClass), () => true)) {
      const isInside = (row: Row): boolean =>
        key.properties.every((field, at) => row[field] != null && row[field] === parent[key.mappedProperties[at]]);
      for (const child of this.rows(key.EntityType).filter(isInside)) {
        if (key.onDelete === OnDeleteAction.CASCADE) this.#remove(key.EntityType, child['id']);
        if (key.onDelete === OnDeleteAction.SET_NULL)
          Object.assign(child, Object.fromEntries(key.properties.map(field => [field, null])));
      }
    }
  }

  /** 次序照适配器的：先挪走，再删，最后写新的 */
  #merge({ deletes, updates, inserts }: SwitchVersionActions): void {
    this.removed.push(...[...deletes.values()].map(({ inversePatch }) => inversePatch));
    const write = (type: ChangeType, changes: SwitchVersionActions['inserts']) => {
      for (const [key, { patch }] of changes) {
        const [, entity, id] = parseAiaoRxChangeKey(key);
        const EntityClass = this.entities.find(each => getEntityMetadata(each).name === entity)!;
        const values = Object.entries((patch ?? {}) as Row);
        // 作者是只读的，按修改写不进去
        const editable = values.filter(([field]) => field !== 'createdBy' && field !== 'updatedBy');
        if (type === 'DELETE') this.#remove(EntityClass, String(id));
        else this.#write(EntityClass, String(id), type, Object.fromEntries(type === 'UPDATE' ? editable : values));
      }
    };
    write('UPDATE', updates);
    write('DELETE', deletes);
    write('INSERT', inserts);
  }
}

describe('两边改了同一行', () => {
  const file = { title: '原题', note: '原注', dirId: null };
  const device = (resolver?: ConflictResolver) => {
    const result = new Device([Dir, File], resolver);
    result.has(File, 'f', file);
    return result;
  };

  it('改的是不同的字段：都留着，本机的照推', async () => {
    const here = device();
    here.own(File, 'f', 'UPDATE', 1, { title: '我的题' });
    expect(await here.pull(here.theirs(File, 'f', 'UPDATE', 2, { note: '别人的注' }))).toMatchObject({ applied: 1 });
    expect(here.rows(File)).toEqual([{ id: 'f', title: '我的题', note: '别人的注', dirId: null }]);
    expect(here.pending(File)).toEqual([['UPDATE', 'f', { title: '我的题' }]]);
  });

  it('改的是同一个字段：后改的赢，一个字段一个字段地定', async () => {
    const here = device();
    here.own(File, 'f', 'UPDATE', 1, { title: '我早改的' });
    here.own(File, 'f', 'UPDATE', 3, { note: '我晚改的' });
    const theirs = here.theirs(File, 'f', 'UPDATE', 2, { title: '别人的题', note: '别人的注' });
    expect(await here.pull(theirs)).toMatchObject({ conflictsResolved: 1, failures: [] });
    expect(here.rows(File)).toMatchObject([{ title: '别人的题', note: '我晚改的' }]);
    expect(here.pending(File)).toEqual([['UPDATE', 'f', { note: '我晚改的' }]]);
    expect(here.undone()).toMatchObject([{ patch: { title: '我早改的' }, remoteId: theirs.id }]);
  });

  it.each([
    ['晚', 1, '原题', []],
    ['早', 9, '我的题', [['UPDATE', 'f', { title: '我的题' }]]]
  ])('别人改过又改回原来的样子，比本机改得%s：改回去也是改，照样比谁后改', async (_when, minute, title, pending) => {
    const here = device();
    here.own(File, 'f', 'UPDATE', minute, { title: '我的题' });
    const edited = (at: number, from: string, to: string): RemoteChange => ({
      ...here.theirs(File, 'f', 'UPDATE', at, { title: to }),
      inversePatch: { title: from }
    });
    await here.pull(edited(2, '原题', '别人的题'), edited(3, '别人的题', '原题'));
    expect(here.rows(File)).toMatchObject([{ title }]);
    expect(here.pending(File)).toEqual(pending);
  });

  it('只剩簿记字段要写：不写，撤销的历史就不会清掉', async () => {
    const here = device();
    here.own(File, 'f', 'UPDATE', 3, { title: '我的题' });
    const patch = { title: '别人的题', updatedAt: at(2).toISOString(), updatedBy: 'other' };
    expect(await here.pull(here.theirs(File, 'f', 'UPDATE', 2, patch))).toMatchObject({
      applied: 0,
      historyInvalidated: false
    });
    expect(here.rows(File)).toMatchObject([{ title: '我的题' }]);
  });

  it('合起来违反检查规则：整行照远端，本机的作废', async () => {
    const here = new Device([Span]);
    here.has(Span, 's', { from: 1, to: 9 });
    here.own(Span, 's', 'UPDATE', 2, { from: 8 });
    await here.pull(here.theirs(Span, 's', 'UPDATE', 1, { to: 5 }));
    expect(here.rows(Span)).toEqual([{ id: 's', from: 1, to: 5 }]);
    expect(here.pending(Span)).toEqual([]);
    expect(here.undone()).toHaveLength(1);
  });

  it('应用自己的裁决器照旧逐个问：判本机赢，也留下别人改的别的字段', async () => {
    const resolve = vi.fn(async () => ({ type: 'KEEP_LOCAL' }) as const);
    const here = device({ resolve } as never);
    here.own(File, 'f', 'UPDATE', 1, { title: '我的题' });
    await here.pull(here.theirs(File, 'f', 'UPDATE', 2, { title: '别人的题', note: '别人的注' }));
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(here.rows(File)).toMatchObject([{ title: '我的题', note: '别人的注' }]);
  });
});

describe('一边删了，另一边改了', () => {
  const device = () => {
    const here = new Device([Dir, File]);
    here.has(File, 'f', { title: '原题', note: '原注', dirId: null });
    return here;
  };

  it('本机先删、别人后改：这一行回来，本机的删除作废', async () => {
    const here = device();
    here.own(File, 'f', 'DELETE', 1);
    await here.pull(here.theirs(File, 'f', 'UPDATE', 2, { note: '后改的' }));
    expect(here.rows(File)).toEqual([{ id: 'f', title: '原题', note: '后改的', dirId: null }]);
    expect(here.pending(File)).toEqual([]);
  });

  it('本机先删、别人后改成检查规则不许的样子：补不回来，照旧删着，照推', async () => {
    const here = new Device([Span]);
    here.has(Span, 's', { from: 1, to: 5 });
    here.own(Span, 's', 'DELETE', 1);
    await here.pull(here.theirs(Span, 's', 'UPDATE', 2, { from: 7 }));
    expect(here.rows(Span)).toEqual([]);
    expect(here.pending(Span)).toEqual([['DELETE', 's', null]]);
  });

  it('别人先改、本机后删：删除照旧，照推', async () => {
    const here = device();
    here.own(File, 'f', 'DELETE', 2);
    await here.pull(here.theirs(File, 'f', 'UPDATE', 1, { note: '先改的' }));
    expect(here.rows(File)).toEqual([]);
    expect(here.pending(File)).toEqual([['DELETE', 'f', null]]);
  });

  it('别人先删、本机后改：留着，推上去照原来的样子重新建一行，再改一次', async () => {
    const here = device();
    here.own(File, 'f', 'UPDATE', 2, { note: '后改的' });
    await here.pull(here.theirs(File, 'f', 'DELETE', 1));
    expect(here.rows(File)).toMatchObject([{ id: 'f', title: '原题', note: '后改的' }]);
    expect(here.pending(File)).toMatchObject([
      ['INSERT', 'f', { title: '原题', note: '原注' }],
      ['UPDATE', 'f', { note: '后改的' }]
    ]);
    // 新建是补记的，别的设备认得出这一行以前有过；改动还是原来的时间，照样比谁后改
    expect(here.times(File)).toEqual([0, at(2).getTime()]);
  });

  it('别人先删、本机后来改了两次：两次都照抄在新建的后面，撤销第二次还退得回去', async () => {
    const here = device();
    here.own(File, 'f', 'UPDATE', 2, { title: '我的题' });
    here.own(File, 'f', 'UPDATE', 3, { note: '我的注' });
    await here.pull(here.theirs(File, 'f', 'DELETE', 1));
    expect(here.pending(File)).toMatchObject([
      ['INSERT', 'f', { title: '原题', note: '原注' }],
      ['UPDATE', 'f', { title: '我的题' }],
      ['UPDATE', 'f', { note: '我的注' }]
    ]);
  });

  it('重新建了还没推，别处也重新建了一次：还是一个字段一个字段地定', async () => {
    const here = device();
    here.own(File, 'f', 'UPDATE', 2, { title: '我的题' });
    await here.pull(here.theirs(File, 'f', 'DELETE', 1));
    await here.pull(
      here.recreated(File, 'f', { title: '原题', note: '原注', dirId: null }),
      here.theirs(File, 'f', 'UPDATE', 3, { note: '别人的注' })
    );
    expect(here.rows(File)).toMatchObject([{ title: '我的题', note: '别人的注' }]);
    expect(here.pending(File)).toEqual([['UPDATE', 'f', { title: '我的题' }]]);
  });

  it('重新建了还没推、本机又把它删了，别处也重新建了一次：后删的赢，照推删除', async () => {
    const here = device();
    here.own(File, 'f', 'UPDATE', 2, { title: '我的题' });
    await here.pull(here.theirs(File, 'f', 'DELETE', 1));
    here.own(File, 'f', 'DELETE', 9);
    await here.pull(
      here.recreated(File, 'f', { title: '原题', note: '原注', dirId: null }),
      here.theirs(File, 'f', 'UPDATE', 3, { note: '别人的注' })
    );
    expect(here.rows(File)).toEqual([]);
    expect(here.pending(File)).toEqual([
      ['UPDATE', 'f', { title: '我的题' }],
      ['DELETE', 'f', null]
    ]);
  });

  it('两边都删了，别处又因为改过重新建回来：本机删得更晚，照旧删着，照推', async () => {
    const here = device();
    here.own(File, 'f', 'DELETE', 9);
    await here.pull(
      here.theirs(File, 'f', 'DELETE', 1),
      here.recreated(File, 'f', { title: '原题', note: '原注', dirId: null }),
      here.theirs(File, 'f', 'UPDATE', 3, { note: '别人的注' })
    );
    expect(here.rows(File)).toEqual([]);
    expect(here.pending(File)).toEqual([['DELETE', 'f', null]]);
  });

  it('别人改过再删、本机后改：别人那一处也留着，不会再交来第二次', async () => {
    const here = device();
    here.own(File, 'f', 'UPDATE', 3, { note: '后改的' });
    await here.pull(here.theirs(File, 'f', 'UPDATE', 1, { title: '别人的题' }), here.theirs(File, 'f', 'DELETE', 2));
    expect(here.rows(File)).toMatchObject([{ title: '别人的题', note: '后改的' }]);
    expect(here.pending(File)).toMatchObject([
      ['INSERT', 'f', { title: '别人的题', note: '原注' }],
      ['UPDATE', 'f', { note: '后改的' }]
    ]);
  });

  it('别人改过再删、本机后改，合起来违反检查规则：照远端删掉，本机的作废', async () => {
    const here = new Device([Span]);
    here.has(Span, 's', { from: 1, to: 9 });
    here.own(Span, 's', 'UPDATE', 3, { to: 5 });
    await here.pull(here.theirs(Span, 's', 'UPDATE', 1, { from: 7 }), here.theirs(Span, 's', 'DELETE', 2));
    expect(here.rows(Span)).toEqual([]);
    expect(here.pending(Span)).toEqual([]);
    expect(here.undone()).toHaveLength(1);
  });

  it('别人改过名再删、名字又给了新建的，本机后来改过：用原来的名字留下', async () => {
    const here = new Device([Dir, File]);
    here.has(Dir, 'd', { name: '蓝', note: null });
    here.own(Dir, 'd', 'UPDATE', 5, { note: '后改的' });
    await here.pull(
      here.theirs(Dir, 'd', 'UPDATE', 1, { name: '红' }),
      here.theirs(Dir, 'd', 'DELETE', 2),
      here.theirs(Dir, 'e', 'INSERT', 3, { name: '红', note: null })
    );
    expect(here.rows(Dir)).toMatchObject([{ id: 'd', name: '蓝', note: '后改的' }, { id: 'e' }]);
    expect(here.pending(Dir)).toMatchObject([
      ['INSERT', 'd', { name: '蓝', note: null }],
      ['UPDATE', 'd', { note: '后改的' }]
    ]);
  });

  it('两边都删了：已经一致，本机的不推', async () => {
    const here = device();
    here.own(File, 'f', 'DELETE', 1);
    expect(await here.pull(here.theirs(File, 'f', 'DELETE', 2))).toMatchObject({ conflictsResolved: 0, failures: [] });
    expect(here.rows(File)).toEqual([]);
    expect(here.pending(File)).toEqual([]);
  });

  it('两边都删了，本机删得更晚：照推，在两次删除之间改过它的设备才知道删得更晚', async () => {
    const here = device();
    here.own(File, 'f', 'DELETE', 3);
    expect(await here.pull(here.theirs(File, 'f', 'DELETE', 1))).toMatchObject({ conflictsResolved: 0, failures: [] });
    expect(here.rows(File)).toEqual([]);
    expect(here.pending(File)).toEqual([['DELETE', 'f', null]]);
  });

  it('本机没推就建了又删，别处建了同一个编号：远端的收下，那一对作废', async () => {
    const here = new Device([Dir, File]);
    here.own(File, 'f', 'INSERT', 2, { title: '我的' });
    here.own(File, 'f', 'DELETE', 3);
    await here.pull(here.theirs(File, 'f', 'INSERT', 1, { title: '别人的', note: null, dirId: null }));
    expect(here.rows(File)).toMatchObject([{ id: 'f', title: '别人的' }]);
    expect(here.pending(File)).toEqual([]);
    expect(here.undone()).toHaveLength(2);
  });
});

describe('删文件夹时数据库顺手把里面的移出来，记下的那一条不是谁改的', () => {
  const device = () => {
    const here = new Device([Dir, Memo]);
    here.has(Dir, 'd', { name: '夹', note: null });
    here.has(Dir, 'e', { name: '二', note: null });
    here.has(Memo, 'm', { body: '原文', dirId: 'd' });
    return here;
  };
  /** 本机删了文件夹：里面的外键跟着置空，日志里各记一条，没有更新时间 */
  const removeDir = (here: Device, minute: number) => {
    here.own(Memo, 'm', 'UPDATE', minute, { dirId: null });
    here.own(Dir, 'd', 'DELETE', minute);
  };

  it('别人早先删了里面的，本机后来删文件夹：不会因为这一条又回来', async () => {
    const here = device();
    removeDir(here, 5);
    await here.pull(here.theirs(Memo, 'm', 'DELETE', 2));
    expect(here.rows(Memo)).toEqual([]);
    expect(here.pending(Memo)).toEqual([]);
  });

  it('别人早先把里面的挪去了别处，本机后来删文件夹：听别人的', async () => {
    const here = device();
    removeDir(here, 5);
    await here.pull(here.theirs(Memo, 'm', 'UPDATE', 2, { dirId: 'e' }));
    expect(here.rows(Memo)).toMatchObject([{ id: 'm', dirId: 'e' }]);
    expect(here.pending(Memo)).toEqual([]);
  });

  it('本机早先删了里面的，别人后来删文件夹：照旧删着，照推', async () => {
    const here = device();
    here.own(Memo, 'm', 'DELETE', 2);
    await here.pull(here.theirs(Dir, 'd', 'DELETE', 5), here.theirs(Memo, 'm', 'UPDATE', 5, { dirId: null }));
    expect(here.rows(Memo)).toEqual([]);
    expect(here.pending(Memo)).toEqual([['DELETE', 'm', null]]);
  });

  it('本机早先把里面的挪去了别处，别人后来删文件夹：留在挪去的地方，照推', async () => {
    const here = device();
    here.own(Memo, 'm', 'UPDATE', 2, { dirId: 'e' });
    await here.pull(here.theirs(Dir, 'd', 'DELETE', 5), here.theirs(Memo, 'm', 'UPDATE', 5, { dirId: null }));
    expect(here.rows(Memo)).toMatchObject([{ id: 'm', dirId: 'e' }]);
    expect(here.pending(Memo)).toEqual([['UPDATE', 'm', { dirId: 'e' }]]);
  });

  it('自己动手移出来的照旧算改过：带着更新时间', async () => {
    const here = device();
    here.own(Memo, 'm', 'UPDATE', 5, { dirId: null, updatedAt: at(5).toISOString() });
    await here.pull(here.theirs(Memo, 'm', 'DELETE', 2));
    expect(here.rows(Memo)).toMatchObject([{ id: 'm', body: '原文', dirId: null }]);
    expect(here.pending(Memo)).toMatchObject([
      ['INSERT', 'm', { body: '原文' }],
      ['UPDATE', 'm', { dirId: null }]
    ]);
  });
});

describe('一边删了文件夹，另一边往里面放了文件', () => {
  const device = () => {
    const here = new Device([Dir, File]);
    here.has(Dir, 'd', { name: '夹', note: null });
    return here;
  };

  it('本机删的，别人放的：文件夹补回来，本机的删除作废', async () => {
    const here = device();
    here.own(Dir, 'd', 'DELETE', 9);
    await here.pull(here.theirs(File, 'f', 'INSERT', 1, { title: '新', note: null, dirId: 'd' }));
    expect(here.rows(Dir)).toEqual([{ id: 'd', name: '夹', note: null }]);
    expect(here.rows(File)).toMatchObject([{ id: 'f', dirId: 'd' }]);
    expect(here.pending(Dir)).toEqual([]);
  });

  it('别人删的，本机放的：文件夹留着，在远端重新建，排在文件前面推', async () => {
    const here = device();
    here.own(File, 'f', 'INSERT', 1, { title: '新', note: null, dirId: 'd' });
    await here.pull(here.theirs(Dir, 'd', 'DELETE', 9));
    expect(here.rows(Dir)).toEqual([{ id: 'd', name: '夹', note: null }]);
    expect(here.pending(Dir)).toMatchObject([['INSERT', 'd', { name: '夹' }]]);
    expect(here.pending(File)).toMatchObject([['INSERT', 'f', { dirId: 'd' }]]);
  });

  describe('别人把文件挪进另一个文件夹、又把它删了，本机后来改过文件', () => {
    const moved = () => {
      const here = device();
      here.has(File, 'f', { title: '原题', note: null, dirId: 'd' });
      here.own(File, 'f', 'UPDATE', 3, { title: '后改的' });
      return here;
    };

    it('那个文件夹这里也有：文件回来，文件夹也留下，不会每次拉取都停在这里', async () => {
      const here = moved();
      here.has(Dir, 'e', { name: '二', note: null });
      await here.pull(
        here.theirs(File, 'f', 'UPDATE', 1, { dirId: 'e' }),
        here.theirs(Dir, 'e', 'DELETE', 2),
        here.theirs(File, 'f', 'DELETE', 2)
      );
      expect(here.rows(Dir)).toMatchObject([{ id: 'd' }, { id: 'e' }]);
      expect(here.rows(File)).toMatchObject([{ id: 'f', title: '后改的', dirId: 'e' }]);
      expect(here.pending(Dir)).toMatchObject([['INSERT', 'e', { name: '二' }]]);
      expect(here.pending(File)).toMatchObject([
        ['INSERT', 'f', { title: '原题', dirId: 'e' }],
        ['UPDATE', 'f', { title: '后改的' }]
      ]);
    });

    it('那个文件夹这里从来没见过：文件留在原来的文件夹里，别人别的改动照样带上', async () => {
      const here = moved();
      await here.pull(
        here.theirs(File, 'f', 'UPDATE', 1, { dirId: 'x', note: '别人的注' }),
        here.theirs(File, 'f', 'DELETE', 2)
      );
      expect(here.rows(File)).toEqual([{ id: 'f', title: '后改的', note: '别人的注', dirId: 'd' }]);
      expect(here.pending(File)).toMatchObject([
        ['INSERT', 'f', { title: '原题', note: '别人的注', dirId: 'd' }],
        ['UPDATE', 'f', { title: '后改的' }]
      ]);
      expect(here.pending(Dir)).toEqual([]);
    });
  });

  it('别人删的，本机没有往里面放什么：照删，不推新建', async () => {
    const here = device();
    here.has(File, 'old', { title: '旧', note: null, dirId: null });
    here.own(File, 'old', 'UPDATE', 1, { title: '改名' });
    await here.pull(here.theirs(Dir, 'd', 'DELETE', 9));
    expect(here.rows(Dir)).toEqual([]);
    expect(here.pending(Dir)).toEqual([]);
  });

  it('重新建的那一条是补记的，业务行没动：说清楚，工作树才不会当成本机刚建的', async () => {
    const here = device();
    here.has(Dir, 'gone', { name: '空的', note: null });
    here.own(File, 'f', 'INSERT', 1, { title: '新', note: null, dirId: 'd' });
    await here.pull(here.theirs(Dir, 'd', 'DELETE', 9));
    expect(here.declared).toBe('projection_rewrite');
    await here.pull(here.theirs(Dir, 'gone', 'DELETE', 9));
    expect(here.declared).toBeUndefined();
  });

  it('外键有两列、不指着 id：照样按值找到被删的那一行', async () => {
    const here = new Device([Shelf, Book]);
    here.has(Shelf, 's', { org: 'o', code: 'A' });
    here.own(Shelf, 's', 'DELETE', 9);
    await here.pull(here.theirs(Book, 'b', 'INSERT', 1, { org: 'o', shelf: 'A', title: '新书' }));
    expect(here.rows(Shelf)).toEqual([{ id: 's', org: 'o', code: 'A' }]);
    expect(here.pending(Shelf)).toEqual([]);
  });

  it('外键有一列是空的：没有指着谁，被删的不补', async () => {
    const here = new Device([Shelf, Book]);
    here.has(Shelf, 's', { org: 'o', code: 'A' });
    here.own(Shelf, 's', 'DELETE', 9);
    await here.pull(here.theirs(Book, 'b', 'INSERT', 1, { org: 'o', shelf: null, title: '新书' }));
    expect(here.rows(Shelf)).toEqual([]);
    expect(here.pending(Shelf)).toEqual([['DELETE', 's', null]]);
  });

  it('外键不指着 id，父行别处删了又建了一个同样的：本机放进去的照旧在里面，不用留旧的那一行', async () => {
    const here = new Device([Shelf, Book]);
    here.has(Shelf, 's', { org: 'o', code: 'A' });
    here.own(Book, 'b', 'INSERT', 1, { org: 'o', shelf: 'A', title: '新书' });
    await here.pull(
      here.theirs(Shelf, 's', 'DELETE', 2),
      here.theirs(Shelf, 's2', 'INSERT', 3, { org: 'o', code: 'A' })
    );
    expect(here.rows(Shelf)).toEqual([{ id: 's2', org: 'o', code: 'A' }]);
    expect(here.rows(Book)).toMatchObject([{ id: 'b', org: 'o', shelf: 'A', title: '新书' }]);
    expect(here.pending(Shelf)).toEqual([]);
    expect(here.pending(Book)).toEqual([['INSERT', 'b', { org: 'o', shelf: 'A', title: '新书' }]]);
  });

  it('外键不指着 id，里面的先挪走、父行换成一个同样的、再挪回来：一起拉到，照旧在里面', async () => {
    const here = new Device([Shelf, Book]);
    const book = { org: 'o', shelf: 'A', title: '旧书' };
    here.has(Shelf, 's', { org: 'o', code: 'A' });
    here.has(Book, 'b', book);
    // 挪走又挪回来，合起来一个字段都没有变
    await here.pull(
      { ...here.theirs(Book, 'b', 'UPDATE', 1, { shelf: null }), inversePatch: { shelf: 'A' } },
      here.theirs(Shelf, 's', 'DELETE', 2),
      here.theirs(Shelf, 's2', 'INSERT', 3, { org: 'o', code: 'A' }),
      { ...here.theirs(Book, 'b', 'UPDATE', 4, { shelf: 'A' }), inversePatch: { shelf: null } }
    );
    expect(here.rows(Shelf)).toEqual([{ id: 's2', org: 'o', code: 'A' }]);
    expect(here.rows(Book)).toMatchObject([{ id: 'b', ...book }]);
  });

  it('外键不指着 id，父行在这里换成了一个同样的，别人往旧的里面放了东西：一层层都跟着不要，不来回补', async () => {
    const here = new Device([Shelf, Book, Page]);
    here.has(Shelf, 's', { org: 'o', code: 'A' });
    here.own(Shelf, 's', 'DELETE', 1);
    here.own(Shelf, 's2', 'INSERT', 2, { org: 'o', code: 'A' });
    await here.pull(
      here.theirs(Book, 'b', 'INSERT', 3, { org: 'o', shelf: 'A', title: '新书' }),
      here.theirs(Page, 'p', 'INSERT', 4, { bookId: 'b', body: '第一页' })
    );
    expect(here.rows(Shelf)).toEqual([{ id: 's2', org: 'o', code: 'A' }]);
    expect([...here.rows(Book), ...here.rows(Page)]).toEqual([]);
    expect([...here.pending(Book), ...here.pending(Page)]).toEqual([
      ['DELETE', 'b', null],
      ['DELETE', 'p', null]
    ]);
  });

  it('外键不指着 id，父行在这里换成了一个同样的，删掉的一行别人后来改过：回来，不在新的那一行里面', async () => {
    const here = new Device([Dir, Label]);
    here.has(Dir, 'old', { name: '红', note: null });
    here.has(Label, 'l', { body: '旧的', dirName: '红' });
    here.own(Label, 'l', 'DELETE', 1);
    here.own(Dir, 'old', 'DELETE', 2);
    here.own(Dir, 'new', 'INSERT', 3, { name: '红', note: null });
    await here.pull(here.theirs(Label, 'l', 'UPDATE', 4, { body: '后改的' }));
    // 旧的文件夹一推上去就删掉了，远端把里面的都置空，日志里没有这一笔
    expect(here.rows(Label)).toEqual([{ id: 'l', body: '后改的', dirName: null }]);
    expect(here.pending(Label)).toEqual([]);
  });

  it('外键有两列，别人删、本机放：文件夹那一行留着', async () => {
    const here = new Device([Shelf, Book]);
    here.has(Shelf, 's', { org: 'o', code: 'A' });
    here.has(Shelf, 'other', { org: 'x', code: 'A' });
    here.own(Book, 'b', 'INSERT', 1, { org: 'o', shelf: 'A', title: '新书' });
    await here.pull(here.theirs(Shelf, 's', 'DELETE', 8), here.theirs(Shelf, 'other', 'DELETE', 9));
    expect(here.rows(Shelf)).toEqual([{ id: 's', org: 'o', code: 'A' }]);
    expect(here.pending(Shelf)).toMatchObject([['INSERT', 's', { org: 'o', code: 'A' }]]);
  });
});

describe('重新建到远端的行归推的人', () => {
  const dir = { name: '夹', note: null, createdBy: '原来的', updatedBy: '原来的' };
  const file = { title: '原题', note: '原注', dirId: null, createdBy: '原来的', updatedBy: '原来的' };
  const setup = () => {
    const here = new Device([Dir, File]);
    here.userId = '我';
    return here;
  };

  it('里面有新东西留下的文件夹：新建的那一条和本地这一行都写上推的人', async () => {
    const here = setup();
    here.has(Dir, 'd', dir);
    here.own(File, 'f', 'INSERT', 3, { title: '新', dirId: 'd' });
    expect(await here.pull(here.theirs(Dir, 'd', 'DELETE', 2))).toMatchObject({ failures: [] });
    expect(here.rows(Dir)).toMatchObject([{ id: 'd', name: '夹', createdBy: '我', updatedBy: '我' }]);
    expect(here.rows(File)).toMatchObject([{ id: 'f', dirId: 'd' }]);
    expect(here.pending(Dir)).toMatchObject([['INSERT', 'd', { name: '夹', createdBy: '我', updatedBy: '我' }]]);
  });

  it('留下的文件夹，别人删之前还改过：改过的一起带上', async () => {
    const here = setup();
    here.has(Dir, 'd', dir);
    here.own(File, 'f', 'INSERT', 3, { title: '新', dirId: 'd' });
    await here.pull(here.theirs(Dir, 'd', 'UPDATE', 1, { name: '新名' }), here.theirs(Dir, 'd', 'DELETE', 2));
    expect(here.rows(Dir)).toMatchObject([{ id: 'd', name: '新名', createdBy: '我' }]);
    expect(here.pending(Dir)).toMatchObject([['INSERT', 'd', { name: '新名', createdBy: '我' }]]);
  });

  it('别人删了、本机后来改过的一行也一样，改动照抄在后面', async () => {
    const here = setup();
    here.has(File, 'f', file);
    here.own(File, 'f', 'UPDATE', 3, { title: '后改的' });
    await here.pull(here.theirs(File, 'f', 'DELETE', 2));
    expect(here.rows(File)).toMatchObject([{ id: 'f', title: '后改的', note: '原注', createdBy: '我' }]);
    expect(here.pending(File)).toMatchObject([
      ['INSERT', 'f', { title: '原题', createdBy: '我', updatedBy: '我' }],
      ['UPDATE', 'f', { title: '后改的' }]
    ]);
  });

  it('本来就是自己建的：本地没有什么要写', async () => {
    const here = setup();
    here.has(Dir, 'd', { ...dir, createdBy: '我' });
    here.own(File, 'f', 'INSERT', 3, { title: '新', dirId: 'd' });
    expect(await here.pull(here.theirs(Dir, 'd', 'DELETE', 2))).toMatchObject({ failures: [], applied: 0 });
    expect(here.pending(Dir)).toMatchObject([['INSERT', 'd', { createdBy: '我', updatedBy: '我' }]]);
  });

  it('别处重新建的，本地还有这一行、也有没推的改动：作者照别处的，本机的改动留着', async () => {
    const here = setup();
    here.has(File, 'f', file);
    here.own(File, 'f', 'UPDATE', 5, { title: '我的题' });
    await here.pull(
      here.theirs(File, 'f', 'DELETE', 2),
      here.recreated(File, 'f', { ...file, createdBy: '别人', updatedBy: '别人' }),
      here.theirs(File, 'f', 'UPDATE', 4, { note: '别人的注' })
    );
    expect(here.rows(File)).toMatchObject([{ id: 'f', title: '我的题', note: '别人的注', createdBy: '别人' }]);
    expect(here.pending(File)).toEqual([['UPDATE', 'f', { title: '我的题' }]]);
  });
});

describe('重新建到远端的一行，日志里的时间挪后了', () => {
  const dir = { name: '夹', note: '旧注' };
  /** 别处的人删了文件夹，推这几条的人往里面放过东西、也改过它：重新建的那一条补记，改动照抄在后面 */
  const pulledBy = (here: Device): RemoteChange[] => [
    here.theirs(Dir, 'd', 'DELETE', 1),
    ...[here.recreated(Dir, 'd', dir), here.theirs(Dir, 'd', 'UPDATE', 3, { name: '别人的', note: '别人的' })].map(
      change => ({ ...change, createdAt: postponed(change.createdAt) })
    )
  ];

  it('挪回真正的时间再比：一个字段一个字段地定，后改的赢', async () => {
    const here = new Device([Dir]);
    here.has(Dir, 'd', dir);
    here.own(Dir, 'd', 'UPDATE', 2, { note: '我的' });
    here.own(Dir, 'd', 'UPDATE', 5, { name: '我的' });
    await here.pull(...pulledBy(here));
    expect(here.rows(Dir)).toEqual([{ id: 'd', name: '我的', note: '别人的' }]);
    expect(here.pending(Dir)).toEqual([['UPDATE', 'd', { name: '我的' }]]);
  });

  it('本机删得更晚：照旧删着，照推', async () => {
    const here = new Device([Dir]);
    here.has(Dir, 'd', dir);
    here.own(Dir, 'd', 'DELETE', 5);
    await here.pull(...pulledBy(here));
    expect(here.rows(Dir)).toEqual([]);
    expect(here.pending(Dir)).toEqual([['DELETE', 'd', null]]);
  });

  it('应用自己的裁决器看到的也是真正的时间', async () => {
    const resolve = vi.fn<ConflictResolver['resolve']>(async () => ({ type: 'KEEP_LOCAL' }));
    const here = new Device([Dir], { resolve });
    here.has(Dir, 'd', dir);
    here.own(Dir, 'd', 'UPDATE', 5, { name: '我的' });
    await here.pull(...pulledBy(here));
    expect(resolve.mock.calls.map(([{ remote }]) => remote.createdAt)).toEqual([at(3)]);
  });
});

// 远端删文件夹时顺手把里面的移出来，日志里没有这一笔；重新建它的那台设备不一定有权限把别人的放回去
describe('文件夹删掉、又重新建回来，在同一次里拉到', () => {
  const setup = (): Device => {
    const device = new Device([Dir, Memo]);
    device.has(Dir, 'd1', { name: '旧' });
    device.has(Memo, 'm1', { body: '', dirId: 'd1' });
    return device;
  };
  const back = (device: Device): RemoteChange[] => [
    device.theirs(Dir, 'd1', 'DELETE', 5),
    device.recreated(Dir, 'd1', { name: '旧' }),
    device.theirs(Memo, 'm2', 'INSERT', 6, { body: '新', dirId: 'd1' })
  ];
  const places = (device: Device): unknown[] => device.rows(Memo).map(({ id, dirId }) => [id, dirId]);

  it('原来在里面、没有再放回去的：远端已经移出来了，本机跟着移，不再推', async () => {
    const device = setup();

    await device.pull(...back(device));

    expect(places(device)).toEqual([
      ['m1', null],
      ['m2', 'd1']
    ]);
    expect(device.pending(Memo)).toEqual([]);
  });

  it('又放回去了的：留在里面', async () => {
    const device = setup();

    await device.pull(...back(device), device.theirs(Memo, 'm1', 'UPDATE', 0, { dirId: 'd1' }));

    expect(places(device)).toEqual([
      ['m1', 'd1'],
      ['m2', 'd1']
    ]);
  });

  it('文件夹里的文件夹也一样', async () => {
    const device = new Device([Shed]);
    device.has(Shed, 's1', { name: '外', shedId: null });
    device.has(Shed, 's2', { name: '里', shedId: 's1' });

    await device.pull(
      device.theirs(Shed, 's1', 'DELETE', 5),
      device.recreated(Shed, 's1', { name: '外', shedId: null }),
      device.theirs(Shed, 's3', 'INSERT', 6, { name: '新', shedId: 's1' })
    );

    expect(device.rows(Shed).map(({ id, shedId }) => [id, shedId])).toEqual([
      ['s1', null],
      ['s2', null],
      ['s3', 's1']
    ]);
  });

  it('本机自己放进去的留在里面，推没推都一样', async () => {
    for (const isPushed of [false, true]) {
      const device = setup();
      device.has(Memo, 'm0', { body: '', dirId: null });
      const changes = back(device);
      device.own(Memo, 'm0', 'UPDATE', 7, { dirId: 'd1' });
      if (isPushed) device.pushed();

      await device.pull(...changes);

      expect(places(device)).toEqual([
        ['m1', null],
        ['m0', 'd1'],
        ['m2', 'd1']
      ]);
    }
  });

  it('本机自己删的、推了上去，删之前别人新放进去的一起拉到：不在里面', async () => {
    const device = new Device([Dir, Memo]);
    device.has(Dir, 'd1', { name: '旧' });
    const before = device.theirs(Memo, 'm1', 'INSERT', 1, { body: '', dirId: 'd1' });
    device.own(Dir, 'd1', 'DELETE', 2);
    device.pushed();

    await device.pull(
      before,
      device.recreated(Dir, 'd1', { name: '旧' }),
      device.theirs(Memo, 'm2', 'INSERT', 6, { body: '新', dirId: 'd1' })
    );

    expect(places(device)).toEqual([
      ['m1', null],
      ['m2', 'd1']
    ]);
  });

  it('里面的那张表早就拉到了后面：谁又放回去过已经写在本地，不动', async () => {
    const device = setup();
    device.pulledThrough.set(Memo, 2);

    await device.pull(...back(device));

    expect(places(device)).toEqual([
      ['m1', 'd1'],
      ['m2', 'd1']
    ]);
  });

  it.each([
    ['还没拉到那里：先移出来，等放回去的那一条', 0, null],
    ['早就拉到了后面：不动', 2, 'd1']
  ])('只拉文件夹那张表，里面那张表%s', async (_what, position, expected) => {
    const device = setup();
    device.pulledThrough.set(Memo, position);

    await device.pullOnly(Dir, ...back(device));

    expect(places(device)).toEqual([['m1', expected]]);
  });
});

describe('别人删了文件夹，里面有只留在本机的东西', () => {
  const setup = (Child: EntityType, minute: number) => {
    const here = new Device([Dir, File, Note, Mark, Pin, Nail, Clip]);
    here.has(Dir, 'd', { name: '夹', note: null });
    here.own(Child, 'n', 'INSERT', minute, { body: '只给自己看', dirId: 'd' });
    return here;
  };

  it.each([
    ['先写的', 1],
    ['后写的', 3]
  ])('%s便签跟着删：它从来不推，不算放进去的新东西，留不住文件夹', async (_what, minute) => {
    const here = setup(Note, minute);
    here.own(Clip, 'c', 'INSERT', minute, { body: '贴在上面', noteId: 'n' });
    expect(await here.pull(here.theirs(Dir, 'd', 'DELETE', 2))).toMatchObject({ failures: [] });
    expect([here.rows(Dir), here.rows(Note), here.rows(Clip)]).toEqual([[], [], []]);
    expect(here.pending(Dir)).toEqual([]);
    // 换分支再换回来，不会又去建它：文件夹已经没有了
    expect(here.undone()).toMatchObject([{ entityId: 'n' }, { entityId: 'c' }]);
  });

  it.each([
    ['外键本来就会置空的', Mark],
    ['文件夹里有它就不许删的', Pin]
  ])('%s：文件夹照删，它留着，不在谁里面', async (_what, Child) => {
    const here = setup(Child, 1);
    expect(await here.pull(here.theirs(Dir, 'd', 'DELETE', 2))).toMatchObject({ failures: [] });
    expect(here.rows(Dir)).toEqual([]);
    expect(here.pending(Dir)).toEqual([]);
    expect(here.rows(Child)).toEqual([{ id: 'n', body: '只给自己看', dirId: null }]);
    expect(here.pending(Child)).toEqual([['INSERT', 'n', { body: '只给自己看', dirId: null }]]);
  });

  it('不记变更日志的也一样：文件夹里有它就不许删的，外键改成空的，拉取不会停在这里', async () => {
    const here = setup(Note, 1);
    here.has(Pin, 'p', { body: '没有日志', dirId: 'd' });
    expect(await here.pull(here.theirs(Dir, 'd', 'DELETE', 2))).toMatchObject({ failures: [] });
    expect(here.rows(Dir)).toEqual([]);
    expect(here.rows(Pin)).toEqual([{ id: 'p', body: '没有日志', dirId: null }]);
    expect(here.pending(Pin)).toEqual([]);
  });

  it.each([
    ['记变更日志', true],
    ['不记变更日志', false]
  ])('一定要在文件夹里、又不许这样删的，%s：没有别处可去，也不替用户扔掉，文件夹留着', async (_what, isLogged) => {
    const here = setup(Mark, 1);
    if (isLogged) here.own(Nail, 'l', 'INSERT', 1, { body: '钉着', dirId: 'd' });
    else here.has(Nail, 'l', { body: '钉着', dirId: 'd' });
    expect(await here.pull(here.theirs(Dir, 'd', 'DELETE', 2))).toMatchObject({ failures: [] });
    expect(here.rows(Dir)).toMatchObject([{ id: 'd', name: '夹' }]);
    expect(here.rows(Nail)).toEqual([{ id: 'l', body: '钉着', dirId: 'd' }]);
    expect(here.pending(Dir)).toMatchObject([['INSERT', 'd', { name: '夹' }]]);
  });

  it('里面还有要推的新文件：文件夹留着，便签也还在里面，一条都不替它补记', async () => {
    const here = setup(Note, 1);
    here.has(Mark, 'm', { body: '没有日志', dirId: 'd' });
    here.own(File, 'f', 'INSERT', 1, { title: '新', note: null, dirId: 'd' });
    await here.pull(here.theirs(Dir, 'd', 'DELETE', 2));
    expect(here.rows(Dir)).toMatchObject([{ id: 'd' }]);
    expect(here.rows(Note)).toMatchObject([{ id: 'n', dirId: 'd' }]);
    expect(here.pending(Dir)).toMatchObject([['INSERT', 'd', { name: '夹' }]]);
    expect(here.pending(Mark)).toEqual([]);
  });
});

describe('攒了很多没推的删除', () => {
  const COUNT = 300;
  const setup = (entities: EntityType[]) => {
    const here = new Device(entities);
    for (let index = 0; index < COUNT; index++) {
      here.has(Dir, `d${index}`, { name: `夹${index}`, note: null });
      here.own(Dir, `d${index}`, 'DELETE', 1);
    }
    return here;
  };

  it('拉下来的指着其中一个：补回来，只读这几行的，不是每一页都把攒着的全读一遍', async () => {
    const here = setup([Dir, File]);
    const files = [7, 8, 9].map(index =>
      here.theirs(File, `f${index}`, 'INSERT', 2, { title: '新', dirId: `d${index}` })
    );
    expect(await here.pullPages(1, ...files)).toMatchObject({ failures: [] });
    expect(here.rows(Dir)).toMatchObject([{ id: 'd7' }, { id: 'd8' }, { id: 'd9' }]);
    expect(here.pending(Dir)).toHaveLength(COUNT - files.length);
    expect(here.read).toBeLessThan(60);
  });

  it('外键指着的不是编号：照样按值找到那一个', async () => {
    const here = setup([Dir, Label]);
    await here.pull(here.theirs(Label, 'l', 'INSERT', 2, { body: '标', dirName: '夹7' }));
    expect(here.rows(Dir)).toMatchObject([{ id: 'd7', name: '夹7' }]);
    expect(here.pending(Dir)).toHaveLength(COUNT - 1);
  });
});

describe('别人整行重新交来，值没有变', () => {
  const pulls = [
    ['批量拉取', (here: Device, change: RemoteChange) => here.pull(change)],
    ['只拉这张表', (here: Device, change: RemoteChange) => here.pullOnly(File, change)]
  ] as const;

  it.each(pulls)('%s：本机没推的留着，业务表一个字段都不写', async (_name, pull) => {
    const here = new Device([File]);
    here.has(File, 'f', { title: '原题', note: '原注' });
    here.own(File, 'f', 'UPDATE', 9, { title: '我的题' });
    const { applied } = await pull(here, here.theirs(File, 'f', 'INSERT', 1, { title: '原题', note: '原注' }));
    expect(applied).toBe(0);
    expect(here.rows(File)).toEqual([{ id: 'f', title: '我的题', note: '原注' }]);
    expect(here.pending(File)).toEqual([['UPDATE', 'f', { title: '我的题' }]]);
  });

  it.each(pulls)('%s：有一个字段不一样，照写', async (_name, pull) => {
    const here = new Device([File]);
    here.has(File, 'f', { title: '原题', note: '原注' });
    here.own(File, 'f', 'UPDATE', 9, { title: '我的题' });
    const { applied } = await pull(here, here.theirs(File, 'f', 'INSERT', 1, { title: '原题', note: '新注' }));
    expect(applied).toBe(1);
    expect(here.rows(File)).toEqual([{ id: 'f', title: '我的题', note: '新注' }]);
  });
});

describe('一页截在了重新建的一行和它的父行中间', () => {
  /** 别处把外面的 p 删了，里面的 c 跟着没了，又都重新建过；日志里 c 在 p 前面 */
  const recreatedInsideOut = (here: Device): RemoteChange[] => [
    here.theirs(Tree, 'p', 'DELETE', 5),
    here.theirs(Tree, 'c', 'DELETE', 5),
    here.recreated(Tree, 'c', { name: '里', parentId: 'p' }),
    here.recreated(Tree, 'p', { name: '外', parentId: null })
  ];

  it.each([
    ['先', 3],
    ['后', 9]
  ])('里面那一行本机比删除%s改过：连后面的一起写，不跟着外面的那一行一起没了', async (_when, minute) => {
    const here = new Device([Tree]);
    here.has(Tree, 'p', { name: '外', parentId: null });
    here.has(Tree, 'c', { name: '里', parentId: 'p' });
    here.own(Tree, 'c', 'UPDATE', minute, { name: '改' });
    await here.pullPages(3, ...recreatedInsideOut(here));
    expect(here.rows(Tree).map(({ id, parentId }) => [id, parentId])).toEqual(
      expect.arrayContaining([
        ['p', null],
        ['c', 'p']
      ])
    );
  });

  it('后面没有了：照这一页的写', async () => {
    const here = new Device([Tree]);
    here.has(Tree, 'p', { name: '外', parentId: null });
    here.has(Tree, 'c', { name: '里', parentId: null });
    await here.pullPages(
      3,
      here.theirs(Tree, 'c', 'UPDATE', 1, { parentId: 'p' }),
      here.theirs(Tree, 'p', 'DELETE', 5)
    );
    expect(here.rows(Tree)).toEqual([]);
  });
});

describe('因为里面有新东西留下的文件夹，别人删之前还改过它', () => {
  const file = { title: '新', note: null, dirId: 'd' };
  const device = () => {
    const here = new Device([Dir, File, Memo, Label]);
    here.has(Dir, 'd', { name: '旧名', note: '原注' });
    here.own(File, 'f', 'INSERT', 9, file);
    return here;
  };
  const renamed = (here: Device, name: string, minute = 1) => here.theirs(Dir, 'd', 'UPDATE', minute, { name });
  const removed = (here: Device) => here.theirs(Dir, 'd', 'DELETE', 8);

  it('改了名再删，一次拉到：文件夹留下，是新的名字，重新建到远端的也是', async () => {
    const here = device();
    await here.pull(renamed(here, '新名'), removed(here));
    expect(here.rows(Dir)).toEqual([{ id: 'd', name: '新名', note: '原注' }]);
    expect(here.pending(Dir)).toMatchObject([['INSERT', 'd', { name: '新名', note: '原注' }]]);
    expect(here.rows(File)).toMatchObject([{ id: 'f', dirId: 'd' }]);
  });

  it('旧的名字给了别处新建的：新的名字有地方放，照样留下', async () => {
    const here = device();
    await here.pull(
      renamed(here, '新名'),
      here.theirs(Dir, 'e', 'INSERT', 2, { name: '旧名', note: null }),
      removed(here)
    );
    expect(here.rows(Dir)).toMatchObject([
      { id: 'd', name: '新名' },
      { id: 'e', name: '旧名' }
    ]);
    expect(here.pending(File)).toEqual([['INSERT', 'f', file]]);
  });

  it('新的名字给了别处新建的：写不下去，留着原来的名字，别的改动照样带上', async () => {
    const here = device();
    await here.pull(
      here.theirs(Dir, 'd', 'UPDATE', 1, { name: '新名', note: '别人的注' }),
      removed(here),
      here.theirs(Dir, 'e', 'INSERT', 9, { name: '新名', note: null })
    );
    expect(here.rows(Dir)).toMatchObject([
      { id: 'd', name: '旧名', note: '别人的注' },
      { id: 'e', name: '新名' }
    ]);
    expect(here.pending(Dir)).toMatchObject([['INSERT', 'd', { name: '旧名', note: '别人的注' }]]);
  });

  it('两个文件夹先后改成同一个名字，都删了，里面都有新东西：只有一个用上那个名字', async () => {
    const here = device();
    here.has(Dir, 'e', { name: '另一个', note: null });
    here.own(File, 'g', 'INSERT', 9, { ...file, dirId: 'e' });
    await here.pull(
      renamed(here, '新名'),
      removed(here),
      here.theirs(Dir, 'e', 'UPDATE', 8, { name: '新名' }),
      here.theirs(Dir, 'e', 'DELETE', 8)
    );
    expect(here.rows(Dir)).toMatchObject([
      { id: 'd', name: '新名' },
      { id: 'e', name: '另一个' }
    ]);
  });

  it('本机也改过同一个字段、整行输给了删除：一个字段一个字段地定，后改的赢', async () => {
    const here = device();
    here.own(Dir, 'd', 'UPDATE', 2, { name: '我的名' });
    here.own(Dir, 'd', 'UPDATE', 3, { note: '我的注' });
    await here.pull(
      renamed(here, '别人先改的名'),
      here.theirs(Dir, 'd', 'UPDATE', 7, { note: '别人后改的注' }),
      removed(here)
    );
    expect(here.rows(Dir)).toEqual([{ id: 'd', name: '我的名', note: '别人后改的注' }]);
    expect(here.pending(Dir)).toMatchObject([['INSERT', 'd', { name: '我的名', note: '别人后改的注' }]]);
  });

  it('别人改名之后本机又改过、推了上去：是本机后改的那个', async () => {
    const here = device();
    Object.assign(here.rows(Dir)[0], { name: '我后改的' });
    await here.pull(renamed(here, '别人的'), { ...renamed(here, '我后改的', 2), clientId: 'me' }, removed(here));
    expect(here.rows(Dir)).toEqual([{ id: 'd', name: '我后改的', note: '原注' }]);
  });

  it('里面的东西靠名字指着它：名字不换，换了就没有谁指着它了', async () => {
    const here = new Device([Dir, Label]);
    here.has(Dir, 'd', { name: '旧名', note: null });
    here.own(Label, 'l', 'INSERT', 9, { body: '新的', dirName: '旧名' });
    await here.pull(here.theirs(Dir, 'd', 'UPDATE', 1, { name: '新名', note: '别人的注' }), removed(here));
    expect(here.rows(Dir)).toEqual([{ id: 'd', name: '旧名', note: '别人的注' }]);
    expect(here.rows(Label)).toEqual([{ id: 'l', body: '新的', dirName: '旧名' }]);
  });
});

describe('合起来会撞上唯一约束', () => {
  const red = { name: '红', note: null };
  const device = () => {
    const here = new Device([Dir, File]);
    here.has(Dir, 'old', red);
    return here;
  };

  it('本机删了又建了同名的，旧的那行别处后来改过：删除照旧，新的不受影响', async () => {
    const here = device();
    here.own(Dir, 'old', 'DELETE', 1);
    here.own(Dir, 'new', 'INSERT', 2, red);
    await here.pull(here.theirs(Dir, 'old', 'UPDATE', 3, { note: '后改的' }));
    expect(here.rows(Dir)).toEqual([{ id: 'new', ...red }]);
    expect(here.pending(Dir)).toMatchObject([
      ['DELETE', 'old', null],
      ['INSERT', 'new', red]
    ]);
  });

  it('改名改成了别人新建的那个：整行照远端', async () => {
    const here = new Device([Dir, File]);
    here.has(Dir, 'd', { name: '蓝', note: null });
    here.own(Dir, 'd', 'UPDATE', 1, { name: '红' });
    await here.pull(here.theirs(Dir, 'new', 'INSERT', 2, red), here.theirs(Dir, 'd', 'UPDATE', 3, { note: '后改的' }));
    expect(here.rows(Dir)).toEqual([
      { id: 'd', name: '蓝', note: '后改的' },
      { id: 'new', ...red }
    ]);
    expect(here.pending(Dir)).toEqual([]);
  });

  it('占着名字的那一行这一批正好要删：不算撞，照常合', async () => {
    const here = device();
    here.has(Dir, 'd', { name: '蓝', note: null });
    here.own(Dir, 'old', 'UPDATE', 1, { name: '绿' });
    here.own(Dir, 'd', 'UPDATE', 2, { name: '红' });
    await here.pull(here.theirs(Dir, 'old', 'DELETE', 3), here.theirs(Dir, 'd', 'UPDATE', 4, { note: '后改的' }));
    expect(here.rows(Dir)).toEqual([{ id: 'd', name: '红', note: '后改的' }]);
    expect(here.pending(Dir)).toEqual([['UPDATE', 'd', { name: '红' }]]);
  });

  it('文件夹回不来：名字被本机新建的占着，别人放进去的跟着不要，也推删除', async () => {
    const here = device();
    here.own(Dir, 'old', 'DELETE', 1);
    here.own(Dir, 'new', 'INSERT', 2, red);
    await here.pull(here.theirs(File, 'f', 'INSERT', 3, { title: '新', note: null, dirId: 'old' }));
    expect(here.rows(Dir)).toEqual([{ id: 'new', ...red }]);
    expect(here.pending(Dir)).toHaveLength(2);
    expect(here.rows(File)).toEqual([]);
    expect(here.pending(File)).toEqual([['DELETE', 'f', null]]);
  });

  it('别人写来的名字被本机没推的一行占着，整行比是本机后改：这一行原样不动，拉取不停', async () => {
    const here = new Device([Dir, File]);
    here.has(Dir, 'd', { name: '蓝', note: null });
    here.own(Dir, 'mine', 'INSERT', 1, red);
    here.own(Dir, 'd', 'UPDATE', 3, { note: '后改的' });
    await here.pull(here.theirs(Dir, 'd', 'UPDATE', 2, { name: '红' }));
    expect(here.rows(Dir)).toEqual([
      { id: 'd', name: '蓝', note: '后改的' },
      { id: 'mine', ...red }
    ]);
    expect(here.pending(Dir)).toHaveLength(2);
  });

  it('旧的删掉之后名字给了新建的，别人又把旧的重新建回来：照旧删着，再推一次删除', async () => {
    const here = new Device([Dir, File]);
    here.own(Dir, 'new', 'INSERT', 2, red);
    const theirs = [here.recreated(Dir, 'old', red), here.theirs(Dir, 'old', 'UPDATE', 3, { note: '后改的' })];
    expect(await here.pull(...theirs)).toMatchObject({ conflictsResolved: 1, failures: [] });
    expect(here.rows(Dir)).toEqual([{ id: 'new', ...red }]);
    expect(here.pending(Dir)).toMatchObject([
      ['INSERT', 'new', red],
      ['DELETE', 'old', null]
    ]);
    expect(here.declared).toBe('projection_rewrite');
  });

  it('照旧删着的那一行里别人放了东西：跟着不要，也推删除，里面的一层层都一样', async () => {
    const here = new Device([Dir, File, Memo]);
    here.own(Dir, 'new', 'INSERT', 2, red);
    await here.pull(
      here.recreated(Dir, 'old', red),
      here.theirs(File, 'f', 'INSERT', 3, { title: '新', note: null, dirId: 'old' }),
      here.theirs(Memo, 'm', 'INSERT', 3, { body: '备忘', dirId: 'old' })
    );
    expect(here.rows(File)).toEqual([]);
    expect(here.pending(File)).toEqual([['DELETE', 'f', null]]);
    expect(here.rows(Memo)).toEqual([{ id: 'm', body: '备忘', dirId: null }]);
    expect(here.pending(Memo)).toEqual([]);
  });

  it('重新建回来的名字没有别的行占着：照常收下', async () => {
    const here = new Device([Dir, File]);
    here.own(Dir, 'new', 'INSERT', 2, { name: '蓝', note: null });
    await here.pull(here.recreated(Dir, 'old', red));
    expect(here.rows(Dir)).toHaveLength(2);
    expect(here.pending(Dir)).toHaveLength(1);
  });

  it('两台设备各建了一个同名的：没有谁删过，不替谁让，照旧由约束去判', async () => {
    const here = new Device([Dir, File]);
    here.own(Dir, 'mine', 'INSERT', 2, red);
    await here.pull(here.theirs(Dir, 'theirs', 'INSERT', 1, red));
    expect(here.rows(Dir)).toHaveLength(2);
    expect(here.pending(Dir)).toMatchObject([['INSERT', 'mine', red]]);
  });

  it('文件夹别处删了、名字又给了新建的：留不住，本机放进去的跟着作废，能置空的置空再推', async () => {
    const here = new Device([Dir, File, Memo]);
    here.has(Dir, 'old', red);
    here.own(File, 'f', 'INSERT', 3, { title: '新', note: null, dirId: 'old' });
    here.own(Memo, 'm', 'INSERT', 4, { body: '备忘', dirId: 'old' });
    here.own(Memo, 'm', 'UPDATE', 5, { body: '改过' });
    await here.pull(here.theirs(Dir, 'old', 'DELETE', 1), here.theirs(Dir, 'new', 'INSERT', 2, red));
    expect(here.rows(Dir)).toEqual([{ id: 'new', ...red }]);
    expect(here.rows(File)).toEqual([]);
    expect(here.removed).toContainEqual({ title: '新', note: null, dirId: 'old' });
    expect(here.pending(File)).toEqual([]);
    expect(here.pending(Memo)).toEqual([
      ['INSERT', 'm', { body: '备忘', dirId: null }],
      ['UPDATE', 'm', { body: '改过' }]
    ]);
  });

  it('文件夹留不住，外键又不许这样删：能空的置空再推，不能空的跟着作废，不会每次拉取都停在这里', async () => {
    const here = new Device([Dir, Card, Slip]);
    here.has(Dir, 'd', { name: '红', note: null });
    here.own(Card, 'c', 'INSERT', 1, { body: '新卡片', dirId: 'd' });
    here.own(Slip, 's', 'INSERT', 1, { body: '新便条', dirId: 'd' });
    await here.pull(here.theirs(Dir, 'd', 'DELETE', 2), here.theirs(Dir, 'e', 'INSERT', 3, { name: '红', note: null }));
    expect(here.rows(Dir)).toEqual([{ id: 'e', name: '红', note: null }]);
    expect(here.rows(Card)).toEqual([{ id: 'c', body: '新卡片', dirId: null }]);
    expect(here.pending(Card)).toEqual([['INSERT', 'c', { body: '新卡片', dirId: null }]]);
    expect([here.rows(Slip), here.pending(Slip)]).toEqual([[], []]);
  });

  it('文件夹留不住，里面不是本机放的：外键不许这样删就不动它，照旧由外键去判', async () => {
    const here = new Device([Dir, Card, Slip]);
    here.has(Dir, 'd', { name: '红', note: null });
    here.has(Slip, 'theirs', { body: '本来就有的', dirId: 'd' });
    here.own(Slip, 's', 'INSERT', 1, { body: '新便条', dirId: 'd' });
    await here.pull(here.theirs(Dir, 'd', 'DELETE', 2), here.theirs(Dir, 'e', 'INSERT', 3, { name: '红', note: null }));
    expect(here.rows(Slip)).toEqual([{ id: 'theirs', body: '本来就有的', dirId: 'd' }]);
  });

  it('留下的文件夹还没推，名字又给了别处新建的：这时才留不住，放进去的一样处理', async () => {
    const here = new Device([Dir, File, Memo]);
    here.has(Dir, 'd', { name: '红', note: null });
    here.own(File, 'f', 'INSERT', 1, { title: '放进去的', note: null, dirId: 'd' });
    here.own(Memo, 'm', 'INSERT', 1, { body: '记在里面的', dirId: 'd' });
    await here.pull(here.theirs(Dir, 'd', 'DELETE', 2));
    expect(here.pending(Dir)).toMatchObject([['INSERT', 'd', { name: '红', note: null }]]);

    await here.pull(here.theirs(Dir, 'e', 'INSERT', 3, { name: '红', note: null }));
    expect(here.rows(Dir)).toEqual([{ id: 'e', name: '红', note: null }]);
    expect([here.rows(File), here.pending(Dir), here.pending(File)]).toEqual([[], [], []]);
    expect(here.rows(Memo)).toEqual([{ id: 'm', body: '记在里面的', dirId: null }]);
    expect(here.pending(Memo)).toEqual([['INSERT', 'm', { body: '记在里面的', dirId: null }]]);
  });

  it('重新建的还没推，名字又给了别人改名改成的：照着删掉，别人改名的那一行照写', async () => {
    const here = new Device([Dir, File]);
    here.has(Dir, 'd', { name: '红', note: null });
    here.has(Dir, 'e', { name: '蓝', note: null });
    here.own(Dir, 'd', 'UPDATE', 3, { note: '后改的' });
    await here.pull(here.theirs(Dir, 'd', 'DELETE', 2));
    here.own(Dir, 'e', 'UPDATE', 9, { note: '更晚改的' });
    expect(await here.pull(here.theirs(Dir, 'e', 'UPDATE', 4, { name: '红' }))).toMatchObject({ failures: [] });
    expect(here.rows(Dir)).toEqual([{ id: 'e', name: '红', note: '更晚改的' }]);
    expect(here.pending(Dir)).toEqual([['UPDATE', 'e', { note: '更晚改的' }]]);
  });

  it('重新建的还没推，拉下来的没有占它的名字：照旧等着推', async () => {
    const here = new Device([Dir, File]);
    here.has(Dir, 'd', { name: '红', note: null });
    here.own(Dir, 'd', 'UPDATE', 3, { note: '后改的' });
    await here.pull(here.theirs(Dir, 'd', 'DELETE', 2));
    const waiting = here.pending(Dir);
    const result = await here.pull(here.theirs(Dir, 'e', 'INSERT', 4, { name: '绿', note: null }));
    expect(result).toMatchObject({ applied: 1, conflictsResolved: 0 });
    expect(here.rows(Dir)).toMatchObject([{ id: 'd', name: '红', note: '后改的' }, { id: 'e' }]);
    expect(here.pending(Dir)).toEqual(waiting);
  });

  it('文件夹回不来，别人把本来就有的挪了进去：跟着不要，本机没推的改名也作罢', async () => {
    const here = device();
    here.has(Dir, 'other', { name: '蓝', note: null });
    here.has(File, 'f', { title: '原题', note: null, dirId: 'other' });
    here.own(Dir, 'old', 'DELETE', 1);
    here.own(Dir, 'new', 'INSERT', 2, red);
    here.own(File, 'f', 'UPDATE', 4, { title: '改名' });
    await here.pull(here.theirs(File, 'f', 'UPDATE', 3, { dirId: 'old' }));
    expect(here.rows(File)).toEqual([]);
    expect(here.pending(File)).toEqual([
      ['UPDATE', 'f', { title: '改名' }],
      ['DELETE', 'f', null]
    ]);
  });

  it('留不住的文件夹里，本机从别处挪进来的挪回原处，别的改动照推', async () => {
    const here = device();
    here.has(Dir, 'other', { name: '蓝', note: null });
    here.has(File, 'f', { title: '原题', note: null, dirId: 'other' });
    here.own(File, 'f', 'UPDATE', 3, { title: '改名', dirId: 'old' });
    await here.pull(here.theirs(Dir, 'old', 'DELETE', 1), here.theirs(Dir, 'new', 'INSERT', 2, red));
    expect(here.rows(File)).toEqual([{ id: 'f', title: '改名', note: null, dirId: 'other' }]);
    expect(here.pending(File)).toEqual([['UPDATE', 'f', { title: '改名' }]]);
  });

  it('挪进留不住的文件夹、原处又被本机删了：没有地方可回，跟着不要', async () => {
    const here = device();
    here.has(Dir, 'other', { name: '蓝', note: null });
    here.has(File, 'f', { title: '原题', note: null, dirId: 'other' });
    here.own(File, 'f', 'UPDATE', 3, { dirId: 'old' });
    here.own(Dir, 'other', 'DELETE', 4);
    await here.pull(here.theirs(Dir, 'old', 'DELETE', 1), here.theirs(Dir, 'new', 'INSERT', 2, red));
    expect(here.rows(File)).toEqual([]);
    expect(here.pending(File)).toEqual([]);
    expect(here.pending(Dir)).toEqual([['DELETE', 'other', null]]);
  });
});
