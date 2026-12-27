/**
 * @fileoverview 实体结构变了之后打开旧库（US-045）：对不上的列在连接时报清楚，失败时库停在升级之前。
 *
 * SQLite 与 PGlite 跑同一组用例（AC#14）。变更触发器跟着新结构走的用例见 `change-triggers-after-migration.spec.ts`，
 * 公开文档的示例原样执行见 `migration-docs.spec.ts`（AC#2）。
 */
import {
  AiaoRx,
  AiaoRxChange,
  type AiaoRxColumnDrift,
  AiaoRxColumnDriftError,
  AiaoRxMigration,
  cloneEntityClasses,
  Entity,
  EntityBase,
  type EntityType,
  getEntityMetadata,
  type IAiaoRxAdapter,
  type LocalAiaoRxAdapter,
  type MigrationExecutor,
  type MigrationType,
  PropertyType,
  RelationKind,
  SyncType,
  type TransactionExecutor
} from '@aiao/rx';
import { buildCreateFtsTableSql, buildFtsTriggersSql } from '@aiao/rx-adapter-pglite';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { migration, REOPENABLE_LOCALS, stopReopenableLocals } from './reopenable-locals.js';

const NOTE = { name: 'Note', namespace: 'app', tableName: 'note' } as const;
const FOLDER = { name: 'Folder', namespace: 'app', tableName: 'folder' } as const;
const TITLE = { name: 'title', type: PropertyType.string } as const;
const LABEL = { name: 'label', type: PropertyType.string } as const;

@Entity({ ...NOTE, properties: [TITLE] })
class NoteBefore extends EntityBase {}

@Entity({ ...FOLDER, properties: [LABEL] })
class FolderBefore extends EntityBase {}

/** 三处改动：必填的 `level`、可空的 `body`、指向文件夹的外键 */
@Entity({
  ...NOTE,
  properties: [
    TITLE,
    { name: 'level', type: PropertyType.string },
    { name: 'body', type: PropertyType.string, nullable: true }
  ],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'Folder',
      mappedNamespace: 'app',
      mappedProperty: 'id'
    }
  ]
})
class NoteAfter extends EntityBase {}

@Entity({ ...FOLDER, properties: [LABEL, { name: 'color', type: PropertyType.string, unique: true }] })
class FolderAfter extends EntityBase {}

/** 删列时各有各的牵连：唯一索引、归一化索引、两列共用的索引、取值检查 */
@Entity({
  ...NOTE,
  properties: [
    TITLE,
    { name: 'code', type: PropertyType.string, unique: true },
    { name: 'slug', type: PropertyType.string },
    { name: 'space', type: PropertyType.string }
  ],
  indexes: [
    { name: 'by_slug', properties: ['slug'], unique: true, normalized: true },
    { name: 'by_space_slug', properties: ['space', 'slug'] }
  ]
})
class NoteWithIndexes extends EntityBase {}

@Entity({ ...NOTE, properties: [TITLE, { name: 'done', type: PropertyType.boolean }] })
class NoteWithBoolean extends EntityBase {}

const PAIR = { name: 'pair' as const, unique: true };

@Entity({
  ...NOTE,
  properties: [TITLE, { name: 'legacy', type: PropertyType.string }],
  indexes: [{ ...PAIR, properties: ['title', 'legacy'] }]
})
class NoteWithPair extends EntityBase {}

/** 去掉了 `legacy`，同名的唯一索引还在，只剩 `title` */
@Entity({ ...NOTE, properties: [TITLE], indexes: [{ ...PAIR, properties: ['title'] }] })
class NoteWithNarrowPair extends EntityBase {}

/** 去掉必填的 `legacy`，加上必填的 `level` */
@Entity({ ...NOTE, properties: [TITLE, { name: 'level', type: PropertyType.string }] })
class NoteWithLevel extends EntityBase {}

const IN_FOLDER = {
  name: 'folder',
  kind: RelationKind.MANY_TO_ONE,
  mappedEntity: 'Folder',
  mappedNamespace: 'app',
  mappedProperty: 'id'
} as const;

@Entity({ ...NOTE, properties: [TITLE], relations: [IN_FOLDER] })
class NoteInFolder extends EntityBase {}

@Entity({ ...NOTE, properties: [TITLE, { name: 'level', type: PropertyType.string }], relations: [IN_FOLDER] })
class NoteInFolderWithLevel extends EntityBase {}

