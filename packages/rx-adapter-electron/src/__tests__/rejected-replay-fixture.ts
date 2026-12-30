/**
 * @fileoverview 推送被拒的用例共用的部分：六张表，与装着历史、同步两个插件的设备。
 *
 * 远端是装了真实参考 SQL 的 PGlite 库，本地库 SQLite 与 PGlite 各一种，见 `reference-server-fixture.ts`。
 */
import {
  AiaoRx,
  AiaoRxChange,
  cloneEntityClasses,
  Entity,
  EntityBase,
  type EntityType,
  getAiaoRxChangeKey,
  LOCAL_ONLY_REMOTE_ID,
  type LocalAiaoRxAdapter,
  OnDeleteAction,
  type Plugin,
  PropertyType,
  RelationKind,
  SyncType,
  type TransactionExecutor
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { firstValueFrom, map } from 'rxjs';
import { expect } from 'vitest';
import type { BucketedRemote } from './bucketed-remote-fixture.js';
import {
  type LocalDatabase,
  type ReferenceServer,
  REMOTE,
  type Row,
  ServerRemote
} from './reference-server-fixture.js';

const TEXTS = [
  { name: 'title', type: PropertyType.string },
  { name: 'note', type: PropertyType.string, nullable: true }
] as const;

@Entity({
  name: 'ReplayFolder',
  properties: [...TEXTS],
  relations: [
    { name: 'files', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'ReplayFile', mappedProperty: 'folder' },
    { name: 'tasks', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'ReplayTask', mappedProperty: 'folder' },
    { name: 'cards', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'ReplayCard', mappedProperty: 'folder' }
  ]
})
class ReplayFolder extends EntityBase {}

@Entity({
  name: 'ReplayFile',
  properties: [...TEXTS],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'ReplayFolder',
      mappedProperty: 'files',
      nullable: true,
      onDelete: OnDeleteAction.CASCADE
    }
  ]
})
class ReplayFile extends EntityBase {}

/** 还挂着它时，文件夹删不掉 */
@Entity({
  name: 'ReplayTask',
  properties: [...TEXTS],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'ReplayFolder',
      mappedProperty: 'tasks',
      nullable: true,
      onDelete: OnDeleteAction.RESTRICT
    }
  ]
})
class ReplayTask extends EntityBase {}

/** 名字不能重 */
@Entity({ name: 'ReplayShelf', properties: [{ ...TEXTS[0], unique: true }, TEXTS[1]] })
class ReplayShelf extends EntityBase {}

/** 同一个文件夹里名字不能重，不在文件夹里的也算 */
@Entity({
  name: 'ReplayCard',
  properties: [...TEXTS],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'ReplayFolder',
      mappedProperty: 'cards',
      nullable: true,
      onDelete: OnDeleteAction.CASCADE
    }
  ],
  indexes: [{ name: 'replay_card_title', properties: ['folderId', 'title'], unique: true, normalized: true }]
})
class ReplayCard extends EntityBase {}

/** 两个字段一起受约束 */
@Entity({
  name: 'ReplaySpan',
  properties: [...TEXTS],
  checks: [
    { name: 'span_order', rule: { combinator: 'and', rules: [{ field: 'title', operator: '<=', ref: 'note' }] } }
  ]
})
class ReplaySpan extends EntityBase {}

const ENTITIES = [ReplayFolder, ReplayFile, ReplayTask, ReplayShelf, ReplayCard, ReplaySpan];
export type Table = 'ReplayFolder' | 'ReplayFile' | 'ReplayTask' | 'ReplayShelf' | 'ReplayCard' | 'ReplaySpan';

