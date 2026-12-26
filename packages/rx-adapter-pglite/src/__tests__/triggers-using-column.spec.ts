/**
 * @fileoverview 删列之前查谁用着它（US-045）：应用自己的触发器只能看函数的文字，在真实 PostgreSQL 上读。
 */
import { Entity, EntityBase, getEntityMetadata, PropertyType, WorktreeTableSet } from '@aiao/rx';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { triggersUsingColumn } from '../table/triggers-using-column.js';

@Entity({
  name: 'Note',
  namespace: 'app',
  tableName: 'note',
  properties: [{ name: 'title', type: PropertyType.string }]
})
class Note extends EntityBase {}

const WORDS = ['begin', 'return', 'new', 'if', 'end', 'loop', 'raise', 'exception', 'declare'];

describe('triggersUsingColumn', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      CREATE SCHEMA app;
      CREATE TABLE app.note (id text, title text, legacy text, ${WORDS.map(word => `"${word}" text`).join(', ')});
      CREATE TABLE app.note_tag (id text, title text);
      CREATE TABLE app.log (id text);
    `);
  });
  afterAll(() => db.close());
  beforeEach(() => db.exec('DROP FUNCTION IF EXISTS app.audit() CASCADE'));

  const users = async (column: string, body: string, table = 'note'): Promise<readonly string[]> => {
    await db.exec(`
      CREATE FUNCTION app.audit() RETURNS trigger AS $$ ${body} $$ LANGUAGE plpgsql;
      CREATE TRIGGER audit AFTER UPDATE ON app.${table} FOR EACH ROW EXECUTE FUNCTION app.audit();
    `);
    const found = await triggersUsingColumn(db, getEntityMetadata(Note), column, WorktreeTableSet.MAIN);
    expect(found.platform).toEqual([]);
    return found.others;
  };
  const body = (statements: string): string => `DECLARE kept record; BEGIN ${statements}; RETURN NEW; END;`;

  it.each([
    ['抄触发的那一行', 'INSERT INTO app.log VALUES (NEW.*)', 'note'],
    ['抄整张表', 'INSERT INTO app.log SELECT * FROM app.note', 'note_tag'],
    ['前面还有别的列', 'INSERT INTO app.log SELECT now(), * FROM app.note', 'note_tag'],
    ['TABLE 的写法', 'INSERT INTO app.log TABLE app.note', 'note_tag'],
    ['别名', 'INSERT INTO app.log SELECT n.* FROM app.note AS n', 'note_tag'],
    ['先取出来的行', 'SELECT * INTO kept FROM app.note; INSERT INTO app.log VALUES (kept.*)', 'note_tag'],
    ['先查出来再插', 'WITH n AS (SELECT * FROM app.note) INSERT INTO app.log SELECT * FROM n', 'note_tag'],
    ['文本里的语句，中间有分号', `EXECUTE 'SELECT 1; INSERT INTO app.log SELECT * FROM app.note'`, 'note_tag'],
    ['整行赋值', 'UPDATE app.log SET (id) = (SELECT * FROM app.note)', 'note_tag'],
    ['插行不写列名', `INSERT INTO app.note VALUES ('a')`, 'note_tag'],
    ['带引号的表名，用查询插行', `INSERT INTO "app"."note" (SELECT 'a')`, 'note_tag'],
    ['有别名也不写列名', `INSERT INTO app.note AS n SELECT 'a'`, 'note_tag']
  ])('靠着这张表有几列的，%s：算用着', async (_how, statements, table) => {
    expect(await users('legacy', body(statements), table)).toEqual(['audit']);
  });

  it.each([
    ['只看有没有', 'IF EXISTS (SELECT * FROM app.note) THEN INSERT INTO app.log VALUES (1); END IF', 'note'],
    ['插行时只看有没有', 'INSERT INTO app.log SELECT 1 WHERE EXISTS (SELECT * FROM app.note)', 'note'],
    ['数行数', 'INSERT INTO app.log SELECT count(*) FROM app.note', 'note'],
    ['乘号', 'INSERT INTO app.log SELECT 2 * length(title) FROM app.note', 'note'],
    ['抄别的表', 'INSERT INTO app.log SELECT * FROM app.note_tag', 'note'],
    ['抄别的表的触发行', 'INSERT INTO app.log VALUES (NEW.*)', 'note_tag'],
    ['别的表的别名', 'INSERT INTO app.log SELECT t.* FROM app.note_tag AS t', 'note'],
    ['抄进这张表，写了列名', 'INSERT INTO app.note (id, title) SELECT * FROM app.note_tag', 'note_tag'],
    ['注释里的', '/* INSERT INTO app.log SELECT * FROM app.note */ PERFORM 1', 'note']
  ])('不靠着这张表有几列的，%s：不算', async (_how, statements, table) => {
    expect(await users('legacy', body(statements), table)).toEqual([]);
  });

  const SYNTAX = `
    DECLARE row record;
    BEGIN
      -- 逐行看
      FOR row IN SELECT title FROM app.note LOOP
        IF row.title = '' THEN RAISE EXCEPTION '空'; END IF;
      END LOOP;
      <<inner>> BEGIN NEW.title := 'x'; END;
      RETURN NEW;
    END;
  `;

  it.each(WORDS)('列名是 plpgsql 自己的词 %s：语法里的不算', async word => {
    expect(await users(word, SYNTAX)).toEqual([]);
  });

  it.each([
    ['begin', 'UPDATE app.note SET begin = 1'],
    ['if', 'NEW.if := 1'],
    ['return', 'NEW."return" := 1'],
    ['new', 'NEW.new := 1'],
    ['raise', 'UPDATE app.note SET title = raise'],
    ['legacy', `UPDATE app.note SET title = CASE WHEN true THEN legacy END`]
  ])('列名是 %s，语句里真用着它：算', async (column, statement) => {
    expect(await users(column, body(statement))).toEqual(['audit']);
  });
});
