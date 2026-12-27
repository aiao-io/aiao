/**
 * @fileoverview 实体去掉的列在迁移里用 `dropColumn` 删（US-045）：每台设备的索引、触发器都不一样，在哪台上都要删得掉，
 * 仍声明着的唯一索引一个不少；失败时整个升级回滚，旧版本照样打得开。
 */
import {
  AiaoRx,
  AiaoRxChange,
  AiaoRxColumnDriftError,
  cloneEntityClasses,
  Entity,
  EntityBase,
  type EntityType,
  getEntityMetadata,
  type IAiaoRxAdapter,
  type LocalAiaoRxAdapter,
  type MigrationExecutor,
  PropertyType,
  RelationKind,
  SyncType
} from '@aiao/rx';
import * as pgliteFts from '@aiao/rx-adapter-pglite';
import * as sqliteFts from '@aiao/rx-adapter-sqlite-core';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { migration, REOPENABLE_LOCALS, stopReopenableLocals } from './reopenable-locals.js';

const NOTE = { name: 'Note', namespace: 'app', tableName: 'note' } as const;
const text = (name: string, options: object = {}) => ({ name, type: PropertyType.string, ...options }) as never;
const TITLE = text('title');
const LEGACY = text('legacy');
const KIND = text('kind', { nullable: true });
const pair = (...properties: string[]) => ({ name: 'pair', properties, unique: true });

const noteWith = (properties: readonly never[], options: object = {}): EntityType => {
  @Entity({ ...NOTE, properties: [...properties], ...options })
  class NoteVersion extends EntityBase {}
  return NoteVersion;
};

const NoteWithLegacy = noteWith([TITLE, LEGACY]);
const NoteWithoutLegacy = noteWith([TITLE]);
/** `pair` 管着 `title` 与 `legacy`，去掉 `legacy` 之后只管 `title` */
const NoteWithPair = noteWith([TITLE, LEGACY], { indexes: [pair('title', 'legacy')] });
const NoteWithNarrowPair = noteWith([TITLE], { indexes: [pair('title')] });

type Row = Record<string, unknown>;
type Up = (executor: MigrationExecutor, ...entities: EntityType[]) => Promise<unknown>;
const ALL = { combinator: 'and', rules: [] } as const;

const dropLegacy: Up = (executor, Note) => executor.dropColumn(Note, 'legacy');

