/**
 * @fileoverview 实体加了字段之后打开旧库（US-045）：能安全补的列自动补上，迁移里可以先补列、补表再回填。
 *
 * SQLite 与 PGlite 跑同一组用例（AC#14）。补不了的列怎么报错见 `entity-columns-upgrade.spec.ts`。
 */
import {
  AiaoRx,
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
const BY_TITLE = { name: 'by_title' as const, properties: ['title'] };

@Entity({ ...NOTE, properties: [TITLE], indexes: [BY_TITLE] })
class NoteBefore extends EntityBase {}

/** 只多一个可空字段 */
@Entity({ ...NOTE, properties: [TITLE, { name: 'body', type: PropertyType.string, nullable: true }] })
class NoteWithBody extends EntityBase {}

const DAY = new Date('2026-01-02T03:04:05.678Z');

/** 每种带常量默认值的字段各一个 */
@Entity({
  ...NOTE,
  properties: [
    TITLE,
    { name: 'state', type: PropertyType.string, default: "it's draft" },
    { name: 'size', type: PropertyType.integer, default: -3 },
    { name: 'ratio', type: PropertyType.number, default: 0.5 },
    { name: 'pinned', type: PropertyType.boolean, default: true },
    { name: 'dueAt', columnName: 'due_at', type: PropertyType.date, default: DAY },
    { name: 'kind', type: PropertyType.enum, enum: ['memo', 'task'], default: 'memo' },
    { name: 'tags', type: PropertyType.stringArray, default: ['a', 'b'] },
    { name: 'meta', type: PropertyType.json, default: { depth: 1 } }
  ]
})
class NoteWithDefaults extends EntityBase {}

/** 必填的 `level`：平台补不了 */
@Entity({ ...NOTE, properties: [TITLE, { name: 'level', type: PropertyType.string }] })
class NoteWithLevel extends EntityBase {}

/** `title` 改名成 `heading` */
@Entity({ ...NOTE, properties: [{ name: 'heading', type: PropertyType.string }] })
class NoteRenamed extends EntityBase {}

/** 新实体，`NoteInFolder` 引用它 */
@Entity({
  name: 'Folder',
  namespace: 'app',
  tableName: 'folder',
  properties: [{ name: 'label', type: PropertyType.string }]
})
class Folder extends EntityBase {}

/** 两个外键、一个唯一字段、一个用到新列的组合索引；原来的索引也加上了新列 */
@Entity({
  ...NOTE,
  properties: [TITLE, { name: 'slug', type: PropertyType.string, nullable: true, unique: true }],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'Folder',
      mappedNamespace: 'app',
      mappedProperty: 'id',
      nullable: true,
      onDelete: 'CASCADE'
    },
    {
      name: 'cover',
      kind: RelationKind.ONE_TO_ONE,
      mappedEntity: 'Folder',
      mappedNamespace: 'app',
      mappedProperty: 'id',
      nullable: true
    }
  ],
  indexes: [
    { name: 'by_title', properties: ['title', 'slug'] },
    { name: 'by_folder', properties: ['folderId', 'title'] }
  ]
})
class NoteInFolder extends EntityBase {}

type Row = Record<string, unknown>;
type Migrate = (entities: EntityType[]) => MigrationType[];
const ALL = { combinator: 'and', rules: [] } as const;

/** 表上的列、外键、取值检查与索引；与建表语句的写法、列的先后无关 */
const STRUCTURE = {
  SQLite: [
    `SELECT name, type, "notnull", dflt_value FROM pragma_table_info('app$note')`,
    `SELECT "from", "table", "to", on_delete, on_update FROM pragma_foreign_key_list('app$note')`,
    `SELECT i.name, i."unique", group_concat(c.name) FROM pragma_index_list('app$note') AS i, pragma_index_info(i.name) AS c GROUP BY i.name`
  ],
  PGlite: [
    `SELECT a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_get_expr(d.adbin, d.adrelid)
       FROM pg_attribute AS a LEFT JOIN pg_attrdef AS d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = 'app.note'::regclass AND a.attnum > 0 AND NOT a.attisdropped`,
    `SELECT conname, pg_get_constraintdef(oid), condeferred FROM pg_constraint WHERE conrelid = 'app.note'::regclass AND contype <> 'n'`,
    `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'app' AND tablename = 'note'`
  ]
} as const;

