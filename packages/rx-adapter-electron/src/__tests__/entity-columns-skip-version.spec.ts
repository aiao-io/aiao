/**
 * @fileoverview 跳过几版直接升级（US-045 AC#7）：已经发布的迁移是和最新的实体一起跑的，结果要和逐版升级一样。
 *
 * 逐版升级测不出这些问题：每一版的迁移都碰巧和当时的实体对得上。SQLite 与 PGlite 跑同一组用例（AC#14）。
 */
import {
  AiaoRx,
  AiaoRxUniqueViolationError,
  cloneEntityClasses,
  Entity,
  EntityBase,
  type EntityMetadataOptions,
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
const LEVEL = { name: 'level', type: PropertyType.string } as const;
const SLUG = { name: 'slug', type: PropertyType.string } as const;
const TAGS = { name: 'tags', type: PropertyType.string } as const;

@Entity({ ...NOTE, properties: [TITLE] })
class NoteV1 extends EntityBase {}

@Entity({ ...NOTE, properties: [TITLE, { ...TAGS, nullable: true }] })
class NoteWithTextTags extends EntityBase {}

@Entity({ ...NOTE, properties: [TITLE, { name: 'tags', type: PropertyType.stringArray, nullable: true }] })
class NoteWithTags extends EntityBase {}

@Entity({
  ...NOTE,
  properties: [TITLE, { name: 'tags', type: PropertyType.stringArray, nullable: true }, { ...LEVEL, nullable: true }]
})
class NoteWithTagsAndLevel extends EntityBase {}

@Entity({ ...NOTE, properties: [TITLE, { ...LEVEL, nullable: true }] })
class NoteWithLevel extends EntityBase {}

/** 同一个实体，表改名成 `memo` */
@Entity({ ...NOTE, tableName: 'memo', properties: [TITLE, { ...LEVEL, nullable: true }] })
class NoteInMemoTable extends EntityBase {}

@Entity({ ...NOTE, tableName: 'memo', properties: [TITLE, { ...SLUG, nullable: true, unique: true }] })
class NoteInMemoTableWithSlug extends EntityBase {}

const PAIR = { name: 'pair' as const, unique: true };

@Entity({
  ...NOTE,
  properties: [TITLE, { name: 'code', type: PropertyType.string, nullable: true, unique: true }],
  indexes: [{ ...PAIR, properties: ['title', 'code'] }]
})
class NoteWithTextCode extends EntityBase {}

@Entity({
  ...NOTE,
  properties: [TITLE, { name: 'code', type: PropertyType.integer, nullable: true, unique: true }],
  indexes: [{ ...PAIR, properties: ['title', 'code'] }]
})
class NoteWithIntegerCode extends EntityBase {}

@Entity({ ...NOTE, properties: [TITLE, { ...SLUG, nullable: true, unique: true }] })
class NoteWithSlug extends EntityBase {}

@Entity({
  ...NOTE,
  properties: [TITLE, { name: 'handle', type: PropertyType.string, nullable: true, unique: true }]
})
class NoteWithHandle extends EntityBase {}

/** `folderId` 起初只是一个普通字段 */
@Entity({ ...NOTE, properties: [TITLE, { name: 'folderId', type: PropertyType.uuid, nullable: true }] })
class NoteWithFolderId extends EntityBase {}

@Entity({ name: 'Folder', namespace: 'app', tableName: 'folder', properties: [TITLE] })
class Folder extends EntityBase {}

/** 后来改成了关系，列名没变 */
@Entity({
  ...NOTE,
  properties: [TITLE],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.ONE_TO_ONE,
      mappedEntity: 'Folder',
      mappedNamespace: 'app',
      mappedProperty: 'id',
      nullable: true
    }
  ]
})
class NoteInFolder extends EntityBase {}

/** `folderId` 起初是文本 */
@Entity({ ...NOTE, properties: [TITLE, { name: 'folderId', type: PropertyType.string, nullable: true }] })
class NoteWithTextFolderId extends EntityBase {}

/** 同一个实体，表改名成 `directory` */
@Entity({ name: 'Folder', namespace: 'app', tableName: 'directory', properties: [TITLE] })
class FolderInDirectory extends EntityBase {}

const TAG = { name: 'Tag', namespace: 'app', tableName: 'tag' } as const;

@Entity({ ...TAG, properties: [TITLE] })
class Tag extends EntityBase {}

@Entity({ ...TAG, properties: [TITLE, { ...SLUG, nullable: true }] })
class TagWithSlug extends EntityBase {}

@Entity({ ...TAG, properties: [TITLE, { ...SLUG, nullable: true, unique: true }] })
class TagWithUniqueSlug extends EntityBase {}

@Entity({ ...TAG, properties: [TITLE, { name: 'handle', type: PropertyType.string, nullable: true }] })
class TagWithHandle extends EntityBase {}

/** 停用 `Note` 之后剩下的实体 */
@Entity({ name: 'Task', namespace: 'app', tableName: 'task', properties: [TITLE] })
class Task extends EntityBase {}

@Entity({
  name: 'Attachment',
  namespace: 'app',
  tableName: 'attachment',
  properties: [{ name: 'noteId', type: PropertyType.uuid }]
})
class AttachmentV1 extends EntityBase {}

type SpaceField = 'spaceId' | 'workspaceId';

const spaceNote = (space: SpaceField): EntityMetadataOptions => ({
  ...NOTE,
  properties: [TITLE, { name: space, type: PropertyType.uuid, nullable: true }],
  indexes: [{ name: 'space_note', properties: [space, 'id'], unique: true }]
});
const attachment = (space: SpaceField): EntityMetadataOptions => ({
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
      mappedProperties: [space, 'id']
    }
  ]
});

