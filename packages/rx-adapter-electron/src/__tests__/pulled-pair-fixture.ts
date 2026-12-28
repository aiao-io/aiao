/**
 * @fileoverview 两台设备拉取的用例共用的部分：装着历史、同步两个插件的设备，记下收到的冲突事件；本地库、分不分区各跑一遍。
 *
 * 远端是装了真实参考 SQL（`docker/sql`）的 PGlite 库，见 `reference-server-fixture.ts`。
 */
import {
  AiaoRx,
  cloneEntityClasses,
  CONFLICT_DETECTED_EVENT,
  type ConflictDetectedEvent,
  EntityBase,
  type EntityType,
  getAiaoRxChangeKey,
  getEntityMetadata,
  type PullResult,
  SyncType,
  type TransactionExecutor
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { firstValueFrom } from 'rxjs';
import { expect } from 'vitest';
import { BUCKET_COLUMN, BucketedRemote } from './bucketed-remote-fixture.js';
import {
  LOCAL_DATABASES,
  type LocalDatabase,
  type ReferenceServer,
  type ReferenceTable,
  REMOTE,
  type Row,
  ServerRemote
} from './reference-server-fixture.js';

/** 不分区的、按区的远端 */
export type RemoteClass = new (rx: AiaoRx, server: ReferenceServer) => ServerRemote | BucketedRemote;

/** 一种本地库配一种远端 */
export interface PairCase {
  readonly local: string;
  readonly kind: '不分区' | '按区';
  readonly database: LocalDatabase;
  readonly tables: readonly ReferenceTable[];
  readonly Remote: RemoteClass;
}

/** SQLite 与 PGlite、不分区与按区，四种都跑 */
export const pairCases = (tables: readonly ReferenceTable[]): PairCase[] => {
  const bucketed = tables.map(({ table, columns }) => ({ table, columns: `${BUCKET_COLUMN}, ${columns}` }));
  return Object.entries(LOCAL_DATABASES).flatMap(([local, database]): PairCase[] => [
    { local, kind: '不分区', database, tables, Remote: ServerRemote },
    { local, kind: '按区', database, tables: bucketed, Remote: BucketedRemote }
  ]);
};

/** 一行：`名字 在谁里面` */
export const describeRow = ({ title, folderId, areaId }: Row): string => `${title} ${folderId ?? areaId ?? '-'}`;

/** 一行的键，与 `Conflict.entityKey` 同形 */
export const keyOf = (entity: string, entityId: string): string =>
  getAiaoRxChangeKey({ namespace: 'public', entity, entityId } as never);

/** 一台设备：自己的库，和别人共用一个远端 */
export class Device<Table extends string> {
  readonly #entities: ReadonlyMap<string, EntityType>;
  readonly #local: string;
  readonly rx: AiaoRx;
  /** 收到的冲突事件 */
  readonly events: ConflictDetectedEvent[] = [];

  private constructor(rx: AiaoRx, local: string, entities: readonly EntityType[]) {
    this.rx = rx;
    this.#local = local;
    this.#entities = new Map(entities.map(EntityClass => [getEntityMetadata(EntityClass).name, EntityClass]));
    rx.addEventListener(CONFLICT_DETECTED_EVENT, event => this.events.push(event));
  }

  static async open<Table extends string>(
    clientId: string,
    server: ReferenceServer,
    { adapter, create }: LocalDatabase,
    Remote: RemoteClass,
    classes: readonly EntityType[]
  ): Promise<Device<Table>> {
    const entities = cloneEntityClasses([...classes]);
    const rx = new AiaoRx({
      dbName: `pulled-pair-${crypto.randomUUID()}`,
      context: { clientId },
      entities,
      sync: { type: SyncType.Full, local: { adapter }, remote: { adapter: REMOTE } }
    });
    rx.adapter(adapter, create);
    rx.adapter(REMOTE, db => new Remote(db, server));
    rx.use(aiaoRxPluginHistory);
    rx.use(aiaoRxPluginSync);
    await rx.connect(adapter);
    await rx.connect(REMOTE);
    await rx.versionManager.getCurrentBranch();
    return new Device(rx, adapter, entities);
  }

  async create(table: Table, title: string, values: Row = {}): Promise<string> {
    const id = crypto.randomUUID();
    await Object.assign(new (this.#entities.get(table)!)() as EntityBase, { id, title, ...values }).save();
    return id;
  }

  async update(table: Table, id: string, values: Row): Promise<void> {
    await Object.assign(await this.#find(table, id), values).save();
  }

  async remove(table: Table, id: string): Promise<void> {
    await (await this.#find(table, id)).remove();
  }

  async push(): Promise<void> {
    const { failures } = await this.rx.syncManager.push();
    expect(failures.map(({ error }) => String(error))).toEqual([]);
    expect(this.rx.syncState.snapshot.lastRejections).toEqual([]);
  }

  async pull(limit = 1000): Promise<PullResult> {
    const result = await this.rx.syncManager.pull({ fetchAll: true, limit });
    expect(result.failures.map(({ error }) => String(error))).toEqual([]);
    return result;
  }

  /** 下一个事务写完了、提交之前出错 */
  async failNextCommit(): Promise<void> {
    const adapter = (await this.rx.getAdapter(this.#local)) as unknown as { transaction: unknown };
    const transaction = adapter.transaction as (
      run: (executor: TransactionExecutor) => Promise<unknown>,
      ...rest: unknown[]
    ) => Promise<unknown>;
    const failing = (run: (executor: TransactionExecutor) => Promise<unknown>, ...rest: unknown[]) =>
      transaction.call(
        adapter,
        async executor => {
          const mergeChanges = executor.mergeChanges.bind(executor);
          let isWritten = false;
          Object.assign(executor, {
            mergeChanges: async (...args: Parameters<TransactionExecutor['mergeChanges']>) => {
              await mergeChanges(...args);
              isWritten = true;
            }
          });
          const result = await run(executor);
          if (!isWritten) return result;
          adapter.transaction = transaction;
          throw new Error('没有提交');
        },
        ...rest
      );
    adapter.transaction = failing;
  }

  /** 表里的行：`名字 在哪` */
  async rows(table: Table): Promise<string[]> {
    const adapter = await this.rx.getAdapter(this.#local);
    const found = await adapter
      .getRepository(this.#entities.get(table)!)
      .find({ where: { combinator: 'and', rules: [] } });
    return (found as unknown as Row[]).map(describeRow).sort();
  }

  #find(table: Table, id: string): Promise<EntityBase> {
    return firstValueFrom((this.#entities.get(table) as unknown as { get(id: string): never }).get(id));
  }
}
