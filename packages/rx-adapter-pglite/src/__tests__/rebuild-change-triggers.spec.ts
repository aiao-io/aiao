/**
 * @fileoverview PGlite 引导收尾重建变更触发器：哪些表重建、哪些不动。
 *
 * 真实内存 PGlite。整条 `connect()` 的行为见 `rx-adapter-electron` 的 `change-triggers-after-migration.spec.ts`。
 */
import {
  AiaoRx,
  Entity,
  EntityBase,
  type EntityType,
  getEntityMetadata,
  PropertyType,
  RelationKind,
  SyncType,
  WorktreeTableSet
} from '@aiao/rx';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { getTableNameByMetadata } from '../table-name-resolver.js';

/** 超过 63 字节的列名：建表时被 PostgreSQL 截短。 */
const LONG_COLUMN = `long_${'x'.repeat(70)}`;

@Entity({ name: 'RebuildShelf', namespace: 'rebuild', properties: [{ name: 'label', type: PropertyType.string }] })
class RebuildShelf extends EntityBase {}

@Entity({
  name: 'RebuildBook',
  namespace: 'rebuild',
  properties: [{ name: 'title', columnName: LONG_COLUMN, type: PropertyType.string }],
  relations: [
    {
      name: 'shelf',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'RebuildShelf',
      mappedProperty: 'id',
      nullable: true
    }
  ]
})
class RebuildBook extends EntityBase {}

@Entity({
  name: 'RebuildQuiet',
  namespace: 'rebuild',
  log: false,
  properties: [{ name: 'label', type: PropertyType.string }]
})
class RebuildQuiet extends EntityBase {}

const ENTITIES: EntityType[] = [RebuildShelf, RebuildBook, RebuildQuiet];

describe('PGlite 重建变更触发器', () => {
  let rx: AiaoRx;
  let adapter: AiaoRxAdapterPGlite;

  beforeEach(async () => {
    rx = new AiaoRx({
      dbName: `rebuild-${crypto.randomUUID()}`,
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

  it('列齐的重建，列名超长被截短的也认得；不记变更日志的不动', async () => {
    const before = await Promise.all(ENTITIES.map(triggers));

    await adapter.rebuildChangeTriggers(ENTITIES);

    const [shelf, book, quiet] = await Promise.all(ENTITIES.map(triggers));
    expect(shelf).toHaveLength(before[0].length);
    expect(shelf).not.toEqual(before[0]);
    expect(book).toHaveLength(before[1].length);
    expect(book).not.toEqual(before[1]);
    expect(quiet).toEqual(before[2]);
  });

  it('缺普通列、缺外键列的不动', async () => {
    await adapter.query(`ALTER TABLE ${tableOf(RebuildShelf)} DROP COLUMN "label"`);
    await adapter.query(`ALTER TABLE ${tableOf(RebuildBook)} DROP COLUMN "shelfId"`);
    const before = await Promise.all(ENTITIES.map(triggers));

    await adapter.rebuildChangeTriggers(ENTITIES);

    expect(await Promise.all(ENTITIES.map(triggers))).toEqual(before);
  });

  it('只有不记变更日志的实体时什么都不做', async () => {
    const before = await triggers(RebuildQuiet);

    await adapter.rebuildChangeTriggers([RebuildQuiet]);

    expect(await triggers(RebuildQuiet)).toEqual(before);
  });
});