@Entity(spaceNote('spaceId'))
class NoteInSpace extends EntityBase {}
@Entity(attachment('spaceId'))
class AttachmentInSpace extends EntityBase {}
@Entity(spaceNote('workspaceId'))
class NoteInWorkspace extends EntityBase {}
@Entity(attachment('workspaceId'))
class AttachmentInWorkspace extends EntityBase {}

type Row = Record<string, unknown>;
type Migrate = (entities: EntityType[]) => MigrationType[];
type Up = (executor: MigrationExecutor, entities: EntityType[]) => Promise<unknown>;
/** 一版应用：实体，和这一版新加的那条迁移 */
type Version = readonly [EntityType[], Up?];
const ALL = { combinator: 'and', rules: [] } as const;
const SPACE_ID = '6f9d0c1e-3a57-4c0c-9a63-0f5f0a6f7d11';
const FOLDER_ID = '0b7f2a7e-52a4-4a0e-8a53-6a3b1f1f9c02';

@Entity({ name: 'Org', namespace: 'app', tableName: 'org', properties: [TITLE] })
class Org extends EntityBase {}

const REGION = { name: 'region', type: PropertyType.string, nullable: true } as const;

@Entity({
  name: 'Org',
  namespace: 'app',
  tableName: 'org',
  properties: [TITLE, REGION],
  indexes: [{ name: 'region_org', properties: ['region', 'id'], unique: true }]
})
class OrgInRegion extends EntityBase {}

/** 已经有 `region`，还没有唯一索引 */
@Entity({ name: 'Org', namespace: 'app', tableName: 'org', properties: [TITLE, REGION] })
class OrgWithRegion extends EntityBase {}

/** 复合外键引用 `Org` 的 `(region, id)` */
@Entity({
  name: 'Owner',
  namespace: 'app',
  tableName: 'owner',
  properties: [TITLE, REGION, { name: 'orgId', type: PropertyType.uuid, nullable: true }],
  foreignKeys: [
    {
      name: 'owner_org',
      properties: ['region', 'orgId'],
      mappedEntity: 'Org',
      mappedNamespace: 'app',
      mappedProperties: ['region', 'id']
    }
  ]
})
class Owner extends EntityBase {}

/** 上一版的 `Owner`：还没有复合外键 */
@Entity({ name: 'Owner', namespace: 'app', tableName: 'owner', properties: [TITLE] })
class OwnerV1 extends EntityBase {}

@Entity({
  ...NOTE,
  properties: [TITLE],
  relations: [
    {
      name: 'owner',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'Owner',
      mappedNamespace: 'app',
      mappedProperty: 'id',
      nullable: true
    }
  ]
})
class NoteWithOwner extends EntityBase {}