/** 主键的列名改了 */
@Entity({
  ...NOTE,
  properties: [
    { name: 'id', columnName: 'note_id', type: PropertyType.uuid, primary: true, default: () => crypto.randomUUID() },
    TITLE
  ]
})
class NoteWithRenamedId extends EntityBase {}

/** 唯一性写在实体级索引上的新字段，旧行会补上同一个默认值 */
@Entity({
  ...NOTE,
  properties: [TITLE, { name: 'color', type: PropertyType.string, default: 'red' }],
  indexes: [{ name: 'by_color', properties: ['color'], unique: true }]
})
class NoteWithUniqueIndex extends EntityBase {}

/** 唯一字段改了名，下一版又有新字段用回旧名字 */
@Entity({ ...NOTE, properties: [TITLE, { name: 'slug', type: PropertyType.string, unique: true }] })
class NoteWithSlug extends EntityBase {}

@Entity({ ...NOTE, properties: [TITLE, { name: 'handle', type: PropertyType.string, unique: true }] })
class NoteWithHandle extends EntityBase {}

@Entity({
  ...NOTE,
  properties: [
    TITLE,
    { name: 'handle', type: PropertyType.string, unique: true },
    { name: 'slug', type: PropertyType.string, nullable: true, unique: true }
  ]
})
class NoteWithBoth extends EntityBase {}

type Row = Record<string, unknown>;
type Migrate = (entities: EntityType[]) => MigrationType[];
const ALL = { combinator: 'and', rules: [] } as const;

/** 照报错说的写迁移，必填的列随后回填 */
const migrateBy =
  (
    drifts: readonly AiaoRxColumnDrift[],
    backfill?: (executor: TransactionExecutor, entities: EntityType[]) => Promise<void>
  ): Migrate =>
  entities => [
    migration('0001-follow-the-error', async executor => {
      for (const { entity, missing, extra } of drifts) {
        // 唯一的列没有语句，报错说要用 `addColumn`
        const Entity = entities.find(EntityType => getEntityMetadata(EntityType).name === entity) as EntityType;
        const unique = missing.filter(({ reason, statements }) => reason && statements.length === 0);
        for (const { column } of unique) await executor.addColumn(Entity, { name: column, type: PropertyType.string });
        for (const sql of missing.flatMap(({ statements }) => statements)) await executor.query(sql);
        for (const { column } of extra) await executor.dropColumn(Entity, column);
      }
      await backfill?.(executor, entities);
    })
  ];

