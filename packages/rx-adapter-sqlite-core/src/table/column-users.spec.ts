/**
 * @fileoverview 删列之前查谁用着它：真实 SQLite 上的索引、触发器与视图。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRealSqliteDatabase, type RealSqliteDatabase } from '../__tests__/fixtures/real-sqlite.js';
import type { SqlExecutor } from '../version/with_triggers_disabled.js';
import { read_app_objects, read_column_users } from './column-users.js';

const CHANGE = 'INSERT INTO "rx$rx_change"';
const NONE = { indexes: [], platformTriggers: [] };

describe('read_column_users', () => {
  let db: RealSqliteDatabase;
  beforeEach(async () => {
    db = await createRealSqliteDatabase();
    db.exec(`
      CREATE TABLE "app$note" ("id" TEXT PRIMARY KEY, "title" TEXT, "legacy" TEXT, "desc" TEXT, "end" TEXT);
      CREATE TABLE "app$folder" ("id" TEXT PRIMARY KEY, "legacy" TEXT);
      CREATE TABLE "rx$rx_change" ("a" TEXT);
    `);
  });
  afterEach(() => db.close());

  const executor = {
    execute: async (sql: string) => ({ results: [{ columns: [], rows: db.all(sql) }] })
  } as unknown as SqlExecutor;
  const users_after = (sql: string, column = 'legacy') => {
    if (sql) db.exec(sql);
    return read_column_users(executor, 'app$note', column);
  };
  const trigger = (body: string, table = 'app$note', name = 'audit') =>
    `CREATE TRIGGER "${name}" AFTER UPDATE ON "${table}" ${body};`;

  it.each([
    ['直接写着的列', '("title", "legacy")'],
    ['大小写不同', '(LEGACY)'],
    ['反引号、方括号', '(`title`, [legacy])'],
    ['表达式里不带引号', '(lower(legacy))'],
    ['条件里', '("title") WHERE legacy IS NOT NULL'],
    ['平台归一化的', `(lower(COALESCE(CAST("legacy" AS TEXT), '')))`]
  ])('用着这一列的索引，%s', async (_how, body) => {
    expect((await users_after(`CREATE INDEX "by_x" ON "app$note" ${body};`)).indexes).toEqual(['by_x']);
  });

  it.each([
    ['只在文本里', '"app$note"', `("title") WHERE "title" <> 'legacy'`],
    ['只在注释里', '"app$note"', '("title" /* legacy */)'],
    ['是转换的类型', '"app$note"', '(CAST("title" AS legacy))'],
    ['索引在别的表上', '"app$folder"', '("legacy")']
  ])('没有用着这一列的索引，%s', async (_how, table, body) => {
    expect(await users_after(`CREATE INDEX "legacy_x" ON ${table} ${body};`)).toEqual(NONE);
  });

  it('列名同时是 SQL 的关键字：语法里的不算用着', async () => {
    expect(await users_after('CREATE INDEX "newest" ON "app$note" ("title" DESC);', 'desc')).toEqual(NONE);
    const search = trigger('BEGIN SELECT CASE WHEN 1 THEN NEW."title" END; END', 'app$note', '_fts_app$note_au');
    expect(await users_after(search, 'end')).toEqual(NONE);
  });

  it('平台自己的触发器跟着列删，用不着这一列的留着', async () => {
    const platform = [
      trigger(`BEGIN ${CHANGE} (a) VALUES (NEW."legacy"); END`, 'app$note', 'app$note_update'),
      trigger('BEGIN INSERT INTO "app$folder"("legacy") VALUES (NEW."legacy"); END', 'app$note', '_fts_app$note_au'),
      trigger(
        `BEGIN SELECT RAISE(ABORT, 'rx:exclusion_violation:x:') WHERE NEW."legacy" = 1; END`,
        'app$note',
        'ex_note_x_i'
      )
    ];

    expect(await users_after(platform.join(''))).toEqual({
      ...NONE,
      platformTriggers: ['_fts_app$note_au', 'app$note_update', 'ex_note_x_i']
    });
    expect(await users_after('', 'title')).toEqual(NONE);
    expect(await read_app_objects(executor, 'app$note', 'legacy')).toEqual([]);
  });

  it('查完什么都没变；库里有坏掉的视图时报错，也什么都没变', async () => {
    const schema = () => db.all('SELECT name, sql FROM sqlite_master ORDER BY name');
    db.exec(trigger('BEGIN SELECT NEW.legacy; END'));
    const before = schema();
    await read_column_users(executor, 'app$note', 'legacy');
    expect(schema()).toEqual(before);

    db.exec('CREATE VIEW "broken" AS SELECT * FROM "nowhere"');
    const broken = schema();
    await expect(read_column_users(executor, 'app$note', 'legacy')).rejects.toThrow('nowhere');
    expect(schema()).toEqual(broken);
    db.exec('BEGIN; COMMIT');
  });
});