describe.each(Object.entries(REOPENABLE_LOCALS))(
  '在迁移里删列（%s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (name, local) => {
    const isSqlite = name === 'SQLite';
    const table = isSqlite ? '"app$note"' : '"app"."note"';
    const opened: AiaoRx[] = [];

    const open = async (dbName: string, versions: readonly EntityType[], ups: readonly Up[] = []) => {
      const entities = cloneEntityClasses([...versions]);
      const rx = new AiaoRx({
        dbName,
        context: { clientId: 'device' },
        entities,
        migrations: ups.map((up, index) => migration(`000${index + 1}-note`, executor => up(executor, ...entities))),
        sync: { type: SyncType.None, local: { adapter: local.adapter } }
      });
      rx.adapter(local.adapter, db => local.create(db) as unknown as IAiaoRxAdapter);
      opened.push(rx);
      const adapter = (await rx.connect(local.adapter)) as unknown as LocalAiaoRxAdapter;
      const rows = (EntityType: EntityType = entities[0]) =>
        adapter.transaction(
          executor => executor.getRepository(EntityType).find({ where: ALL, orderBy: [{ field: 'id', sort: 'asc' }] }),
          false
        ) as Promise<(EntityBase & Row)[]>;
      return {
        rows,
        titles: async () => (await rows()).map(row => row['title']).sort(),
        save: async (values: Row, EntityType: EntityType = entities[0]): Promise<EntityBase & Row> => {
          const entity = Object.assign(new (EntityType as new () => EntityBase & Row)(), values);
          await entity.save();
          return entity;
        },
        entities,
        query: (sql: string) => adapter.transaction(executor => executor.query(sql), false)
      };
    };
    const closeAll = async (): Promise<void> => {
      for (const rx of opened.splice(0)) await rx.disconnectAll();
    };
    afterEach(closeAll);

    const newLibrary = () => `entity-drop-${crypto.randomUUID()}`;
    /** 用这个版本新装、写过这几行的库 */
    const libraryOf = async (Version: EntityType, ...written: readonly Row[]): Promise<string> => {
      const dbName = newLibrary();
      const { save } = await open(dbName, [Version]);
      for (const values of written) await save(values);
      await closeAll();
      return dbName;
    };
    const failureOf = async (opening: Promise<unknown>): Promise<Error> => {
      const error = await opening.then(
        () => undefined,
        (reason: unknown) => reason
      );
      await closeAll();
      expect(error).toBeInstanceOf(Error);
      return error as Error;
    };

    it('报错只给这一行，照写就能打开；之后在迁移里的写入照常进变更日志', async () => {
      const dbName = await libraryOf(NoteWithLegacy, { title: '旧笔记', legacy: 'a' });
      const error = await failureOf(open(dbName, [NoteWithoutLegacy]));

      expect(error).toBeInstanceOf(AiaoRxColumnDriftError);
      expect((error as AiaoRxColumnDriftError).drifts[0].extra).toEqual([{ column: 'legacy' }]);
      expect(error.message).toContain('executor.dropColumn(Note, "legacy")');
      expect(error.message).not.toMatch(/DROP (?:INDEX|TRIGGER|COLUMN)/);

      const dropped: boolean[] = [];
      const library = await open(
        dbName,
        [NoteWithoutLegacy],
        [
          async (executor, Note) => {
            for (let run = 0; run < 2; run++) dropped.push(await executor.dropColumn(Note, 'legacy'));
            await executor.query(`UPDATE ${executor.tableRef(Note)} SET "title" = '改过'`);
          }
        ]
      );

      expect(dropped).toEqual([true, false]);
      await library.save({ title: '新的' });
      expect(await library.titles()).toEqual(['改过', '新的']);
      const patches = (await library.rows(AiaoRxChange)).map(({ patch }) => patch);
      expect(patches).toContainEqual(expect.objectContaining({ title: '改过' }));
    });

    it('表还没有的库：什么都不做，新表照现在的声明建', async () => {
      const dbName = newLibrary();
      @Entity({ name: 'Folder', namespace: 'app', tableName: 'folder', properties: [text('label')] })
      class Folder extends EntityBase {}
      await open(dbName, [Folder]);
      await closeAll();

      const library = await open(dbName, [NoteWithoutLegacy, Folder], [dropLegacy]);

      await library.save({ title: '新的' });
      expect(await library.titles()).toEqual(['新的']);
    });

    it('后来的版本给这一列加过索引：第一版的库与第二版新装的库，都用同一条迁移打得开', async () => {
      const Indexed = noteWith([TITLE, LEGACY], { indexes: [{ name: 'by_legacy', properties: ['legacy'] }] });
      for (const Version of [NoteWithLegacy, Indexed]) {
        const dbName = await libraryOf(Version, { title: '旧笔记', legacy: 'a' });

        const library = await open(dbName, [NoteWithoutLegacy], [dropLegacy]);

        await library.save({ title: '新的' });
        expect(await library.titles()).toEqual(['新的', '旧笔记']);
        await closeAll();
      }
    });

    /** 搜索插件给这一列建索引的语句，一句一条 */
    const searchOn = (column: string): string[] => {
      const fields = [{ name: column, isArray: false }];
      const statements =
        isSqlite ?
          [sqliteFts.buildCreateFtsTableSql('app$note', fields), sqliteFts.buildFtsTriggersSql('app$note', fields)]
        : [
            pgliteFts.buildCreateFtsTableSql('note', fields, { schema: 'app' }),
            pgliteFts.buildFtsTriggersSql('note', fields, { schema: 'app' })
          ];
      return statements.flatMap(sql => sql.split(/;\n+(?=DROP TRIGGER|CREATE TRIGGER|CREATE INDEX)/));
    };

    const searchTriggers = async (query: (sql: string) => Promise<{ rows: unknown[] }>): Promise<unknown[]> =>
      (
        await query(
          isSqlite ?
            `SELECT name FROM sqlite_master WHERE type = 'trigger' AND name GLOB '_fts_*'`
          : `SELECT tgname FROM pg_trigger WHERE tgname = 'note__fts_trg'`
        )
      ).rows;

    it.each([
      ['用着这一列：一起摘掉', 'legacy', 0],
      ['没用这一列：留着', 'title', isSqlite ? 3 : 1]
    ])('有的设备装过全文搜索，它的触发器%s，同一条迁移都打得开', async (_how, searched, kept) => {
      for (const statements of [[], searchOn(searched)]) {
        const dbName = newLibrary();
        const before = await open(dbName, [NoteWithLegacy]);
        for (const sql of statements) await before.query(sql);
        await before.save({ title: '旧笔记', legacy: 'a' });
        await closeAll();

        const library = await open(dbName, [NoteWithoutLegacy], [dropLegacy]);

        await library.save({ title: '新的' });
        expect(await library.titles()).toEqual(['新的', '旧笔记']);
        expect(await searchTriggers(library.query)).toHaveLength(statements.length === 0 ? 0 : kept);
        await closeAll();
      }
    });

    it('同名的唯一索引中间换过列：直接升上来的、逐版升上来的，唯一性都还在', async () => {
      const Second = noteWith([TITLE, LEGACY, KIND], { indexes: [pair('title', 'kind')] });
      const Third = noteWith([TITLE, KIND], { indexes: [pair('title', 'kind')] });
      for (const steps of [[], [Second]]) {
        const dbName = await libraryOf(NoteWithPair, { title: '旧笔记', legacy: 'a' });
        for (const Version of steps) {
          await open(dbName, [Version]);
          await closeAll();
        }

        const library = await open(dbName, [Third], [dropLegacy]);

        await library.save({ title: '一样', kind: 'k' });
        await expect(library.save({ title: '一样', kind: 'k' })).rejects.toThrow();
        await closeAll();
      }
    });

    /** 删列的两种写法：`dropColumn`，或者照自己的库手写，没有把索引建回来 */
    const dropByHand: Up = async (executor, Note) => {
      if (isSqlite) {
        for (const event of ['insert', 'update', 'delete']) {
          await executor.query(`DROP TRIGGER IF EXISTS "app$note_${event}"`);
        }
        await executor.query('DROP INDEX IF EXISTS "idx_app$note_pair"');
      } else {
        await executor.query(`DROP TRIGGER IF EXISTS "note_change_trigger" ON ${table}`);
      }
      await executor.query(`ALTER TABLE ${executor.tableRef(Note)} DROP COLUMN "legacy"`);
    };

    it.each([
      ['dropColumn', dropLegacy],
      ['手写', dropByHand]
    ])(
      '删掉的列在一个仍声明着的唯一索引里，剩下的列有重复的值（%s）：整个回滚，旧版本照样打得开',
      async (_how, drop) => {
        const dbName = await libraryOf(NoteWithPair, { title: 'a', legacy: 'x' }, { title: 'a', legacy: 'y' });

        for (let attempt = 0; attempt < 2; attempt++) {
          const { message } = await failureOf(open(dbName, [NoteWithNarrowPair], [drop]));
          expect(message).toContain('app/Note');
          expect(message).toMatch(/idx_(?:app\$)?note_pair/);
          expect(message).toContain('1 组重复的值');
        }

        const before = await open(dbName, [NoteWithPair]);
        expect((await before.rows()).map(row => row['legacy']).sort()).toEqual(['x', 'y']);
        await closeAll();
        const rename: Up = async (executor, Note) => {
          await executor.query(`UPDATE ${executor.tableRef(Note)} SET "title" = 'b' WHERE "legacy" = 'y'`);
          await drop(executor, Note);
        };
        const library = await open(dbName, [NoteWithNarrowPair], [rename]);
        expect(await library.titles()).toEqual(['a', 'b']);
        await expect(library.save({ title: 'a' })).rejects.toThrow();
      }
    );

    // SQLite 系列不给已有的表补建后来才声明的索引
    it.runIf(!isSqlite)('去掉一列的同时新声明一个唯一索引，旧数据有重复：删列一起回滚', async () => {
      const dbName = await libraryOf(NoteWithLegacy, { title: 'a', legacy: 'x' }, { title: 'a', legacy: 'y' });
      const Version = noteWith([TITLE], { indexes: [{ ...pair('title'), name: 'by_title' }] });

      const { message } = await failureOf(open(dbName, [Version], [dropLegacy]));

      expect(message).toContain('idx_note_by_title');
      const before = await open(dbName, [NoteWithLegacy]);
      expect((await before.rows()).map(row => row['legacy']).sort()).toEqual(['x', 'y']);
    });

    const renameTable: Up = executor =>
      executor.query(`ALTER TABLE ${table} RENAME TO ${isSqlite ? '"app$memo"' : '"memo"'}`);
    const Memo = noteWith([TITLE], { name: 'Memo', tableName: 'memo', indexes: [pair('title')] });

    const memoTable = isSqlite ? '"app$memo"' : '"app"."memo"';
    const isThere = async (executor: MigrationExecutor, tableName: string): Promise<boolean> => {
      const { rows } = await executor.query(
        isSqlite ?
          `SELECT name FROM sqlite_master WHERE name = 'app$${tableName}'`
        : `SELECT tablename FROM pg_tables WHERE schemaname = 'app' AND tablename = '${tableName}'`
      );
      return rows.length > 0;
    };
    /** 旧表还在才改名：排在用到新名字的迁移开头，之后的那一条再跑也没事 */
    const renameTableOnce: Up = async (executor, ...entities) => {
      if (await isThere(executor, 'note')) await renameTable(executor, ...entities);
    };

    it('同一次升级里表先改了名：列删掉了，唯一性还在', async () => {
      const dbName = await libraryOf(NoteWithPair, { title: '旧笔记', legacy: 'a' });

      const library = await open(dbName, [Memo], [renameTable, dropLegacy]);

      await library.save({ title: '新的' });
      await expect(library.save({ title: '旧笔记' })).rejects.toThrow();
      await expect(library.query(`SELECT "legacy" FROM ${memoTable}`)).rejects.toThrow();
    });

    it('表在更早的一版改过名：删列之后唯一性还在；剩下的列有重复的值就整个回滚', async () => {
      const MemoWithPair = noteWith([TITLE, LEGACY], {
        name: 'Memo',
        tableName: 'memo',
        indexes: [pair('title', 'legacy')]
      });
      for (const titles of [['旧笔记'], ['一样', '一样']]) {
        const dbName = await libraryOf(NoteWithPair, ...titles.map((title, index) => ({ title, legacy: `${index}` })));
        await open(dbName, [MemoWithPair], [renameTable]);
        await closeAll();

        if (titles.length > 1) {
          const { message } = await failureOf(open(dbName, [Memo], [renameTable, dropLegacy]));
          expect(message).toContain('1 组重复的值');
          expect(await (await open(dbName, [MemoWithPair], [renameTable])).titles()).toEqual(titles);
          continue;
        }
        const library = await open(dbName, [Memo], [renameTable, dropLegacy]);
        await library.save({ title: '新的' });
        await expect(library.save({ title: '旧笔记' })).rejects.toThrow();
        await closeAll();
      }
    });

    /** 先把旧列的值搬走再删；表不叫现在的名字时，搬的那一步查不到列，不会报错 */
    const moveThenDrop: Up = async (executor, Note) => {
      const columns = await executor.query(
        isSqlite ?
          `SELECT name FROM pragma_table_info('app$memo') WHERE name = 'legacy'`
        : `SELECT column_name FROM information_schema.columns WHERE table_name = 'memo' AND column_name = 'legacy'`
      );
      if (columns.rows.length > 0) await executor.query(`UPDATE ${executor.tableRef(Note)} SET "title" = "legacy"`);
      await dropLegacy(executor, Note);
    };
    const addLegacy: Up = (executor, Note) => executor.addColumn(Note, { name: 'legacy', type: PropertyType.string });
    const MemoWithNewLegacy = noteWith([TITLE, text('legacy', { nullable: true, unique: true })], {
      name: 'Memo',
      tableName: 'memo'
    });

    it.each<[string, EntityType, readonly Up[], unknown]>([
      ['', Memo, [], undefined],
      ['，字段后来又声明了', MemoWithNewLegacy, [addLegacy], null]
    ])(
      '删列的迁移之后表才改名%s：报错点名那条迁移，旧值还在；照它说的先改表名，值搬走了',
      async (_what, Version, later, legacy) => {
        const dbName = await libraryOf(NoteWithLegacy, { title: '旧笔记', legacy: '要搬走的' });

        const { message } = await failureOf(open(dbName, [Version], [moveThenDrop, renameTable, ...later]));

        expect(message).toContain('迁移 0001-note 的 dropColumn：app/Memo.legacy，那时还没有表 memo');
        const before = await open(dbName, [NoteWithLegacy]);
        expect(await before.rows()).toMatchObject([{ title: '旧笔记', legacy: '要搬走的' }]);
        await closeAll();

        const renameFirst: Up = async (executor, ...entities) => {
          await renameTableOnce(executor, ...entities);
          await moveThenDrop(executor, ...entities);
        };
        const library = await open(dbName, [Version], [renameFirst, renameTableOnce, ...later]);
        const [row] = await library.rows();
        expect([row['title'], row['legacy']]).toEqual(['要搬走的', legacy]);
        await library.save({ title: '一', legacy: 'a' });
        if (legacy === null) await expect(library.save({ title: '二', legacy: 'a' })).rejects.toThrow();
      }
    );

    it('补列时表还没改名、改名之后又补了一次，再后来的版本把它删掉：直接升上来打得开', async () => {
      const addKind: Up = (executor, Note) => executor.addColumn(Note, { name: 'kind', type: PropertyType.string });
      const dropKind: Up = (executor, Note) => executor.dropColumn(Note, 'kind');
      const renameAndAdd: Up = async (executor, ...entities) => {
        await renameTable(executor, ...entities);
        await addKind(executor, ...entities);
      };
      for (const second of [renameAndAdd, renameTable]) {
        const dbName = await libraryOf(NoteWithoutLegacy, { title: '旧笔记' });

        const library = await open(dbName, [Memo], [addKind, second, dropKind]);

        await library.save({ title: '新的' });
        expect(await library.titles()).toEqual(['新的', '旧笔记']);
        await closeAll();
      }
    });

    it('平台途中建的空表后来换成了改过名的旧表：之前跳过的补列、删列照样报错，点名那条迁移', async () => {
      const createMemo: Up = (executor, Note) => executor.ensureSchema([Note]);
      const replaceMemo: Up = async (executor, ...entities) => {
        await executor.query(`DROP TABLE ${memoTable}`);
        await renameTable(executor, ...entities);
      };
      const addKind: Up = (executor, Note) => executor.addColumn(Note, { name: 'kind', type: PropertyType.string });
      const MemoWithKind = noteWith([TITLE, KIND], { name: 'Memo', tableName: 'memo' });
      for (const [Before, Version, first, method] of [
        [NoteWithLegacy, Memo, dropLegacy, 'dropColumn：app/Memo.legacy'],
        [NoteWithoutLegacy, MemoWithKind, addKind, 'addColumn：app/Memo.kind']
      ] as const) {
        const dbName = await libraryOf(Before, { title: '旧笔记', legacy: 'a' });

        const { message } = await failureOf(open(dbName, [Version], [first, createMemo, replaceMemo]));

        expect(message).toContain(`迁移 0001-note 的 ${method}`);
      }
    });

    it('补列时表还没改名，可是那一列旧表里早就有，或者实体已经不声明它了：照样打得开', async () => {
      const addKind: Up = (executor, Note) => executor.addColumn(Note, { name: 'kind', type: PropertyType.string });
      const MemoWithKind = noteWith([TITLE, KIND], { name: 'Memo', tableName: 'memo' });
      for (const [Before, Version] of [
        [noteWith([TITLE, KIND]), MemoWithKind],
        [NoteWithoutLegacy, Memo]
      ] as const) {
        const dbName = await libraryOf(Before, { title: '旧笔记', kind: 'k' });

        const library = await open(dbName, [Version], [addKind, renameTable]);

        expect(await library.titles()).toEqual(['旧笔记']);
        await closeAll();
      }
    });

    it('手写的索引在表达式或条件里用着这一列，列名没加引号：一起删掉；只在文本里提到的留着', async () => {
      const dbName = newLibrary();
      const { query } = await open(dbName, [NoteWithLegacy]);
      await query(`CREATE INDEX "by_expression" ON ${table} (lower(legacy))`);
      await query(`CREATE INDEX "by_condition" ON ${table} ("title") WHERE legacy IS NOT NULL`);
      await query(`CREATE INDEX "by_text" ON ${table} ("title") WHERE "title" <> 'legacy'`);
      await closeAll();

      const library = await open(dbName, [NoteWithoutLegacy], [dropLegacy]);

      await library.save({ title: '新的' });
      const { rows } = await library.query(
        isSqlite ?
          `SELECT name FROM sqlite_master WHERE type = 'index' AND name GLOB 'by_*'`
        : `SELECT indexname AS "name" FROM pg_indexes WHERE indexname LIKE 'by\\_%'`
      );
      expect(rows.map(row => (Array.isArray(row) ? row[0] : (row as Row)['name']))).toEqual(['by_text']);
    });

    it('列名同时是 SQL 的关键字、触发器的语法：手写的倒序索引、搜索触发器里的语法都不算用着它', async () => {
      const KEYWORDS = ['desc', 'end', 'begin', 'return', 'if', 'new'];
      const Keyed = noteWith([TITLE, ...KEYWORDS.map(keyword => text(keyword))]);
      const dbName = newLibrary();
      const { save, query } = await open(dbName, [Keyed]);
      await query(`CREATE UNIQUE INDEX "by_newest" ON ${table} ("title" DESC)`);
      for (const sql of searchOn('title')) await query(sql);
      await save({ title: '旧笔记', ...Object.fromEntries(KEYWORDS.map(keyword => [keyword, 'a'])) });
      await closeAll();
      const dropAll: Up = async (executor, Note) => {
        for (const column of KEYWORDS) await executor.dropColumn(Note, column);
      };

      const library = await open(dbName, [NoteWithoutLegacy], [dropAll]);

      await expect(library.save({ title: '旧笔记' })).rejects.toThrow();
      await Object.assign((await library.rows())[0], { title: '改过' }).save();
      expect(await library.titles()).toEqual(['改过']);
      expect(await searchTriggers(library.query)).toHaveLength(isSqlite ? 3 : 1);
    });

    // PGlite 每次连接都补建声明了的索引，这样的旧数据本来就打不开
    it.runIf(isSqlite).each<[string, string, readonly never[], object]>([
      ['名字更长的唯一字段', 'user_name', [text('name'), text('user_name', { unique: true })], {}],
      [
        '普通的组合索引',
        'legacy',
        [text('name'), LEGACY],
        { indexes: [{ name: 'by_name', properties: ['name', 'legacy'] }] }
      ]
    ])(
      '删掉的索引结尾碰巧是后来才声明的唯一字段，原来是%s：不替它建，旧数据有重复也打得开',
      async (_what, dropped, fields, options) => {
        const Before = noteWith([TITLE, ...fields], options);
        const dbName = await libraryOf(
          Before,
          { title: '一', name: '重名', [dropped]: 'a' },
          { title: '二', name: '重名', [dropped]: 'b' }
        );
        const Version = noteWith([TITLE, text('name', { unique: true })]);

        const library = await open(dbName, [Version], [(executor, Note) => executor.dropColumn(Note, dropped)]);

        expect(await library.titles()).toEqual(['一', '二']);
      }
    );

    it('条件唯一索引的条件用着这一列，现在同名的声明成普通的唯一索引：删列之后唯一性还在', async () => {
      const by_title = { name: 'by_title', properties: ['title'], unique: true };
      const where = { combinator: 'and', rules: [{ field: 'legacy', operator: 'null' }] };
      const Before = noteWith([TITLE, text('legacy', { nullable: true })], { indexes: [{ ...by_title, where }] });
      const dbName = await libraryOf(Before, { title: '旧笔记' });

      const library = await open(dbName, [noteWith([TITLE], { indexes: [by_title] })], [dropLegacy]);

      await library.save({ title: '新的' });
      await expect(library.save({ title: '旧笔记' })).rejects.toThrow();
    });

    it('同名的唯一索引换成了另一列，表在更早的一版改过名，或者原来是条件唯一索引：删列之后唯一性还在', async () => {
      const memo = { name: 'Memo', tableName: 'memo' };
      const fields = [TITLE, LEGACY, KIND];
      const by = (...properties: string[]) => ({ indexes: [pair(...properties)] });
      const where = { combinator: 'and', rules: [{ field: 'legacy', operator: 'notNull' }] };
      const conditional = noteWith(fields, { indexes: [{ ...pair('title', 'legacy'), where }] });
      const last = noteWith([TITLE, KIND], by('title', 'kind'));
      const histories: readonly (readonly (readonly [EntityType, readonly Up[]])[])[] = [
        [
          [noteWith(fields, by('title', 'legacy')), []],
          [noteWith(fields, { ...memo, ...by('title', 'legacy') }), [renameTable]],
          [noteWith([TITLE, KIND], { ...memo, ...by('title', 'kind') }), [renameTable, dropLegacy]]
        ],
        [
          [conditional, []],
          [last, [dropLegacy]]
        ]
      ];
      for (const history of histories) {
        const dbName = newLibrary();
        for (const [Version, ups] of history) {
          await open(dbName, [Version], ups);
          if (Version !== history.at(-1)![0]) await closeAll();
        }
        const { save } = await open(dbName, [history.at(-1)![0]], history.at(-1)![1]);
        await save({ title: '一样', kind: 'k' });
        await expect(save({ title: '一样', kind: 'k' })).rejects.toThrow();
        await closeAll();
      }
    });

    describe('唯一索引少了被删掉的那一列，名字里带着的表名对不上：删列之后唯一性还在', () => {
      const nullableLegacy = text('legacy', { nullable: true });
      const rename =
        (from: string, to: string): Up =>
        executor =>
          executor.query(
            isSqlite ?
              `ALTER TABLE "app$${from}" RENAME TO "app$${to}"`
            : `ALTER TABLE "app"."${from}" RENAME TO "${to}"`
          );
      /** 自己写的主键没有写 `unique`：库里没有它的索引，看不出表刚建好时叫什么 */
      const task = (tableName: string, others: readonly never[], ...paired: string[]): EntityType => {
        @Entity({
          name: 'Task',
          namespace: 'app',
          tableName,
          properties: [{ name: 'id', type: PropertyType.uuid, primary: true }, ...others],
          indexes: [pair(...paired) as never]
        })
        class Task extends EntityBase {}
        return Task;
      };
      const memo = (tableName: string, others: readonly never[], ...paired: string[]): EntityType =>
        noteWith(others, { name: 'Memo', tableName, indexes: [pair(...paired)] });
      const toTask = rename('task_list', 'task');
      const [toItem, toMemo] = [rename('note', 'note_item'), rename('note_item', 'memo')];
      const fields = [TITLE, KIND, nullableLegacy];
      const throughItem: readonly (readonly [EntityType, readonly Up[]])[] = [
        [noteWith([TITLE, KIND], { name: 'Memo' }), []],
        [memo('note_item', fields, 'title', 'legacy'), [toItem]],
        [memo('memo', fields, 'title', 'legacy'), [toItem, toMemo]]
      ];

      it.each<[string, readonly (readonly [EntityType, readonly Up[]])[]]>([
        [
          '以前的名字比现在的长',
          [
            [task('task_list', fields, 'title', 'legacy'), []],
            [task('task', fields, 'title', 'legacy'), [toTask]],
            [task('task', [TITLE, KIND], 'title'), [toTask, dropLegacy]]
          ]
        ],
        [
          '改过两次名，索引是中间那个名字建的',
          [...throughItem, [memo('memo', [TITLE, KIND], 'title'), [toItem, toMemo, dropLegacy]]]
        ],
        [
          '改过两次名，索引还换了一列',
          [...throughItem, [memo('memo', [TITLE, KIND], 'title', 'kind'), [toItem, toMemo, dropLegacy]]]
        ]
      ])('%s', async (_what, history) => {
        const dbName = newLibrary();
        for (const [Version, ups] of history) {
          await closeAll();
          await open(dbName, [Version], ups);
        }
        await closeAll();

        const { save } = await open(dbName, [history.at(-1)![0]], history.at(-1)![1]);
        const saveSame = () => save({ id: crypto.randomUUID(), title: '一样', kind: 'k' });

        await saveSame();
        await expect(saveSame()).rejects.toThrow(/unique/i);
      });
    });

    // PGlite 每次连接都补建声明了的索引，这样的旧数据本来就打不开
    it.runIf(isSqlite)('删掉的唯一索引名字更长，新声明的只是结尾和它一样：不替它建，旧数据有重复也打得开', async () => {
      const Before = noteWith([TITLE, LEGACY], { indexes: [{ ...pair('title', 'legacy'), name: 'user_pair' }] });
      const dbName = await libraryOf(Before, { title: '一样', legacy: 'a' }, { title: '一样', legacy: 'b' });

      const library = await open(dbName, [NoteWithNarrowPair], [dropLegacy]);

      expect(await library.titles()).toEqual(['一样', '一样']);
    });

    // PGlite 的区间排他是约束，跟着列走；这里的库没有装它要的 btree_gist
    it.runIf(isSqlite)('区间排他用着的列，声明一起去掉了：平台的两个触发器跟着摘掉', async () => {
      const at = (column: string) => ({ name: column, type: PropertyType.date }) as never;
      const Booked = noteWith([TITLE, text('room'), at('startAt'), at('endAt')], {
        exclusions: [{ name: 'no_overlap', equal: ['room'], ranges: [{ from: 'startAt', to: 'endAt', bounds: '[)' }] }]
      });
      const hour = (value: number) => new Date(Date.UTC(2026, 0, 1, value));
      const dbName = await libraryOf(Booked, { title: '旧笔记', room: 'a', startAt: hour(1), endAt: hour(2) });

      const library = await open(
        dbName,
        [noteWith([TITLE, at('startAt'), at('endAt')])],
        [(executor, Note) => executor.dropColumn(Note, 'room')]
      );

      await library.save({ title: '新的', startAt: hour(1), endAt: hour(2) });
      expect(await library.titles()).toEqual(['新的', '旧笔记']);
    });

    it('删掉的唯一字段后来又加了回来，跳过几版直接升：旧值没了，新的一列照样唯一', async () => {
      const Unique = noteWith([TITLE, text('legacy', { nullable: true, unique: true })]);
      const dbName = await libraryOf(Unique, { title: '旧笔记', legacy: 'a' });

      const library = await open(
        dbName,
        [Unique],
        [dropLegacy, (executor, Note) => executor.addColumn(Note, { name: 'legacy', type: PropertyType.string })]
      );

      expect(await library.rows()).toMatchObject([{ title: '旧笔记', legacy: null }]);
      await library.save({ title: '一', legacy: 'a' });
      await expect(library.save({ title: '二', legacy: 'a' })).rejects.toThrow();
    });

    it('实体后来停用了：它的列照样删得掉', async () => {
      const dbName = await libraryOf(NoteWithLegacy, { title: '旧笔记', legacy: 'a' });
      @Entity({ name: 'Folder', namespace: 'app', tableName: 'folder', properties: [text('label')] })
      class Folder extends EntityBase {}

      const library = await open(dbName, [Folder], [executor => executor.dropColumn(NoteWithLegacy, 'legacy')]);

      await library.query(`UPDATE ${table} SET "title" = '直接改的'`);
      expect((await library.query(`SELECT "title" FROM ${table}`)).rows).toHaveLength(1);
      await expect(library.query(`SELECT "legacy" FROM ${table}`)).rejects.toThrow();
    });

    it('别的表的外键引用着这一列：删不掉，报错点名那张表，库停在升级之前', async () => {
      const Coded = noteWith([TITLE, text('code', { unique: true })]);
      @Entity({
        name: 'Comment',
        namespace: 'app',
        tableName: 'comment',
        properties: [text('body')],
        relations: [
          {
            name: 'note',
            kind: RelationKind.MANY_TO_ONE,
            mappedEntity: 'Note',
            mappedNamespace: 'app',
            mappedProperty: 'id',
            nullable: true
          }
        ]
      })
      class Comment extends EntityBase {}
      const dbName = newLibrary();
      const { query } = await open(dbName, [Coded, Comment]);
      await query(
        isSqlite ?
          'CREATE TABLE "app$label" ("code" TEXT REFERENCES "app$note" ("code"))'
        : 'CREATE TABLE "app"."label" ("code" text REFERENCES "app"."note" ("code"))'
      );
      await closeAll();
      const Version = noteWith([TITLE]);

      const { message } = await failureOf(
        open(dbName, [Version, Comment], [(executor, Note) => executor.dropColumn(Note, 'code')])
      );

      expect(message).toContain('app/Note');
      expect(message).toContain('code');
      expect(message).toMatch(/app[$.]label/);
      const before = await open(dbName, [Coded, Comment]);
      await before.save({ title: '新的', code: 'a' });
    });

    @Entity({ name: 'Folder', namespace: 'app', tableName: 'folder', properties: [text('label')] })
    class AuditedFolder extends EntityBase {}
    const folderTable = isSqlite ? '"app$folder"' : '"app"."folder"';
    const log = isSqlite ? 'app_log' : '"app"."app_log"';
    const archive = isSqlite ? 'archive' : '"app"."archive"';
    const createLog = `CREATE TABLE ${log} (id text)`;
    const createArchive = `CREATE TABLE ${archive} AS SELECT * FROM ${table}`;
    /** 建一个叫 `app_audit` 的触发器；`body` 是要执行的语句，带分号 */
    const appTrigger = (onTable: string, body: string, when = ''): string[] =>
      isSqlite ?
        [`CREATE TRIGGER app_audit AFTER UPDATE ON ${onTable} ${when} BEGIN ${body} END`]
      : [
          `CREATE FUNCTION app.audit() RETURNS trigger AS $$ DECLARE kept record; BEGIN ${body} RETURN NEW; END; $$ LANGUAGE plpgsql`,
          `CREATE TRIGGER app_audit AFTER UPDATE ON ${onTable} FOR EACH ROW ${when} EXECUTE FUNCTION app.audit()`
        ];
    const nothing = isSqlite ? 'SELECT 1;' : 'PERFORM 1;';
    /** 只有一种后端写得出来的 */
    const only = (sqlite: boolean, cases: readonly [string, string[]][]) => (sqlite === isSqlite ? cases : []);

    it.each<[string, string[]]>([
      ['条件里用着这一列', appTrigger(table, nothing, `WHEN (NEW."legacy" = '')`)],
      ['从别的表写这一列', appTrigger(folderTable, `UPDATE ${table} SET "legacy" = NEW."label";`)],
      ['抄整行', [createArchive, ...appTrigger(table, `INSERT INTO ${archive} SELECT * FROM ${table};`)]],
      ['从别的表插行，不写列名', appTrigger(folderTable, `INSERT INTO ${table} SELECT * FROM ${table};`)],
      ['抄整行，列数原来就对不上', [createLog, ...appTrigger(table, `INSERT INTO ${log} SELECT * FROM ${table};`)]],
      [
        '只看有没有这一行，没用到这一列',
        [createLog, ...appTrigger(table, `INSERT INTO ${log} SELECT 'a' WHERE EXISTS (SELECT * FROM ${table});`)]
      ],
      ['抄的是别的表，没用到这一列', [createLog, ...appTrigger(table, `INSERT INTO ${log} SELECT * FROM ${log};`)]],
      ['从别的表写别的列', appTrigger(folderTable, `UPDATE ${table} SET "title" = NEW."label";`)],
      ...only(true, [
        ['建它时表名写成大写', appTrigger('"APP$NOTE"', nothing)],
        ['是视图，用着这一列', [`CREATE VIEW app_audit AS SELECT "legacy" FROM ${table}`]],
        ['是视图，没用到这一列', [`CREATE VIEW app_audit AS SELECT "title" FROM ${table}`]],
        [
          '视图上的触发器',
          [
            `CREATE VIEW titles AS SELECT "title" FROM ${table}`,
            `CREATE TRIGGER app_audit INSTEAD OF INSERT ON titles BEGIN INSERT INTO ${table} SELECT * FROM ${table}; END`
          ]
        ]
      ]),
      ...only(false, [
        [
          '先把行放进变量',
          [createArchive, ...appTrigger(table, `kept := NEW; INSERT INTO ${archive} VALUES (kept.*);`)]
        ],
        [
          '拼出来的语句',
          [
            `CREATE TABLE "app"."note_archive" AS SELECT * FROM ${table}`,
            ...appTrigger(
              table,
              `EXECUTE format('INSERT INTO %I.%I SELECT ($1).*', TG_TABLE_SCHEMA, TG_TABLE_NAME || '_archive') USING NEW;`
            )
          ]
        ],
        ['只比较整行，没用到这一列', appTrigger(table, 'IF NEW.* IS DISTINCT FROM OLD.* THEN PERFORM 1; END IF;')],
        ['是视图，用着这一列', [`CREATE VIEW "app"."app_audit" AS SELECT * FROM ${table}`]]
      ])
    ])('应用自己的触发器或视图没有先让开，%s：删不掉，报错点名是哪个，照旧打得开', async (_how, statements) => {
      const dbName = newLibrary();
      const { query } = await open(dbName, [NoteWithLegacy, AuditedFolder]);
      for (const sql of statements) await query(sql);
      await closeAll();

      const drift = (await failureOf(open(dbName, [NoteWithoutLegacy, AuditedFolder]))) as AiaoRxColumnDriftError;
      expect(drift.drifts[0].extra).toEqual([{ column: 'legacy', blockedBy: expect.stringContaining('app_audit') }]);
      const { message } = await failureOf(open(dbName, [NoteWithoutLegacy, AuditedFolder], [dropLegacy]));

      expect(message).toContain('app/Note');
      expect(message).toContain('app_audit');
      const before = await open(dbName, [NoteWithLegacy, AuditedFolder]);
      await before.save({ title: '新的', legacy: 'a' });
    });

    it.each([
      ['加了一列', 1],
      ['加了两列', 2]
    ])('抄整行的触发器，同一次升级里先%s、列数又凑上了：照样拦下，废纸篓里的旧行没有错位', async (_what, added) => {
      const trash = isSqlite ? '"trash"' : '"app"."trash"';
      const names = ['kind', 'mood'].slice(0, added);
      const dbName = newLibrary();
      const { query } = await open(dbName, [NoteWithLegacy]);
      await query(`CREATE TABLE ${trash} AS SELECT * FROM ${table}`);
      const body = `INSERT INTO ${trash} SELECT * FROM ${table} WHERE "id" = OLD."id";`;
      const deleted =
        isSqlite ?
          [`CREATE TRIGGER app_audit BEFORE DELETE ON ${table} BEGIN ${body} END`]
        : [
            `CREATE FUNCTION app.audit() RETURNS trigger AS $$ BEGIN ${body} RETURN OLD; END; $$ LANGUAGE plpgsql`,
            `CREATE TRIGGER app_audit BEFORE DELETE ON ${table} FOR EACH ROW EXECUTE FUNCTION app.audit()`
          ];
      for (const sql of deleted) await query(sql);
      await closeAll();
      const Version = noteWith([TITLE, ...names.map(name => text(name, { nullable: true }))]);
      const addAll: Up = async (executor, Note) => {
        for (const name of names) await executor.addColumn(Note, { name, type: PropertyType.string });
      };

      const { message } = await failureOf(open(dbName, [Version], [addAll, dropLegacy]));

      expect(message).toContain('app_audit');
      const before = await open(dbName, [NoteWithLegacy]);
      const note = await before.save({ title: '新的', legacy: 'a' });
      await note.remove();
      const { rows } = await before.query(`SELECT "title", "legacy" FROM ${trash}`);
      expect(rows.map(row => (Array.isArray(row) ? row : Object.values(row as Row)))).toEqual([['新的', 'a']]);
    });

    it('应用的触发器先删掉、删完列再建回来：打得开，之后照常触发；没提到这张表的用不着动', async () => {
      const [tagTable, tagLog] = isSqlite ? ['"app$note_tag"', 'tag_log'] : ['"app"."note_tag"', '"app"."tag_log"'];
      const audited = [createLog, ...appTrigger(table, `INSERT INTO ${log} VALUES (NEW."title");`)];
      const dbName = newLibrary();
      const { query, save } = await open(dbName, [NoteWithLegacy]);
      await query(`CREATE TABLE ${tagTable} (id text)`);
      await query(`CREATE TABLE ${tagLog} (id text)`);
      const others = appTrigger(tagTable, `INSERT INTO ${tagLog} SELECT * FROM ${tagTable};`);
      for (const sql of others) await query(sql.replace('app_audit', 'tag_audit').replaceAll('app.audit', 'app.tags'));
      for (const sql of audited) await query(sql);
      await save({ title: '旧笔记', legacy: 'a' });
      await closeAll();
      const moveAside: Up = async (executor, Note) => {
        await executor.query(`DROP TRIGGER IF EXISTS "app_audit" ${isSqlite ? '' : `ON ${executor.tableRef(Note)}`}`);
        await executor.dropColumn(Note, 'legacy');
        await executor.query(audited.at(-1)!);
      };

      const library = await open(dbName, [NoteWithoutLegacy], [moveAside]);

      await Object.assign((await library.rows())[0], { title: '改过' }).save();
      expect(await library.titles()).toEqual(['改过']);
      expect((await library.query(`SELECT id FROM ${log}`)).rows).toHaveLength(1);
    });

    describe('仍声明着的复合外键用着这一列', () => {
      const folderOf = (...fields: readonly string[]): EntityType => {
        @Entity({
          name: 'Folder',
          namespace: 'app',
          tableName: 'folder',
          properties: fields.map(field => text(field)),
          indexes: [{ name: 'scope', properties: [...fields], unique: true }]
        })
        class Folder extends EntityBase {}
        return Folder;
      };
      const noteOf = (mapped: readonly [string, ...string[]], options: object = {}): EntityType =>
        noteWith([TITLE, text('region'), text('tenant'), text('folderCode')], {
          foreignKeys: [
            {
              name: 'folder',
              properties: [...mapped.slice(0, -1), 'folderCode'],
              mappedEntity: 'Folder',
              mappedNamespace: 'app',
              mappedProperties: [...mapped],
              onDelete: 'CASCADE'
            }
          ],
          ...options
        });
      const withoutRegion = (options: object = {}): EntityType => {
        const { properties, foreignKeys } = getEntityMetadata(noteOf(['tenant', 'code']));
        return noteWith(properties.filter(({ name: field }) => field !== 'region') as never[], {
          foreignKeys,
          ...options
        });
      };
      const dropRegion: Up = async (executor, ...entities) => {
        for (const EntityType of entities) await executor.dropColumn(EntityType, 'region');
      };
      const before = [noteOf(['region', 'tenant', 'code']), folderOf('region', 'tenant', 'code')];
      const oldLibrary = async (): Promise<string> => {
        const dbName = newLibrary();
        const { save, entities } = await open(dbName, before);
        await save({ region: 'eu', tenant: 't', code: 'a' }, entities[1]);
        await save({ title: '旧笔记', region: 'eu', tenant: 't', folderCode: 'a' });
        await closeAll();
        return dbName;
      };

      it('换了列、没有建回来：报错点名那条外键；库停在升级之前，外键还管用', async () => {
        const dbName = await oldLibrary();

        const { message } = await failureOf(open(dbName, [withoutRegion(), folderOf('tenant', 'code')], [dropRegion]));

        expect(message).toContain('app/Note');
        expect(message).toContain('region');
        if (!isSqlite) expect(message).toContain('note_folder_fk');
        const library = await open(dbName, before);
        await expect(library.save({ title: '悬空', region: 'eu', tenant: 't', folderCode: 'x' })).rejects.toThrow();
      });

      // SQLite 的复合外键写在建表语句里，不管还声不声明都删不掉，下面几条到不了
      describe.runIf(!isSqlite)('数据库会把外键跟着列一起删掉', () => {
        /** 照报错给的语句建回来，引用的几列先建好唯一索引 */
        const rebuild =
          (constraint: string, onTable = table): Up =>
          async executor => {
            await executor.query('CREATE UNIQUE INDEX "idx_folder_scope" ON "app"."folder" ("tenant", "code")');
            await executor.query(
              `ALTER TABLE ${onTable} ADD CONSTRAINT "${constraint}" FOREIGN KEY ("tenant", "folderCode") ` +
                'REFERENCES "app"."folder"("tenant", "code") ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED'
            );
          };

        it.each([
          ['改成别的名字', 'note', 'memo'],
          ['改成旧名字的开头', 'note_item', 'note']
        ])('表在更早的一版改过名，%s，外键还带着旧名字：没有建回来的，一样报错回滚', async (_what, old, renamed) => {
          const dbName = newLibrary();
          const version = { name: 'Memo', tableName: renamed };
          const rename: Up = executor => executor.query(`ALTER TABLE IF EXISTS "app"."${old}" RENAME TO "${renamed}"`);
          await open(dbName, [noteOf(['region', 'tenant', 'code'], { ...version, tableName: old }), before[1]]);
          await closeAll();
          await open(dbName, [noteOf(['region', 'tenant', 'code'], version), before[1]], [rename]);
          await closeAll();

          const { message } = await failureOf(
            open(dbName, [withoutRegion(version), folderOf('tenant', 'code')], [rename, dropRegion])
          );

          expect(message).toContain(`${old}_folder_fk`);
          expect(message).toContain(`ALTER TABLE "app"."${renamed}" ADD CONSTRAINT "${renamed}_folder_fk"`);
        });

        it('在迁移里删完列建回来：打得开，外键管用，级联也在', async () => {
          const dbName = await oldLibrary();

          const library = await open(
            dbName,
            [withoutRegion(), folderOf('tenant', 'code')],
            [dropRegion, rebuild('随便起的名字')]
          );

          await expect(library.save({ title: '悬空', tenant: 't', folderCode: 'x' })).rejects.toThrow();
          const [folder] = await library.rows(library.entities[1]);
          await folder.remove();
          expect(await library.titles()).toEqual([]);
        });

        it('照文档写成删掉了才建：跳过了加这个实体的那一版，表是这次升级才建的，也打得开', async () => {
          @Entity({ name: 'Tag', namespace: 'app', tableName: 'tag', properties: [text('label')] })
          class Tag extends EntityBase {}
          const versions = [withoutRegion(), folderOf('tenant', 'code')];
          const createFirst: Up = async (executor, ...entities) => executor.ensureSchema(entities);
          const dropAndRebuild: Up = async (executor, Note, Folder) => {
            const isDropped = await executor.dropColumn(Note, 'region');
            await executor.dropColumn(Folder, 'region');
            if (isDropped) await rebuild('note_folder_fk')(executor, Note, Folder);
          };
          for (const ups of [[createFirst, dropAndRebuild], [dropAndRebuild]]) {
            const library = await open(await libraryOf(Tag), versions, ups);
            await expect(library.save({ title: '悬空', tenant: 't', folderCode: 'x' })).rejects.toThrow();
            await closeAll();
          }

          const library = await open(await oldLibrary(), versions, [createFirst, dropAndRebuild]);
          await expect(library.save({ title: '悬空', tenant: 't', folderCode: 'x' })).rejects.toThrow();
        });

        it('建回来的那条，引用的列与声明的对不上：照样报错', async () => {
          const dbName = await oldLibrary();
          const swapped: Up = async executor => {
            await executor.query('CREATE UNIQUE INDEX "swapped" ON "app"."folder" ("code", "tenant")');
            await executor.query(
              `ALTER TABLE ${table} ADD CONSTRAINT "note_folder_fk" FOREIGN KEY ("tenant", "folderCode") ` +
                'REFERENCES "app"."folder"("code", "tenant") NOT VALID'
            );
          };

          const { message } = await failureOf(
            open(dbName, [withoutRegion(), folderOf('tenant', 'code')], [dropRegion, swapped])
          );

          expect(message).toContain('note_folder_fk');
        });

        it('外键已经不声明了：跟着列一起删', async () => {
          const dbName = await oldLibrary();

          const library = await open(
            dbName,
            [withoutRegion({ foreignKeys: [] }), folderOf('tenant', 'code')],
            [dropRegion]
          );

          await library.save({ title: '新的', tenant: 't', folderCode: 'x' });
          expect(await library.titles()).toEqual(['新的', '旧笔记']);
        });

        it('有一版不声明外键、删了列，下一版又声明并手写建上：逐版升级与直接跳过来都打得开', async () => {
          const foreign = [withoutRegion({ foreignKeys: [] }), folderOf('tenant', 'code')];
          const declared = [withoutRegion(), folderOf('tenant', 'code')];
          const addForeignKey: Up = executor =>
            executor.query(
              `ALTER TABLE ${table} ADD CONSTRAINT "note_folder_fk" FOREIGN KEY ("tenant", "folderCode") ` +
                'REFERENCES "app"."folder"("tenant", "code") ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED'
            );
          const addIndex: Up = executor =>
            executor.query('CREATE UNIQUE INDEX IF NOT EXISTS "idx_folder_scope" ON "app"."folder" ("tenant", "code")');
          for (const versions of [[foreign, declared], [declared]]) {
            const dbName = await oldLibrary();
            for (const version of versions) {
              const ups = version === declared ? [dropRegion, addIndex, addForeignKey] : [dropRegion];
              const library = await open(dbName, version, ups);
              if (version === declared) {
                await expect(library.save({ title: '悬空', tenant: 't', folderCode: 'x' })).rejects.toThrow();
              }
              await closeAll();
            }
          }
        });

        it('两条外键都用着这一列，只建回来一条：点名没建回来的那条', async () => {
          const both = (...mapped: [string, ...string[]]) =>
            ['folderCode', 'parentCode'].map(code => ({
              name: code === 'folderCode' ? 'folder' : 'parent',
              properties: [...mapped.slice(0, -1), code],
              mappedEntity: 'Folder',
              mappedNamespace: 'app',
              mappedProperties: mapped
            }));
          const codes = [TITLE, text('tenant'), text('folderCode'), text('parentCode')];
          const dbName = newLibrary();
          const full = noteWith([...codes, text('region')], { foreignKeys: both('region', 'tenant', 'code') });
          await open(dbName, [full, before[1]]);
          await closeAll();
          const narrow = noteWith(codes, { foreignKeys: both('tenant', 'code') });

          const { message } = await failureOf(
            open(dbName, [narrow, folderOf('tenant', 'code')], [dropRegion, rebuild('note_folder_fk')])
          );

          expect(message).toContain('note_parent_fk');
          expect(message).not.toContain('note_folder_fk');
        });

        it.each([
          ['丢的那条不声明了', false],
          ['丢的那条换了列、已经建回来', true]
        ])('另一条外键共用着一列，这个库里从来没有过它的约束，%s：照样打得开', async (_what, isMoved) => {
          const key = (name: string, code: string) => ({
            name,
            properties: ['tenant', code],
            mappedEntity: 'Folder',
            mappedNamespace: 'app',
            mappedProperties: ['tenant', 'code']
          });
          const Folder = folderOf('tenant', 'code');
          const codes = [TITLE, text('tenant')];
          const HOME = text('homeCode', { nullable: true });
          const MOVED = text('folderId', { nullable: true });
          const addHome: Up = async (executor, Note) => {
            await executor.addColumn(Note, { name: 'homeCode', type: PropertyType.string });
          };
          const dbName = newLibrary();
          await open(dbName, [
            noteWith([...codes, text('folderCode')], { foreignKeys: [key('folder', 'folderCode')] }),
            Folder
          ]);
          await closeAll();
          const both = [key('folder', 'folderCode'), key('home', 'homeCode')];
          await open(
            dbName,
            [noteWith([...codes, text('folderCode'), HOME], { foreignKeys: both }), Folder],
            [addHome]
          );
          await closeAll();

          const moved = isMoved ? [key('folder', 'folderId')] : [];
          const Latest = noteWith([...codes, HOME, ...(isMoved ? [MOVED] : [])], {
            foreignKeys: [...moved, key('home', 'homeCode')]
          });
          const dropFolder: Up = async (executor, Note) => {
            if (isMoved) await executor.addColumn(Note, { name: 'folderId', type: PropertyType.string });
            await executor.dropColumn(Note, 'folderCode');
            if (!isMoved) return;
            await executor.query(
              `ALTER TABLE ${table} ADD CONSTRAINT "note_folder_fk" FOREIGN KEY ("tenant", "folderId") ` +
                'REFERENCES "app"."folder"("tenant", "code")'
            );
          };
          const library = await open(dbName, [Latest, Folder], [addHome, dropFolder]);

          await library.save({ title: '新的', tenant: 't' });
          expect(await library.titles()).toEqual(['新的']);
        });

        it('引用自己这张表的外键，两头都用着这一列：没有建回来的报错，建回来、不再声明的打得开', async () => {
          const parent = (...scope: readonly string[]) => ({
            name: 'parent',
            properties: [...scope, 'parentCode'],
            mappedEntity: 'Note',
            mappedNamespace: 'app',
            mappedProperties: [...scope, 'code']
          });
          const treeOf = (scope: readonly string[], foreignKeys: readonly object[]): EntityType =>
            noteWith([TITLE, ...scope.map(name => text(name)), text('code'), text('parentCode', { nullable: true })], {
              foreignKeys,
              indexes: [{ name: 'scope', properties: [...scope, 'code'], unique: true }]
            });
          const rebuildParent: Up = async executor => {
            await executor.query('CREATE UNIQUE INDEX "idx_note_scope" ON "app"."note" ("tenant", "code")');
            await executor.query(
              `ALTER TABLE ${table} ADD CONSTRAINT "note_parent_fk" FOREIGN KEY ("tenant", "parentCode") ` +
                'REFERENCES "app"."note"("tenant", "code") DEFERRABLE INITIALLY DEFERRED'
            );
          };
          const full = ['region', 'tenant'];
          const Kept = treeOf(['tenant'], [parent('tenant')]);
          const dbName = await libraryOf(treeOf(full, [parent(...full)]), {
            title: '旧笔记',
            region: 'eu',
            tenant: 't',
            code: 'a'
          });

          const { message } = await failureOf(open(dbName, [Kept], [dropRegion]));
          expect(message).toContain('note_parent_fk');

          const library = await open(dbName, [Kept], [dropRegion, rebuildParent]);
          await expect(library.save({ title: '新的', tenant: 't', code: 'b', parentCode: 'x' })).rejects.toThrow();
          await closeAll();

          const other = await libraryOf(treeOf(full, [parent(...full)]), {
            title: '旧笔记',
            region: 'eu',
            tenant: 't',
            code: 'a'
          });
          const { save, rows } = await open(other, [treeOf(['tenant'], [])], [dropRegion]);
          await save({ title: '新的', tenant: 't', code: 'b', parentCode: 'x' });
          expect(await rows()).toHaveLength(2);
        });

        it('引用自己这张表的外键不再声明，两头用着的列先删、后删都行', async () => {
          const FULL = [TITLE, text('tenant'), text('code'), text('parentCode')];
          const parent = {
            name: 'parent',
            properties: ['tenant', 'parentCode'],
            mappedEntity: 'Note',
            mappedNamespace: 'app',
            mappedProperties: ['tenant', 'code']
          };
          const Before = noteWith(FULL, {
            foreignKeys: [parent],
            indexes: [{ name: 'scope', properties: ['tenant', 'code'], unique: true }]
          });
          for (const columns of [
            ['tenant', 'parentCode'],
            ['parentCode', 'tenant']
          ]) {
            const dbName = await libraryOf(Before, { title: '旧笔记', tenant: 't', code: 'a', parentCode: 'a' });

            const library = await open(
              dbName,
              [noteWith([TITLE, text('code')])],
              [
                async (executor, Note) => {
                  for (const column of columns) await executor.dropColumn(Note, column);
                }
              ]
            );

            expect(await library.titles()).toEqual(['旧笔记']);
            await closeAll();
          }
        });
      });
    });

    it.each([
      ['约束名长得可能截短过', 'preferredSupplierWarehouseId', 'preferred_supplier_warehouse_id'],
      ['约束名的结尾与复合外键的一样', 'parentFolder', 'parent_folder']
    ])('去掉的关系不属于仍声明着的复合外键，%s：照样删得掉', async (_what, relation, columnName) => {
      const item = (relations: readonly object[]): EntityType =>
        noteWith([TITLE, text('tenant'), text('folderCode')], {
          name: 'LineItem',
          tableName: 'purchase_order_line_item',
          foreignKeys: [
            {
              name: 'folder',
              properties: ['tenant', 'folderCode'],
              mappedEntity: 'Folder',
              mappedNamespace: 'app',
              mappedProperties: ['tenant', 'code']
            }
          ],
          relations: [...relations]
        });
      @Entity({
        name: 'Folder',
        namespace: 'app',
        tableName: 'folder',
        properties: [text('tenant'), text('code')],
        indexes: [{ name: 'scope', properties: ['tenant', 'code'], unique: true }]
      })
      class Folder extends EntityBase {}
      const removed = {
        name: relation,
        kind: RelationKind.MANY_TO_ONE,
        mappedEntity: 'Folder',
        mappedNamespace: 'app',
        mappedProperty: 'id',
        columnName,
        nullable: true
      };
      const dbName = newLibrary();
      const first = await open(dbName, [item([removed]), Folder]);
      await first.save({ tenant: 't', code: 'a' }, first.entities[1]);
      await first.save({ title: '旧的', tenant: 't', folderCode: 'a' });
      await closeAll();

      const library = await open(
        dbName,
        [item([]), Folder],
        [(executor, Item) => executor.dropColumn(Item, columnName)]
      );

      expect(await library.titles()).toEqual(['旧的']);
      await expect(library.save({ title: '悬空', tenant: 't', folderCode: 'x' })).rejects.toThrow();
    });

    it.each([
      ['布尔', { type: PropertyType.boolean, default: true }, true],
      ['枚举', { type: PropertyType.enum, enum: ['a', 'b'], default: 'b' }, 'b'],
      ['JSON', { type: PropertyType.json, default: { a: 1 } }, { a: 1 }]
    ])(
      '建表、删列、又加回同名的列，后来是带取值检查的%s：从建表之前直接升上来也打得开',
      async (_what, declared, value) => {
        @Entity({ name: 'Folder', namespace: 'app', tableName: 'folder', properties: [text('label')] })
        class Folder extends EntityBase {}
        const dbName = newLibrary();
        await open(dbName, [Folder]);
        await closeAll();
        const dropped: boolean[] = [];
        const steps: Up[] = [
          (executor, Note) => executor.ensureSchema([Note]),
          async (executor, Note) => dropped.push(await executor.dropColumn(Note, 'status'))
        ];

        const library = await open(
          dbName,
          [noteWith([TITLE, { name: 'status', ...declared } as never]), Folder],
          steps
        );

        expect(dropped).toEqual([false]);
        await library.save({ title: '新的' });
        expect(await library.rows()).toMatchObject([{ title: '新的', status: value }]);
      }
    );

    // SQLite 的外键不推迟检查，本来就得先写父行
    it.runIf(!isSqlite)('迁移接住了删不掉的报错：什么都没动，后面照样可以先写子行、再写父行', async () => {
      const note = {
        name: 'note',
        kind: RelationKind.MANY_TO_ONE,
        mappedEntity: 'Note',
        mappedNamespace: 'app',
        mappedProperty: 'id',
        nullable: true
      } as const;
      @Entity({ name: 'Tag', namespace: 'app', tableName: 'tag', properties: [text('label')], relations: [note] })
      class Tag extends EntityBase {}
      const dbName = newLibrary();
      const { query } = await open(dbName, [noteWith([TITLE, text('legacy', { nullable: true })]), Tag]);
      await query(`CREATE VIEW "app"."titles" AS SELECT "legacy" FROM ${table}`);
      await closeAll();
      const refused: unknown[] = [];
      const childFirst: Up = async (executor, Note, TagType) => {
        await executor.dropColumn(Note, 'legacy').catch((error: unknown) => refused.push(error));
        const parent = Object.assign(new (Note as new () => EntityBase & Row)(), { title: '父行' });
        const child = Object.assign(new (TagType as new () => EntityBase & Row)(), { label: 'a', noteId: parent.id });
        await executor.getRepository(TagType).create(child);
        await executor.getRepository(Note).create(parent);
      };

      const library = await open(dbName, [NoteWithoutLegacy, Tag], [childFirst]);

      expect(refused).toHaveLength(1);
      expect(await library.titles()).toEqual(['父行']);
    });

    it('建表时就有的布尔列：PGlite 删得掉；SQLite 删不掉，报错说明怎么办', async () => {
      const Flagged = noteWith([TITLE, { name: 'done', type: PropertyType.boolean } as never]);
      const dbName = await libraryOf(Flagged, { title: '旧笔记', done: true });
      const dropDone: Up = (executor, Note) => executor.dropColumn(Note, 'done');

      if (isSqlite) {
        expect((await failureOf(open(dbName, [NoteWithoutLegacy], [dropDone]))).message).toMatch(/done.*声明回来/s);
        return;
      }
      expect(await (await open(dbName, [NoteWithoutLegacy], [dropDone])).titles()).toEqual(['旧笔记']);
    });
  }
);

afterAll(stopReopenableLocals);