describe.each(Object.entries(REOPENABLE_LOCALS))(
  '实体结构变了之后打开旧库（%s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    const opened: AiaoRx[] = [];

    /** 打开着的一个库；读写都不经过活查询 */
    interface Library {
      readonly rx: AiaoRx;
      readonly entities: EntityType[];
      readonly adapter: LocalAiaoRxAdapter;
      rows(EntityType: EntityType): Promise<Row[]>;
    }

    const open = async (dbName: string, versions: EntityType[], migrate: Migrate = () => []): Promise<Library> => {
      const entities = cloneEntityClasses(versions);
      const rx = new AiaoRx({
        dbName,
        context: { clientId: 'device' },
        entities,
        migrations: migrate(entities),
        sync: { type: SyncType.None, local: { adapter: local.adapter } }
      });
      rx.adapter(local.adapter, db => local.create(db) as unknown as IAiaoRxAdapter);
      opened.push(rx);
      const adapter = (await rx.connect(local.adapter)) as unknown as LocalAiaoRxAdapter;
      const rows = (EntityType: EntityType) =>
        adapter.transaction(
          executor => executor.getRepository(EntityType).find({ where: ALL, orderBy: [{ field: 'id', sort: 'asc' }] }),
          false
        ) as Promise<Row[]>;
      return { rx, entities, adapter, rows };
    };
    const closeAll = async (): Promise<void> => {
      for (const rx of opened.splice(0)) await rx.disconnectAll();
    };
    const save = async (EntityType: EntityType, values: Row): Promise<void> => {
      await Object.assign(new (EntityType as new () => EntityBase & Row)(), values).save();
    };

    /** 上一版的应用留下的库：一个文件夹、一条笔记 */
    const previousVersion = async (): Promise<string> => {
      const dbName = `entity-columns-${crypto.randomUUID()}`;
      const { entities } = await open(dbName, [NoteBefore, FolderBefore]);
      await save(entities[1], { label: '旧文件夹' });
      await save(entities[0], { title: '旧笔记' });
      await closeAll();
      return dbName;
    };

    const driftOf = async (opening: Promise<unknown>): Promise<AiaoRxColumnDriftError> => {
      const error = await opening.then(
        () => undefined,
        (reason: unknown) => reason
      );
      expect(error).toBeInstanceOf(AiaoRxColumnDriftError);
      await closeAll();
      return error as AiaoRxColumnDriftError;
    };

    /** 旧版本还打得开、读得到、写得进，也没有留下新版本的迁移记录 */
    const expectUntouched = async (dbName: string): Promise<void> => {
      const { entities, adapter, rows } = await open(dbName, [NoteBefore, FolderBefore]);
      expect(await rows(entities[0])).toMatchObject([{ title: '旧笔记' }]);
      expect(await rows(entities[1])).toMatchObject([{ label: '旧文件夹' }]);
      const added = ['level', 'body', 'folderId'].map(column =>
        adapter.transaction(
          executor => executor.query(`SELECT "${column}" FROM ${executor.tableRef(entities[0])}`),
          false
        )
      );
      expect((await Promise.allSettled(added)).map(({ status }) => status)).toEqual([
        'rejected',
        'rejected',
        'rejected'
      ]);
      const names = (await rows(AiaoRxMigration)).map(row => row['name'] as string);
      expect(names.filter(name => !name.startsWith('__rx') && /^0001-/.test(name) && name.includes('note'))).toEqual(
        []
      );
      await closeAll();
    };

    afterEach(closeAll);

    it('AC#1 缺列：一次列出全部实体与列，业务表没有改动', async () => {
      const dbName = await previousVersion();

      const { drifts, message } = await driftOf(open(dbName, [NoteAfter, FolderAfter]));

      const missing = drifts.map(drift => [
        drift.entity,
        drift.missing.map(({ column, reason }) => [column, reason]),
        drift.extra
      ]);
      expect(missing).toEqual([
        [
          'Note',
          [
            ['level', 'required'],
            ['body', undefined],
            ['folderId', 'required']
          ],
          []
        ],
        ['Folder', [['color', 'required']], []]
      ]);
      expect(message).toContain('app/Note: missing column "level" (required, without a constant default)');
      expect(message).toContain('it is unique, so add it with executor.addColumn()');
      await expectUntouched(dbName);
    });

    it('照报错写迁移就能打开，约束与新建的库一样', async () => {
      const dbName = await previousVersion();
      const { drifts } = await driftOf(open(dbName, [NoteAfter, FolderAfter]));
      const backfill = async (executor: TransactionExecutor, [Note, Folder]: EntityType[]) => {
        const [folder] = (await executor.getRepository(Folder).find({ where: ALL })) as (EntityBase & Row)[];
        await executor.getRepository(Folder).update(folder, { color: 'red' });
        const [note] = (await executor.getRepository(Note).find({ where: ALL })) as (EntityBase & Row)[];
        await executor.getRepository(Note).update(note, { level: 'high', folderId: folder.id });
      };

      const { entities, rows } = await open(dbName, [NoteAfter, FolderAfter], migrateBy(drifts, backfill));

      const [Note, Folder] = entities;
      const [folder] = await rows(Folder);
      expect(folder).toMatchObject({ label: '旧文件夹', color: 'red' });
      expect(await rows(Note)).toMatchObject([{ title: '旧笔记', level: 'high', body: null, folderId: folder['id'] }]);
      await expect(save(Folder, { label: '重复', color: 'red' })).rejects.toThrow();
      await expect(save(Note, { title: '悬空', level: 'low', folderId: crypto.randomUUID() })).rejects.toThrow();
      await save(Note, { title: '新笔记', level: 'low', folderId: folder['id'] });
      expect(await rows(Note)).toHaveLength(2);
    });

    it('AC#3 实体不再声明的列：非空又没有默认值的点名，可空的忽略', async () => {
      const dbName = `entity-columns-${crypto.randomUUID()}`;
      const before = await open(dbName, [NoteAfter, FolderAfter]);
      await save(before.entities[1], { label: '文件夹', color: 'red' });
      const [folder] = await before.rows(before.entities[1]);
      await save(before.entities[0], { title: '笔记', level: 'high', folderId: folder['id'] });
      await closeAll();

      const { drifts, message } = await driftOf(open(dbName, [NoteBefore, FolderBefore]));

      const extra = drifts.map(drift => [drift.entity, drift.missing, drift.extra.map(({ column }) => column).sort()]);
      expect(extra).toEqual([
        ['Note', [], ['folderId', 'level']],
        ['Folder', [], ['color']]
      ]);
      expect(message).toContain('app/Note: undeclared column "level"');

      const { entities, rows } = await open(dbName, [NoteBefore, FolderBefore], migrateBy(drifts));
      await save(entities[0], { title: '删列之后' });
      expect((await rows(entities[0])).map(row => row['title']).sort()).toEqual(['删列之后', '笔记']);
    });

    it('AC#3 不再声明的列带着索引：照报错说的就能删掉', async () => {
      const dbName = `entity-columns-${crypto.randomUUID()}`;
      const before = await open(dbName, [NoteWithIndexes]);
      await save(before.entities[0], { title: '笔记', code: 'a', slug: 'b', space: 'c' });
      await closeAll();

      const { drifts } = await driftOf(open(dbName, [NoteBefore]));
      expect(drifts.flatMap(({ extra }) => extra.map(({ column }) => column)).sort()).toEqual([
        'code',
        'slug',
        'space'
      ]);

      const { entities, rows } = await open(dbName, [NoteBefore], migrateBy(drifts));
      await save(entities[0], { title: '删列之后' });
      expect(await rows(entities[0])).toHaveLength(2);
    });

    it('AC#3 不再声明的布尔列：能删就让用 dropColumn，SQLite 删不掉就说明怎么办', async () => {
      const dbName = `entity-columns-${crypto.randomUUID()}`;
      const before = await open(dbName, [NoteWithBoolean]);
      await save(before.entities[0], { title: '笔记', done: true });
      await closeAll();

      const { drifts, message } = await driftOf(open(dbName, [NoteBefore]));
      const [{ extra }] = drifts;
      if (extra[0].blockedBy !== undefined) {
        expect(extra[0].blockedBy).toMatch(/done/);
        expect(message).toContain(`this database cannot drop it (${extra[0].blockedBy})`);
        expect(message).toContain(
          'if a table constraint or a foreign key of another table uses the column, declare the field again'
        );
        const { entities, rows } = await open(dbName, [NoteWithBoolean]);
        expect(await rows(entities[0])).toMatchObject([{ title: '笔记', done: true }]);
        return;
      }
      const { entities, rows } = await open(dbName, [NoteBefore], migrateBy(drifts));
      expect(await rows(entities[0])).toMatchObject([{ title: '笔记' }]);
    });

    it('AC#3 删掉的列在一个仍声明着的同名唯一索引里：照报错说的删掉之后，唯一性还在', async () => {
      const dbName = `entity-columns-${crypto.randomUUID()}`;
      const before = await open(dbName, [NoteWithPair]);
      await save(before.entities[0], { title: '笔记', legacy: 'a' });
      await closeAll();

      const { drifts } = await driftOf(open(dbName, [NoteWithNarrowPair]));
      const { entities } = await open(dbName, [NoteWithNarrowPair], migrateBy(drifts));

      await save(entities[0], { title: '另一条' });
      await expect(save(entities[0], { title: '笔记' })).rejects.toThrow();
    });

    it.runIf(local === REOPENABLE_LOCALS.SQLite)('应用自己的触发器用着要删的列：报错说出是哪个触发器', async () => {
      const dbName = `entity-columns-${crypto.randomUUID()}`;
      const before = await open(dbName, [NoteWithPair]);
      await before.adapter.transaction(
        executor =>
          executor.query(
            `CREATE TRIGGER app_audit AFTER UPDATE ON ${executor.tableRef(before.entities[0])}
             WHEN NEW."legacy" = '' BEGIN SELECT 1; END`
          ),
        false
      );
      await closeAll();

      const { drifts, message } = await driftOf(open(dbName, [NoteBefore]));

      expect(drifts[0].extra).toMatchObject([{ column: 'legacy' }]);
      expect(drifts[0].extra[0].blockedBy).toContain('app_audit');
      expect(message).toContain('drop the triggers and views it names first, in the same migration');
    });

    describe.runIf(local === REOPENABLE_LOCALS.PGlite)('PGlite：删了触发器还用着的列，之后每次写入都失败', () => {
      /** 表上另外装着触发器的库：列 `legacy` 必填、没有默认值，下一版不再声明它 */
      const withTriggers = async (statements: readonly string[]): Promise<string> => {
        const dbName = `entity-columns-${crypto.randomUUID()}`;
        const { entities, adapter } = await open(dbName, [NoteWithPair]);
        await adapter.transaction(async executor => {
          for (const sql of statements) await executor.query(sql);
        }, false);
        await save(entities[0], { title: '旧笔记', legacy: 'a' });
        await closeAll();
        return dbName;
      };
      /** 搜索插件在这几个字段上装的触发器 */
      const searchOn = (...fields: string[]): string[] =>
        [buildCreateFtsTableSql, buildFtsTriggersSql].flatMap(build =>
          build(
            'note',
            fields.map(name => ({ name, isArray: false })),
            { schema: 'app' }
          ).split(/;\n(?=DROP TRIGGER|CREATE TRIGGER|CREATE INDEX)/)
        );
      const APP_TRIGGER = 'CREATE TRIGGER app_audit BEFORE INSERT OR UPDATE ON "app"."note" FOR EACH ROW';
      const functionWith = (body: string): string =>
        `CREATE FUNCTION app.audit() RETURNS trigger AS $$ BEGIN ${body} RETURN NEW; END; $$ LANGUAGE plpgsql`;

      /** 照报错说的做，之后写得进去、改得了旧行 */
      const expectWritable = async (dbName: string, drifts: readonly AiaoRxColumnDrift[]): Promise<Library> => {
        const library = await open(dbName, [NoteBefore], migrateBy(drifts));
        const [Note] = library.entities;
        await save(Note, { title: '删列之后' });
        const old = (await library.rows(Note)).find(({ title }) => title === '旧笔记') as EntityBase & Row;
        await Object.assign(old, { title: '改过' }).save();
        return library;
      };
      const searchTriggers = async ({ adapter }: Library) =>
        (
          await adapter.transaction(
            executor => executor.query(`SELECT 1 FROM pg_trigger WHERE tgname = 'note__fts_trg'`),
            false
          )
        ).rows.length;

      it('搜索插件的触发器读着这一列：跟着一起删掉', async () => {
        const dbName = await withTriggers(searchOn('legacy'));
        const { drifts } = await driftOf(open(dbName, [NoteBefore]));

        expect(drifts[0].extra).toMatchObject([{ column: 'legacy' }]);
        expect(await searchTriggers(await expectWritable(dbName, drifts))).toBe(0);
      });

      it('搜索插件的触发器没用这一列：留着它', async () => {
        const dbName = await withTriggers(searchOn('title'));
        const { drifts } = await driftOf(open(dbName, [NoteBefore]));

        expect(await searchTriggers(await expectWritable(dbName, drifts))).toBe(1);
      });

      it('同一次升级里先补过列，变更触发器已经按新结构重建过：照样删得掉', async () => {
        const dbName = await withTriggers([]);

        const { entities, rows } = await open(dbName, [NoteBefore], ([Note]) => [
          migration('0001', executor => executor.addColumn(Note, { name: 'extra', type: PropertyType.string })),
          migration('0002', executor => executor.dropColumn(Note, 'legacy'))
        ]);

        await save(entities[0], { title: '删列之后' });
        expect(await rows(entities[0])).toHaveLength(2);
      });

      it.each([
        ['视图', 'CREATE VIEW "app"."legacy_view" AS SELECT "legacy" FROM "app"."note"', 'legacy_view'],
        [
          '生成列',
          'ALTER TABLE "app"."note" ADD COLUMN "gc_legacy" text GENERATED ALWAYS AS (upper("legacy")) STORED',
          'gc_legacy'
        ]
      ])('%s用着这一列，数据库不让删：报错里带着它的名字', async (_what, statement, name) => {
        const { drifts, message } = await driftOf(open(await withTriggers([statement]), [NoteBefore]));

        expect(drifts[0].extra).toMatchObject([{ column: 'legacy' }]);
        expect(drifts[0].extra[0].blockedBy).toContain(name);
        expect(message).toContain(name);
      });

      it('别的表的触发器写着这一列：删不掉，点名是哪个触发器', async () => {
        const statements = [
          'CREATE TABLE "app"."comment" ("id" int)',
          functionWith(`UPDATE app.note SET "legacy" = 'x';`),
          'CREATE TRIGGER comment_audit AFTER INSERT ON "app"."comment" FOR EACH ROW EXECUTE FUNCTION app.audit()'
        ];
        const { drifts } = await driftOf(open(await withTriggers(statements), [NoteBefore]));

        expect(drifts[0].extra).toMatchObject([{ column: 'legacy' }]);
        expect(drifts[0].extra[0].blockedBy).toContain('comment_audit');
      });

      it('应用自己的触发器建在这张表上，没用这一列：一样要让开，照报错说的先删掉再删列就打得开', async () => {
        const dbName = await withTriggers([
          functionWith(`IF NEW."title" = 'legacy_title' THEN RAISE EXCEPTION 'x'; END IF;`),
          `${APP_TRIGGER} EXECUTE FUNCTION app.audit()`
        ]);
        const { drifts } = await driftOf(open(dbName, [NoteBefore]));
        expect(drifts[0].extra[0].blockedBy).toContain('app_audit');

        const { entities, rows } = await open(dbName, [NoteBefore], ([Note]) => [
          migration('0001-drop-legacy', async executor => {
            await executor.query('DROP TRIGGER IF EXISTS app_audit ON "app"."note"');
            await executor.dropColumn(Note, 'legacy');
            await executor.query(`${APP_TRIGGER} EXECUTE FUNCTION app.audit()`);
          })
        ]);

        await save(entities[0], { title: '删列之后' });
        await expect(save(entities[0], { title: 'legacy_title' })).rejects.toThrow();
        expect(await rows(entities[0])).toHaveLength(2);
      });

      it.each([
        ['函数里读它', [functionWith(`NEW."title" := NEW."legacy";`), `${APP_TRIGGER} EXECUTE FUNCTION app.audit()`]],
        [
          '函数里不带引号、换了大小写读它',
          [functionWith(`NEW.title := NEW.LEGACY;`), `${APP_TRIGGER} EXECUTE FUNCTION app.audit()`]
        ],
        [
          '列名是触发器的参数',
          [
            'ALTER TABLE "app"."note" ADD COLUMN "words" tsvector',
            `${APP_TRIGGER} EXECUTE FUNCTION tsvector_update_trigger('words', 'pg_catalog.english', 'title', 'legacy')`
          ]
        ],
        ['触发条件里用着它', [functionWith(''), `${APP_TRIGGER} WHEN (NEW."legacy" = '') EXECUTE FUNCTION app.audit()`]]
      ])('应用自己的触发器用着它，%s：删不掉，点名是哪个触发器', async (_how, statements) => {
        const { drifts, message } = await driftOf(open(await withTriggers(statements), [NoteBefore]));

        expect(drifts[0].extra).toMatchObject([{ column: 'legacy' }]);
        expect(drifts[0].extra[0].blockedBy).toContain('app_audit');
        expect(message).toContain('drop the triggers and views it names first, in the same migration');
      });
    });

    const statementsOf = (drifts: readonly AiaoRxColumnDrift[]): string[] =>
      drifts.flatMap(({ missing }) => missing).flatMap(({ statements }) => statements);
    const run = async (executor: MigrationExecutor, statements: readonly string[]): Promise<void> => {
      for (const sql of statements) await executor.query(sql);
    };
    const instance = (EntityType: EntityType, values: Row) =>
      Object.assign(new (EntityType as new () => EntityBase & Row)(), values);

    it('必填关系引用这一版新加的实体：报错说要先建它的表，照做就能打开', async () => {
      const dbName = `entity-columns-${crypto.randomUUID()}`;
      const before = await open(dbName, [NoteBefore]);
      await save(before.entities[0], { title: '旧笔记' });
      await closeAll();

      const { drifts, message } = await driftOf(open(dbName, [NoteInFolder, FolderBefore]));
      expect(drifts).toMatchObject([
        { missing: [{ column: 'folderId', reason: 'required', requiresTable: 'app/Folder' }] }
      ]);
      expect(message).toContain('executor.ensureSchema([Folder])');

      const { entities, rows } = await open(dbName, [NoteInFolder, FolderBefore], ([Note, Folder]) => [
        migration('0001-follow-the-error', async executor => {
          await executor.ensureSchema([Folder]);
          await run(executor, statementsOf(drifts));
          await executor.ensureSchema([Note]);
          const folder = instance(Folder, { label: '收件箱' });
          await executor.getRepository(Folder).create(folder);
          await executor.query(`UPDATE ${executor.tableRef(Note)} SET "folderId" = '${folder.id}'`);
        })
      ]);
      const [folder] = await rows(entities[1]);
      expect(await rows(entities[0])).toMatchObject([{ title: '旧笔记', folderId: folder['id'] }]);
      await expect(save(entities[0], { title: '悬空', folderId: crypto.randomUUID() })).rejects.toThrow();
    });

    it('必填关系引用上一版加的实体，报错取自上一版的库：跳过那一版的库照着做也打得开', async () => {
      const second = `entity-columns-${crypto.randomUUID()}`;
      await open(second, [NoteBefore, FolderBefore]);
      await closeAll();
      const { drifts, message } = await driftOf(open(second, [NoteInFolder, FolderBefore]));
      expect(drifts).toMatchObject([{ missing: [{ column: 'folderId', requiresTable: 'app/Folder' }] }]);
      expect(message).toContain('executor.ensureSchema([Folder])');
      const first = `entity-columns-${crypto.randomUUID()}`;
      await save((await open(first, [NoteBefore])).entities[0], { title: '旧笔记' });
      await closeAll();

      for (const dbName of [first, second]) {
        const { entities, rows } = await open(dbName, [NoteInFolder, FolderBefore], ([Note, Folder]) => [
          migration('0001-follow-the-error', async executor => {
            await executor.ensureSchema([Folder]);
            await run(executor, statementsOf(drifts));
            await executor.ensureSchema([Note]);
          })
        ]);
        const folder = instance(entities[1], { label: '收件箱' });
        await folder.save();
        await save(entities[0], { title: '新笔记', folderId: folder.id });
        expect((await rows(entities[0])).map(row => row['title'])).toContain('新笔记');
        await closeAll();
      }
    });

    it('又缺列又多列，照报错做：语句跑完能接着写，调过 ensureSchema 之后的回填进变更日志', async () => {
      const dbName = `entity-columns-${crypto.randomUUID()}`;
      const before = await open(dbName, [NoteWithPair]);
      await save(before.entities[0], { title: '旧笔记', legacy: 'a' });
      await closeAll();

      const { drifts, message } = await driftOf(open(dbName, [NoteWithLevel]));
      expect(message).toContain('executor.dropColumn(Note, "legacy")');
      expect(message).toContain('executor.addColumn()');
      expect(message).toContain('executor.ensureSchema([Entity])');

      const { entities, rows } = await open(dbName, [NoteWithLevel], ([Note]) => [
        migration('0001-follow-the-error', async executor => {
          await executor.dropColumn(Note, 'legacy');
          await run(executor, statementsOf(drifts));
          await executor.query(`UPDATE ${executor.tableRef(Note)} SET "title" = '语句刚跑完'`);
        }),
        migration('0002-backfill', async executor => {
          await executor.ensureSchema([Note]);
          await executor.query(`UPDATE ${executor.tableRef(Note)} SET "level" = 'normal'`);
        })
      ]);

      expect(await rows(entities[0])).toMatchObject([{ title: '语句刚跑完', level: 'normal' }]);
      const patches = (await rows(AiaoRxChange)).map(({ patch }) => patch as Row | null);
      expect(patches).toContainEqual(expect.objectContaining({ level: 'normal' }));
    });

    it('前面的迁移写过外键，再照抄报错给的语句：改得了表，后面仍可以先写子行再写父行', async () => {
      const dbName = `entity-columns-${crypto.randomUUID()}`;
      const before = await open(dbName, [NoteInFolder, FolderBefore]);
      const folder = instance(before.entities[1], { label: '文件夹' });
      await folder.save();
      await save(before.entities[0], { title: '旧笔记', folderId: folder.id });
      await closeAll();
      const { drifts } = await driftOf(open(dbName, [NoteInFolderWithLevel, FolderBefore]));

      const { entities, rows } = await open(dbName, [NoteInFolderWithLevel, FolderBefore], ([Note, Folder]) => [
        migration('0001-write-foreign-key', async executor => {
          const other = instance(Folder, { label: '另一个' });
          await executor.getRepository(Folder).create(other);
          await executor.query(`UPDATE ${executor.tableRef(Note)} SET "folderId" = '${other.id}'`);
        }),
        migration('0002-follow-the-error', executor => run(executor, statementsOf(drifts))),
        migration('0003-child-first', async executor => {
          const later = instance(Folder, { label: '后写的' });
          await executor.ensureSchema([Note]);
          await executor.query(`UPDATE ${executor.tableRef(Note)} SET "level" = 'low', "folderId" = '${later.id}'`);
          await executor.getRepository(Folder).create(later);
        })
      ]);

      expect(await rows(entities[0])).toMatchObject([{ title: '旧笔记', level: 'low' }]);
      expect(await rows(entities[1])).toHaveLength(3);
    });

    it('主键的列名改了：不给补空列、删旧主键的语句，改回列名就能打开', async () => {
      const dbName = await previousVersion();

      const { drifts, message } = await driftOf(open(dbName, [NoteWithRenamedId, FolderBefore]));

      expect(drifts).toMatchObject([
        { entity: 'Note', missing: [{ column: 'note_id', reason: 'primary-key', statements: [] }], extra: [] }
      ]);
      expect(message).toContain('set columnName back to the existing column');
      await expectUntouched(dbName);
    });

    it.each([1, 2])('实体级唯一索引加上有默认值的新字段：%i 行旧数据都点名，不看行数', async count => {
      const dbName = `entity-columns-${crypto.randomUUID()}`;
      const before = await open(dbName, [NoteBefore]);
      for (let index = 0; index < count; index++) await save(before.entities[0], { title: `笔记 ${index}` });
      await closeAll();

      const { drifts } = await driftOf(open(dbName, [NoteWithUniqueIndex]));

      expect(drifts.flatMap(({ missing }) => missing.map(({ column, reason }) => [column, reason]))).toEqual([
        ['color', 'unique-default']
      ]);
      const { entities, rows } = await open(dbName, [NoteBefore]);
      expect(await rows(entities[0])).toHaveLength(count);
    });

    it.each([
      ['逐版升级', [NoteWithHandle, NoteWithBoth]],
      ['跳过一版', [NoteWithBoth]]
    ])('唯一字段改名时连旧索引一起删：之后用回旧名字也建得出索引（%s）', async (_how, versions) => {
      const dbName = `entity-columns-${crypto.randomUUID()}`;
      const before = await open(dbName, [NoteWithSlug]);
      await save(before.entities[0], { title: '旧行', slug: 'a' });
      await closeAll();
      const rename: Migrate = ([Note]) => [
        migration('0001-rename-slug', async executor => {
          const table = executor.tableRef(Note);
          const isSqlite = local === REOPENABLE_LOCALS.SQLite;
          for (const event of ['insert', 'update', 'delete']) {
            if (isSqlite) await executor.query(`DROP TRIGGER IF EXISTS "app$note_${event}"`);
          }
          if (!isSqlite) await executor.query(`DROP TRIGGER IF EXISTS "note_change_trigger" ON ${table}`);
          await executor.query(isSqlite ? 'DROP INDEX "idx_app$note_slug"' : 'DROP INDEX "app"."idx_app_note_slug"');
          await executor.query(`ALTER TABLE ${table} RENAME COLUMN "slug" TO "handle"`);
        })
      ];

      for (const Version of versions) {
        await closeAll();
        await open(dbName, [Version], rename);
      }

      const [Note] = opened[0].config.entities;
      await expect(save(Note, { title: '重名', handle: 'a' })).rejects.toThrow();
      await save(Note, { title: '新行', handle: 'b', slug: 'a' });
      await expect(save(Note, { title: '重名', handle: 'c', slug: 'a' })).rejects.toThrow();
    });

    it('AC#9 迁移跑完之后的步骤失败：停在升级之前，补齐后能打开', async () => {
      const dbName = await previousVersion();
      const addLevel = migration('0001-add-note-level', executor =>
        executor.query(`ALTER TABLE ${executor.tableRef(NoteAfter)} ADD COLUMN "level" TEXT`)
      );
      const { drifts } = await driftOf(open(dbName, [NoteAfter, FolderBefore], () => [addLevel]));
      expect(drifts.flatMap(({ missing }) => missing.map(({ column }) => column))).toEqual(['body', 'folderId']);
      await expectUntouched(dbName);

      const [followError] = migrateBy(drifts)([]);
      const { entities, rows } = await open(dbName, [NoteAfter, FolderBefore], () => [
        addLevel,
        { ...followError, name: '0002-add-the-rest' }
      ]);
      expect(await rows(entities[0])).toMatchObject([{ title: '旧笔记', level: null, body: null, folderId: null }]);
    });

    it('AC#13 手写迁移早就补过的列：不重复补，不报错', async () => {
      const dbName = await previousVersion();
      const [byHand] = migrateBy((await driftOf(open(dbName, [NoteAfter, FolderBefore]))).drifts)([]);
      await open(dbName, [NoteAfter, FolderBefore], () => [byHand]);
      await closeAll();

      const { entities, rows } = await open(dbName, [NoteAfter, FolderBefore], () => [byHand]);

      expect(await rows(entities[0])).toHaveLength(1);
    });
  }
);

afterAll(stopReopenableLocals);