export const TABLES = [
  { table: 'ReplayFolder', columns: 'title text, note text' },
  {
    table: 'ReplayFile',
    columns: 'title text, note text, "folderId" uuid REFERENCES public."ReplayFolder" ON DELETE CASCADE'
  },
  {
    table: 'ReplayTask',
    columns: 'title text, note text, "folderId" uuid REFERENCES public."ReplayFolder" ON DELETE RESTRICT'
  },
  { table: 'ReplayShelf', columns: 'title text UNIQUE, note text' },
  {
    table: 'ReplayCard',
    columns:
      'title text, note text, "folderId" uuid REFERENCES public."ReplayFolder" ON DELETE CASCADE, ' +
      'UNIQUE NULLS NOT DISTINCT ("folderId", title)'
  },
  { table: 'ReplaySpan', columns: 'title text, note text, CHECK (title <= note)' }
];

/** 服务器上现在的行，与 {@link Device.rows} 同形 */
export const serverRows = async (server: ReferenceServer): Promise<string[]> => {
  const rows: Row[] = [];
  for (const { table } of TABLES) rows.push(...(await server.rows(table)));
  return outline(rows);
};

const describeRow = ({ id, title, note, folderId }: Row): string =>
  [id, title, note ?? '-', folderId ?? '-'].map(String).join(' ');

export const outline = (rows: readonly Row[]): string[] => rows.map(describeRow).sort();

/** 一台设备：自己的库，和别人共用一个远端 */
export class Device {
  readonly #entities: ReadonlyMap<Table, EntityType>;
  readonly #local: string;
  readonly rx: AiaoRx;

  private constructor(rx: AiaoRx, local: string, entities: readonly EntityType[]) {
    this.rx = rx;
    this.#local = local;
    this.#entities = new Map(entities.map((entity, index) => [TABLES[index].table as Table, entity]));
  }

  /**
   * @param plugins - 历史与同步之外还要装的
   * @param dbName - 本地库的名字；与另一台的相同，就是同一个库的另一个标签页
   * @param createRemote - 换一种远端，如按区拉取的
   */
  static async open(
    clientId: string,
    server: ReferenceServer,
    { adapter, create }: LocalDatabase,
    plugins: readonly Plugin[] = [],
    dbName = `rejected-replay-${crypto.randomUUID()}`,
    createRemote = (db: AiaoRx): ServerRemote | BucketedRemote => new ServerRemote(db, server)
  ): Promise<Device> {
    const entities = cloneEntityClasses(ENTITIES);
    const rx = new AiaoRx({
      dbName,
      context: { clientId },
      entities,
      sync: { type: SyncType.Full, local: { adapter }, remote: { adapter: REMOTE } }
    });
    rx.adapter(adapter, create);
    rx.adapter(REMOTE, createRemote);
    rx.use(aiaoRxPluginHistory);
    rx.use(aiaoRxPluginSync);
    for (const plugin of plugins) rx.use(plugin);
    await rx.connect(adapter);
    await rx.connect(REMOTE);
    await rx.versionManager.getCurrentBranch();
    return new Device(rx, adapter, entities);
  }

