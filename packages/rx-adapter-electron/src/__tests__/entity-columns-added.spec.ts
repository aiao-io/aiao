/**
 * @fileoverview 实体加了字段之后打开旧库（US-045）：能安全补的列自动补上，迁移里可以自己补列、建表再写数据。
 *
 * SQLite 与 PGlite 跑同一组用例（AC#14）。补不了的列怎么报错见 `entity-columns-upgrade.spec.ts`。
 */
import {
  AiaoRx,
  AiaoRxColumnDriftError,
  AiaoRxConstraintDriftError,
  AiaoRxMigration,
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

/** 第三版：`level` 之外又多一个必填的 `owner`，和一个平台能自动补的 `body` */
@Entity({
  ...NOTE,
  properties: [
    TITLE,
    { name: 'level', type: PropertyType.string },
    { name: 'owner', type: PropertyType.string },
    { name: 'body', type: PropertyType.string, nullable: true }
  ]
})
class NoteWithOwner extends EntityBase {}

/** 另一种第三版：`level` 改名成 `rank` */
@Entity({
  ...NOTE,
  properties: [
    TITLE,
    { name: 'rank', type: PropertyType.string },
    { name: 'body', type: PropertyType.string, nullable: true }
  ]
})
class NoteWithRank extends EntityBase {}

/** 每种类型的可空字段各一个；加密字段只看列类型，写入另有用例 */
const EVERY_TYPE = [
  { name: 'text', type: PropertyType.string },
  { name: 'size', type: PropertyType.integer },
  { name: 'ratio', type: PropertyType.number },
  { name: 'total', type: PropertyType.bigint },
  { name: 'pinned', type: PropertyType.boolean },
  { name: 'dueAt', columnName: 'due_at', type: PropertyType.date },
  { name: 'kind', type: PropertyType.enum, enum: ['memo', 'task'] },
  { name: 'tags', type: PropertyType.stringArray },
  { name: 'scores', type: PropertyType.numberArray },
  { name: 'meta', type: PropertyType.json },
  { name: 'labels', type: PropertyType.keyValue, properties: [] },
  { name: 'token', type: PropertyType.uuid },
  { name: 'thumbnail', type: PropertyType.binary }
] as const;

@Entity({ ...NOTE, properties: [TITLE, ...EVERY_TYPE.map(property => ({ ...property, nullable: true }))] as never })
class NoteWithEveryType extends EntityBase {}

const SECRET_KIND = { name: 'kind', type: PropertyType.enum, enum: ['memo', 'task'], encrypted: true } as const;

/** 加密的枚举字段：库里存的是密文，不能按明文清单检查 */
@Entity({ ...NOTE, properties: [TITLE, { ...SECRET_KIND, nullable: true }] as never })
class NoteWithSecretKind extends EntityBase {}

/** 可空，但声明了 `check`：列补得上，约束补不上 */
@Entity({
  ...NOTE,
  properties: [TITLE, { name: 'size', type: PropertyType.integer, nullable: true, check: { operator: '>', value: 0 } }]
})
class NoteWithCheckedSize extends EntityBase {}

/** `title` 改名成 `heading` */
@Entity({ ...NOTE, properties: [{ name: 'heading', type: PropertyType.string }] })
class NoteRenamed extends EntityBase {}

const SEEN_AT = {
  name: 'seenAt',
  columnName: 'seen_at',
  type: PropertyType.date,
  default: 'CURRENT_TIMESTAMP'
} as const;

/** 默认值是当前时刻，可空 */
@Entity({ ...NOTE, properties: [TITLE, { ...SEEN_AT, nullable: true }] })
class NoteMaybeSeen extends EntityBase {}

/** 默认值是当前时刻，必填 */
@Entity({ ...NOTE, properties: [TITLE, SEEN_AT] })
class NoteSeen extends EntityBase {}

/** 上一版的 `seenAt`：默认值还不是当前时刻 */
const noteSeenBefore = (nullable: boolean, value: Date | (() => Date) | undefined): EntityType => {
  @Entity({
    ...NOTE,
    properties: [TITLE, { ...SEEN_AT, default: value, nullable }]
  })
  class NoteSeenBefore extends EntityBase {}
  return NoteSeenBefore;
};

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

/** 新加的可空列进了一个唯一索引，`Attachment` 的复合外键引用它 */
@Entity({
  ...NOTE,
  properties: [TITLE, { name: 'spaceId', type: PropertyType.uuid, nullable: true }],
  indexes: [{ name: 'space_note', properties: ['spaceId', 'id'], unique: true }]
})
class NoteWithSpace extends EntityBase {}

@Entity({
  name: 'Attachment',
  namespace: 'app',
  tableName: 'attachment',
  properties: [
    { name: 'spaceId', type: PropertyType.uuid },
    { name: 'noteId', type: PropertyType.uuid }
  ],
  foreignKeys: [
    {
      name: 'attachment_note',
      properties: ['spaceId', 'noteId'],
      mappedEntity: 'Note',
      mappedNamespace: 'app',
      mappedProperties: ['spaceId', 'id']
    }
  ]
})
class Attachment extends EntityBase {}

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

    it('AC#7 迁移里先补列再回填、先建表再写第一行：只执行一次，结构和新建的库一样', async () => {
      const dbName = await previousVersion();
      let runs = 0;
      const migrate: Migrate = ([Note, NewFolder]) => [
        migration('0001-fill-slug', async (executor: MigrationExecutor) => {
          runs += 1;
          if (await executor.addColumn(Note, { name: 'slug', type: PropertyType.string })) {
            await executor.query(`UPDATE ${executor.tableRef(Note)} SET "slug" = 'first'`);
          }
          await executor.ensureSchema([NewFolder]);
          const folder = Object.assign(new (NewFolder as new () => EntityBase & Row)(), { label: '收件箱' });
          await executor.getRepository(NewFolder).create(folder);
        })
      ];

      const first = await open(dbName, [NoteInFolder, Folder], migrate);
      expect(await first.rows(first.entities[1])).toMatchObject([{ label: '收件箱' }]);
      expect(await first.rows(first.entities[0])).toMatchObject([{ title: '旧笔记', slug: 'first', folderId: null }]);
      const upgraded = await first.structure();
      await closeAll();

      const second = await open(dbName, [NoteInFolder, Folder], migrate);
      expect(await second.rows(second.entities[1])).toHaveLength(1);
      await closeAll();
      const fresh = await open(newLibrary(), [NoteInFolder, Folder]);
      expect(upgraded).toEqual(await fresh.structure());
      expect(runs).toBe(1);
    });

    /** 第二版发布的迁移：给必填的 `level` 补列并回填 */
    const addLevel = ([Note]: EntityType[]): MigrationType =>
      migration('0002-add-level', async (executor: MigrationExecutor) => {
        if (await executor.addColumn(Note, { name: 'level', type: PropertyType.string })) {
          await executor.query(`UPDATE ${executor.tableRef(Note)} SET "level" = 'normal'`);
        }
      });
    const alterNote = (id: string, clause: string) => (entities: EntityType[]) =>
      migration(id, async (executor: MigrationExecutor) => {
        // SQLite 不让删触发器还引用着的列
        const triggers = name === 'SQLite' ? ['insert', 'update', 'delete'] : [];
        for (const type of triggers) await executor.query(`DROP TRIGGER IF EXISTS "app$note_${type}"`);
        await executor.query(`ALTER TABLE ${executor.tableRef(entities[0])} ${clause}`);
      });

    it.each<[string, EntityType, (entities: EntityType[]) => MigrationType, Row]>([
      [
        '又加了一个必填字段',
        NoteWithOwner,
        ([Note]) =>
          migration('0003-add-owner', async (executor: MigrationExecutor) => {
            if (await executor.addColumn(Note, { name: 'owner', type: PropertyType.string })) {
              await executor.query(`UPDATE ${executor.tableRef(Note)} SET "owner" = "level"`);
            }
          }),
        { title: '旧笔记', level: 'normal', owner: 'normal', body: null }
      ],
      [
        '把它改了名',
        NoteWithRank,
        alterNote('0003-rename-level', 'RENAME COLUMN "level" TO "rank"'),
        { title: '旧笔记', rank: 'normal', body: null }
      ],
      ['把它删了', NoteWithBody, alterNote('0003-drop-level', 'DROP COLUMN "level"'), { title: '旧笔记', body: null }]
    ])('跳过第二版直接升到第三版，第三版%s：两条迁移依次跑完，结果和逐版升级一样', async (_, Third, next, expected) => {
      const both: Migrate = entities => [addLevel(entities), next(entities)];
      const direct = await open(await previousVersion(), [Third], both);
      expect(await direct.rows(direct.entities[0])).toMatchObject([expected]);
      await save(direct.entities[0], { ...expected, title: '新笔记' });
      const skipped = await direct.structure();
      await closeAll();

      const dbName = await previousVersion();
      await open(dbName, [NoteWithLevel], entities => [addLevel(entities)]);
      await closeAll();
      const stepped = await open(dbName, [Third], both);
      expect(await stepped.rows(stepped.entities[0])).toMatchObject([expected]);
      expect(await stepped.structure()).toEqual(skipped);
    });

    it('addColumn：刚补上才返回 true；列已经有了、表还没建时什么都不做', async () => {
      const results: boolean[] = [];
      const add = (EntityType: EntityType, name: string) => async (executor: MigrationExecutor) =>
        void results.push(await executor.addColumn(EntityType, { name, type: PropertyType.string }));
      const { entities, rows } = await open(await previousVersion(), [NoteWithBody, Folder], ([Note, NewFolder]) => [
        migration('0001', add(Note, 'body')),
        migration('0002', add(Note, 'body')),
        migration('0003', add(Note, 'title')),
        migration('0004', add(NewFolder, 'label'))
      ]);

      expect(results).toEqual([true, false, false, false]);
      await save(entities[1], { label: '文件夹' });
      expect(await rows(entities[1])).toMatchObject([{ label: '文件夹' }]);
    });

    it('addColumn 补的每种类型都和平台自动补的一样，枚举仍拦住清单之外的值', async () => {
      const automatic = await (await open(await previousVersion(), [NoteWithEveryType])).structure();
      await closeAll();

      const { entities, structure } = await open(await previousVersion(), [NoteWithEveryType], ([Note]) => [
        migration('0001', async (executor: MigrationExecutor) => {
          for (const column of EVERY_TYPE) {
            const name = 'columnName' in column ? column.columnName : column.name;
            expect(await executor.addColumn(Note, { ...column, name })).toBe(true);
          }
        })
      ]);

      expect(await structure()).toEqual(automatic);
      await expect(save(entities[0], { title: '新笔记', kind: 'other' })).rejects.toThrow();
      await save(entities[0], { title: '新笔记', kind: 'memo', pinned: true, meta: { depth: 1 } });
    });

    it.each([
      ['平台自动补', () => []],
      ['addColumn 补', ([Note]: EntityType[]) => [migration('0001', executor => executor.addColumn(Note, SECRET_KIND))]]
    ])('加密的枚举字段，%s：写得进去，读回来是原值', async (_how, migrate) => {
      const { entities, adapter, rows } = await open(await previousVersion(), [NoteWithSecretKind], migrate);
      const { encryption } = adapter as unknown as {
        encryption: { unlock(options: { keyBytes: Uint8Array; idleTimeoutMs: number }): Promise<void> };
      };
      await encryption.unlock({ keyBytes: new Uint8Array(32).fill(17), idleTimeoutMs: 0 });

      await save(entities[0], { title: '新笔记', kind: 'task' });

      expect((await rows(entities[0])).at(-1)).toMatchObject({ title: '新笔记', kind: 'task' });
    });

    it.runIf(name === 'PGlite')('0.0.32 及更早建的加密枚举列带着明文取值检查：打开时删掉它，别的检查留着', async () => {
      const dbName = newLibrary();
      const before = await open(dbName, [NoteWithSecretKind]);
      await before.adapter.transaction(async executor => {
        // 以前的建表语句就是这么写的，约束名由数据库起
        await executor.query(`ALTER TABLE "app"."note" ADD CHECK ("kind" IN ('memo', 'task'))`);
        await executor.query(`ALTER TABLE "app"."note" ADD CHECK ("kind" IN ('memo'))`);
        await executor.query(`ALTER TABLE "app"."note" ADD CONSTRAINT "kind_sealed" CHECK (length("kind") > 20)`);
        // 可写检出位的那一套表，也是当时建的
        await executor.query(`CREATE SCHEMA "app$wt_old"`);
        await executor.query(`CREATE TABLE "app$wt_old"."note" (LIKE "app"."note" INCLUDING ALL)`);
        await executor.query(`ALTER TABLE "app"."note" ADD CHECK ("title" IN ('新笔记', '另一条'))`);
        await executor.query(
          `DELETE FROM ${executor.tableRef(AiaoRxMigration)} WHERE "name" LIKE '\\_\\_rx\\_bootstrap%'`
        );
      }, false);
      await closeAll();

      const { entities, adapter, rows, structure } = await open(dbName, [NoteWithSecretKind]);
      const { encryption } = adapter as unknown as {
        encryption: { unlock(options: { keyBytes: Uint8Array; idleTimeoutMs: number }): Promise<void> };
      };
      await encryption.unlock({ keyBytes: new Uint8Array(32).fill(17), idleTimeoutMs: 0 });

      await save(entities[0], { title: '新笔记', kind: 'task' });
      expect(await rows(entities[0])).toMatchObject([{ title: '新笔记', kind: 'task' }]);
      const constraints = JSON.stringify((await structure())[1]);
      expect(constraints).not.toContain('note_kind_check');
      expect(constraints).toContain('kind_sealed');
      expect(constraints).toContain('note_title_check');
      const { rows: shadow } = await adapter.transaction(
        executor =>
          executor.query(`SELECT conname FROM pg_constraint WHERE conrelid = '"app$wt_old"."note"'::regclass`),
        false
      );
      expect(JSON.stringify(shadow)).not.toContain('note_kind_check');
      expect(JSON.stringify(shadow)).toContain('kind_sealed');
    });

    it('addColumn 补外键列：引用的表还没建也行，结构和新建的库一样，悬空的写不进去', async () => {
      const { entities, rows, structure } = await open(await previousVersion(), [NoteInFolder, Folder], ([Note]) => [
        migration('0001', async (executor: MigrationExecutor) => {
          for (const name of ['folderId', 'coverId']) {
            expect(await executor.addColumn(Note, { name, type: PropertyType.uuid })).toBe(true);
          }
          await executor.query(`UPDATE ${executor.tableRef(Note)} SET "folderId" = NULL, "title" = '改过'`);
        })
      ]);
      const upgraded = await structure();
      const [Note, NewFolder] = entities;
      expect(await rows(Note)).toMatchObject([{ title: '改过', folderId: null }]);
      const folder = await save(NewFolder, { label: '文件夹' });
      await save(Note, { title: '新笔记', folderId: folder['id'], coverId: folder['id'] });
      await expect(save(Note, { title: '悬空', folderId: crypto.randomUUID() })).rejects.toThrow();
      await expect(save(Note, { title: '一对一重复', coverId: folder['id'] })).rejects.toThrow();
      await closeAll();
      expect(upgraded).toEqual(await (await open(newLibrary(), [NoteInFolder, Folder])).structure());
    });

    it('addColumn 不能改系统表', async () => {
      const opening = open(await previousVersion(), [NoteBefore], () => [
        migration('0001', async (executor: MigrationExecutor) =>
          executor.addColumn(AiaoRxMigration, { name: 'note', type: PropertyType.string })
        )
      ]);
      await expect(opening).rejects.toThrow('是系统实体');
    });

    const addSeenAt: Migrate = ([Note]) => [
      migration('0001-add-seen-at', async (executor: MigrationExecutor) => {
        await executor.addColumn(Note, { name: 'seen_at', type: PropertyType.date });
        const row = Object.assign(new (Note as new () => EntityBase & Row)(), { title: '迁移里新建' });
        await executor.getRepository(Note).create(row);
      })
    ];

    /** 照报错给的语句手写 */
    const followError: Migrate = ([Note]) => [
      migration('0001-follow-the-error', async (executor: MigrationExecutor) => {
        for (const sql of seenAtStatements) await executor.query(sql);
        const row = Object.assign(new (Note as new () => EntityBase & Row)(), { title: '迁移里新建' });
        await executor.getRepository(Note).create(row);
      })
    ];
    let seenAtStatements: readonly string[] = [];

    it.each<[string, EntityType, Migrate | undefined]>([
      ['可空，平台自动补', NoteMaybeSeen, undefined],
      ['可空，用 addColumn 补', NoteMaybeSeen, addSeenAt],
      ['必填，用 addColumn 补', NoteSeen, addSeenAt],
      ['必填，照报错给的语句补', NoteSeen, followError]
    ])('默认值是当前时刻的新字段，%s：旧行不填升级的时刻，以后新建的都有', async (_how, Version, migrate) => {
      const dbName = await previousVersion();
      if (migrate === followError) {
        const error = await open(dbName, [Version]).catch((reason: unknown) => reason);
        const [{ missing }] = (error as AiaoRxColumnDriftError).drifts;
        expect(missing).toMatchObject([{ column: 'seen_at', reason: 'current-time-default' }]);
        seenAtStatements = missing[0].statements;
        await closeAll();
      }
      const start = Date.now();

      const { entities, adapter, rows } = await open(dbName, [Version], migrate);
      const [Note] = entities;
      const saved = await save(Note, { title: '单条' });
      await adapter.transaction(executor =>
        executor.saveMany(
          ['批量一', '批量二'].map(title => Object.assign(new (Note as new () => EntityBase & Row)(), { title }))
        )
      );

      const [old, ...created] = await rows(Note);
      expect(old).toMatchObject({ title: '旧笔记', seenAt: null });
      expect(created.map(row => row['title']).sort()).toEqual(
        ['单条', '批量一', '批量二', ...(migrate ? ['迁移里新建'] : [])].sort()
      );
      for (const { seenAt } of [saved, ...created]) {
        expect(seenAt).toBeInstanceOf(Date);
        expect(Math.abs(Number(seenAt) - start)).toBeLessThan(60_000);
      }
    });

    it.each(
      [
        ['没有默认值', undefined],
        ['默认值是函数', () => new Date()],
        ['默认值是常量', new Date('2020-01-01T00:00:00.000Z')]
      ].flatMap(([how, value]) => [
        [how, '必填', value, NoteSeen] as const,
        [how, '可空', value, NoteMaybeSeen] as const
      ])
    )(
      '已有的字段上一版%s，这一版改成当前时刻（%s）：以后新建的都有当前时刻',
      async (_how, required, value, Version) => {
        const dbName = newLibrary();
        const before = await open(dbName, [noteSeenBefore(required === '可空', value as never)]);
        await save(before.entities[0], { title: '旧笔记', seenAt: DAY });
        await closeAll();
        const start = Date.now();

        const { entities, adapter, rows } = await open(dbName, [Version]);
        const [Note] = entities;
        const saved = await save(Note, { title: '单条' });
        await adapter.transaction(executor =>
          executor.saveMany(
            ['批量一', '批量二'].map(title => Object.assign(new (Note as new () => EntityBase & Row)(), { title }))
          )
        );

        const all = await rows(Note);
        expect(all.find(({ title }) => title === '旧笔记')).toMatchObject({ seenAt: DAY });
        expect(all.find(({ title }) => title === '单条')).toMatchObject({ seenAt: saved['seenAt'] });
        const created = all.filter(({ title }) => title !== '旧笔记');
        expect(created).toHaveLength(3);
        for (const { seenAt } of created) {
          expect(seenAt).toBeInstanceOf(Date);
          expect(Math.abs(Number(seenAt) - start)).toBeLessThan(60_000);
        }
      }
    );

    it('默认值是当前时刻的可空字段：用户写明是空的，照存空', async () => {
      const { entities, rows } = await open(await previousVersion(), [NoteMaybeSeen]);
      await save(entities[0], { title: '没看过', seenAt: null });
      expect((await rows(entities[0])).at(-1)).toMatchObject({ title: '没看过', seenAt: null });
    });

    it('迁移里先写了数据再改结构：照样能改', async () => {
      const { entities, rows } = await open(await previousVersion(), [NoteInFolder, Folder], ([Note, NewFolder]) => [
        migration('0001-write-then-alter', async (executor: MigrationExecutor) => {
          await executor.query(`UPDATE ${executor.tableRef(Note)} SET "title" = '改过'`);
          await executor.addColumn(Note, { name: 'slug', type: PropertyType.string });
          await executor.query(`UPDATE ${executor.tableRef(Note)} SET "slug" = 'after'`);
          await executor.ensureSchema([Note, NewFolder]);
        })
      ]);
      expect(await rows(entities[0])).toMatchObject([{ title: '改过', slug: 'after' }]);
    });

    it('迁移里改过结构之后：仍可以先写子行再写父行', async () => {
      const dbName = `entity-columns-${crypto.randomUUID()}`;
      await open(dbName, [NoteInFolder, Folder]);
      await closeAll();

      const { entities, rows } = await open(dbName, [NoteInFolder, Folder], ([Note, NewFolder]) => [
        migration('0001-child-first', async (executor: MigrationExecutor) => {
          await executor.addColumn(NewFolder, { name: 'memo', type: PropertyType.string });
          await executor.ensureSchema([Note, NewFolder]);
          const folder = Object.assign(new (NewFolder as new () => EntityBase & Row)(), { label: '收件箱' });
          const note = Object.assign(new (Note as new () => EntityBase & Row)(), {
            title: '子行',
            folderId: folder.id
          });
          await executor.getRepository(Note).create(note);
          await executor.getRepository(NewFolder).create(folder);
        })
      ]);

      const [folder] = await rows(entities[1]);
      expect(await rows(entities[0])).toMatchObject([{ title: '子行', folderId: folder['id'] }]);
    });

    it('ensureSchema 不比对已有的表：缺必填列时迁移照跑，跑完才报；补上就能打开', async () => {
      const dbName = await previousVersion();
      let reached = false;
      const ensure = async (Note: EntityType, executor: MigrationExecutor): Promise<void> => {
        await executor.ensureSchema([Note]);
        await executor.query(`UPDATE ${executor.tableRef(Note)} SET "title" = '改过'`);
        reached = true;
      };
      const failure = await open(dbName, [NoteWithLevel], ([Note]) => [
        migration('0001-ensure', (executor: MigrationExecutor) => ensure(Note, executor))
      ]).catch((error: unknown) => error);
      expect(reached).toBe(true);
      expect(failure).toBeInstanceOf(AiaoRxColumnDriftError);
      await closeAll();

      const { entities, rows } = await open(dbName, [NoteWithLevel], entities => [
        migration('0001-ensure', (executor: MigrationExecutor) => ensure(entities[0], executor)),
        addLevel(entities)
      ]);
      expect(await rows(entities[0])).toMatchObject([{ title: '改过', level: 'normal' }]);
    });

    it('AC#9 自动补完列之后的步骤失败：补上的列一起撤回，旧行可读，修好能打开', async () => {
      const dbName = await previousVersion();
      await expect(open(dbName, [NoteWithCheckedSize])).rejects.toBeInstanceOf(AiaoRxConstraintDriftError);
      await closeAll();

      const before = await open(dbName, [NoteBefore]);
      expect(await before.rows(before.entities[0])).toMatchObject([{ title: '旧笔记' }]);
      expect(JSON.stringify(await before.structure())).not.toContain('size');
      await closeAll();

      const { entities, rows } = await open(dbName, [NoteWithBody]);
      expect(await rows(entities[0])).toMatchObject([{ title: '旧笔记', body: null }]);
    });

    it('新实体的复合外键引用旧实体新加的唯一索引：能打开，悬空的写不进去', async () => {
      const { entities } = await open(await previousVersion(), [NoteWithSpace, Attachment]);
      const [Note, NewAttachment] = entities;
      const spaceId = crypto.randomUUID();
      const note = await save(Note, { title: '有空间', spaceId });
      await save(NewAttachment, { spaceId, noteId: note['id'] });
      await expect(save(NewAttachment, { spaceId: crypto.randomUUID(), noteId: note['id'] })).rejects.toThrow();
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