describe('read_app_objects', () => {
  let db: RealSqliteDatabase;
  beforeEach(async () => {
    db = await createRealSqliteDatabase();
    db.exec(`
      CREATE TABLE "app$note" ("id" TEXT PRIMARY KEY, "title" TEXT, "legacy" TEXT);
      CREATE TABLE "app$note_tag" ("id" TEXT PRIMARY KEY);
      CREATE TABLE "archive" ("a", "b", "c");
      CREATE TABLE "rx$rx_change" ("a" TEXT);
    `);
  });
  afterEach(() => db.close());

  const executor = {
    execute: async (sql: string) => ({ results: [{ columns: [], rows: db.all(sql) }] })
  } as unknown as SqlExecutor;
  const objects_after = (sql: string) => {
    db.exec(sql);
    return read_app_objects(executor, 'app$note', 'legacy');
  };
  const trigger = (body: string, table = 'app$note', event = 'AFTER UPDATE') =>
    `CREATE TRIGGER "audit" ${event} ON "${table}" BEGIN ${body}; END;`;

  it.each([
    ['建在这张表上，用着这一列', trigger('SELECT NEW.legacy'), 'app$note'],
    ['建在这张表上，抄整行', trigger('INSERT INTO archive SELECT * FROM "app$note"'), 'app$note'],
    ['建在这张表上，没用到这一列', trigger('SELECT 1'), 'app$note'],
    ['建在这张表上，建它时写成大写', trigger('SELECT 1', 'APP$NOTE'), 'APP$NOTE'],
    ['在别的表上，提到这张表', trigger('INSERT INTO app$note VALUES (1, 2, 3)', 'archive'), 'archive'],
    ['在别的表上，大写提到这张表', trigger('DELETE FROM "APP$NOTE"', 'archive'), 'archive'],
    ['在别的表上，只提到这一列', trigger(`SELECT 'legacy'`, 'archive'), 'archive']
  ])('应用自己的触发器，%s：要让开', async (_how, sql, owner) => {
    expect(await objects_after(sql)).toEqual([`trigger audit on ${owner}`]);
  });

  it('这张表上的语句本来就编译不过，引用着它的外键缺唯一索引：抄整行的触发器照样要让开', async () => {
    db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE "app$label" ("a", "b", FOREIGN KEY ("a", "b") REFERENCES "app$note" ("id", "title"));
      ${trigger('INSERT INTO archive SELECT * FROM "app$note" WHERE id = NEW.id')}
    `);
    expect(() => db.exec('DELETE FROM "app$note"')).toThrow('foreign key mismatch');
    expect(await read_app_objects(executor, 'app$note', 'legacy')).toEqual(['trigger audit on app$note']);
  });

  it('视图提到这张表的要让开，视图上的触发器提到了也要；没用到这一列的也一样', async () => {
    const views = `
      CREATE VIEW "titles" AS SELECT title FROM "app$note";
      CREATE VIEW "tags" AS SELECT * FROM "app$note_tag";
      ${trigger('INSERT INTO "app$note" VALUES (1, 2, 3)', 'titles', 'INSTEAD OF INSERT')}
    `;
    expect(await objects_after(views)).toEqual(['trigger audit on titles', 'view titles']);
  });

  it('没提到这张表、这一列的，名字只是开头一样的：不算', async () => {
    expect(await objects_after(trigger('INSERT INTO archive SELECT *, 1, 2 FROM "app$note_tag"', 'archive'))).toEqual(
      []
    );
  });

  it('应用自己往变更日志里写的触发器，名字不是平台那样的：是应用的', async () => {
    expect(await objects_after(trigger(`${CHANGE} (a) VALUES (NEW."legacy")`))).toEqual(['trigger audit on app$note']);
  });
});