  async create(table: Table, values: Row, id: string = crypto.randomUUID()): Promise<string> {
    await Object.assign(new (this.#entities.get(table)!)() as EntityBase, { id, ...values }).save();
    return id;
  }

  /** 一次建好几行 */
  async createMany(table: Table, rows: readonly Row[]): Promise<string[]> {
    const EntityClass = this.#entities.get(table)!;
    const ids = rows.map(() => crypto.randomUUID());
    const entities = rows.map((values, index) =>
      Object.assign(new EntityClass() as EntityBase, { id: ids[index], ...values })
    );
    await (await this.#adapter()).transaction(executor => executor.saveMany(entities as never));
    return ids;
  }

  /** 一次改好几行，改成同样的值 */
  async updateMany(table: Table, ids: readonly string[], values: Row): Promise<void> {
    const entities: EntityBase[] = [];
    for (const id of ids) entities.push(Object.assign(await this.#find(table, id), values));
    await (await this.#adapter()).transaction(executor => executor.saveMany(entities as never));
  }

  async update(table: Table, id: string, values: Row): Promise<void> {
    await Object.assign(await this.#find(table, id), values).save();
  }

  /** 一个事务：把文件移出文件夹，再删掉文件夹 */
  async emptyAndRemove(folder: string, files: readonly string[]): Promise<void> {
    const moved: EntityBase[] = [];
    for (const id of files) moved.push(Object.assign(await this.#find('ReplayFile', id), { folderId: null }));
    const emptied = await this.#find('ReplayFolder', folder);
    await (
      await this.#adapter()
    ).transaction(async executor => {
      await executor.saveMany(moved as never);
      await executor.removeMany([emptied] as never);
    });
  }

  /** 界面上改了、还没保存 */
  async editUnsaved(table: Table, id: string, values: Row): Promise<void> {
    Object.assign(await this.#find(table, id), values);
  }

  async remove(table: Table, id: string): Promise<void> {
    await (await this.#find(table, id)).remove();
  }

  /** 推送；交回这一次被拒的行：`id 原因` */
  async push(): Promise<string[]> {
    const { failures, refused } = await this.tryPush();
    expect(failures).toEqual([]);
    return refused;
  }

  /** 推送；没推完的原因与被拒的行都交回 */
  async tryPush(): Promise<{ readonly failures: string[]; readonly refused: string[] }> {
    const seen = this.rx.syncState.snapshot.lastRejections;
    const { failures } = await this.rx.syncManager.push();
    const { lastRejections } = this.rx.syncState.snapshot;
    const refused = lastRejections === seen ? [] : lastRejections;
    return {
      failures: failures.map(({ error }) => String(error)),
      refused: refused.map(({ entityId, reason }) => `${entityId} ${reason}`).sort()
    };
  }

  async pull(): Promise<void> {
    await this.rx.syncManager.pull({ fetchAll: true });
  }

  /** 从当前分支分出一条，切过去 */
  async fork(branchId: string): Promise<void> {
    await this.rx.versionManager.createBranch(branchId);
    await this.switchTo(branchId);
  }

  async switchTo(branchId: string): Promise<void> {
    await this.rx.versionManager.switchBranch(branchId);
  }

  /** 下一个写事务写完了、提交之前出错 */
  async failNextCommit(): Promise<void> {
    const adapter = await this.#adapter();
    const { transaction } = adapter;
    const failing = (
      run: (executor: TransactionExecutor) => Promise<unknown>,
      ...rest: [boolean?]
    ): Promise<unknown> => {
      adapter.transaction = transaction;
      return transaction.call(
        adapter,
        async executor => {
          await run(executor);
          throw new Error('没有提交');
        },
        ...rest
      );
    };
    adapter.transaction = failing as typeof transaction;
  }

  /** 推送读到这张表的待推变更之前，先做完一件事；只等下一次 */
  beforePushReads(table: Table, run: () => Promise<unknown>): Promise<void> {
    return this.#aroundPushRead(table, async read => {
      await run();
      return read();
    });
  }

  /** 推送读到这张表的待推变更之后、拿去用之前，先做完一件事；只等下一次 */
  afterPushReads(table: Table, run: () => Promise<unknown>): Promise<void> {
    return this.#aroundPushRead(table, async read => {
      const changes = await read();
      await run();
      return changes;
    });
  }

  /** 跑一段，数它在写事务里查了几次变更日志 */
  async logReadsDuring(run: () => Promise<unknown>): Promise<number> {
    const adapter = await this.#adapter();
    const { transaction } = adapter;
    // 每次取到的是同一个仓库：只包一次，不然一次查询按取过的次数算
    const counted = new WeakSet<object>();
    let reads = 0;
    const counting = (
      work: (executor: TransactionExecutor) => Promise<unknown>,
      ...rest: [boolean?]
    ): Promise<unknown> =>
      transaction.call(
        adapter,
        executor => {
          const getRepository = executor.getRepository.bind(executor) as (entity: EntityType) => { find: unknown };
          const countingRepository = (entity: EntityType): { find: unknown } => {
            const repository = getRepository(entity);
            if ((entity as unknown) !== AiaoRxChange || counted.has(repository)) return repository;
            counted.add(repository);
            const find = (repository.find as (options: unknown) => unknown).bind(repository);
            return Object.assign(repository, {
              find: (options: unknown) => {
                reads += 1;
                return find(options);
              }
            });
          };
          Object.assign(executor, { getRepository: countingRepository });
          return work(executor);
        },
        ...rest
      );
    adapter.transaction = counting as typeof transaction;
    await run();
    adapter.transaction = transaction;
    return reads;
  }

  /** 跑一段，退回远端的那一步只改业务表、不进日志：0.0.31 就是这样写的 */
  async withoutPutBackLog(run: () => Promise<unknown>): Promise<void> {
    const adapter = await this.#adapter();
    const { transaction } = adapter;
    const unlogged = (
      work: (executor: TransactionExecutor) => Promise<unknown>,
      ...rest: [boolean?]
    ): Promise<unknown> =>
      transaction.call(
        adapter,
        executor => {
          const mergeChanges = executor.mergeChanges.bind(executor);
          const isPutBack = ({ remoteId }: { remoteId?: number | null }): boolean => remoteId === LOCAL_ONLY_REMOTE_ID;
          Object.assign(executor, {
            mergeChanges: (...[actions, changes, isSilent]: Parameters<TransactionExecutor['mergeChanges']>) =>
              mergeChanges(actions, changes?.some(isPutBack) ? undefined : changes, isSilent)
          });
          return work(executor);
        },
        ...rest
      );
    adapter.transaction = unlogged as typeof transaction;
    await run();
    adapter.transaction = transaction;
  }

  /** 还有几条没推上去：与界面上的待推数同一个来源 */
  pendingCount(): Promise<number> {
    return firstValueFrom(this.rx.versionManager.pushableHistories$.pipe(map(({ length }) => length)));
  }

  rows(): Promise<string[]> {
    return this.#read(async executor => {
      const rows: Row[] = [];
      for (const EntityClass of this.#entities.values()) {
        const result = await executor.query(`SELECT * FROM ${executor.tableRef(EntityClass)}`);
        const toRow = (values: readonly unknown[]): Row =>
          Object.fromEntries(result.columns.map((name, index) => [name, values[index]]));
        rows.push(...result.rows.map(toRow));
      }
      return outline(rows);
    });
  }

  /**
   * 本机的改动写过哪些行：没撤销的都算，被拒的也在内，切换分支照样重放它
   *
   * @returns 行的 id，与它们待过的文件夹的 id
   */
  touchedRows(): Promise<ReadonlySet<string>> {
    return this.#read(async executor => {
      const changes = await executor.getRepository(AiaoRxChange).find({
        where: {
          combinator: 'and',
          rules: [{ field: 'revertChangeId', operator: '=', value: null }]
        }
      });
      return new Set(
        changes.flatMap(({ entityId, patch, inversePatch }) =>
          [entityId, patch?.['folderId'], inversePatch?.['folderId']].map(String)
        )
      );
    });
  }

  /** 变更日志里最后一条 */
  lastChange(): Promise<AiaoRxChange> {
    return this.#read(async executor => {
      const [last] = await executor.getRepository(AiaoRxChange).find({
        where: { combinator: 'and', rules: [] },
        orderBy: [{ field: 'id', sort: 'desc' }],
        limit: 1
      });
      return last;
    });
  }

  /** 这几条分支上没有回执的变更：`行 分支 类型…`；建了又删、互相抵消的不算 */
  unanswered(branches: readonly string[]): Promise<string[]> {
    return this.#read(async executor => {
      const changes = await executor.getRepository(AiaoRxChange).find({
        where: {
          combinator: 'and',
          rules: [
            { field: 'branchId', operator: 'in', value: [...branches] },
            { field: 'remoteId', operator: '=', value: null },
            { field: 'rejectedAt', operator: '=', value: null },
            { field: 'revertChangeId', operator: '=', value: null }
          ]
        },
        orderBy: [{ field: 'id', sort: 'asc' }]
      });
      return [...Map.groupBy(changes, ({ branchId, entityId }) => `${String(entityId)} ${branchId}`)]
        .filter(([, sameRow]) => sameRow[0].type !== 'INSERT' || sameRow.at(-1)!.type !== 'DELETE')
        .map(([row, sameRow]) => [row, ...sameRow.map(({ type }) => type)].join(' '));
    });
  }

  /** 照推送一侧的写法把一条变更标成被拒，业务行不动 */
  async markRejected(change: AiaoRxChange): Promise<void> {
    const entity = { namespace: change.namespace, entity: change.entity, entityId: String(change.entityId) };
    const rejection = { code: '23503', reason: 'dependency', message: '上级已经不在', entity } as const;
    const adapter = await this.#adapter();
    await adapter.transaction(executor =>
      executor.getRepository(AiaoRxChange).update(change, { rejectedAt: new Date(), rejection })
    );
  }

  /**
   * 库里记着远端收下了的变更，按先后：`行的 id 类型`
   *
   * @param ids - 只看这几行
   */
  acceptedChanges(ids: readonly string[]): Promise<string[]> {
    return this.#read(async executor => {
      const { columns, rows } = await executor.query(
        `SELECT "entityId", "type", "remoteId" FROM ${executor.tableRef(AiaoRxChange)} ORDER BY "id"`
      );
      const [idAt, typeAt, remoteAt] = ['entityId', 'type', 'remoteId'].map(name => columns.indexOf(name));
      return rows
        .filter(row => row[remoteAt] !== null && row[remoteAt] !== LOCAL_ONLY_REMOTE_ID)
        .map(row => ({ id: ids.find(id => String(row[idAt]).includes(id)), type: row[typeAt] }))
        .flatMap(({ id, type }) => (id === undefined ? [] : [`${id} ${type}`]));
    });
  }

  /** 这台设备看到的远端，用来在往返途中插一脚 */
  async remote(): Promise<ServerRemote> {
    return (await this.rx.getAdapter(REMOTE)) as unknown as ServerRemote;
  }

  /** 照拉取的写法删掉一行：不进变更日志 */
  async dropQuietly(table: Table, id: string): Promise<void> {
    const adapter = await this.#adapter();
    const key = getAiaoRxChangeKey({ namespace: 'public', entity: table, entityId: id } as AiaoRxChange);
    const deletes = new Map([[key, { patch: null, inversePatch: null }]]);
    await adapter.transaction(executor =>
      executor.mergeChanges({ deletes, updates: new Map(), inserts: new Map() }, undefined, true)
    );
  }

  /** 插在下一次问到这张表变更的查询前后；几张表合成一条查询时，条件嵌在里层 */
  async #aroundPushRead(
    table: Table,
    around: (read: () => Promise<AiaoRxChange[]>) => Promise<AiaoRxChange[]>
  ): Promise<void> {
    const log = (await this.#adapter()).getRepository(AiaoRxChange);
    const { find } = log;
    type Rule = { readonly field?: string; readonly value?: unknown; readonly rules?: readonly Rule[] };
    const asks = ({ field, value, rules }: Rule): boolean =>
      (field === 'entity' && [value].flat().includes(table)) || (rules ?? []).some(asks);
    const waiting = (options: Parameters<typeof find>[0]): ReturnType<typeof find> => {
      const read = (): ReturnType<typeof find> => find.call(log, options);
      if (!asks(options.where as Rule)) return read();
      log.find = find;
      return around(read) as ReturnType<typeof find>;
    };
    log.find = waiting as typeof find;
  }

  async #read<T>(run: (executor: TransactionExecutor) => Promise<T>): Promise<T> {
    return (await this.#adapter()).transaction(run, false);
  }

  async #adapter(): Promise<LocalAiaoRxAdapter> {
    return (await this.rx.getAdapter(this.#local)) as unknown as LocalAiaoRxAdapter;
  }

  async #find(table: Table, id: string): Promise<EntityBase> {
    const EntityClass = this.#entities.get(table)! as unknown as { get(id: string): never };
    return (await firstValueFrom(EntityClass.get(id))) as EntityBase;
  }
}
