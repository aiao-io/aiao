/**
 * @fileoverview 给旧库补列时，新列的外键约束或唯一索引要用的名字还被旧的占着（US-045）。
 *
 * 约束与索引的名字由表名加关系名、字段名拼成。数据库给列改名时不改它们的名字，去掉声明时也不删它们；应用再用回旧名字，
 * 就会撞上。旧的那个还管着别的列的，要让开而不是删掉，否则那一列从此没人管，也不报错。
 */
import {
  AiaoRx,
  type AiaoRxColumnDrift,
  AiaoRxColumnDriftError,
  cloneEntityClasses,
  Entity,
  EntityBase,
  type EntityType,
  type IAiaoRxAdapter,
  type LocalAiaoRxAdapter,
  type MigrationExecutor,
  type MigrationType,
  PropertyType,
  RelationKind,
  SyncType
} from '@aiao/rx';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { migration, REOPENABLE_LOCALS, stopReopenableLocals } from './reopenable-locals.js';

const NOTE = { name: 'Note', namespace: 'app', tableName: 'note' } as const;
const TITLE = { name: 'title', type: PropertyType.string } as const;

@Entity({
  name: 'Folder',
  namespace: 'app',
  tableName: 'folder',
  properties: [{ name: 'label', type: PropertyType.string }]
})
class Folder extends EntityBase {}

const toFolder = (name: string, options: object = {}) =>
  ({
    name,
    kind: RelationKind.MANY_TO_ONE,
    mappedEntity: 'Folder',
    mappedNamespace: 'app',
    mappedProperty: 'id',
    nullable: true,
    onDelete: 'SET NULL',
    ...options
  }) as never;

/** 指向文件夹的几个关系，一个一列 */
const noteIn = (...relations: (string | [string, object])[]): EntityType => {
  @Entity({
    ...NOTE,
    properties: [TITLE],
    relations: relations.map(relation => (typeof relation === 'string' ? toFolder(relation) : toFolder(...relation)))
  })
  class NoteInFolders extends EntityBase {}
  return NoteInFolders;
};

const ONE_TO_ONE = { kind: RelationKind.ONE_TO_ONE };

/** 每个字段都是可空、唯一的文本 */
const noteWith = (fields: readonly (Uncapitalize<string> | object)[], options: object = {}): EntityType => {
  @Entity({
    ...NOTE,
    properties: [
      TITLE,
      ...fields.map(field =>
        typeof field === 'string' ?
          ({ name: field, type: PropertyType.string, nullable: true, unique: true } as const)
        : (field as never)
      )
    ],
    ...options
  })
  class NoteWithFields extends EntityBase {}
  return NoteWithFields;
};

/** 名为 `code` 的普通索引，建在 `title` 上 */
const NoteByCode = noteWith([], { indexes: [{ name: 'code', properties: ['title'] }] });

type Row = Record<string, unknown>;
type Up = (executor: MigrationExecutor, Note: EntityType) => Promise<unknown>;
const ALL = { combinator: 'and', rules: [] } as const;

/** 两种补法：不写迁移由平台补，或者在迁移里用 `addColumn` */
const BOTH_WAYS = [['平台自动补'], ['迁移里 addColumn']] as const;

