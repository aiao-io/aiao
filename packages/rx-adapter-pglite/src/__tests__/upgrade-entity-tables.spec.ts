/**
 * @fileoverview PGlite 打开旧库时升级业务表（US-045）里 PostgreSQL 特有的几处。
 *
 * 真实内存 PGlite。两个后端共用的用例见 `rx-adapter-electron` 的 `entity-columns-upgrade.spec.ts`。
 */
import {
  AiaoRx,
  type AiaoRxColumnDriftError,
  Entity,
  EntityBase,
  type EntityType,
  getEntityMetadata,
  PropertyType,
  RelationKind,
  SyncType,
  type TransactionExecutor,
  WorktreeTableSet
} from '@aiao/rx';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { getTableNameByMetadata } from '../table-name-resolver.js';

/** 超过 63 字节的列名：建表时被 PostgreSQL 截短。 */
const LONG_COLUMN = `long_${'x'.repeat(70)}`;

@Entity({ name: 'UpgradeShelf', namespace: 'upgrade', properties: [{ name: 'label', type: PropertyType.string }] })
class UpgradeShelf extends EntityBase {}

@Entity({
  name: 'UpgradeBook',
  namespace: 'upgrade',
  properties: [{ name: 'title', columnName: LONG_COLUMN, type: PropertyType.string }],
  relations: [
    {
      name: 'shelf',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'UpgradeShelf',
      mappedProperty: 'id',
      nullable: true
    }
  ]
})
class UpgradeBook extends EntityBase {}

@Entity({
  name: 'UpgradeQuiet',
  namespace: 'upgrade',
  log: false,
  properties: [{ name: 'label', type: PropertyType.string }]
})
class UpgradeQuiet extends EntityBase {}

const ENTITIES: EntityType[] = [UpgradeShelf, UpgradeBook, UpgradeQuiet];
const noMigrations = () => Promise.resolve();

describe('PGlite 升级业务表', () => {
  let rx: AiaoRx;
  let adapter: AiaoRxAdapterPGlite;

  beforeEach(async () => {
    rx = new AiaoRx({
      dbName: `upgrade-${crypto.randomUUID()}`,
      context: { userId: 'userId' },
      entities: ENTITIES,
      sync: { local: { adapter: 'pglite' }, type: SyncType.None }
    });
    rx.adapter('pglite', async database => {
      adapter = new AiaoRxAdapterPGlite(database, { store: 'memory' });
      return adapter;
    });
    await rx.connect('pglite');
  });
  afterEach(() => rx.disconnectAll());

  const tableOf = (EntityType: EntityType) =>
    getTableNameByMetadata(getEntityMetadata(EntityType), WorktreeTableSet.MAIN);

  /** 每张业务表的触发器；重建就是删了再建，`oid` 会变。 */
  const triggers = async (EntityType: EntityType): Promise<string[]> => {
    const { rows } = await adapter.query<{ trigger: string }>(
      `SELECT tgname || ':' || oid AS "trigger" FROM pg_trigger
       WHERE tgrelid = $1::regclass AND NOT tgisinternal ORDER BY tgname`,
      [tableOf(EntityType)]
    );
    return rows.map(row => row.trigger);
  };

  it('结构没变：列名超长被截短的也认得；触发器重建，不记变更日志的不动', async () => {
    const before = await Promise.all(ENTITIES.map(triggers));

    await adapter.upgradeEntityTables(ENTITIES, noMigrations);

    const [shelf, book, quiet] = await Promise.all(ENTITIES.map(triggers));
    expect(shelf).toHaveLength(before[0].length);
    expect(shelf).not.toEqual(before[0]);
    expect(book).toHaveLength(before[1].length);
    expect(book).not.toEqual(before[1]);
    expect(quiet).toEqual(before[2]);
  });

  it('多出来的列只点名非空又没有默认值的；生成列、自增列不算', async () => {
    await adapter.query(
      `ALTER TABLE ${tableOf(UpgradeShelf)}
         ADD COLUMN "required" text NOT NULL, ADD COLUMN "defaulted" text NOT NULL DEFAULT 'x', ADD COLUMN "optional" text,
         ADD COLUMN "counter" integer NOT NULL GENERATED ALWAYS AS IDENTITY,
         ADD COLUMN "gc_label" text NOT NULL GENERATED ALWAYS AS ("label") STORED`
    );

    const upgrade = adapter.upgradeEntityTables(ENTITIES, noMigrations);

    await expect(upgrade).rejects.toMatchObject({
      code: 'RX_COLUMN_DRIFT',
      drifts: [{ entity: 'UpgradeShelf', missing: [], extra: [{ column: 'required' }] }]
    } satisfies DeepPartialDrift);
  });

  it('迁移写过带外键的表：外键推迟检查，之后照样能建缺的表；悬空的外键在这里就报错', async () => {
    await adapter.query(`DROP TABLE ${tableOf(UpgradeQuiet)}`);
    const insertBook = (shelfId: string) => async (executor: TransactionExecutor) => {
      await executor.query(
        `INSERT INTO ${executor.tableRef(UpgradeBook)} ("id", "createdAt", "updatedAt", "${LONG_COLUMN}", "shelfId")
         VALUES ('${crypto.randomUUID()}', now(), now(), '书', '${shelfId}')`
      );
    };
    await expect(adapter.upgradeEntityTables(ENTITIES, insertBook(crypto.randomUUID()))).rejects.toThrow(/foreign key/);
    expect(await adapter.isTableExisted(UpgradeQuiet)).toBe(false);

    const shelf = Object.assign(new UpgradeShelf(), { label: '架子' });
    await shelf.save();
    await adapter.upgradeEntityTables(ENTITIES, insertBook(shelf.id));

    expect(await adapter.isTableExisted(UpgradeQuiet)).toBe(true);
    const { rows } = await adapter.query(`SELECT "shelfId" FROM ${tableOf(UpgradeBook)}`);
    expect(rows).toEqual([{ shelfId: shelf.id }]);
  });
});

interface DeepPartialDrift {
  readonly code: AiaoRxColumnDriftError['code'];
  readonly drifts: readonly { entity: string; missing: readonly unknown[]; extra: readonly { column: string }[] }[];
}