describe.each(Object.entries(REOPENABLE_LOCALS))(
  '给实体加字段之后打开旧库（%s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (name, local) => {
    const opened: AiaoRx[] = [];

    interface Library {
      readonly entities: EntityType[];
      readonly adapter: LocalAiaoRxAdapter;
      /** 发给宿主的全部请求，按先后 */
      readonly requests: readonly string[];
      rows(EntityType: EntityType): Promise<Row[]>;
      structure(): Promise<unknown[]>;
    }

    const open = async (dbName: string, versions: EntityType[], migrate: Migrate = () => []): Promise<Library> => {
      const entities = cloneEntityClasses(versions);
      const requests: string[] = [];
      const rx = new AiaoRx({
        dbName,
        context: { clientId: 'device' },
        entities,
        migrations: migrate(entities),
        sync: { type: SyncType.None, local: { adapter: local.adapter } }
      });
      rx.adapter(
        local.adapter,
        db => local.create(db, payload => requests.push(JSON.stringify(payload))) as unknown as IAiaoRxAdapter
      );
      opened.push(rx);
      const adapter = (await rx.connect(local.adapter)) as unknown as LocalAiaoRxAdapter;
      const rows = (EntityType: EntityType) =>
        adapter.transaction(
          executor =>
            executor.getRepository(EntityType).find({ where: ALL, orderBy: [{ field: 'createdAt', sort: 'asc' }] }),
          false
        ) as Promise<Row[]>;
      const structure = () =>
        adapter.transaction(async executor => {
          const parts: unknown[] = [];
          for (const sql of STRUCTURE[name as keyof typeof STRUCTURE]) {
            const { rows } = await executor.query(sql);
            parts.push(rows.map(row => JSON.stringify(row)).sort());
          }
          return parts;
        }, false);
      return { entities, adapter, requests, rows, structure };
    };
    const closeAll = async (): Promise<void> => {
      for (const rx of opened.splice(0)) await rx.disconnectAll();
    };
    const save = async (EntityType: EntityType, values: Row): Promise<Row> => {
      const entity = Object.assign(new (EntityType as new () => EntityBase & Row)(), values);
      await entity.save();
      return entity;
    };
    const update = (adapter: LocalAiaoRxAdapter, EntityType: EntityType, row: Row, patch: Row): Promise<unknown> =>
      adapter.transaction(executor => executor.getRepository(EntityType).update(row as never, patch as never));

    const newLibrary = () => `entity-columns-added-${crypto.randomUUID()}`;
    /** 上一版的应用留下的库：一条笔记 */
    const previousVersion = async (): Promise<string> => {
      const dbName = newLibrary();
      const { entities } = await open(dbName, [NoteBefore]);
      await save(entities[0], { title: '旧笔记' });
      await closeAll();
      return dbName;
    };

    afterEach(closeAll);

    it('AC#4 可空字段：旧行为空，其余字段不变；旧行能改，也能新增', async () => {
      const dbName = newLibrary();
      const before = await open(dbName, [NoteBefore]);
      await save(before.entities[0], { title: '旧笔记' });
      const [original] = await before.rows(before.entities[0]);
      const { id, title, createdAt, updatedAt } = original;
      await closeAll();

      const { entities, adapter, rows } = await open(dbName, [NoteWithBody]);

      const [old] = await rows(entities[0]);
      expect(old).toMatchObject({ id, title, createdAt, updatedAt, body: null });
      await update(adapter, entities[0], old, { body: '补写' });
      await save(entities[0], { title: '新笔记', body: '正文' });
      expect(await rows(entities[0])).toMatchObject([
        { title: '旧笔记', body: '补写' },
        { title: '新笔记', body: '正文' }
      ]);
    });

    it('AC#5 常量默认值：旧行得到默认值，值与表结构都和新建的库相同', async () => {
      const values = ({ state, size, ratio, pinned, dueAt, kind, tags, meta }: Row) => ({
        state,
        size,
        ratio,
        pinned,
        dueAt,
        kind,
        tags,
        meta
      });
      const fresh = await open(newLibrary(), [NoteWithDefaults]);
      await save(fresh.entities[0], { title: '新库' });
      const [expected] = (await fresh.rows(fresh.entities[0])).map(values);
      const expectedStructure = await fresh.structure();
      await closeAll();
      expect(expected).toEqual({
        state: "it's draft",
        size: -3,
        ratio: 0.5,
        pinned: true,
        dueAt: DAY,
        kind: 'memo',
        tags: ['a', 'b'],
        meta: { depth: 1 }
      });

      const { entities, adapter, rows, structure } = await open(await previousVersion(), [NoteWithDefaults]);

      const [old] = await rows(entities[0]);
      expect(values(old)).toEqual(expected);
      expect((await structure())[0]).toEqual(expectedStructure[0]);
      await update(adapter, entities[0], old, { size: 7, pinned: false });
      await save(entities[0], { title: '新笔记' });
      const [changed, added] = await rows(entities[0]);
      expect(values(changed)).toEqual({ ...expected, size: 7, pinned: false });
      expect(values(added)).toEqual(expected);
      await expect(
        adapter.transaction(executor =>
          executor.query(`UPDATE ${executor.tableRef(entities[0])} SET "kind" = 'unknown'`)
        )
      ).rejects.toThrow();
    });

    it('AC#6 可空的关系：外键列、外键约束与索引和新建的库一致，悬空的外键写不进去', async () => {
      const fresh = await open(newLibrary(), [NoteInFolder, Folder]);
      const expected = await fresh.structure();
      await closeAll();

      const { entities, rows, structure } = await open(await previousVersion(), [NoteInFolder, Folder]);

      expect(await structure()).toEqual(expected);
      const [Note, NewFolder] = entities;
      expect(await rows(Note)).toMatchObject([{ title: '旧笔记', slug: null, folderId: null, coverId: null }]);
      const folder = await save(NewFolder, { label: '文件夹' });
      await save(Note, { title: '新笔记', slug: 'one', folderId: folder['id'], coverId: folder['id'] });
      await expect(save(Note, { title: '悬空', folderId: crypto.randomUUID() })).rejects.toThrow();
      await expect(save(Note, { title: '重复', slug: 'one' })).rejects.toThrow();
      await expect(save(Note, { title: '一对一重复', coverId: folder['id'] })).rejects.toThrow();
      expect(await rows(Note)).toHaveLength(2);
    });

    it('AC#7 迁移里先补列、补表，再回填、给新实体写第一行：只执行一次', async () => {
      const dbName = await previousVersion();
      let runs = 0;
      const migrate: Migrate = ([Note, NewFolder]) => [
        migration('0001-file-the-notes', async (executor: MigrationExecutor) => {
          runs += 1;
          // 只点名笔记：它的外键引用文件夹，那张表一起建
          await executor.ensureSchema([Note]);
          const folder = Object.assign(new (NewFolder as new () => EntityBase & Row)(), { label: '收件箱' });
          await executor.getRepository(NewFolder).create(folder);
          const [note] = await executor.getRepository(Note).find({ where: ALL });
          await executor.getRepository(Note).update(note, { slug: 'first', folderId: folder.id } as never);
        })
      ];

      const first = await open(dbName, [NoteInFolder, Folder], migrate);
      const [folder] = await first.rows(first.entities[1]);
      expect(folder).toMatchObject({ label: '收件箱' });
      expect(await first.rows(first.entities[0])).toMatchObject([
        { title: '旧笔记', slug: 'first', folderId: folder['id'] }
      ]);
      const upgraded = await first.structure();
      await closeAll();

      const second = await open(dbName, [NoteInFolder, Folder], migrate);
      expect(await second.rows(second.entities[1])).toHaveLength(1);
      await closeAll();
      const fresh = await open(newLibrary(), [NoteInFolder, Folder]);
      expect(upgraded).toEqual(await fresh.structure());
      expect(runs).toBe(1);
    });

    it('迁移里先写了数据再补列：照样能补，之后的写入仍可以先写子行再写父行', async () => {
      const { entities, rows } = await open(await previousVersion(), [NoteInFolder, Folder], ([Note, NewFolder]) => [
        migration('0001-write-then-ensure', async (executor: MigrationExecutor) => {
          await executor.query(`UPDATE ${executor.tableRef(Note)} SET "title" = '改过'`);
          await executor.ensureSchema([Note, NewFolder]);
          await executor.query(`UPDATE ${executor.tableRef(Note)} SET "slug" = 'after'`);
        })
      ]);
      expect(await rows(entities[0])).toMatchObject([{ title: '改过', slug: 'after' }]);
    });

    it('ensureSchema 里有补不了的列：报清楚，库停在升级之前；先手写加上它就能用', async () => {
      const dbName = await previousVersion();
      const ensure: Migrate = ([Note]) => [
        migration('0001-ensure', (executor: MigrationExecutor) => executor.ensureSchema([Note]))
      ];
      const failure = await open(dbName, [NoteWithLevel], ensure).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(AiaoRxColumnDriftError);
      const { drifts } = failure as AiaoRxColumnDriftError;
      expect(drifts.flatMap(({ missing }) => missing.map(({ column, reason }) => [column, reason]))).toEqual([
        ['level', 'required']
      ]);
      await closeAll();

      const { entities, rows } = await open(dbName, [NoteWithLevel], ([Note]) => [
        migration('0001-ensure', async (executor: MigrationExecutor) => {
          for (const sql of drifts[0].missing[0].statements) await executor.query(sql);
          await executor.ensureSchema([Note]);
          await executor.query(`UPDATE ${executor.tableRef(Note)} SET "level" = 'low'`);
        })
      ]);
      expect(await rows(entities[0])).toMatchObject([{ title: '旧笔记', level: 'low' }]);
    });

    it('AC#8 迁移把旧列改名为新字段：旧数据在新字段里，没有多补一个空列', async () => {
      const { entities, rows, structure } = await open(await previousVersion(), [NoteRenamed], ([Note]) => [
        migration('0001-rename-title', async (executor: MigrationExecutor) => {
          await executor.query(`ALTER TABLE ${executor.tableRef(Note)} RENAME COLUMN "title" TO "heading"`);
          await executor.ensureSchema([Note]);
        })
      ]);
      expect(await rows(entities[0])).toMatchObject([{ heading: '旧笔记' }]);
      const [columns] = (await structure()) as string[][];
      expect(columns.filter(column => /"(title|heading)"/.test(column))).toHaveLength(1);
    });

    it('AC#10 两个标签页同时打开同一个旧库：都能打开，都能读写', async () => {
      const dbName = await previousVersion();

      const tabs = await Promise.all([open(dbName, [NoteWithBody]), open(dbName, [NoteWithBody])]);

      for (const [index, { entities }] of tabs.entries()) {
        await save(entities[0], { title: `标签页 ${index}`, body: '正文' });
      }
      for (const { entities, rows } of tabs) {
        expect(await rows(entities[0])).toMatchObject([
          { title: '旧笔记', body: null },
          { title: '标签页 0', body: '正文' },
          { title: '标签页 1', body: '正文' }
        ]);
      }
    });

    it('AC#11 实体与迁移都没有变化：再次打开不查列', async () => {
      const dbName = await previousVersion();
      const readsColumns = ({ requests }: Library) =>
        requests.some(request => /pragma_table_xinfo|jsonb_to_recordset/.test(request));
      const upgraded = await open(dbName, [NoteWithBody]);
      expect(readsColumns(upgraded)).toBe(true);
      await closeAll();

      const again = await open(dbName, [NoteWithBody]);

      expect(again.requests.length).toBeGreaterThan(0);
      expect(readsColumns(again)).toBe(false);
    });

    it('自动补过列的库再用上一版打开：读写照常；换回新版本，补过的列与值都在', async () => {
      const dbName = await previousVersion();
      const upgraded = await open(dbName, [NoteWithBody]);
      const [note] = await upgraded.rows(upgraded.entities[0]);
      await update(upgraded.adapter, upgraded.entities[0], note, { body: '正文' });
      await closeAll();

      const old = await open(dbName, [NoteBefore]);
      const [seen] = await old.rows(old.entities[0]);
      await update(old.adapter, old.entities[0], seen, { title: '旧版本改过' });
      await save(old.entities[0], { title: '旧版本新增' });
      await closeAll();

      const { entities, rows } = await open(dbName, [NoteWithBody]);
      expect(await rows(entities[0])).toMatchObject([
        { title: '旧版本改过', body: '正文' },
        { title: '旧版本新增', body: null }
      ]);
    });
  }
);

afterAll(stopReopenableLocals);
