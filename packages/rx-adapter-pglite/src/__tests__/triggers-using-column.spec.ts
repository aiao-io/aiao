/**
 * @fileoverview 删列之前查谁用着它（US-045）：应用自己的触发器提到这张表、这一列的都要让开，在真实 PostgreSQL 上读。
 */
import { Entity, EntityBase, getEntityMetadata, PropertyType, WorktreeTableSet } from '@aiao/rx';
import { PGlite } from '@electric-sql/pglite';
import { live } from '@electric-sql/pglite/live';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildFtsTriggersSql } from '../fts/build-fts-triggers.js';
import { generateNotifyFunctionSQL, generateNotifyTriggerSQL } from '../table/notify_function_sql.js';
import { triggersUsingColumn } from '../table/triggers-using-column.js';

@Entity({
  name: 'Note',
  namespace: 'app',
  tableName: 'note',
  properties: [{ name: 'title', type: PropertyType.string }]
})
class Note extends EntityBase {}

const LONG = `supplier_${'x'.repeat(60)}`;

describe('triggersUsingColumn', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      CREATE SCHEMA app;
      CREATE TABLE app.note (id text, title text, legacy text, "end" text, close text, "${LONG}" text);
      CREATE TABLE app.note_tag (id text, title text);
      CREATE TABLE app.log (id text);
    `);
  });
  afterAll(() => db.close());
  beforeEach(() => db.exec('DROP FUNCTION IF EXISTS app.audit() CASCADE'));

  const read = (column = 'legacy') => triggersUsingColumn(db, getEntityMetadata(Note), column, WorktreeTableSet.MAIN);
  const trigger = (body: string, table = 'note', options = '', args = ''): string => `
    CREATE FUNCTION app.audit() RETURNS trigger AS $$ DECLARE kept record; BEGIN ${body}; RETURN NEW; END; $$ LANGUAGE plpgsql;
    CREATE TRIGGER audit AFTER UPDATE ON app.${table} FOR EACH ROW ${options} EXECUTE FUNCTION app.audit(${args});
  `;

  it.each([
    ['抄触发的那一行', 'INSERT INTO app.log VALUES (NEW.*)'],
    ['经过变量抄', 'kept := NEW; INSERT INTO app.log VALUES (kept.*)'],
    ['拼出来的语句', `EXECUTE 'INSERT INTO app.log SELECT ($1).*' USING NEW`],
    [
      '表名用 TG_TABLE_NAME 拼',
      `EXECUTE format('INSERT INTO app.%I SELECT ($1).*', TG_TABLE_NAME || '_archive') USING NEW`
    ],
    ['只比较整行', 'IF NEW.* IS DISTINCT FROM OLD.* THEN PERFORM 1; END IF'],
    ['把整行转成 JSON', 'PERFORM to_jsonb(NEW.*)'],
    ['逐行看', 'FOR kept IN SELECT * FROM app.note LOOP PERFORM 1; END LOOP'],
    ['与归档的比', 'IF EXISTS (SELECT NEW.* EXCEPT SELECT * FROM app.log) THEN PERFORM 1; END IF'],
    ['只看有没有', 'IF EXISTS (SELECT * FROM app.log) THEN PERFORM 1; END IF'],
    ['什么也没用', 'PERFORM 1']
  ])('应用自己的触发器建在这张表上，%s：要让开', async (_how, body) => {
    await db.exec(trigger(body));
    expect(await read()).toEqual({ platform: [], appObjects: ['trigger audit on app.note'] });
  });

  it.each([
    ['函数里', trigger('INSERT INTO app.note (id) VALUES (NEW.id)', 'note_tag')],
    ['带引号、大写', trigger('PERFORM 1 FROM "app"."note"; PERFORM NOTE', 'note_tag')],
    ['文本里', trigger(`EXECUTE 'TABLE app.note'`, 'note_tag')],
    ['函数的参数里', trigger('PERFORM 1', 'note_tag', '', `'note'`)],
    ['触发的条件里', trigger('PERFORM 1', 'note_tag', `WHEN (NEW.title = 'note')`)],
    ['只提到这一列', trigger(`PERFORM NEW.title AS legacy`, 'note_tag')]
  ])('应用自己的触发器在别的表上，%s提到了：要让开', async (_how, sql) => {
    await db.exec(sql);
    expect((await read()).appObjects).toEqual(['trigger audit on app.note_tag']);
  });

  it.each([
    ['close', '在 CASE 里像语句的开头', 'PERFORM CASE WHEN true THEN close ELSE id END FROM app.note_tag'],
    ['end', '是 plpgsql 的词，函数并没有用它', 'PERFORM 1']
  ])('列 %s %s：在别的表上也认得出，要让开', async (column, _how, body) => {
    await db.exec(trigger(body, 'note_tag'));
    expect((await read(column)).appObjects).toEqual(['trigger audit on app.note_tag']);
  });

  it('在别的表上，没有提到的、名字只是开头一样的：不算', async () => {
    await db.exec(trigger('INSERT INTO app.log SELECT id FROM app.note_tag', 'note_tag'));
    expect(await read()).toEqual({ platform: [], appObjects: [] });
  });

  it('列名超过 63 字节，存进库里截短了：函数里写着全名也认得出', async () => {
    await db.exec(trigger(`PERFORM '${LONG}'`, 'note_tag'));
    expect((await read(LONG)).appObjects).toEqual(['trigger audit on app.note_tag']);
  });

  it('平台自己的：用着这一列的跟着删，没用到的留着；列名是 plpgsql 的词也分得清', async () => {
    await db.exec(`
      CREATE FUNCTION app.log_change() RETURNS trigger AS $$ BEGIN
        INSERT INTO "rx"."rx_change" (patch) VALUES (NEW."legacy"); RETURN NEW;
      END; $$ LANGUAGE plpgsql;
      CREATE TRIGGER note_change_trigger AFTER UPDATE ON app.note FOR EACH ROW EXECUTE FUNCTION app.log_change();
      ${buildFtsTriggersSql('note', [{ name: 'title', isArray: false }], { schema: 'app' })}
    `);

    expect(await read()).toEqual({ platform: ['note_change_trigger'], appObjects: [] });
    expect(await read('title')).toEqual({ platform: ['note__fts_trg'], appObjects: [] });
    expect(await read('end')).toEqual({ platform: [], appObjects: [] });
  });

  it('搜索插件的触发器在表名很长的表上，名字截短了：还是平台自己的，不挡着别的表删列', async () => {
    const table = `delivery_${'x'.repeat(50)}`;
    await db.exec(`CREATE TABLE app.${table} (title text);
      ${buildFtsTriggersSql(table, [{ name: 'title', isArray: false }], { schema: 'app' })}`);

    expect((await read('title')).appObjects).toEqual([]);
    await db.exec(`DROP TABLE app.${table}`);
  });
});

it('系统表上的通知触发器是平台自己的：函数里有和列同名的字，也不挡着删列', async () => {
  const db = new PGlite();
  await db.exec(
    'CREATE SCHEMA rx; CREATE TABLE rx.rx_change (id text); CREATE SCHEMA app; CREATE TABLE app.note ("end" text)'
  );
  await db.exec(`${generateNotifyFunctionSQL()}\n${generateNotifyTriggerSQL('rx_change')}`);
  expect((await db.query('SELECT 1 FROM pg_trigger')).rows).toHaveLength(1);

  const found = await triggersUsingColumn(db, getEntityMetadata(Note), 'end', WorktreeTableSet.MAIN);

  expect(found).toEqual({ platform: [], appObjects: [] });
  await db.close();
});

it('`liveQuery()` 在查过的表上留下的触发器是平台自己的：没用到任何一列，不挡着删列', async () => {
  const db = await PGlite.create({ extensions: { live } });
  await db.exec('CREATE SCHEMA app; CREATE TABLE app.note (id text, title text, legacy text)');
  const { unsubscribe } = await db.live.query('SELECT title FROM app.note');
  await unsubscribe();
  const { rows } = await db.query<{ tgname: string }>('SELECT tgname FROM pg_trigger');
  expect(rows).toEqual([{ tgname: expect.stringMatching(/^_notify_trigger_\d+_\d+$/) }]);

  const found = await triggersUsingColumn(db, getEntityMetadata(Note), 'legacy', WorktreeTableSet.MAIN);

  expect(found).toEqual({ platform: [], appObjects: [] });
  await db.close();
});
