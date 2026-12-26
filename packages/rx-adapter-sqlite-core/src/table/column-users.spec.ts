/**
 * @fileoverview 删列之前查谁用着它：真实 SQLite 上的索引、触发器与视图。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRealSqliteDatabase, type RealSqliteDatabase } from '../__tests__/fixtures/real-sqlite.js';
import type { SqlExecutor } from '../version/with_triggers_disabled.js';
import { read_column_users } from './column-users.js';

const CHANGE = 'INSERT INTO "rx$rx_change"';
const NONE = { indexes: [], platformTriggers: [], others: [] };

describe('read_column_users', () => {
  let db: RealSqliteDatabase;
  beforeEach(async () => {
    db = await createRealSqliteDatabase();
    db.exec(`
      CREATE TABLE "app$note" ("id" TEXT PRIMARY KEY, "title" TEXT, "legacy" TEXT, "desc" TEXT, "end" TEXT);
      CREATE TABLE "app$folder" ("id" TEXT PRIMARY KEY, "legacy" TEXT);
      CREATE TABLE "archive" ("id" TEXT, "title" TEXT, "legacy" TEXT, "desc" TEXT, "end" TEXT);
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
    const statements =
      'CREATE INDEX "newest" ON "app$note" ("title" DESC);' + trigger('BEGIN SELECT CASE WHEN 1 THEN 2 END; END');
    expect(await users_after(statements, 'desc')).toEqual(NONE);
    expect(await users_after('', 'end')).toEqual(NONE);
    expect(await users_after(trigger('BEGIN SELECT NEW."end"; END', 'app$note', 'reads'), 'end')).toEqual({
      ...NONE,
      others: ['trigger reads']
    });
  });

  it.each([
    ['读它', 'WHEN NEW.legacy = 1 BEGIN SELECT 1; END', 'app$note'],
    ['写它', 'BEGIN UPDATE "app$note" SET legacy = 1; END', 'app$note'],
    ['从别的表上写它', 'BEGIN UPDATE app$note SET "legacy" = 1; END', 'app$folder'],
    ['从别的表上插行', 'BEGIN INSERT INTO app$note(id, legacy) VALUES (1, 2); END', 'app$folder']
  ])('应用自己的触发器用着这一列，%s', async (_how, body, table) => {
    expect(await users_after(trigger(body, table))).toEqual({ ...NONE, others: ['trigger audit'] });
  });

  it.each([
    ['抄整行', 'BEGIN INSERT INTO archive SELECT * FROM "app$note" WHERE id = NEW.id; END', 'app$note', true],
    ['从别的表上抄整行', 'BEGIN INSERT INTO archive SELECT * FROM "app$note"; END', 'app$folder', true],
    ['数行数', 'BEGIN INSERT INTO archive(id) SELECT count(*) FROM "app$note"; END', 'app$note', false],
    ['别的表上抄别的表', 'BEGIN INSERT INTO "app$folder" SELECT * FROM "app$folder"; END', 'app$folder', false]
  ])('应用自己的触发器里有 `*`，%s', async (_how, body, table, isUsing) => {
    expect((await users_after(trigger(body, table))).others).toEqual(isUsing ? ['trigger audit'] : []);
  });

  it('没用这一列的触发器、别的表的同名列：不算', async () => {
    expect(await users_after(trigger('BEGIN SELECT 1; END', 'app$note', 'legacy'))).toEqual(NONE);
    expect(await users_after(trigger('BEGIN UPDATE "app$folder" SET legacy = 1; END', 'app$folder'))).toEqual(NONE);
  });

  it('视图用着这一列：算；只用别的列的、用 `*` 的不算', async () => {
    const views = `
      CREATE VIEW "reads" AS SELECT legacy FROM "app$note";
      CREATE VIEW "titles" AS SELECT title FROM "app$note";
      CREATE VIEW "everything" AS SELECT * FROM "app$note";
    `;
    expect(await users_after(views)).toEqual({ ...NONE, others: ['view reads'] });
  });

  it('平台自己的触发器跟着列删，用不着这一列的留着', async () => {
    const platform = [
      trigger(`BEGIN ${CHANGE} (a) VALUES (NEW."legacy"); END`, 'app$note', 'app$note_update'),
      trigger('BEGIN INSERT INTO "archive"("legacy") VALUES (NEW."legacy"); END', 'app$note', '_fts_app$note_au'),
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
  });

  it('应用自己往变更日志里写的触发器，名字不是平台那样的：不替应用删', async () => {
    const own = trigger(`BEGIN ${CHANGE} (a) VALUES (NEW."legacy"); END`);
    expect((await users_after(own)).others).toEqual(['trigger audit']);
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
