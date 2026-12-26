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
        const { rows } = await library.query(
          isSqlite ?
            `SELECT name FROM sqlite_master WHERE type = 'trigger' AND name GLOB '_fts_*'`
          : `SELECT tgname FROM pg_trigger WHERE tgname = 'note__fts_trg'`
        );
        expect(rows).toHaveLength(statements.length === 0 ? 0 : kept);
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

    const pgTrigger = (timing: string, onTable: string, body: string): string[] => [
      `CREATE FUNCTION app.audit() RETURNS trigger AS $$ BEGIN ${body} RETURN NEW; END; $$ LANGUAGE plpgsql`,
      `CREATE TRIGGER app_audit ${timing} UPDATE ON ${onTable} FOR EACH ROW EXECUTE FUNCTION app.audit()`
    ];

    it('列名同时是 SQL 的关键字：手写的倒序索引、触发器里的语法都不算用着它', async () => {
      const Keyed = noteWith([TITLE, text('desc'), text('end')]);
      const dbName = newLibrary();
      const { save, query } = await open(dbName, [Keyed]);
      await query(`CREATE UNIQUE INDEX "by_newest" ON ${table} ("title" DESC)`);
      const statements =
        isSqlite ?
          [`CREATE TRIGGER app_audit AFTER UPDATE ON ${table} BEGIN SELECT CASE WHEN 1 THEN 2 END; END`]
        : pgTrigger('BEFORE', table, `IF NEW."title" = '' THEN NEW."title" := '空'; END IF;`);
      for (const sql of statements) await query(sql);
      await save({ title: '旧笔记', desc: 'a', end: 'b' });
      await closeAll();
      const dropBoth: Up = async (executor, Note) => {
        for (const column of ['desc', 'end']) await executor.dropColumn(Note, column);
      };

      const library = await open(dbName, [NoteWithoutLegacy], [dropBoth]);

      await expect(library.save({ title: '旧笔记' })).rejects.toThrow();
      await Object.assign((await library.rows())[0], { title: '改过' }).save();
      expect(await library.titles()).toEqual(['改过']);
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

    const folderTable = isSqlite ? '"app$folder"' : '"app"."folder"';
    it.each([
      [
        '读它',
        isSqlite ?
          [`CREATE TRIGGER app_audit AFTER UPDATE ON ${table} WHEN NEW."legacy" = '' BEGIN SELECT 1; END`]
        : pgTrigger('BEFORE', table, `NEW."title" := NEW."legacy";`)
      ],
      [
        '写它',
        isSqlite ?
          [`CREATE TRIGGER app_audit AFTER UPDATE OF title ON ${table} BEGIN UPDATE ${table} SET legacy = 'x'; END`]
        : pgTrigger('BEFORE', table, `NEW.legacy := 'x';`)
      ],
      [
        '从别的表写它',
        isSqlite ?
          [
            `CREATE TRIGGER app_audit AFTER UPDATE ON ${folderTable} BEGIN UPDATE ${table} SET "legacy" = NEW."label"; END`
          ]
        : pgTrigger('AFTER', folderTable, `UPDATE ${table} SET "legacy" = NEW."label";`)
      ],
      [
        '用 * 抄整行',
        isSqlite ?
          [
            `CREATE TABLE archive AS SELECT * FROM ${table}`,
            `CREATE TRIGGER app_audit AFTER UPDATE ON ${table} BEGIN INSERT INTO archive SELECT * FROM ${table}; END`
          ]
        : [
            `CREATE TABLE "app"."archive" AS SELECT * FROM ${table}`,
            ...pgTrigger('AFTER', table, 'INSERT INTO app.archive SELECT OLD.*;')
          ]
      ],
      ['是视图', [`CREATE VIEW ${isSqlite ? 'app_audit' : '"app"."app_audit"'} AS SELECT "legacy" FROM ${table}`]]
    ])('应用自己的触发器或视图用着这一列，%s：删不掉，报错点名是哪个，照旧打得开', async (_how, statements) => {
      @Entity({ name: 'Folder', namespace: 'app', tableName: 'folder', properties: [text('label')] })
      class Folder extends EntityBase {}
      const dbName = newLibrary();
      const { query } = await open(dbName, [NoteWithLegacy, Folder]);
      for (const sql of statements) await query(sql);
      await closeAll();

      const drift = (await failureOf(open(dbName, [NoteWithoutLegacy, Folder]))) as AiaoRxColumnDriftError;
      expect(drift.drifts[0].extra).toEqual([{ column: 'legacy', blockedBy: expect.stringContaining('app_audit') }]);
      const { message } = await failureOf(open(dbName, [NoteWithoutLegacy, Folder], [dropLegacy]));

      expect(message).toContain('app/Note');
      expect(message).toContain('app_audit');
      const before = await open(dbName, [NoteWithLegacy, Folder]);
      await before.save({ title: '新的', legacy: 'a' });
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
