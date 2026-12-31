/**
 * @fileoverview 推送次序的用例共用的实体与设备：每台设备一个真实的 PGlite 库，远端是装了参考 SQL 的另一个 PGlite 库。
 *
 * @remarks
 * 七组实体，外键动作与唯一约束各不相同：
 *
 * - 文件夹自己套自己（`CASCADE`），下面挂文件（`CASCADE`）、任务（`RESTRICT`）、便签（`SET NULL`），
 *   还有卡片（`SET NULL`，同一个文件夹下不能重名，不在文件夹里的几张也不能）；
 * - 小组与成员互相引用：小组有组长（可空），成员属于小组（`CASCADE`）；
 * - 书架名字唯一，可以套书架，下面放书（都是 `CASCADE`）；
 * - 目录同一个上级下面不能重名，可以套目录（`CASCADE`）；
 * - 相册同一个上级下面不能重名，最外层的也不能，可以套相册（`SET NULL`）；
 * - 方案生效的不能重名、没生效的随意，下面有条目（`CASCADE`）。
 */
import {
  AiaoRx,
  AiaoRxChange,
  cloneEntityClasses,
  Entity,
  EntityBase,
  type EntityType,
  OnDeleteAction,
  PropertyType,
  RelationKind,
  type RuleGroup,
  type SyncFailure,
  type SyncRejection,
  SyncType
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { firstValueFrom, map } from 'rxjs';
import { expect } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { ReferenceServer, ReferenceSqlRemote, type ReferenceTable } from './reference-sql-remote-fixture.js';
import { SCRIPTED_REMOTE_ADAPTER } from './scripted-remote-fixture.js';

const title = { name: 'title', type: PropertyType.string } as const;

const childrenOf = (
  name: Uncapitalize<string>,
  mappedEntity: Capitalize<string>,
  mappedProperty: Uncapitalize<string>
) => ({ name, kind: RelationKind.ONE_TO_MANY, mappedEntity, mappedProperty }) as const;

const parentOf = (
  name: Uncapitalize<string>,
  mappedEntity: Capitalize<string>,
  mappedProperty: Uncapitalize<string>,
  onDelete: OnDeleteAction
) => ({ name, kind: RelationKind.MANY_TO_ONE, mappedEntity, mappedProperty, nullable: true, onDelete }) as const;

@Entity({
  name: 'Folder',
  properties: [title],
  relations: [
    parentOf('parent', 'Folder', 'children', OnDeleteAction.CASCADE),
    childrenOf('children', 'Folder', 'parent'),
    childrenOf('files', 'File', 'folder'),
    childrenOf('tasks', 'Task', 'folder'),
    childrenOf('notes', 'Note', 'folder'),
    childrenOf('cards', 'Card', 'folder')
  ]
})
class Folder extends EntityBase {}

@Entity({
  name: 'File',
  properties: [title],
  relations: [parentOf('folder', 'Folder', 'files', OnDeleteAction.CASCADE)]
})
class File extends EntityBase {}

@Entity({
  name: 'Task',
  properties: [title],
  relations: [parentOf('folder', 'Folder', 'tasks', OnDeleteAction.RESTRICT)]
})
class Task extends EntityBase {}

@Entity({
  name: 'Note',
  properties: [title],
  relations: [parentOf('folder', 'Folder', 'notes', OnDeleteAction.SET_NULL)]
})
class Note extends EntityBase {}

@Entity({
  name: 'Card',
  properties: [title],
  indexes: [{ name: 'card_title', properties: ['folderId', 'title'], unique: true, normalized: true }],
  relations: [parentOf('folder', 'Folder', 'cards', OnDeleteAction.SET_NULL)]
})
class Card extends EntityBase {}

@Entity({
  name: 'Team',
  properties: [title],
  relations: [parentOf('lead', 'Member', 'leads', OnDeleteAction.SET_NULL), childrenOf('members', 'Member', 'team')]
})
class Team extends EntityBase {}

@Entity({
  name: 'Member',
  properties: [title],
  relations: [parentOf('team', 'Team', 'members', OnDeleteAction.CASCADE), childrenOf('leads', 'Team', 'lead')]
})
class Member extends EntityBase {}

@Entity({
  name: 'Shelf',
  properties: [{ ...title, unique: true }],
  relations: [
    parentOf('parent', 'Shelf', 'children', OnDeleteAction.CASCADE),
    childrenOf('children', 'Shelf', 'parent'),
    childrenOf('books', 'Book', 'shelf')
  ]
})
class Shelf extends EntityBase {}

@Entity({
  name: 'Book',
  properties: [title],
  relations: [parentOf('shelf', 'Shelf', 'books', OnDeleteAction.CASCADE)]
})
class Book extends EntityBase {}

@Entity({
  name: 'Tree',
  properties: [title],
  indexes: [{ name: 'tree_title', properties: ['parentId', 'title'], unique: true }],
  relations: [parentOf('parent', 'Tree', 'children', OnDeleteAction.CASCADE), childrenOf('children', 'Tree', 'parent')]
})
class Tree extends EntityBase {}

@Entity({
  name: 'Album',
  properties: [title],
  indexes: [{ name: 'album_title', properties: ['parentId', 'title'], unique: true, normalized: true }],
  relations: [
    parentOf('parent', 'Album', 'children', OnDeleteAction.SET_NULL),
    childrenOf('children', 'Album', 'parent')
  ]
})
class Album extends EntityBase {}

@Entity({
  name: 'Plan',
  properties: [title, { name: 'active', type: PropertyType.boolean, nullable: true }],
  indexes: [
    {
      ...{ name: 'plan_active_title', properties: ['title'], unique: true },
      where: { combinator: 'and', rules: [{ field: 'active', operator: '=', value: true }] }
    }
  ],
  relations: [childrenOf('items', 'Item', 'plan')]
})
class Plan extends EntityBase {}

@Entity({
  name: 'Item',
  properties: [title],
  relations: [parentOf('plan', 'Plan', 'items', OnDeleteAction.CASCADE)]
})
class Item extends EntityBase {}

const reference = (column: string, table: string, action: string): string =>
  `"${column}" uuid REFERENCES public."${table}" ON DELETE ${action}`;

const TABLES: readonly ReferenceTable[] = [
  { entity: 'Folder', columns: `title text, ${reference('parentId', 'Folder', 'CASCADE')}` },
  { entity: 'File', columns: `title text, ${reference('folderId', 'Folder', 'CASCADE')}` },
  { entity: 'Task', columns: `title text, ${reference('folderId', 'Folder', 'RESTRICT')}` },
  { entity: 'Note', columns: `title text, ${reference('folderId', 'Folder', 'SET NULL')}` },
  {
    entity: 'Card',
    columns: `title text, ${reference('folderId', 'Folder', 'SET NULL')}, UNIQUE NULLS NOT DISTINCT ("folderId", title)`
  },
  { entity: 'Team', columns: 'title text, "leadId" uuid' },
  { entity: 'Member', columns: `title text, ${reference('teamId', 'Team', 'CASCADE')}` },
  { entity: 'Shelf', columns: `title text UNIQUE, ${reference('parentId', 'Shelf', 'CASCADE')}` },
  { entity: 'Book', columns: `title text, ${reference('shelfId', 'Shelf', 'CASCADE')}` },
  { entity: 'Tree', columns: `title text, ${reference('parentId', 'Tree', 'CASCADE')}, UNIQUE ("parentId", title)` },
  {
    entity: 'Album',
    columns: `title text, ${reference('parentId', 'Album', 'SET NULL')}, UNIQUE NULLS NOT DISTINCT ("parentId", title)`
  },
  { entity: 'Plan', columns: 'title text, active boolean' },
  { entity: 'Item', columns: `title text, ${reference('planId', 'Plan', 'CASCADE')}` }
];

const CONSTRAINTS = `
  ALTER TABLE public."Team" ADD FOREIGN KEY ("leadId") REFERENCES public."Member" ON DELETE SET NULL;
  CREATE UNIQUE INDEX plan_active_title ON public."Plan" (title) WHERE active = true;`;

/** 实体名 → 标题之外还要比的那一个字段：指向上级的外键；方案没有上级，比的是生效没有 */
const PARENT_FIELD = {
  ...{ Folder: 'parentId', File: 'folderId', Task: 'folderId', Note: 'folderId', Card: 'folderId' },
  ...{ Team: 'leadId', Member: 'teamId', Shelf: 'parentId', Book: 'shelfId' },
  ...{ Tree: 'parentId', Album: 'parentId', Plan: 'active', Item: 'planId' }
} as const;
export type EntityName = keyof typeof PARENT_FIELD;
export const ENTITY_NAMES = Object.keys(PARENT_FIELD) as EntityName[];
const ENTITIES = [Folder, File, Task, Note, Card, Team, Member, Shelf, Book, Tree, Album, Plan, Item];

/** 上级的 id；方案是生效没有 */
type Parent = string | boolean | null;

/** `实体 标题 < 上级的标题`；上级没有就只有前半截 */
type Outline = string[];
type Row = Record<string, unknown>;

/** 只比业务内容：每行的标题与上级的 id，按 id 排好 */
const summarize = (tables: ReadonlyMap<EntityName, readonly Row[]>): Outline =>
  [...tables]
    .flatMap(([entity, rows]) =>
      rows.map(
        row => `${entity} ${String(row['id'])} ${String(row['title'])} < ${String(row[PARENT_FIELD[entity]] ?? '-')}`
      )
    )
    .sort();

/** @param extra - 建完表之后再执行的语句，例如触发器 */
export const openPushOrderServer = (extra = ''): Promise<ReferenceServer> =>
  ReferenceServer.open(TABLES, CONSTRAINTS + extra);

export const serverRows = async (server: ReferenceServer): Promise<Outline> => {
  const tables = new Map<EntityName, readonly Row[]>();
  for (const entity of ENTITY_NAMES) tables.set(entity, await server.rows(entity));
  return summarize(tables);
};

/** 一次推送的结果 */
export interface PushOutcome {
  /** 没推成的仓库与原因 */
  readonly failures: string[];
  /** 被拒的行：`实体#行 id 原因` */
  readonly rejected: string[];
}

export interface DeviceOptions {
  /** 一批几条 */
  readonly batchSize?: number;
  /** 本地变更号从几开始：带子分支的场景里各台设备要错开 */
  readonly firstChangeId?: number;
  /** 库名；给了就存进 IndexedDB，关掉之后用同一个名字再打开，还是原来的库 */
  readonly dbName?: string;
  /** 每张表都只同步符合条件的行；不给就全部同步 */
  readonly filter?: RuleGroup<Record<string, unknown>>;
}

/** 一个本地事务里的一步；删除不看值 */
export type TogetherStep = readonly [
  kind: 'create' | 'update' | 'remove',
  entity: EntityName,
  id: string,
  values: { readonly title?: string; readonly parentId?: Parent }
];

/** 一台设备：自己的库，和别人共用一个远端 */
export class PushOrderDevice {
  readonly #batchSize: number;
  readonly #entities: ReadonlyMap<EntityName, EntityType>;
  readonly name: string;
  readonly rx: AiaoRx;

  private constructor(name: string, rx: AiaoRx, entities: readonly EntityType[], batchSize: number) {
    this.name = name;
    this.rx = rx;
    this.#batchSize = batchSize;
    this.#entities = new Map(ENTITY_NAMES.map((entity, index) => [entity, entities[index]]));
  }

  static async open(name: string, server: ReferenceServer, options: DeviceOptions = {}): Promise<PushOrderDevice> {
    const entities = cloneEntityClasses(ENTITIES);
    const { filter } = options;
    const [local, remote] = [{ adapter: 'pglite' }, { adapter: SCRIPTED_REMOTE_ADAPTER }] as const;
    const rx = new AiaoRx({
      dbName: options.dbName ?? `push-order-${crypto.randomUUID()}`,
      context: { clientId: name },
      entities,
      sync:
        filter ?
          { type: SyncType.Filter, local, remote: { ...remote, filter: () => filter } }
        : { type: SyncType.Full, local, remote }
    });
    rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: options.dbName ? 'idb' : 'memory' }));
    rx.adapter(SCRIPTED_REMOTE_ADAPTER, db => new ReferenceSqlRemote(db, server));
    rx.use(aiaoRxPluginHistory);
    rx.use(aiaoRxPluginSync);
    await rx.connect('pglite');
    await rx.connect(SCRIPTED_REMOTE_ADAPTER);
    await rx.versionManager.getCurrentBranch();
    const device = new PushOrderDevice(name, rx, entities, options.batchSize ?? 1000);
    await device.#startChangesAt(options.firstChangeId ?? 1);
    return device;
  }

  close(): Promise<void> {
    return this.rx.disconnectAll();
  }

  async remote(): Promise<ReferenceSqlRemote> {
    return (await this.rx.getAdapter(SCRIPTED_REMOTE_ADAPTER)) as unknown as ReferenceSqlRemote;
  }

  /** 新建一行，交回它的 id */
  async create(entity: EntityName, title: string, parentId: Parent = null, id: string = crypto.randomUUID()) {
    const EntityClass = this.#entities.get(entity)!;
    const values = { id, title, [PARENT_FIELD[entity]]: parentId };
    await Object.assign(new EntityClass() as EntityBase, values).save();
    return id;
  }

  async move(entity: EntityName, id: string, parentId: Parent): Promise<void> {
    await Object.assign(await this.#find(entity, id), { [PARENT_FIELD[entity]]: parentId }).save();
  }

  /** 几行在一个事务里移到同一个上级 */
  async moveTogether(entity: EntityName, ids: readonly string[], parentId: string | null): Promise<void> {
    const rows = [];
    for (const id of ids) rows.push(Object.assign(await this.#find(entity, id), { [PARENT_FIELD[entity]]: parentId }));
    await this.rx.entityManager.saveMany(rows);
  }

  async rename(entity: EntityName, id: string, value: string): Promise<void> {
    await Object.assign(await this.#find(entity, id), { title: value }).save();
  }

  async remove(entity: EntityName, id: string): Promise<void> {
    await (await this.#find(entity, id)).remove();
  }

  /** 几行在一个事务里新建：本地外键到提交时才检查，可以互相引用 */
  async createTogether(rows: readonly (readonly [EntityName, id: string, title: string, parentId: string | null])[]) {
    const instances = rows.map(([entity, id, value, parentId]) => {
      const EntityClass = this.#entities.get(entity)!;
      return Object.assign(new EntityClass() as EntityBase, { id, title: value, [PARENT_FIELD[entity]]: parentId });
    });
    await this.rx.entityManager.saveMany(instances);
  }

  /** 几步写在一个本地事务里，按给的先后 */
  async together(steps: readonly TogetherStep[]): Promise<void> {
    const rows = new Map<string, EntityBase>();
    const created = new Set<string>();
    for (const [kind, entity, id] of steps) {
      if (kind === 'create') created.add(id);
      else if (!created.has(id) && !rows.has(id)) rows.set(id, await this.#find(entity, id));
    }
    const adapter = (await this.rx.getAdapter('pglite')) as AiaoRxAdapterPGlite;
    await adapter.transaction(async executor => {
      for (const [kind, entity, id, { title: name, parentId }] of steps) {
        const EntityClass = this.#entities.get(entity)!;
        const repository = executor.getRepository(EntityClass);
        const values = {
          ...(name !== undefined && { title: name }),
          ...(parentId !== undefined && { [PARENT_FIELD[entity]]: parentId })
        };
        if (kind === 'create') {
          rows.set(id, await repository.create(Object.assign(new EntityClass() as EntityBase, { id, ...values })));
        } else if (kind === 'update') await repository.update(rows.get(id)!, values as never);
        else await repository.remove(rows.get(id)!);
      }
    });
  }

  /** 新建一行、把别的行移到它下面、删掉旧的，全在一个本地事务里 */
  replaceTogether(
    entity: EntityName,
    old: string,
    fresh: { readonly id: string; readonly title: string },
    moved: readonly (readonly [EntityName, id: string])[]
  ): Promise<void> {
    return this.together([
      ...moved.map(([name, id]) => ['update', name, id, { parentId: fresh.id }] as const),
      ['remove', entity, old, {}],
      ['create', entity, fresh.id, { title: fresh.title }]
    ]);
  }

  /** @param batchSize - 一批几条；不给就用打开时定的 */
  push(batchSize = this.#batchSize): Promise<PushOutcome> {
    return this.#pushWith(async () => (await this.rx.syncManager.push({ batchSize })).failures);
  }

  /** 只推一张表，不带关联的表 */
  pushOnly(entity: EntityName): Promise<PushOutcome> {
    return this.#pushWith(async () => {
      const options = { batchSize: this.#batchSize, includeRelated: false };
      return (await this.rx.syncManager.pushRepository('public', entity, options)).failures;
    });
  }

  async pull(): Promise<void> {
    await this.rx.syncManager.pull({ fetchAll: true });
  }

  async rows(): Promise<Outline> {
    const adapter = (await this.rx.getAdapter('pglite')) as AiaoRxAdapterPGlite;
    return adapter.transaction(async executor => {
      const tables = new Map<EntityName, readonly Row[]>();
      for (const [entity, EntityClass] of this.#entities) {
        const { columns, rows } = await executor.query(`SELECT * FROM ${executor.tableRef(EntityClass)}`);
        const toRow = (values: unknown[]): Row =>
          Object.fromEntries(columns.map((name, index) => [name, values[index]]));
        tables.set(entity, (rows as unknown[][]).map(toRow));
      }
      return summarize(tables);
    });
  }

  /** 从当前分支分出一条，切过去 */
  async fork(branchId: string): Promise<void> {
    await this.rx.versionManager.createBranch(branchId);
    await this.rx.versionManager.switchBranch(branchId);
  }

  async switchTo(branchId: string): Promise<void> {
    await this.rx.versionManager.switchBranch(branchId);
  }

  /** 撤销最近一步 */
  undo(): Promise<void> {
    return this.rx.versionManager.history().undo();
  }

  /** 重做最近撤销的一步 */
  redo(): Promise<void> {
    return this.rx.versionManager.history().redo();
  }

  /** 能撤销几步；推送之后要等下一次写入的事件到了才重新算 */
  undoableCount(): Promise<number> {
    return firstValueFrom(this.rx.versionManager.history().undoCount$);
  }

  /** 还有几条没推上去：与界面上的待推数同一个来源 */
  pendingCount(): Promise<number> {
    return firstValueFrom(this.rx.versionManager.pushableHistories$.pipe(map(({ length }) => length)));
  }

  async #find(entity: EntityName, id: string): Promise<EntityBase> {
    const EntityClass = this.#entities.get(entity)! as unknown as { get(id: string): never };
    return (await firstValueFrom(EntityClass.get(id))) as EntityBase;
  }

  async #pushWith(run: () => Promise<readonly SyncFailure[]>): Promise<PushOutcome> {
    const seen = this.rx.syncState.snapshot.lastRejections;
    const failures = await run();
    // 推送清空撤销历史，之后只认时刻比清空更晚的改动：等时钟走过这一毫秒，紧接着写的才都能撤销
    await new Promise(resolve => setTimeout(resolve, 2));
    const { lastRejections } = this.rx.syncState.snapshot;
    return {
      failures: failures.map(({ repository, error }) => `${repository?.entity}: ${String(error)}`),
      rejected: lastRejections === seen ? [] : lastRejections.map(describeRejection)
    };
  }

  async #startChangesAt(firstChangeId: number): Promise<void> {
    if (firstChangeId === 1) return;
    const adapter = (await this.rx.getAdapter('pglite')) as AiaoRxAdapterPGlite;
    await adapter.transaction(async executor => {
      const table = executor.tableRef(AiaoRxChange);
      await executor.query(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), ${firstChangeId - 1})`);
    });
  }
}

const describeRejection = ({ entity, entityId, reason }: SyncRejection): string => `${entity}#${entityId} ${reason}`;

/** 同一行在一次请求里只出现一次：出现两次的，服务器说不准先做哪样 */
const expectOncePerRequest = ({ requests }: ReferenceServer): void => {
  const repeated = requests.filter(request => new Set(request.map(write => write.split(' ')[1])).size < request.length);
  expect(repeated, '同一行在一次请求里出现了两次').toEqual([]);
};

/** 服务器、推的那台、另一台刚拉完的设备，三方一致 */
export const expectAllAgree = async (server: ReferenceServer, devices: readonly PushOrderDevice[]): Promise<void> => {
  expectOncePerRequest(server);
  const expected = await serverRows(server);
  for (const device of devices) {
    await device.pull();
    expect(await device.rows(), device.name).toEqual(expected);
  }
};