describe.each(Object.entries(REOPENABLE_LOCALS))(
  '跳过几版直接升级（%s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (name, local) => {
    const opened: AiaoRx[] = [];
    const isSqlite = name === 'SQLite';

    const open = async (dbName: string, versions: EntityType[], migrate: Migrate = () => []) => {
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
      return {
        entities,
        rows: (EntityType = entities[0]) =>
          adapter.transaction(
            executor =>
              executor.getRepository(EntityType).find({ where: ALL, orderBy: [{ field: 'createdAt', sort: 'asc' }] }),
            false
          ) as Promise<Row[]>,
        save: async (values: Row, EntityType = entities[0]) => {
          const entity = Object.assign(new (EntityType as new () => EntityBase & Row)(), values);
          await entity.save();
          return entity;
        }
      };
    };
    const closeAll = async (): Promise<void> => {
      for (const rx of opened.splice(0)) await rx.disconnectAll();
    };
    /** 第一版的库，里面有一行 */
    const firstVersion = async (entities: EntityType[], values: Row = {}): Promise<string> => {
      const dbName = `entity-skip-${crypto.randomUUID()}`;
      const { save } = await open(dbName, entities);
      await save({ title: '旧笔记', ...values });
      await closeAll();
      return dbName;
    };
    /** 打开第 `index` 版：带着到这一版为止的全部迁移 */
    const openVersion = (dbName: string, versions: readonly Version[], index: number) =>
      open(dbName, versions[index][0], entities =>
        versions
          .slice(0, index + 1)
          .flatMap(([, up], step) =>
            up ? [migration(`000${step + 1}`, executor => up(executor as MigrationExecutor, entities))] : []
          )
      );
    const upgradeStepwise = async (dbName: string, versions: readonly Version[]) => {
      for (const index of versions.keys()) {
        if (index === versions.length - 1) break;
        await openVersion(dbName, versions, index);
        await closeAll();
      }
      return openVersion(dbName, versions, versions.length - 1);
    };
    const upgradeDirectly = (dbName: string, versions: readonly Version[]) =>
      openVersion(dbName, versions, versions.length - 1);
    const BOTH_WAYS = [
      ['逐版升级', upgradeStepwise],
      ['直接跳过去', upgradeDirectly]
    ] as const;

    const tableOf = (tableName: string) => (isSqlite ? `"app$${tableName}"` : `"app"."${tableName}"`);
    const dropTriggers = async (executor: MigrationExecutor, tableName: string): Promise<void> => {
      if (!isSqlite) {
        await executor.query(`DROP TRIGGER IF EXISTS "${tableName}_change_trigger" ON ${tableOf(tableName)}`);
        return;
      }
      for (const event of ['insert', 'update', 'delete']) {
        await executor.query(`DROP TRIGGER IF EXISTS "app$${tableName}_${event}"`);
      }
    };
    const backfill =
      (column: { name: string; type: PropertyType }, value: string): Up =>
      async (executor, [Note]) => {
        if (!(await executor.addColumn(Note, column))) return;
        await executor.query(`UPDATE ${tableOf('note')} SET "${column.name}" = ${value}`);
      };
    const textToArray: Up = executor =>
      executor.query(
        isSqlite ?
          `UPDATE ${tableOf('note')} SET "tags" = json_array("tags")`
        : `ALTER TABLE ${tableOf('note')} ALTER COLUMN "tags" TYPE text[] USING ARRAY["tags"::text]`
      );
    const renameTable: Up = executor =>
      executor.query(`ALTER TABLE ${tableOf('note')} RENAME TO ${isSqlite ? '"app$memo"' : '"memo"'}`);
    const hasTable = async (executor: MigrationExecutor, tableName: string): Promise<boolean> => {
      const { rows } = await executor.query(
        isSqlite ?
          `SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'app$${tableName}'`
        : `SELECT 1 FROM pg_tables WHERE schemaname = 'app' AND tablename = '${tableName}'`
      );
      return rows.length > 0;
    };
    const hasColumn = async (executor: MigrationExecutor, tableName: string, column: string): Promise<boolean> => {
      const { rows } = await executor.query(
        isSqlite ?
          `SELECT 1 FROM pragma_table_info('app$${tableName}') WHERE name = '${column}'`
        : `SELECT 1 FROM information_schema.columns WHERE table_schema = 'app' AND table_name = '${tableName}' AND column_name = '${column}'`
      );
      return rows.length > 0;
    };
    const create = (executor: MigrationExecutor, EntityType: EntityType, values: Row) =>
      executor
        .getRepository(EntityType)
        .create(Object.assign(new (EntityType as new () => EntityBase & Row)(), values));

    afterEach(closeAll);

    it.each(BOTH_WAYS)('字段后来从文本换成数组：%s，回填的值都在', async (_how, upgrade) => {
      const dbName = await firstVersion([NoteV1]);
      const { rows, save } = await upgrade(dbName, [
        [[NoteV1]],
        [[NoteWithTextTags], backfill(TAGS, `'a,b'`)],
        [[NoteWithTags], textToArray]
      ]);

      expect(await rows()).toMatchObject([{ title: '旧笔记', tags: ['a,b'] }]);
      await save({ title: '新笔记', tags: ['c'] });
      expect((await rows()).at(-1)).toMatchObject({ tags: ['c'] });
    });

    it('同一条迁移里先补一列，再把别的列从文本换成数组', async () => {
      const dbName = await firstVersion([NoteWithTextTags], { tags: 'a,b' });
      const { rows } = await open(dbName, [NoteWithTagsAndLevel], entities => [
        migration('0001', async executor => {
          await backfill(LEVEL, `'normal'`)(executor as MigrationExecutor, entities);
          await textToArray(executor as MigrationExecutor, entities);
        })
      ]);

      expect(await rows()).toMatchObject([{ tags: ['a,b'], level: 'normal' }]);
    });

    it.each(BOTH_WAYS)('实体后来停用了：%s，给它补列的旧迁移照跑，之后的迁移读得到补的值', async (_how, upgrade) => {
      const dbName = await firstVersion([NoteV1]);
      // 停用之后仍引用着这个类：迁移还要用它
      const [Retired] = cloneEntityClasses([NoteWithLevel]);
      const { rows } = await upgrade(dbName, [
        [[NoteV1]],
        [[NoteWithLevel], executor => backfill(LEVEL, `'normal'`)(executor, [Retired])],
        [
          [Task],
          async (executor, [TaskNow]) => {
            await executor.ensureSchema([TaskNow]);
            const { rows: notes } = await executor.query(`SELECT "level" FROM ${tableOf('note')}`);
            const level = isSqlite ? (notes[0] as unknown[])[0] : Object.values(notes[0] as object)[0];
            const task = Object.assign(new (TaskNow as new () => EntityBase & Row)(), { title: level });
            await executor.getRepository(TaskNow).create(task);
          }
        ]
      ]);

      expect(await rows()).toMatchObject([{ title: 'normal' }]);
    });

    /** 第二版的 `folderId` 是普通字段，第三版改成关系，并给引用到的文件夹建行 */
    const intoRelation = (createFolder: Up): Version[] => [
      [[NoteV1]],
      [[NoteWithFolderId], backfill({ name: 'folderId', type: PropertyType.uuid }, `'${FOLDER_ID}'`)],
      [[NoteInFolder, Folder], createFolder]
    ];

    it.each(BOTH_WAYS)('普通字段后来改成了关系：%s，回填的值都在', async (_how, upgrade) => {
      const { entities, rows } = await upgrade(
        await firstVersion([NoteV1]),
        intoRelation(async (executor, [, NewFolder]) => {
          await executor.ensureSchema([NewFolder]);
          const folder = Object.assign(new (NewFolder as new () => EntityBase & Row)(), { id: FOLDER_ID, title: '夹' });
          await executor.getRepository(NewFolder).create(folder);
        })
      );

      expect(await rows()).toMatchObject([{ title: '旧笔记', folderId: FOLDER_ID }]);
      expect(await rows(entities[1])).toMatchObject([{ id: FOLDER_ID }]);
    });

    it('普通字段后来改成了关系，直接跳过去：外键与一对一的唯一索引都建上', async () => {
      const { entities, rows, save } = await upgradeDirectly(
        await firstVersion([NoteV1]),
        intoRelation(async (executor, [Note]) =>
          executor.query(`UPDATE ${executor.tableRef(Note)} SET "folderId" = NULL`)
        )
      );

      expect(await rows()).toMatchObject([{ title: '旧笔记', folderId: null }]);
      await expect(save({ title: '悬空', folderId: FOLDER_ID })).rejects.toThrow();
      const { id } = await save({ title: '夹' }, entities[1]);
      await save({ title: '第一条', folderId: id });
      await expect(save({ title: '第二条', folderId: id })).rejects.toThrow();
    });

    it('回填的值在对端找不到：报错点名哪张表、哪一列，库停在升级之前', async () => {
      const dbName = await firstVersion([NoteV1]);
      const versions = intoRelation(async () => undefined);

      await expect(upgradeDirectly(dbName, versions)).rejects.toThrow(
        /app\/Note\.folderId：有 1 行引用了 app\/Folder 里没有的行/
      );
      await closeAll();
      const before = await open(dbName, [NoteV1]);
      expect(await before.rows()).toMatchObject([{ title: '旧笔记' }]);
    });

    it('表后来改了名：逐版升级正常；直接跳过去时报错点名被跳过的补列，不会悄悄丢掉回填', async () => {
      const versions: Version[] = [
        [[NoteV1]],
        [[NoteWithLevel], backfill(LEVEL, `'normal'`)],
        [[NoteInMemoTable], renameTable]
      ];
      const { rows } = await upgradeStepwise(await firstVersion([NoteV1]), versions);
      expect(await rows()).toMatchObject([{ level: 'normal' }]);
      await closeAll();

      const dbName = await firstVersion([NoteV1]);
      await expect(upgradeDirectly(dbName, versions)).rejects.toThrow(/迁移 0002：app\/Note\.level/);
      await closeAll();
      const before = await open(dbName, [NoteV1]);
      expect(await before.rows()).toMatchObject([{ title: '旧笔记' }]);
    });

    /** 旧表还在才改名：先跑到的那条迁移改，后一条不再改 */
    const renameTableOnce: Up = async (executor, entities) => {
      if (await hasTable(executor, 'note')) await renameTable(executor, entities);
    };
    /** 发布第三版时改写的第二条迁移：先改名，再补列、回填 */
    const renameThenBackfill: Up = async (executor, entities) => {
      await renameTableOnce(executor, entities);
      if (!(await executor.addColumn(entities[0], LEVEL))) return;
      await executor.query(`UPDATE ${executor.tableRef(entities[0])} SET "level" = 'normal'`);
    };

    it('表后来改了名，照报错说的把改名提前到补列的迁移里：逐版升级过来的、直接跳过去的都有回填', async () => {
      const secondVersion: Version[] = [[[NoteV1]], [[NoteWithLevel], backfill(LEVEL, `'normal'`)]];
      const thirdVersion: Version[] = [
        [[NoteV1]],
        [[NoteWithLevel], renameThenBackfill],
        [[NoteInMemoTable], renameTableOnce]
      ];
      const stepwise = await firstVersion([NoteV1]);
      await upgradeStepwise(stepwise, secondVersion);
      await closeAll();

      for (const dbName of [stepwise, await firstVersion([NoteV1])]) {
        const { rows } = await upgradeDirectly(dbName, thirdVersion);
        expect(await rows()).toMatchObject([{ title: '旧笔记', level: 'normal' }]);
        await closeAll();
      }
    });

    it('表后来改了名，改名的迁移自己又补了一遍列：没有东西被跳过，直接跳过去也打得开', async () => {
      const { rows } = await upgradeDirectly(await firstVersion([NoteV1]), [
        [[NoteV1]],
        [[NoteWithLevel], backfill(LEVEL, `'normal'`)],
        [[NoteInMemoTable], renameThenBackfill]
      ]);
      expect(await rows()).toMatchObject([{ title: '旧笔记', level: 'normal' }]);
    });

    const addFolderId = async (executor: MigrationExecutor, Note: EntityType): Promise<void> => {
      if (!(await executor.addColumn(Note, { name: 'folderId', type: PropertyType.uuid }))) return;
      await executor.query(`UPDATE ${tableOf('note')} SET "folderId" = '${FOLDER_ID}'`);
    };
    const renameFolder = async (executor: MigrationExecutor): Promise<void> => {
      if (!(await hasTable(executor, 'folder'))) return;
      await executor.query(
        `ALTER TABLE ${tableOf('folder')} RENAME TO ${isSqlite ? '"app$directory"' : '"directory"'}`
      );
    };
    /** 第一版：一个文件夹；`Note` 有没有看用例 */
    const folderLibrary = async (entities: EntityType[]): Promise<string> => {
      const dbName = `entity-skip-${crypto.randomUUID()}`;
      const { entities: opening, save } = await open(dbName, entities);
      await save({ id: FOLDER_ID, title: '夹' }, opening[0]);
      if (opening[1]) await save({ title: '旧笔记' }, opening[1]);
      await closeAll();
      return dbName;
    };

    it.each<[string, EntityType[], Up]>([
      ['补外键列', [Folder, NoteV1], (executor, [, Note]) => addFolderId(executor, Note)],
      [
        '用 ensureSchema 建引用它的新表',
        [Folder],
        async (executor, [, Note]) => {
          await executor.ensureSchema([Note]);
          await create(executor, Note, { title: '旧笔记', folderId: FOLDER_ID });
        }
      ]
    ])(
      '%s，被引用的表后来改了名：改名提前就都在；没提前的，打不开时说得出是哪条迁移先建了表',
      async (_how, first, up) => {
        const versions = (second: Up): Version[] => [
          [first],
          [[Folder, NoteInFolder], second],
          [[FolderInDirectory, NoteInFolder], renameFolder]
        ];
        const expectBoth = async ({ entities, rows }: Awaited<ReturnType<typeof open>>): Promise<void> => {
          expect(await rows(entities[0])).toMatchObject([{ id: FOLDER_ID, title: '夹' }]);
          expect(await rows(entities[1])).toMatchObject([{ title: '旧笔记', folderId: FOLDER_ID }]);
          await closeAll();
        };
        await expectBoth(await upgradeStepwise(await folderLibrary(first), versions(up)));
        const renameFirst: Up = async (executor, entities) => {
          await renameFolder(executor);
          await up(executor, entities);
        };
        await expectBoth(await upgradeDirectly(await folderLibrary(first), versions(renameFirst)));

        const upgrading = upgradeDirectly(await folderLibrary(first), versions(up));
        // PGlite 补外键列时不用先建对端的表
        if (!isSqlite && first.length === 2) {
          await expectBoth(await upgrading);
          return;
        }
        await expect(upgrading).rejects.toThrow(/迁移 0002：app\/Folder（表 directory）/);
      }
    );

    it.each(BOTH_WAYS)('文本字段后来改成了关系，值从别的文本列回填：%s，值都在', async (_how, upgrade) => {
      const { entities, rows, save } = await upgrade(await firstVersion([NoteV1], { title: FOLDER_ID }), [
        [[NoteV1]],
        [[NoteWithTextFolderId], backfill({ name: 'folderId', type: PropertyType.string }, '"title"')],
        [
          [NoteInFolder, Folder],
          async (executor, [, NewFolder]) => {
            await executor.ensureSchema([NewFolder]);
            await create(executor, NewFolder, { id: FOLDER_ID, title: '夹' });
            if (isSqlite) return;
            await executor.query(
              `ALTER TABLE ${tableOf('note')} ALTER COLUMN "folderId" TYPE uuid USING "folderId"::uuid`
            );
          }
        ]
      ]);

      expect(await rows()).toMatchObject([{ folderId: FOLDER_ID }]);
      const { id } = await save({ title: '另一个夹' }, entities[1]);
      await save({ title: '新笔记', folderId: id });
      expect(await rows()).toHaveLength(2);
    });

    it('文本字段后来改成了关系，没有写改类型的迁移：直接跳过去时平台换成对端主键的类型，换不了就点名', async () => {
      const versions: Version[] = [
        [[NoteV1]],
        [[NoteWithTextFolderId], backfill({ name: 'folderId', type: PropertyType.string }, '"title"')],
        [
          [NoteInFolder, Folder],
          async (executor, [, NewFolder]) => {
            await executor.ensureSchema([NewFolder]);
            await create(executor, NewFolder, { id: FOLDER_ID, title: '夹' });
          }
        ]
      ];
      const { rows, save } = await upgradeDirectly(await firstVersion([NoteV1], { title: FOLDER_ID }), versions);
      expect(await rows()).toMatchObject([{ folderId: FOLDER_ID }]);
      await expect(save({ title: '悬空', folderId: crypto.randomUUID() })).rejects.toThrow();
      await closeAll();

      const broken = upgradeDirectly(await firstVersion([NoteV1], { title: '不是标识' }), versions);
      await expect(broken).rejects.toThrow(/app\/Note\.folderId/);
    });

    /** 第二版新建 `Tag` 并写了第一行，第三版给它加 `slug` 并回填 */
    const tagWithSlug: Version[] = [
      [[NoteV1]],
      [
        [NoteV1, Tag],
        async (executor, [, NewTag]) => {
          await executor.ensureSchema([NewTag]);
          await create(executor, NewTag, { title: '收件箱' });
        }
      ],
      [
        [NoteV1, TagWithSlug],
        async (executor, [, NewTag]) => {
          if (!(await executor.addColumn(NewTag, SLUG))) return;
          await executor.query(`UPDATE ${executor.tableRef(NewTag)} SET "slug" = 'inbox'`);
        }
      ]
    ];

    it('迁移里给新实体写过第一行，下一版给它加字段并回填：直接跳过去打得开，那一行的新字段为空', async () => {
      const { entities, rows } = await upgradeDirectly(await firstVersion([NoteV1]), tagWithSlug);
      expect(await rows(entities[1])).toMatchObject([{ title: '收件箱', slug: null }]);
    });

    it.each(BOTH_WAYS)('同上，回填不看返回值、只填空着的行：%s，那一行也有值', async (_how, upgrade) => {
      const fillEmpty: Up = async (executor, [, NewTag]) => {
        await executor.addColumn(NewTag, SLUG);
        await executor.query(`UPDATE ${executor.tableRef(NewTag)} SET "slug" = 'inbox' WHERE "slug" IS NULL`);
      };
      const [first, second, [entities]] = tagWithSlug;
      const opened = await upgrade(await firstVersion([NoteV1]), [first, second, [entities, fillEmpty]]);
      expect(await opened.rows(opened.entities[1])).toMatchObject([{ title: '收件箱', slug: 'inbox' }]);
    });

    it.each(BOTH_WAYS)('新实体写过行，之后的迁移从旧字段抄到新字段再删旧字段：%s 都打得开', async (_how, upgrade) => {
      const table = tableOf('tag');
      const copyThenDrop: Up = async (executor, [, NewTag]) => {
        if (!(await executor.addColumn(NewTag, { name: 'handle', type: PropertyType.string }))) return;
        await executor.query(`UPDATE ${table} SET "handle" = "title"`);
        await executor.query(`UPDATE ${table} SET "handle" = "slug" WHERE "slug" IS NOT NULL`);
        await dropTriggers(executor, 'tag');
        await executor.query(`ALTER TABLE ${table} DROP COLUMN "slug"`);
      };
      const [first] = tagWithSlug;
      const { entities, rows } = await upgrade(await firstVersion([NoteV1]), [
        first,
        [
          [NoteV1, TagWithSlug],
          async (executor, [, NewTag]) => {
            await executor.ensureSchema([NewTag]);
            await create(executor, NewTag, { title: '收件箱' });
          }
        ],
        [[NoteV1, TagWithHandle], copyThenDrop]
      ]);
      expect(await rows(entities[1])).toMatchObject([{ title: '收件箱' }]);
    });

    it('迁移的失败与平台建过的表无关：原来的错误类型不变', async () => {
      const failing = (up: Up): Version[] => [
        [[NoteV1]],
        [
          [NoteV1, TagWithUniqueSlug],
          async (executor, entities) => {
            await executor.ensureSchema([entities[1]]);
            await up(executor, entities);
          }
        ]
      ];
      const duplicated = upgradeDirectly(
        await firstVersion([NoteV1]),
        failing(async (executor, [, NewTag]) => {
          await create(executor, NewTag, { title: '甲', slug: 'same' });
          await create(executor, NewTag, { title: '乙', slug: 'same' });
        })
      );
      await expect(duplicated).rejects.toBeInstanceOf(AiaoRxUniqueViolationError);
      await closeAll();

      const unknownFunction = upgradeDirectly(
        await firstVersion([NoteV1]),
        failing(async executor => executor.query(`UPDATE ${tableOf('tag')} SET "slug" = nope("title")`))
      );
      await expect(unknownFunction).rejects.not.toThrow('这次升级里，平台在迁移途中');
    });

    const addOwnerId: Up = async (executor, [Note]) =>
      executor.addColumn(Note, { name: 'ownerId', type: PropertyType.uuid });
    const addRegion: Up = async (executor, [, OrgType]) => {
      if (!(await executor.addColumn(OrgType, { name: 'region', type: PropertyType.string }))) return;
      await executor.query(`UPDATE ${executor.tableRef(OrgType)} SET "region" = 'eu'`);
    };
    /** 第一版的库，`Note`、`Org` 里各有一行 */
    const withOrg = async (): Promise<string> => {
      const dbName = await firstVersion([NoteV1, Org]);
      const { entities, save } = await open(dbName, [NoteV1, Org]);
      await save({ title: '组织' }, entities[1]);
      await closeAll();
      return dbName;
    };

    it.each(BOTH_WAYS)('补过外键列之后，对端才加上复合外键、再补它引用的列并回填：%s', async (_how, upgrade) => {
      const { entities, rows, save } = await upgrade(await withOrg(), [
        [[NoteV1, Org]],
        [[NoteWithOwner, Org, OwnerV1], addOwnerId],
        [
          [NoteWithOwner, OrgInRegion, Owner],
          async (executor, versions) => {
            await executor.addColumn(versions[2], { name: 'region', type: PropertyType.string });
            await executor.addColumn(versions[2], { name: 'orgId', type: PropertyType.uuid });
            await addRegion(executor, versions);
          }
        ]
      ]);
      const [org] = await rows(entities[1]);
      expect(org).toMatchObject({ title: '组织', region: 'eu' });
      const owner = await save({ title: '负责人', region: 'eu', orgId: org['id'] }, entities[2]);
      await save({ title: '新笔记', ownerId: owner.id });
    });

    it('同一条迁移里补外键列、补对端引用的列，再写这几张表：都写得进去', async () => {
      const { entities, rows } = await upgradeDirectly(await withOrg(), [
        [[NoteV1, Org]],
        [
          [NoteWithOwner, OrgInRegion, Owner],
          async (executor, versions) => {
            await addOwnerId(executor, versions);
            await addRegion(executor, versions);
            await executor.ensureSchema([versions[2]]);
            const [org] = await executor.getRepository(versions[1]).find({ where: ALL });
            await create(executor, versions[2], { title: '负责人', region: 'eu', orgId: org.id });
          }
        ]
      ]);
      expect(await rows(entities[2])).toMatchObject([{ title: '负责人', region: 'eu' }]);
    });

    it('对端新表引用的列还没补就要写它：报错点名缺的列和要改的迁移', async () => {
      const versions = (second: Up): Version[] => [[[NoteV1, Org]], [[NoteWithOwner, OrgInRegion, Owner], second]];
      const createOwner = upgradeDirectly(
        await withOrg(),
        versions(async (executor, entities) => {
          await addOwnerId(executor, entities);
          await executor.ensureSchema([entities[2]]);
          await create(executor, entities[2], { title: '负责人' });
        })
      );
      await expect(createOwner).rejects.toThrow(
        /迁移 0002 建不了 app\/Owner 的表：复合外键 owner_org 引用了 app\/Org 的 region/
      );
      await closeAll();

      const createOrg = upgradeDirectly(
        await withOrg(),
        versions(async (executor, entities) => {
          await addOwnerId(executor, entities);
          await executor.query(`UPDATE ${executor.tableRef(entities[1])} SET "id" = "id"`);
          await executor.query(`DELETE FROM ${executor.tableRef(entities[1])}`);
        })
      );
      // SQLite 补外键列时就建好了 `Owner`，删被它引用的行要查外键；PGlite 等迁移跑完才建
      if (name === 'SQLite') await expect(createOrg).rejects.toThrow(/迁移 0002.*app\/Owner.*app\/Org 的 region、id/s);
      else expect(await (await createOrg).rows()).toHaveLength(1);
    });

    it.each(['停在第二版的', '直接跳过去的'])('照报错说的改旧迁移：%s，迁移前后写的行都有回填', async device => {
      const addOrg: Up = async (executor, [, OrgType]) => create(executor, OrgType, { title: '迁移写的' });
      const fillRegion: Up = async (executor, [, OrgType, OwnerType]) => {
        await executor.addColumn(OwnerType, { name: 'region', type: PropertyType.string });
        await executor.addColumn(OwnerType, { name: 'orgId', type: PropertyType.uuid });
        await executor.addColumn(OrgType, { name: 'region', type: PropertyType.string });
        await executor.ensureSchema([OrgType]);
        await executor.query(`UPDATE ${executor.tableRef(OrgType)} SET "region" = 'eu' WHERE "region" IS NULL`);
      };
      const second = [NoteWithOwner, Org, OwnerV1];
      const published: Up = async (executor, entities) => {
        await addOwnerId(executor, entities);
        await addOrg(executor, entities);
      };
      const revised: Up = async (executor, entities) => {
        await executor.addColumn(entities[1], { name: 'region', type: PropertyType.string });
        await published(executor, entities);
      };
      const third: Version = [[NoteWithOwner, OrgInRegion, Owner], fillRegion];

      const dbName = await withOrg();
      if (device === '停在第二版的') {
        await openVersion(dbName, [[[NoteV1, Org]], [second, published]], 1);
        await closeAll();
      }
      const { entities, rows } = await upgradeDirectly(dbName, [[[NoteV1, Org]], [second, revised], third]);
      expect((await rows(entities[1])).map(({ title, region }) => [title, region])).toEqual([
        ['组织', 'eu'],
        ['迁移写的', 'eu']
      ]);
    });

    it('对端新表引用的列早就有、只缺唯一索引：报错也说到索引，手写建好就打得开', async () => {
      const versions = (prepare: Up): Version[] => [
        [[NoteV1, OrgWithRegion]],
        [
          [NoteV1, OrgInRegion, Owner],
          async (executor, entities) => {
            await prepare(executor, entities);
            await executor.ensureSchema([entities[2]]);
            await create(executor, entities[2], { title: '负责人' });
          }
        ]
      ];
      const indexRegion: Up = async (executor, [, OrgType]) =>
        executor.query(
          `CREATE UNIQUE INDEX IF NOT EXISTS "org_region_id" ON ${executor.tableRef(OrgType)} ("region", "id")`
        );
      const { entities, rows } = await upgradeDirectly(
        await firstVersion([NoteV1, OrgWithRegion]),
        versions(indexRegion)
      );
      expect(await rows(entities[2])).toMatchObject([{ title: '负责人' }]);
      await closeAll();
      if (name !== 'SQLite') return;

      const upgrading = upgradeDirectly(
        await firstVersion([NoteV1, OrgWithRegion]),
        versions(async () => undefined)
      );
      await expect(upgrading).rejects.toThrow(/迁移 0002.*app\/Owner.*还没有唯一索引/s);
    });

    it('补外键列时，对端新表的复合外键引用着平台会自动补的列：照样打得开', async () => {
      const { entities, save } = await upgradeDirectly(await firstVersion([NoteV1, Org]), [
        [[NoteV1, Org]],
        [
          [NoteWithOwner, OrgInRegion, Owner],
          async (executor, [Note]) => executor.addColumn(Note, { name: 'ownerId', type: PropertyType.uuid })
        ]
      ]);
      const org = await save({ title: '组织', region: 'eu' }, entities[1]);
      const owner = await save({ title: '负责人', region: 'eu', orgId: org.id }, entities[2]);
      await save({ title: '新笔记', ownerId: owner.id });
      await expect(save({ title: '悬空', region: 'us', orgId: org.id }, entities[2])).rejects.toThrow();
    });

    it('新实体加过的字段又改了名：迁移查过新旧两列就都打得开；只查旧列的，说得出是哪条迁移先建了表', async () => {
      const table = tableOf('tag');
      const rename: Up = async executor => {
        await dropTriggers(executor, 'tag');
        await executor.query(`ALTER TABLE ${table} RENAME COLUMN "slug" TO "handle"`);
      };
      const renameOrMove: Up = async (executor, entities) => {
        if (!(await hasColumn(executor, 'tag', 'slug'))) return;
        if (!(await hasColumn(executor, 'tag', 'handle'))) {
          await rename(executor, entities);
          return;
        }
        await executor.query(`UPDATE ${table} SET "handle" = "slug"`);
        await dropTriggers(executor, 'tag');
        await executor.query(`ALTER TABLE ${table} DROP COLUMN "slug"`);
      };
      for (const [, upgrade] of BOTH_WAYS) {
        const { entities, rows } = await upgrade(await firstVersion([NoteV1]), [
          ...tagWithSlug,
          [[NoteV1, TagWithHandle], renameOrMove]
        ]);
        expect(await rows(entities[1])).toMatchObject([{ title: '收件箱', handle: 'inbox' }]);
        await closeAll();
      }

      const upgrading = upgradeDirectly(await firstVersion([NoteV1]), [
        ...tagWithSlug,
        [[NoteV1, TagWithHandle], rename]
      ]);
      await expect(upgrading).rejects.toThrow(/迁移 0002：app\/Tag（表 tag）/);
    });

    it('同一次升级里表改了名、再补唯一字段：重复的值写不进去', async () => {
      const { save } = await open(await firstVersion([NoteV1]), [NoteInMemoTableWithSlug], entities => [
        migration('0001-rename', executor => renameTable(executor as MigrationExecutor, entities)),
        migration('0002-slug', executor => (executor as MigrationExecutor).addColumn(entities[0], SLUG))
      ]);

      await save({ title: '一', slug: 'same' });
      await expect(save({ title: '二', slug: 'same' })).rejects.toThrow();
    });

    it('旧列改名让开、用 addColumn 重建同名列换类型：声明的唯一索引都补建', async () => {
      const dbName = await firstVersion([NoteWithTextCode], { code: '7' });
      const table = tableOf('note');
      const { rows, save } = await open(dbName, [NoteWithIntegerCode], ([Note]) => [
        migration('0001-code-to-integer', async (executor: MigrationExecutor) => {
          await dropTriggers(executor, 'note');
          const indexes =
            isSqlite ?
              ['"idx_app$note_code"', '"idx_app$note_pair"']
            : ['"app"."idx_app_note_code"', '"app"."idx_note_pair"'];
          for (const index of indexes) await executor.query(`DROP INDEX ${index}`);
          await executor.query(`ALTER TABLE ${table} RENAME COLUMN "code" TO "code_old"`);
          await executor.addColumn(Note, { name: 'code', type: PropertyType.integer });
          await executor.query(`UPDATE ${table} SET "code" = CAST("code_old" AS integer)`);
          await dropTriggers(executor, 'note');
          await executor.query(`ALTER TABLE ${table} DROP COLUMN "code_old"`);
        })
      ]);

      expect(await rows()).toMatchObject([{ title: '旧笔记', code: 7 }]);
      await expect(save({ title: '另一条', code: 7 })).rejects.toThrow();
    });

    it.each(BOTH_WAYS)('唯一字段后来改名，迁移连旧索引一起删：%s', async (_how, upgrade) => {
      const { rows, save } = await upgrade(await firstVersion([NoteV1]), [
        [[NoteV1]],
        [[NoteWithSlug], backfill(SLUG, `'first'`)],
        [
          [NoteWithHandle],
          async executor => {
            await dropTriggers(executor, 'note');
            await executor.query(
              `DROP INDEX IF EXISTS ${isSqlite ? '"idx_app$note_slug"' : '"app"."idx_app_note_slug"'}`
            );
            await executor.query(`ALTER TABLE ${tableOf('note')} RENAME COLUMN "slug" TO "handle"`);
          }
        ]
      ]);

      expect(await rows()).toMatchObject([{ handle: 'first' }]);
      await expect(save({ title: '新笔记', handle: 'first' })).rejects.toThrow();
    });

    it('唯一索引被复合外键引用着，里面的列改了名：照样打得开，索引与外键都还在', async () => {
      const dbName = await firstVersion([NoteInSpace, AttachmentInSpace], { spaceId: SPACE_ID });
      const { entities, rows, save } = await open(dbName, [NoteInWorkspace, AttachmentInWorkspace], () => [
        migration('0001-rename-space', async executor => {
          await dropTriggers(executor as MigrationExecutor, 'note');
          await executor.query(`ALTER TABLE ${tableOf('note')} RENAME COLUMN "spaceId" TO "workspaceId"`);
        })
      ]);

      const [note] = await rows();
      expect(note).toMatchObject({ workspaceId: SPACE_ID });
      await save({ spaceId: SPACE_ID, noteId: note['id'] }, entities[1]);
      await expect(save({ spaceId: SPACE_ID, noteId: crypto.randomUUID() }, entities[1])).rejects.toThrow();
    });

    it('新表的复合外键引用的列还没补：报错点名外键与缺的列；先补列就打得开', async () => {
      const addSpace: Up = async (executor, [Note]) =>
        executor.addColumn(Note, { name: 'spaceId', type: PropertyType.uuid });
      const createAttachment: Up = async (executor, [, Attachment]) => executor.ensureSchema([Attachment]);
      const versions = (second: Up): Version[] => [
        [[NoteV1]],
        [[NoteV1, AttachmentV1], second],
        [[NoteInSpace, AttachmentInSpace], addSpace]
      ];

      const upgrading = upgradeDirectly(await firstVersion([NoteV1]), versions(createAttachment));
      await expect(upgrading).rejects.toThrow(
        /迁移 0002 建不了 app\/Attachment 的表：复合外键 attachment_note 引用了 app\/Note 的 spaceId/
      );
      await closeAll();

      const addThenCreate: Up = async (executor, entities) => {
        await addSpace(executor, entities);
        await createAttachment(executor, entities);
      };
      const { entities, save } = await upgradeDirectly(await firstVersion([NoteV1]), versions(addThenCreate));
      const { id } = await save({ title: '新笔记', spaceId: SPACE_ID });
      await save({ spaceId: SPACE_ID, noteId: id }, entities[1]);
      await expect(save({ spaceId: SPACE_ID, noteId: crypto.randomUUID() }, entities[1])).rejects.toThrow();
    });

    it.each(BOTH_WAYS)('先补进唯一索引的列，下一版的迁移才建引用它的表：%s', async (_how, upgrade) => {
      const { entities, rows } = await upgrade(await firstVersion([NoteV1]), [
        [[NoteV1]],
        [[NoteInSpace], backfill({ name: 'spaceId', type: PropertyType.uuid }, `'${SPACE_ID}'`)],
        [
          [NoteInSpace, AttachmentInSpace],
          async (executor, [Note, Attachment]) => {
            await executor.ensureSchema([Attachment]);
            const [note] = (await executor.getRepository(Note).find({ where: ALL })) as (EntityBase & Row)[];
            const first = Object.assign(new (Attachment as new () => EntityBase & Row)(), {
              spaceId: SPACE_ID,
              noteId: note.id
            });
            await executor.getRepository(Attachment).create(first);
          }
        ]
      ]);

      expect(await rows(entities[1])).toHaveLength(1);
    });
  }
);

afterAll(stopReopenableLocals);