describe.each(Object.entries(REOPENABLE_LOCALS))(
  '补列时名字还被旧的占着（%s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (name, local) => {
    const isSqlite = name === 'SQLite';
    const opened: AiaoRx[] = [];

    const open = async (dbName: string, Version: EntityType, ups: readonly Up[] = [], others: EntityType[] = []) => {
      const [Note, ...rest] = cloneEntityClasses([Version, Folder, ...others]);
      const migrations: MigrationType[] = ups.map((up, index) =>
        migration(`000${index + 1}-note`, executor => up(executor, Note))
      );
      const rx = new AiaoRx({
        dbName,
        context: { clientId: 'device' },
        entities: [Note, ...rest],
        migrations,
        sync: { type: SyncType.None, local: { adapter: local.adapter } }
      });
      rx.adapter(local.adapter, db => local.create(db) as unknown as IAiaoRxAdapter);
      opened.push(rx);
      const adapter = (await rx.connect(local.adapter)) as unknown as LocalAiaoRxAdapter;
      const save = async (values: Row, EntityType: EntityType = Note): Promise<EntityBase & Row> => {
        const entity = Object.assign(new (EntityType as new () => EntityBase & Row)(), values);
        await entity.save();
        return entity;
      };
      return {
        Folder: rest[0],
        others: rest.slice(1),
        save,
        rows: () =>
          adapter.transaction(
            executor => executor.getRepository(Note).find({ where: ALL, orderBy: [{ field: 'title', sort: 'asc' }] }),
            false
          ) as Promise<(EntityBase & Row)[]>,
        query: (sql: string) => adapter.transaction(executor => executor.query(sql), false)
      };
    };
    const closeAll = async (): Promise<void> => {
      for (const rx of opened.splice(0)) await rx.disconnectAll();
    };
    afterEach(closeAll);

    const newLibrary = () => `entity-names-${crypto.randomUUID()}`;
    const table = isSqlite ? '"app$note"' : '"app"."note"';
    /** 字段或关系自己的唯一索引 */
    const ownIndex = (field: string) => (isSqlite ? `"idx_app$note_${field}"` : `"app"."idx_app_note_${field}"`);

    /** 照文档改列名：先摘掉变更触发器。索引与外键约束的旧名字留着 */
    const rename =
      (...columns: readonly (readonly [string, string])[]): Up =>
      async executor => {
        if (!isSqlite) await executor.query('SET CONSTRAINTS ALL IMMEDIATE');
        for (const event of isSqlite ? ['insert', 'update', 'delete'] : []) {
          await executor.query(`DROP TRIGGER IF EXISTS "app$note_${event}"`);
        }
        if (!isSqlite) await executor.query(`DROP TRIGGER IF EXISTS "note_change_trigger" ON ${table}`);
        for (const [from, to] of columns)
          await executor.query(`ALTER TABLE ${table} RENAME COLUMN "${from}" TO "${to}"`);
        if (!isSqlite) await executor.query('SET CONSTRAINTS ALL DEFERRED');
      };
    const addColumn =
      (column: string, type: PropertyType.string | PropertyType.uuid = PropertyType.string): Up =>
      (executor, Note) =>
        executor.addColumn(Note, { name: column, type });

    const driftOf = async (opening: Promise<unknown>): Promise<readonly AiaoRxColumnDrift[]> => {
      const error = await opening.catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(AiaoRxColumnDriftError);
      await closeAll();
      return (error as AiaoRxColumnDriftError).drifts;
    };
    /** 把报错给的语句原样放进迁移；没有语句的照它说的用 `addColumn` */
    const followTheError =
      (drifts: readonly AiaoRxColumnDrift[]): Up =>
      async (executor, Note) => {
        for (const { column, statements } of drifts.flatMap(({ missing }) => missing)) {
          if (statements.length === 0) await addColumn(column)(executor, Note);
          for (const sql of statements) await executor.query(sql);
        }
      };

    describe('外键约束', () => {
      /** 上一版留下的库：一条笔记在 `relation` 指的文件夹里 */
      const noteInFolder = async (Version: EntityType, column: string) => {
        const dbName = newLibrary();
        const library = await open(dbName, Version);
        const folder = await library.save({ label: '文件夹' }, library.Folder);
        await library.save({ title: '旧笔记', [column]: folder.id });
        await closeAll();
        return dbName;
      };

      /** 每个外键列都写不进找不到的文件夹，删掉文件夹时都跟着变空 */
      const expectForeignKeys = async (library: Awaited<ReturnType<typeof open>>, columns: readonly string[]) => {
        for (const column of columns) {
          await expect(library.save({ title: '悬空', [column]: crypto.randomUUID() }), column).rejects.toThrow();
        }
        const folder = await library.save({ label: '要删的' }, library.Folder);
        const values = Object.fromEntries(columns.map(column => [column, folder.id]));
        await library.save({ title: '跟着变', ...values });
        await folder.remove();
        const note = (await library.rows()).find(({ title }) => title === '跟着变');
        expect(note).toMatchObject(Object.fromEntries(columns.map(column => [column, null])));
      };

      const constraintsOf = async (library: Awaited<ReturnType<typeof open>>) =>
        (
          await library.query(
            `SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'app.note'::regclass AND contype = 'f' ORDER BY conname`
          )
        ).rows;

      it.each(
        BOTH_WAYS.flatMap(([how]) => [
          [how, '同一次升级里改名'],
          [how, '上一版就改了名']
        ])
      )('关系改了名，新关系又叫旧名字：%s，%s，两列的外键都在', async (how, when) => {
        const dbName = await noteInFolder(noteIn('folder'), 'folderId');
        const ups = [
          rename(['folderId', 'parentId']),
          ...(how === '平台自动补' ? [] : [addColumn('folderId', PropertyType.uuid)])
        ];
        if (when === '上一版就改了名') {
          await open(dbName, noteIn('parent'), ups.slice(0, 1));
          await closeAll();
        }

        const library = await open(dbName, noteIn('parent', 'folder'), ups);

        const [note] = await library.rows();
        expect(note).toMatchObject({ title: '旧笔记', parentId: expect.any(String), folderId: null });
        await expectForeignKeys(library, ['parentId', 'folderId']);
        if (isSqlite) return;
        const fresh = await open(newLibrary(), noteIn('parent', 'folder'));
        expect(await constraintsOf(library)).toEqual(await constraintsOf(fresh));
      });

      it('一连几个关系依次改名，空出来的名字给了新关系：每一列的外键都在', async () => {
        const dbName = await noteInFolder(noteIn('folder', 'parent'), 'folderId');

        const library = await open(dbName, noteIn('parent', 'ancestor', 'folder'), [
          rename(['parentId', 'ancestorId'], ['folderId', 'parentId'])
        ]);

        await expectForeignKeys(library, ['parentId', 'ancestorId', 'folderId']);
      });

      it('新关系是必填的：照抄报错给的语句就能补上，两列的外键都在', async () => {
        const dbName = await noteInFolder(noteIn('folder'), 'folderId');
        const Version = noteIn('parent', ['folder', { nullable: false }]);
        const drifts = await driftOf(open(dbName, Version, [rename(['folderId', 'parentId'])]));

        const library = await open(dbName, Version, [rename(['folderId', 'parentId']), followTheError(drifts)]);

        const folder = await library.save({ label: '另一个' }, library.Folder);
        await expect(library.save({ title: '一', folderId: crypto.randomUUID() })).rejects.toThrow();
        await expect(
          library.save({ title: '二', folderId: folder.id, parentId: crypto.randomUUID() })
        ).rejects.toThrow();
        await library.save({ title: '三', folderId: folder.id, parentId: folder.id });
      });

      it('报错给的语句取自从第一版升上来的库：上一版才装的库也能照抄，两列的外键都在', async () => {
        const ups = [rename(['folderId', 'parentId'])];
        const Version = noteIn('parent', ['folder', { nullable: false }]);
        const drifts = await driftOf(open(await noteInFolder(noteIn('folder'), 'folderId'), Version, ups));
        const dbName = newLibrary();
        await open(dbName, noteIn('parent'), ups);
        await closeAll();

        const library = await open(dbName, Version, [...ups, followTheError(drifts)]);

        const { id } = await library.save({ label: '文件夹' }, library.Folder);
        await library.save({ title: '一', folderId: id, parentId: id });
        await expect(library.save({ title: '二', folderId: crypto.randomUUID() })).rejects.toThrow();
        await expect(library.save({ title: '三', folderId: id, parentId: crypto.randomUUID() })).rejects.toThrow();
      });

      it('一对一的关系改了名，新关系又叫旧名字：两列都还是一对一', async () => {
        const dbName = await noteInFolder(noteIn(['folder', ONE_TO_ONE]), 'folderId');

        const library = await open(dbName, noteIn(['parent', ONE_TO_ONE], ['folder', ONE_TO_ONE]), [
          rename(['folderId', 'parentId'])
        ]);

        const { id } = await library.save({ label: '新的' }, library.Folder);
        await library.save({ title: '一', parentId: id, folderId: id });
        await expect(library.save({ title: '二', parentId: id })).rejects.toThrow();
        await expect(library.save({ title: '三', folderId: id })).rejects.toThrow();
      });
    });

    describe('唯一索引', () => {
      const oldNote = async (Version: EntityType, values: Row = {}) => {
        const dbName = newLibrary();
        await (await open(dbName, Version)).save({ title: '旧笔记', ...values });
        await closeAll();
        return dbName;
      };

      it.each(BOTH_WAYS)('去掉的普通索引与新唯一字段同名：%s，打得开，重复的写不进去', async how => {
        const library = await open(
          await oldNote(NoteByCode),
          noteWith(['code']),
          how === '平台自动补' ? [] : [addColumn('code')]
        );

        expect(await library.rows()).toMatchObject([{ title: '旧笔记', code: null }]);
        await library.save({ title: '一', code: 'same' });
        await expect(library.save({ title: '二', code: 'same' })).rejects.toThrow();
      });

      it('去掉的普通索引与新的一对一关系同名：打得开，同一个文件夹只能用一次', async () => {
        const library = await open(await oldNote(NoteByCode), noteIn(['code', ONE_TO_ONE]));

        const { id } = await library.save({ label: '文件夹' }, library.Folder);
        await library.save({ title: '一', codeId: id });
        await expect(library.save({ title: '二', codeId: id })).rejects.toThrow();
      });

      it('去掉的普通索引与必填的唯一字段同名：照报错说的就能补上', async () => {
        const dbName = await oldNote(NoteByCode);
        const Version = noteWith([{ name: 'code', type: PropertyType.string, unique: true }]);
        const drifts = await driftOf(open(dbName, Version));

        const library = await open(dbName, Version, [followTheError(drifts)]);

        await library.save({ title: '一', code: 'same' });
        await expect(library.save({ title: '二', code: 'same' })).rejects.toThrow();
      });

      it.each(
        BOTH_WAYS.flatMap(([how]) => [
          [how, '同一次升级里改名'],
          [how, '上一版就改了名'],
          [how, '0.0.31 上改了名，新名字的索引没有建过']
        ])
      )('唯一字段改了名，新唯一字段又叫旧名字：%s，%s，两个字段都还是唯一', async (how, when) => {
        const dbName = await oldNote(noteWith(['slug']), { slug: 'first' });
        const ups = [rename(['slug', 'handle']), ...(how === '平台自动补' ? [] : [addColumn('slug')])];
        if (when !== '同一次升级里改名') {
          const { query } = await open(dbName, noteWith(['handle']), ups.slice(0, 1));
          if (when !== '上一版就改了名') await query(`DROP INDEX ${ownIndex('handle')}`);
          await closeAll();
        }

        const library = await open(dbName, noteWith(['handle', 'slug']), ups);

        expect(await library.rows()).toMatchObject([{ handle: 'first', slug: null }]);
        await expect(library.save({ title: '重名', handle: 'first' })).rejects.toThrow();
        await library.save({ title: '新的', handle: 'second', slug: 'first' });
        await expect(library.save({ title: '重名', slug: 'first' })).rejects.toThrow();
      });

      it('唯一字段改了名，又叫旧名字的新字段是必填的：照报错说的补上，两个字段都还是唯一', async () => {
        const dbName = await oldNote(noteWith(['slug']), { slug: 'first' });
        const Version = noteWith(['handle', { name: 'slug', type: PropertyType.string, unique: true }]);
        const drifts = await driftOf(open(dbName, Version, [rename(['slug', 'handle'])]));

        const library = await open(dbName, Version, [rename(['slug', 'handle']), followTheError(drifts)]);

        await library.save({ title: '新的', handle: 'second', slug: 'first' });
        await expect(library.save({ title: '重名', handle: 'first', slug: 'other' })).rejects.toThrow();
        await expect(library.save({ title: '重名', handle: 'third', slug: 'first' })).rejects.toThrow();
      });

      it.each([
        ['从第一版直接升上来的库', '上一版才装的库'],
        ['从第一版直接升上来的库', '0.0.31 上改了名的库'],
        ['上一版才装的库', '0.0.31 上改了名的库'],
        ['0.0.31 上改了名的库', '上一版才装的库']
      ])('报错取自%s，照着写的迁移用在%s上：打得开，两个字段都还是唯一', async (source, used) => {
        const ups = [rename(['slug', 'handle'])];
        const Version = noteWith(['handle', { name: 'slug', type: PropertyType.string, unique: true }]);
        const libraryOf = async (kind: string): Promise<string> => {
          if (kind === '上一版才装的库') {
            const dbName = newLibrary();
            await (await open(dbName, noteWith(['handle']), ups)).save({ title: '旧笔记', handle: 'first' });
            await closeAll();
            return dbName;
          }
          const dbName = await oldNote(noteWith(['slug']), { slug: 'first' });
          if (kind === '从第一版直接升上来的库') return dbName;
          await (await open(dbName, noteWith(['handle']), ups)).query(`DROP INDEX ${ownIndex('handle')}`);
          await closeAll();
          return dbName;
        };
        const drifts = await driftOf(open(await libraryOf(source), Version, ups));

        const library = await open(await libraryOf(used), Version, [...ups, followTheError(drifts)]);

        await library.save({ title: '新的', handle: 'second', slug: 'first' });
        await expect(library.save({ title: '重名', handle: 'first', slug: 'other' })).rejects.toThrow();
        await expect(library.save({ title: '重名', handle: 'third', slug: 'first' })).rejects.toThrow();
      });

      it('唯一字段改了名，现在由归一化的索引管，库里还没有它：同名的新字段补上之后，照样不能重复', async () => {
        const handle = { name: 'handle', type: PropertyType.string, nullable: true };
        const indexes = [{ name: 'handleCi', properties: ['handle'], unique: true, normalized: true }];
        const dbName = await oldNote(noteWith(['slug']), { slug: 'first' });
        const ups = [rename(['slug', 'handle'])];
        const { query } = await open(dbName, noteWith([handle], { indexes }), ups);
        await query(`DROP INDEX ${isSqlite ? '"idx_app$note_handleCi"' : '"app"."idx_note_handleCi"'}`);
        await closeAll();

        const library = await open(dbName, noteWith([handle, 'slug'], { indexes }), ups);

        await library.save({ title: '新的', slug: 'first' });
        await expect(library.save({ title: '重名', handle: 'first' })).rejects.toThrow();
        await expect(library.save({ title: '重名', slug: 'first' })).rejects.toThrow();
      });

      const HANDLE = { name: 'handle', type: PropertyType.string, nullable: true };
      const handleCi = { name: 'handleCi', properties: ['handle'], unique: true, normalized: true };

      it.each([
        ['普通的', false],
        ['归一化的', true]
      ])(
        '同名的唯一索引多了新的一列，原来的规则换了名字照旧声明（%s）：重复的标题还是写不进去',
        async (_kind, normalized) => {
          const byTitle = { properties: ['title'], unique: true, normalized };
          const dbName = await oldNote(noteWith([], { indexes: [{ ...byTitle, name: 'key' }] }));
          const kind = { name: 'kind', type: PropertyType.string, nullable: true };
          const Version = noteWith([kind], {
            indexes: [
              { name: 'key', properties: ['title', 'kind'], unique: true },
              { ...byTitle, name: 'title' }
            ]
          });

          const library = await open(dbName, Version);

          await expect(library.save({ title: '旧笔记', kind: '另一种' })).rejects.toThrow();
          await library.save({ title: '新的' });
        }
      );

      it('归一化唯一索引的字段改了名，0.0.31 上没有建过新名字的索引，旧名字又给了新字段：两个字段都还是唯一', async () => {
        const slug = { name: 'slug', type: PropertyType.string, nullable: true };
        const slugCi = { ...handleCi, name: 'slugCi', properties: ['slug'] };
        const dbName = await oldNote(noteWith([slug], { indexes: [slugCi] }), { slug: 'first' });
        const ups = [rename(['slug', 'handle'])];
        const { query } = await open(dbName, noteWith([HANDLE], { indexes: [handleCi] }), ups);
        await query(`DROP INDEX IF EXISTS ${isSqlite ? '"idx_app$note_handleCi"' : '"app"."idx_note_handleCi"'}`);
        await closeAll();

        const Version = noteWith([HANDLE, slug], { indexes: [handleCi, slugCi] });
        const library = await open(dbName, Version, [...ups, addColumn('slug')]);

        await library.save({ title: '新的', handle: 'second', slug: 'first' });
        await expect(library.save({ title: '重名', handle: 'First', slug: 'x' })).rejects.toThrow();
        await expect(library.save({ title: '重名', handle: 'third', slug: 'FIRST' })).rejects.toThrow();
      });

      it('归一化的唯一索引改管别的列，原来那一列改由字段自己的唯一管：重复的还是写不进去', async () => {
        const titleKey = { name: 'key', properties: ['title'], unique: true, normalized: true };
        const dbName = await oldNote(noteWith([], { indexes: [titleKey] }));
        const kind = { name: 'kind', type: PropertyType.string, nullable: true };

        @Entity({
          ...NOTE,
          properties: [{ ...TITLE, unique: true }, kind as never],
          indexes: [{ name: 'key', properties: ['title', 'kind'], unique: true }]
        })
        class Version extends EntityBase {}
        const library = await open(dbName, Version);

        await expect(library.save({ title: '旧笔记', kind: '另一种' })).rejects.toThrow();
        await library.save({ title: '新的' });
      });

      it('几个归一化的唯一索引轮换了名字：每一列都还是唯一', async () => {
        const [handle, slug, kind] = ['handle', 'slug', 'kind'].map(name => ({
          name,
          type: PropertyType.string,
          nullable: true
        }));
        const key = (name: string, ...properties: string[]) => ({ name, properties, unique: true, normalized: true });
        const dbName = await oldNote(noteWith([handle, slug], { indexes: [key('a', 'handle'), key('b', 'slug')] }), {
          handle: 'h',
          slug: 's'
        });
        const Version = noteWith([handle, slug, kind], {
          indexes: [key('a', 'handle', 'kind'), key('b', 'handle'), key('c', 'slug')]
        });

        const library = await open(dbName, Version, [addColumn('kind')]);

        await expect(library.save({ title: '一', handle: 'H', slug: 'x', kind: 'k' })).rejects.toThrow();
        await expect(library.save({ title: '二', handle: 'x', slug: 'S', kind: 'k' })).rejects.toThrow();
        await library.save({ title: '三', handle: 'x', slug: 'x', kind: 'k' });
      });

      it('改过名的字段早就有一个唯一索引，那个索引后来才声明成归一化的：旧值都是空的，新字段用回旧名字照样打得开', async () => {
        const dbName = newLibrary();
        const { save } = await open(dbName, noteWith(['slug']));
        for (const title of ['一', '二']) await save({ title });
        await closeAll();
        const ups = [rename(['slug', 'handle'])];
        const key = { name: 'handleKey', properties: ['handle'], unique: true };
        for (const indexes of [[key], [{ ...key, normalized: true }]]) {
          await open(dbName, noteWith([HANDLE], { indexes }), ups);
          await closeAll();
        }

        const library = await open(
          dbName,
          noteWith([HANDLE, 'slug'], { indexes: [{ ...key, normalized: true }] }),
          ups
        );

        await library.save({ title: '新的', handle: 'bar', slug: 'Foo' });
        await expect(library.save({ title: '重名', handle: 'bar' })).rejects.toThrow();
        await expect(library.save({ title: '重名', slug: 'Foo' })).rejects.toThrow();
      });

      // SQLite 系列不写 `properties` 的归一化索引建出来是普通的唯一索引，见 `model-definition/indexes.md`
      it.runIf(isSqlite)('没写 properties 的归一化索引：按真正建出来的查重复，旧行都是空的也打得开', async () => {
        const dbName = newLibrary();
        const { save } = await open(dbName, noteWith([]));
        for (const title of ['一', '二']) await save({ title });
        await closeAll();
        const slug = { name: 'slug', type: PropertyType.string, nullable: true };
        const Version = noteWith([slug], { indexes: [{ name: 'slug', unique: true, normalized: true }] });

        const library = await open(dbName, Version, [addColumn('slug')]);

        await library.save({ title: '三', slug: 'a' });
        await expect(library.save({ title: '四', slug: 'a' })).rejects.toThrow();
      });

      // PostgreSQL 的唯一字段按 `bpchar` 比，SQLite 照原样比
      it('唯一的新字段，回填的值只差末尾的空格：PGlite 报错写明实体、索引与办法，SQLite 照样打得开', async () => {
        const dbName = newLibrary();
        const { save } = await open(dbName, noteWith([]));
        for (const title of ['a', 'a ']) await save({ title });
        await closeAll();
        const fill: Up = async (executor, Note) => {
          await addColumn('code')(executor, Note);
          await executor.query(`UPDATE ${table} SET "code" = "title"`);
        };

        const opening = open(dbName, noteWith(['code']), [fill]);

        if (isSqlite) {
          expect(await (await opening).rows()).toHaveLength(2);
          return;
        }
        const error = (await opening.catch((reason: unknown) => reason)) as Error;
        expect(error.message).toContain('建不了 app/Note 的唯一索引 idx_app_note_code');
        expect(error.message).toContain('code 里有 1 组重复的值（末尾的空格不算）');
      });

      /** `slug` 唯一的旧库，两行的值原样不同；改名成 `handle` 之后才声明归一化的索引 */
      const looseHandles = async (values: readonly (string | null)[]) => {
        const dbName = newLibrary();
        const { save } = await open(dbName, noteWith(['slug']));
        for (const slug of values) await save({ title: '旧笔记', slug });
        await closeAll();
        return dbName;
      };

      // PGlite 每次连接都补建声明了的索引，这样的旧数据在声明它的那一版就打不开
      it.runIf(isSqlite).each([
        ['只有大小写不同', ['Foo', 'foo']],
        ['都是空的', [null, null]]
      ])(
        '改过名的字段有自己的唯一索引，后来又声明了归一化的，旧值%s：新字段用回旧名字照样打得开',
        async (_what, values) => {
          const dbName = await looseHandles(values);
          const ups = [rename(['slug', 'handle'])];
          for (const indexes of [[], [handleCi]]) {
            await open(dbName, noteWith(['handle'], { indexes }), ups);
            await closeAll();
          }

          const library = await open(dbName, noteWith(['handle', 'slug'], { indexes: [handleCi] }), ups);

          await library.save({ title: '新的', handle: 'bar', slug: 'Foo' });
          await expect(library.save({ title: '重名', handle: 'bar' })).rejects.toThrow();
          await expect(library.save({ title: '重名', slug: 'Foo' })).rejects.toThrow();
        }
      );

      it.runIf(isSqlite)(
        '改过名的字段还留着一个不再声明的唯一索引，后来又声明了归一化的，旧值只有大小写不同：新字段用回旧名字照样打得开',
        async () => {
          const dbName = newLibrary();
          const slugKey = { name: 'slugKey', properties: ['slug'], unique: true };
          const { save } = await open(dbName, noteWith(['slug'], { indexes: [slugKey] }));
          for (const slug of ['Foo', 'foo']) await save({ title: '旧笔记', slug });
          await closeAll();
          const ups = [rename(['slug', 'handle'])];
          for (const indexes of [[], [handleCi]]) {
            await open(dbName, noteWith([HANDLE], { indexes }), ups);
            await closeAll();
          }

          const library = await open(dbName, noteWith([HANDLE, 'slug'], { indexes: [handleCi] }), ups);

          await library.save({ title: '新的', handle: 'bar', slug: 'Foo' });
          await expect(library.save({ title: '重名', handle: 'foo' })).rejects.toThrow();
        }
      );

      // PostgreSQL 的唯一字段按 `bpchar` 比，实体自己的唯一索引照原样比
      it.runIf(!isSqlite)(
        '改过名的唯一字段另有一个实体自己的唯一索引，新字段用回旧名字：末尾的空格照样不算',
        async () => {
          const dbName = await looseHandles(['first']);
          const handleKey = { name: 'handleKey', properties: ['handle'], unique: true };
          const Version = noteWith(['handle', 'slug'], { indexes: [handleKey] });

          const library = await open(dbName, Version, [rename(['slug', 'handle'])]);

          await expect(library.save({ title: '重名', handle: 'first ' })).rejects.toThrow();
          await library.save({ title: '新的', handle: 'second', slug: 'first' });
        }
      );

      it('实体自己的唯一索引多管一列，原来那一列改由字段的 unique 管，旧值只差末尾的空格：PGlite 报错，SQLite 打得开', async () => {
        const key = (...properties: string[]) => ({ name: 'key', properties, unique: true });
        const dbName = newLibrary();
        const { save } = await open(dbName, noteWith([HANDLE], { indexes: [key('handle')] }));
        for (const handle of ['A', 'A ']) await save({ title: '旧笔记', handle });
        await closeAll();
        const kind = { name: 'kind', type: PropertyType.string, nullable: true };

        const opening = open(dbName, noteWith(['handle', kind], { indexes: [key('handle', 'kind')] }));

        if (isSqlite) {
          expect(await (await opening).rows()).toHaveLength(2);
          return;
        }
        const error = (await opening.catch((reason: unknown) => reason)) as Error;
        expect(error.message).toContain('建不了 app/Note 的唯一索引 idx_app_note_handle');
        expect(error.message).toContain('handle 里有 1 组重复的值（末尾的空格不算）');
      });

      it.each([
        ['只有大小写不同', ['Foo', 'foo']],
        ['都是空的', [null, null]]
      ])('改过名的字段只剩归一化的索引，旧值%s：报错写明实体、索引与办法，改好值就打得开', async (_what, values) => {
        const dbName = await looseHandles(values);
        const ups = [rename(['slug', 'handle'])];
        // 改名那一版就声明的话，当时就要建它；SQLite 系列不给已有的列补建后来才声明的
        for (const indexes of isSqlite ? [[], [handleCi]] : [[]]) {
          await open(dbName, noteWith([HANDLE], { indexes }), ups);
          await closeAll();
        }
        const Version = noteWith([HANDLE, 'slug'], { indexes: [handleCi] });

        const error = (await open(dbName, Version, ups).catch((reason: unknown) => reason)) as Error;
        await closeAll();

        expect(error.message).toContain('app/Note');
        expect(error.message).toMatch(/idx_(?:app\$)?note_handleCi/);
        // PGlite 不管名字让不让，都要补建这个索引：换个名字没有用，不提
        expect(error.message.includes('idx_app$note_slug')).toBe(isSqlite);
        expect(error.message).toContain('1 组重复的值');
        expect(error.message).toContain('在迁移里');
        const library = await open(dbName, Version, [
          ...ups,
          executor => executor.query(`UPDATE ${table} SET "handle" = CAST("id" AS TEXT)`)
        ]);
        await library.save({ title: '新的', handle: 'Bar', slug: 'Foo' });
        await expect(library.save({ title: '重名', handle: 'bar' })).rejects.toThrow();
      });

      it.runIf(!isSqlite)('两个唯一字段的索引名截短后一样：报错点名两个索引，不动原来的', async () => {
        const options = { tableName: 'customer_subscription_billing_statement' };
        const Before = noteWith(['externalReferenceId'], options);
        const dbName = await oldNote(Before, { externalReferenceId: 'same' });

        const Version = noteWith(['externalReferenceId', 'externalReferenceCode'], options);
        const error = (await open(dbName, Version).catch((reason: unknown) => reason)) as Error;
        await closeAll();

        expect(error.message).toContain('externalReferenceCode');
        expect(error.message).toContain('externalReferenceId');
        expect(error.message).toContain('63');
        const { save } = await open(dbName, Before);
        await expect(save({ title: '重名', externalReferenceId: 'same' })).rejects.toThrow();
      });

      it.runIf(!isSqlite)('普通索引恰好叫新唯一字段的索引名：删掉它再建', async () => {
        const dbName = newLibrary();
        const { query } = await open(dbName, noteWith([]));
        await query('CREATE INDEX "idx_app_note_code" ON "app"."note" ("title")');
        await closeAll();

        const { save } = await open(dbName, noteWith(['code']));

        await save({ title: '一', code: 'same' });
        await expect(save({ title: '二', code: 'same' })).rejects.toThrow();
      });

      it('名字被另一张表的普通索引占着：删掉它再建，不影响数据', async () => {
        const date = { name: 'date', type: PropertyType.string, nullable: true };
        const dbName = newLibrary();
        const { query } = await open(dbName, noteWith([]));
        await query(
          isSqlite ?
            'CREATE INDEX "idx_app$note_byDate" ON "app$folder" ("label")'
          : 'CREATE INDEX "idx_note_byDate" ON "app"."folder" ("label")'
        );
        await closeAll();

        const Version = noteWith([date], { indexes: [{ name: 'byDate', properties: ['date'] }] });
        const { save, rows } = await open(dbName, Version);

        await save({ title: '新的', date: '今天' });
        expect(await rows()).toMatchObject([{ title: '新的', date: '今天' }]);
      });

      it('两个唯一字段先后让出名字，都给了新字段：每个字段都还是唯一', async () => {
        const dbName = await oldNote(noteWith(['a', 'b']), { a: '1', b: '2' });

        const library = await open(dbName, noteWith(['a', 'b', 'c']), [rename(['b', 'c'], ['a', 'b'])]);

        expect(await library.rows()).toMatchObject([{ a: null, b: '1', c: '2' }]);
        await library.save({ title: '新的', a: '1', b: '3', c: '4' });
        await expect(library.save({ title: '重名', a: '1' })).rejects.toThrow();
        await expect(library.save({ title: '重名', b: '1' })).rejects.toThrow();
        await expect(library.save({ title: '重名', c: '2' })).rejects.toThrow();
      });

      it('唯一字段改了名，同名的普通索引用上了新字段：改过名的字段还是唯一', async () => {
        const dbName = await oldNote(noteWith(['slug']), { slug: 'first' });
        const Version = noteWith(['handle', { name: 'area', type: PropertyType.string, nullable: true }], {
          indexes: [{ name: 'slug', properties: ['area'] }]
        });

        const library = await open(dbName, Version, [rename(['slug', 'handle'])]);

        await expect(library.save({ title: '重名', handle: 'first' })).rejects.toThrow();
      });

      it('名字被另一张表的索引占着：报错点名那张表，不动它的索引', async () => {
        // `note_a` 的 `b` 与 `note` 的 `a_b`，拼出来是同一个索引名
        @Entity({
          name: 'NoteA',
          namespace: 'app',
          tableName: 'note_a',
          properties: [{ name: 'b', type: PropertyType.string, unique: true }]
        })
        class NoteA extends EntityBase {}
        const dbName = newLibrary();
        await open(dbName, noteWith([]), [], [NoteA]);
        await closeAll();

        const error = (await open(dbName, noteWith(['a_b']), [], [NoteA]).catch((reason: unknown) => reason)) as Error;
        await closeAll();

        expect(error.message).toContain('app/Note');
        expect(error.message).toMatch(/idx_app[$_]note_a_b/);
        expect(error.message).toContain('note_a 的唯一索引');
        expect(error.message).toMatch(/DROP INDEX IF EXISTS .*idx_app[$_]note_a_b/);
        const { others, save } = await open(dbName, noteWith([]), [], [NoteA]);
        await save({ b: 'same' }, others[0]);
        await expect(save({ b: 'same' }, others[0])).rejects.toThrow();
      });

      it.runIf(isSqlite)('同名的旧唯一索引看不出管的是哪几列：报错点名，不替应用删', async () => {
        const dbName = newLibrary();
        const { query } = await open(dbName, noteWith([]));
        await query('CREATE UNIQUE INDEX "idx_app$note_code" ON "app$note" (upper("title"))');
        await closeAll();

        const error = (await open(dbName, noteWith(['code'])).catch((reason: unknown) => reason)) as Error;
        await closeAll();

        expect(error.message).toContain('app/Note');
        expect(error.message).toContain('DROP INDEX IF EXISTS "idx_app$note_code"');
        const library = await open(dbName, noteWith(['code']), [
          executor => executor.query('DROP INDEX IF EXISTS "idx_app$note_code"')
        ]);
        await library.save({ title: '一', code: 'same' });
        await expect(library.save({ title: '二', code: 'same' })).rejects.toThrow();
      });
    });
  }
);

afterAll(stopReopenableLocals);
