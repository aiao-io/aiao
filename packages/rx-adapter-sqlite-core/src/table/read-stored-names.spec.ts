/**
 * @fileoverview 迁移前后库里有哪些索引，不见了的那个是哪条声明的：在真实 SQLite 上读。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRealSqliteDatabase, type RealSqliteDatabase } from '../__tests__/fixtures/real-sqlite.js';
import type { SqlExecutor } from '../version/with_triggers_disabled.js';
import type { DeclaredIndex } from './create_table_sql.js';
import { lost_under_other_names, read_stored_names } from './read-stored-names.js';

const declare = (name: string, columns: readonly string[], options: Partial<DeclaredIndex> = {}): DeclaredIndex => ({
  name: `idx_app$memo_${name}`,
  columns,
  unique: true,
  normalized: false,
  ofColumn: false,
  drop: '',
  create: '',
  ...options
});

describe('lost_under_other_names', () => {
  let db: RealSqliteDatabase;
  beforeEach(async () => {
    db = await createRealSqliteDatabase();
    db.exec('CREATE TABLE "app$memo" ("title" TEXT, "Name" TEXT, "legacy" TEXT)');
  });
  afterEach(() => db.close());

  const executor = {
    execute: async (sql: string) => ({ results: [{ columns: [], rows: db.all(sql) }] })
  } as unknown as SqlExecutor;
  /** 先跑 `before`，再跑 `migrated`，看丢了哪些声明 */
  const lost = async (declared: readonly DeclaredIndex[], before: string, migrated: string): Promise<string[]> => {
    if (before) db.exec(before);
    const stored = await read_stored_names(executor);
    if (migrated) db.exec(migrated);
    const after = await read_stored_names(executor);
    return lost_under_other_names('app$memo', declared, stored, after).map(({ name }) => name);
  };
  const unique = (name: string, columns: string, table = 'app$memo') =>
    `CREATE UNIQUE INDEX "${name}" ON "${table}" (${columns});`;

  it('名字还带着更早的表名的索引不见了：按结尾认是哪个声明，对得上几个就算几个', async () => {
    const declared = [declare('key', ['title']), declare('title_key', ['title'])];

    expect(
      await lost(declared, unique('idx_app$Note_Title_Key', 'title'), 'DROP INDEX "idx_app$Note_Title_Key"')
    ).toEqual(['idx_app$memo_key', 'idx_app$memo_title_key']);
    expect(await lost(declared, unique('idx_app$note_key', 'title'), 'DROP INDEX "idx_app$note_key"')).toEqual([
      'idx_app$memo_key'
    ]);
  });

  it.each([
    ['改名之前、之后的名字都对得上', 'idx_app$memo_item_id'],
    ['库里没有主键的索引，不知道表以前叫什么', 'by_id']
  ])('几个声明的结尾都对得上，%s：分不清，都算丢了', async (_what, primaryKey) => {
    const declared = [
      declare('id', ['id'], { ofColumn: true }),
      declare('sku', ['title']),
      declare('item_sku', ['Name', 'title'])
    ];
    db.exec(`ALTER TABLE "app$memo" ADD COLUMN "id" TEXT; ${unique(primaryKey, 'id')}`);
    const former =
      unique('idx_app$memo_item_sku', 'title, legacy') + unique('idx_app$memo_item_item_sku', '"Name", title');

    expect(await lost(declared, former, 'DROP INDEX "idx_app$memo_item_sku"')).toContain('idx_app$memo_sku');
  });

  it('索引少了被删掉的那一列：还是同一个声明', async () => {
    const before = unique('idx_app$note_pair', 'title, legacy');
    expect(await lost([declare('pair', ['title'])], before, 'DROP INDEX "idx_app$note_pair"')).toEqual([
      'idx_app$memo_pair'
    ]);
  });

  it('归一化的索引也认得出管哪几列', async () => {
    const before = unique('idx_app$note_ci', `lower(COALESCE(CAST("Name" AS TEXT), ''))`);
    const declared = [declare('ci', ['Name'], { normalized: true })];
    expect(await lost(declared, before, 'DROP INDEX "idx_app$note_ci"')).toEqual(['idx_app$memo_ci']);
  });

  it.each([
    ['管的是别的列', declare('name', ['Name'], { ofColumn: true }), unique('idx_app$note_user_name', 'legacy')],
    ['单列的多管了一列', declare('name', ['Name'], { ofColumn: true }), unique('idx_app$note_name', '"Name", legacy')],
    ['原来不是唯一的', declare('name', ['Name']), unique('idx_app$note_name', '"Name"').replace('UNIQUE ', '')],
    ['名字对不上', declare('name', ['Name']), unique('by_title', '"Name"')]
  ])('结尾碰巧一样的不算，%s', async (_how, declared, before) => {
    const [, name] = /INDEX "([^"]+)"/.exec(before)!;
    expect(await lost([declared], before, `DROP INDEX "${name}"`)).toEqual([]);
  });

  it('留着名字换成了别的列：还是同一个声明', async () => {
    const before = unique('idx_app$note_pair', 'title, legacy');
    expect(await lost([declare('pair', ['title', 'Name'])], before, 'DROP INDEX "idx_app$note_pair"')).toEqual([
      'idx_app$memo_pair'
    ]);
  });

  describe('去掉结尾剩下的是表名又多出一段', () => {
    const primaryKey = declare('id', ['id'], { ofColumn: true });
    const pair = declare('pair', ['title']);
    const longer = 'idx_app$memo_user_pair';
    beforeEach(() => db.exec('ALTER TABLE "app$memo" ADD COLUMN "id" TEXT'));

    it('主键的索引里写着，表从建好就叫这个名字：是名字更长的另一个索引', async () => {
      const before = unique('idx_app$memo_id', 'id') + unique(longer, 'title');
      expect(await lost([primaryKey, pair], before, `DROP INDEX "${longer}"`)).toEqual([]);
    });

    it('这一次才改名，之前一直叫建表时的名字：也是另一个索引', async () => {
      const before = unique('idx_app$draft_id', 'id') + unique('idx_app$draft_user_pair', 'title');
      const rename = 'DROP INDEX "idx_app$draft_user_pair"; ALTER TABLE "app$draft" RENAME TO "app$memo"';
      db.exec('ALTER TABLE "app$memo" RENAME TO "app$draft"');
      expect(await lost([primaryKey, pair], before.replaceAll('ON "app$memo"', 'ON "app$draft"'), rename)).toEqual([]);
    });

    it('没有主键的索引，不知道表以前叫什么：算它丢了', async () => {
      const before = unique(longer, 'title, legacy');
      expect(await lost([pair], before, `DROP INDEX "${longer}"`)).toEqual(['idx_app$memo_pair']);
    });

    it.each(['idx_app$note_item_pair', longer])('以前改过名，中间叫过什么不知道，%s：算它丢了', async index => {
      const before = unique('idx_app$note_id', 'id') + unique(index, 'title, legacy');
      expect(await lost([primaryKey, pair], before, `DROP INDEX "${index}"`)).toEqual(['idx_app$memo_pair']);
    });
  });

  it('条件唯一索引现在声明成普通的，名字一样：认得出，换了列也算；字段自己的唯一不算', async () => {
    const drop = (name: string) => `DROP INDEX "${name}"`;
    db.exec(`ALTER TABLE "app$memo" ADD COLUMN "id" TEXT; ${unique('idx_app$memo_id', 'id')}`);
    const declared = [declare('by_title', ['title']), declare('id', ['id'], { ofColumn: true })];

    const [own, longer] = ['uq_memo_by_title_0123abcd', 'uq_memo_user_by_title_0123abcd'];
    expect(await lost(declared, unique(own, 'title'), drop(own))).toEqual(['idx_app$memo_by_title']);
    expect(await lost(declared, unique(own, 'legacy'), drop(own))).toEqual(['idx_app$memo_by_title']);
    expect(await lost(declared, unique(longer, 'title'), drop(longer))).toEqual([]);
    const ofColumn = [declare('by_title', ['title'], { ofColumn: true })];
    expect(await lost(ofColumn, unique(own, 'title'), drop(own))).toEqual([]);
  });

  it('表这一次也改了名：按根页认出是同一张', async () => {
    db.exec('DROP TABLE "app$memo"; CREATE TABLE "app$draft" ("title" TEXT)');
    const before = unique('idx_app$note_key', 'title', 'app$draft');
    const rename = 'DROP INDEX "idx_app$note_key"; ALTER TABLE "app$draft" RENAME TO "app$memo"';

    expect(await lost([declare('key', ['title'])], before, rename)).toEqual(['idx_app$memo_key']);
  });

  it('还在的、现在已经有同名声明的、别的表上的、新建的表：不算丢', async () => {
    const declared = [declare('key', ['title'])];
    const former = unique('idx_app$note_key', 'title');

    expect(await lost(declared, former, '')).toEqual([]);
    expect(await lost(declared, '', `DROP INDEX "idx_app$note_key"; ${unique('idx_app$memo_key', 'title')}`)).toEqual(
      []
    );
    db.exec(`DROP INDEX "idx_app$memo_key"; CREATE TABLE "app$note" ("title" TEXT)`);
    const elsewhere = unique('idx_app$note_key', 'title', 'app$note');
    expect(await lost(declared, elsewhere, 'DROP INDEX "idx_app$note_key"')).toEqual([]);
    db.exec('DROP TABLE "app$memo"');
    expect(await lost(declared, '', 'CREATE TABLE "app$memo" ("title" TEXT)')).toEqual([]);
  });
});
