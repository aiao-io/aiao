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
import { buildFtsTriggersSql } from '../fts/build-fts-triggers.js';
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

  const rebuild = (EntityTypes: EntityType[]) =>
    adapter.bootstrapTransaction(executor => adapter.rebuildChangeTriggers(EntityTypes, executor), false);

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

    await rebuild(ENTITIES);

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

    await rebuild(ENTITIES);

    expect(await Promise.all(ENTITIES.map(triggers))).toEqual(before);
  });

  it('只有不记变更日志的实体时什么都不做', async () => {
    const before = await triggers(RebuildQuiet);

    await rebuild([RebuildQuiet]);

    expect(await triggers(RebuildQuiet)).toEqual(before);
  });

  /** 触发器函数的名字；`rebuild` 是这组实体的 schema */
  const functions = async (): Promise<string[]> => {
    const { rows } = await adapter.query<{ name: string }>(
      `SELECT proname::text AS "name" FROM pg_proc WHERE pronamespace = 'rebuild'::regnamespace ORDER BY proname`
    );
    return rows.map(row => row.name);
  };
  const names = async (EntityType: EntityType) =>
    (await triggers(EntityType)).map(trigger => trigger.slice(0, trigger.lastIndexOf(':')));

  it('表改过名：旧名的触发器和它的函数都删掉，名字超长被截短的也认得', async () => {
    const before = await functions();
    const longName = `old_${'x'.repeat(55)}`;
    await adapter.query(`CREATE FUNCTION "rebuild"."${longName}_change_trigger_fn"() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        INSERT INTO "rx"."rx_change" (type) VALUES ('旧名');
        RETURN NULL;
      END;
    $$`);
    await adapter.query(`CREATE TRIGGER "${longName}_change_trigger" AFTER INSERT OR UPDATE OR DELETE
      ON ${tableOf(RebuildShelf)} FOR EACH ROW EXECUTE FUNCTION "rebuild"."${longName}_change_trigger_fn"()`);
    const expected = (await names(RebuildShelf)).filter(name => !name.startsWith('old_'));

    await rebuild(ENTITIES);

    expect(await names(RebuildShelf)).toEqual(expected);
    expect(await functions()).toEqual(before);
  });

  it('旧名的函数还有别的表在用：只删触发器，函数留着', async () => {
    await adapter.query(`CREATE TRIGGER "previous_change_trigger" AFTER INSERT OR UPDATE OR DELETE
      ON ${tableOf(RebuildShelf)} FOR EACH ROW EXECUTE FUNCTION "rebuild"."RebuildBook_change_trigger_fn"()`);
    const expected = (await names(RebuildShelf)).filter(name => name !== 'previous_change_trigger');

    await rebuild(ENTITIES);

    expect(await names(RebuildShelf)).toEqual(expected);
    expect(await names(RebuildBook)).toContain('RebuildBook_change_trigger');
  });

  it('不记变更日志的实体：以前留下的变更触发器和函数都删掉', async () => {
    const before = await functions();
    await adapter.query(`CREATE FUNCTION "rebuild"."RebuildQuiet_change_trigger_fn"() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        INSERT INTO "rx"."rx_change" (type) VALUES (NEW."gone");
        RETURN NULL;
      END;
    $$`);
    await adapter.query(`CREATE TRIGGER "RebuildQuiet_change_trigger" AFTER INSERT OR UPDATE OR DELETE
      ON ${tableOf(RebuildQuiet)} FOR EACH ROW EXECUTE FUNCTION "rebuild"."RebuildQuiet_change_trigger_fn"()`);

    await rebuild([RebuildQuiet]);

    expect(await names(RebuildQuiet)).toEqual([]);
    expect(await functions()).toEqual(before);
  });

  it('全文检索与应用自己的触发器不动', async () => {
    for (const EntityType of [RebuildShelf, RebuildQuiet]) {
      const { tableName, namespace } = getEntityMetadata(EntityType);
      await adapter.query(`ALTER TABLE ${tableOf(EntityType)} ADD COLUMN "_fts" tsvector`);
      await adapter.query(`CREATE FUNCTION "rebuild"."${tableName}_audit_change_trigger_fn"() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          PERFORM 'rx_change';
          RETURN NULL;
        END;
      $$`);
      await adapter.query(`CREATE TRIGGER "${tableName}_audit_change_trigger" AFTER INSERT OR UPDATE OR DELETE
        ON ${tableOf(EntityType)} FOR EACH ROW EXECUTE FUNCTION "rebuild"."${tableName}_audit_change_trigger_fn"()`);
      const fts = buildFtsTriggersSql(tableName, [{ name: 'label', isArray: false }], { schema: namespace });
      for (const statement of fts.split(/;\n(?=DROP TRIGGER|CREATE TRIGGER)/)) await adapter.query(statement);
    }
    const kept = async () =>
      (await Promise.all([RebuildShelf, RebuildQuiet].map(triggers)))
        .flat()
        .filter(name => name.includes('_audit_') || name.includes('_fts_'));
    const before = await kept();

    await rebuild(ENTITIES);

    expect(before).toHaveLength(4);
    expect(await kept()).toEqual(before);
  });
});
