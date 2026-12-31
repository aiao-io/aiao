/**
 * @fileoverview 公开文档「Schema 迁移」里的迁移示例，原样执行。
 *
 * 照抄示例的应用，库要在每一种用户手里都打得开：逐版升级的、跳过几版直接升的、表里早就有那一列的。
 * 文档写明的限制与绕开办法也各跑一遍：用了分支的回填、直接改列名、表先改过名、必填改成可空。
 */
import {
  AiaoRx,
  AiaoRxChange,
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
  type RemoteChange,
  SyncType,
  type TransactionExecutor
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { firstValueFrom } from 'rxjs';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { evaluate, exampleIn } from './doc-examples.js';
import { RecordingRemote, REMOTE } from './recording-remote.js';
import { migration, REOPENABLE_LOCALS, type ReopenableLocal, stopReopenableLocals } from './reopenable-locals.js';

const NOTE = { name: 'Note', namespace: 'app', tableName: 'note' } as const;
const TODO = { name: 'Todo', namespace: 'app', tableName: 'todo' } as const;
const TITLE = { name: 'title', type: PropertyType.string } as const;

@Entity({ ...NOTE, properties: [TITLE] })
class NoteBefore extends EntityBase {}

@Entity({ ...NOTE, properties: [{ ...TITLE, nullable: true }] })
class NoteWithOptionalTitle extends EntityBase {}

@Entity({ ...NOTE, properties: [TITLE, { name: 'level', type: PropertyType.string, nullable: true }] })
class NoteWithLevel extends EntityBase {}

/** 必填、没有默认值的 `level`：平台补不了 */
@Entity({ ...NOTE, properties: [TITLE, { name: 'level', type: PropertyType.string }] })
class NoteWithRequiredLevel extends EntityBase {}

const HEADING = { name: 'heading', type: PropertyType.string, nullable: true } as const;

/** 改名的第一步：新列加上了，旧列还留着 */
@Entity({ ...NOTE, properties: [TITLE, HEADING] })
class NoteWithBoth extends EntityBase {}

/** 旧列已经删掉，或者直接改了名 */
@Entity({ ...NOTE, properties: [HEADING] })
class NoteWithHeading extends EntityBase {}

/** 表改名成 `memo`，再去掉标题 */
@Entity({ ...NOTE, tableName: 'memo', properties: [HEADING] })
class NoteMoved extends EntityBase {}

@Entity({ ...TODO, properties: [{ name: 'completed', type: PropertyType.boolean, nullable: true }] })
class Todo extends EntityBase {}

type Row = Record<string, unknown>;

/** 必填改成可空：`level` 的一种声明，以及另起的字段 */
const noteLevelled = (level: object, ...added: readonly object[]): EntityType => {
  @Entity({
    ...NOTE,
    properties: [TITLE, { name: 'level', type: PropertyType.string, ...level }, ...(added as never[])]
  })
  class NoteLevelled extends EntityBase {}
  return NoteLevelled;
};

/** `level` 是指向待办的外键列 */
const noteLinked = (nullable: boolean): EntityType => {
  const target = { kind: RelationKind.MANY_TO_ONE, mappedEntity: 'Todo', mappedProperty: 'id' } as const;
  @Entity({ ...NOTE, properties: [TITLE], relations: [{ ...target, name: 'todo', columnName: 'level', nullable }] })
  class NoteLinked extends EntityBase {}
  return NoteLinked;
};

/** 示例所在的文档与标题；`renameColumnIn`、`relaxColumnIn` 是各种库的示例前面那一行 */
const DOCS = {
  中文: {
    path: 'website/docs/migration/schema.md',
    declare: '声明迁移',
    addField: '给实体加字段',
    addColumn: '在迁移里加列',
    backfill: '连接之后给新列回填',
    dropColumn: '在迁移里改名、删列',
    dropTriggerFirst: '### 应用自己的触发器',
    renameColumnIn: {
      SQLite: 'SQLite 系列上每张表三个触发器，名字是 `<物理表名>_insert`、`<物理表名>_update`、`<物理表名>_delete`：',
      PGlite: 'PGlite 上每张表一个，名字是 `<表名>_change_trigger`：'
    },
    relaxColumnIn: {
      PGlite: 'PGlite 直接放开：',
      SQLite:
        'SQLite 3.53 及以上（`rx-adapter-wa-sqlite`、`rx-adapter-sqlite-wasm`、`rx-adapter-sqlite` 与小程序自带的都够；Electron 先用 `SELECT sqlite_version()` 查）：',
      'SQLite 低于 3.53':
        '更低的 SQLite 没有这一句（`rx-adapter-sqliteai` 是 3.50.4，`rx-adapter-tauri` 是 3.48.0），要换成一个新列：'
    }
  },
  英文: {
    path: 'website/i18n/en/docusaurus-plugin-content-docs/current/migration/schema.md',
    declare: 'Declaring migrations',
    addField: 'Adding a field to an entity',
    addColumn: 'Adding a column in a migration',
    backfill: 'Backfilling a new column after connecting',
    dropColumn: 'Renaming or dropping a column in a migration',
    dropTriggerFirst: '### Triggers of your own',
    renameColumnIn: {
      SQLite:
        'The SQLite family has three triggers per table, named `<physical table>_insert`, `<physical table>_update`, and `<physical table>_delete`:',
      PGlite: 'PGlite has one per table, named `<table>_change_trigger`:'
    },
    relaxColumnIn: {
      PGlite: 'PGlite can relax it directly:',
      SQLite:
        'SQLite 3.53 and later (the versions bundled with `rx-adapter-wa-sqlite`, `rx-adapter-sqlite-wasm`, `rx-adapter-sqlite` and the Mini Program adapter are recent enough; on Electron, check with `SELECT sqlite_version()` first):',
      'SQLite 低于 3.53':
        'Earlier SQLite versions do not have this statement (`rx-adapter-sqliteai` bundles 3.50.4, `rx-adapter-tauri` 3.48.0). Replace the column with a new one instead:'
    }
  }
} as const;

type Backend = keyof typeof REOPENABLE_LOCALS;
const BACKENDS = Object.entries(REOPENABLE_LOCALS) as [Backend, ReopenableLocal][];

describe.each(Object.entries(DOCS))('Schema 迁移的示例（%s）', (_language, doc) => {
  describe.each(BACKENDS)('%s', { timeout: PGLITE_TEST_TIMEOUT }, (backend, local) => {
    const opened: AiaoRx[] = [];
    const closeAll = async (): Promise<void> => {
      for (const rx of opened.splice(0)) await rx.disconnectAll();
    };
    afterEach(closeAll);

    const open = async (
      dbName: string,
      versions: EntityType[],
      declare: (entities: EntityType[]) => Promise<MigrationType[]> = async () => [],
      log?: readonly RemoteChange[]
    ) => {
      const entities = cloneEntityClasses(versions);
      const pushed: Row[] = [];
      const rx = new AiaoRx({
        dbName,
        context: { clientId: 'device' },
        entities,
        migrations: await declare(entities),
        sync:
          log ?
            { type: SyncType.Full, local: { adapter: local.adapter }, remote: { adapter: REMOTE } }
          : { type: SyncType.None, local: { adapter: local.adapter } }
      });
      rx.adapter(local.adapter, db => local.create(db) as unknown as IAiaoRxAdapter);
      rx.use(aiaoRxPluginHistory);
      if (log) {
        rx.adapter(REMOTE, db => new RecordingRemote(db, pushed, log));
        rx.use(aiaoRxPluginSync);
      }
      opened.push(rx);
      const adapter = (await rx.connect(local.adapter)) as unknown as LocalAiaoRxAdapter;
      if (log) await rx.connect(REMOTE);
      const rows = (EntityType: EntityType): Promise<Row[]> =>
        adapter.transaction(
          executor =>
            executor
              .getRepository(EntityType)
              .find({ where: { combinator: 'and', rules: [] }, orderBy: [{ field: 'createdAt', sort: 'asc' }] }),
          false
        ) as Promise<Row[]>;
      const save = async (EntityType: EntityType, values: Row): Promise<void> => {
        await Object.assign(new (EntityType as new () => EntityBase & Row)(), values).save();
      };
      const query = async (sql: string): Promise<unknown[][]> =>
        (await adapter.transaction(executor => executor.query(sql), false)).rows;
      return { rx, entities, rows, save, query, pushed };
    };

    /** 用这些实体建一个库，写进给定的行，关掉 */
    const libraryOf = async (EntityType: EntityType, values?: Row): Promise<string> => {
      const dbName = `docs-${crypto.randomUUID()}`;
      const { entities, save } = await open(dbName, [EntityType]);
      if (values) await save(entities[0], values);
      await closeAll();
      return dbName;
    };

    /** 用了分支的旧库：`main` 上一行，建分支 `feature`，`main` 上再新建一行 */
    const libraryWithBranch = async (Version: EntityType = NoteBefore): Promise<string> => {
      const dbName = `docs-${crypto.randomUUID()}`;
      const { rx, entities, save } = await open(dbName, [Version]);
      await save(entities[0], { title: '分支之前' });
      await rx.versionManager.createBranch('feature');
      await save(entities[0], { title: '分支之后' });
      await closeAll();
      return dbName;
    };

    /** 切到 `feature` 再切回 `main`，各看一眼这几个字段 */
    const roundTrip = async ({ rx, entities, rows }: Awaited<ReturnType<typeof open>>, ...keys: string[]) => {
      const seen: Record<string, unknown[][]> = {};
      for (const branchId of ['feature', 'main']) {
        await rx.versionManager.switchBranch(branchId);
        seen[branchId] = (await rows(entities[0])).map(row => keys.map(key => row[key]));
      }
      return seen;
    };

    /** 示例是一条迁移的对象字面量；`edit` 改掉示例里因应用而异的部分 */
    const migrationIn =
      (heading: string, after = '', edit = (code: string) => code) =>
      async ([Note]: EntityType[]): Promise<MigrationType[]> => [
        await evaluate<MigrationType>(`return ${edit(exampleIn(doc.path, heading, after))}`, { Note, PropertyType })
      ];
    const addColumn = migrationIn(doc.addColumn);
    const dropColumn = migrationIn(doc.dropColumn);
    const renameColumn = (edit?: (code: string) => string) =>
      migrationIn(doc.dropColumn, doc.renameColumnIn[backend], edit);
    const addHeading = async ([Note]: EntityType[]): Promise<MigrationType[]> => [
      migration('0002-add-note-heading', (executor: TransactionExecutor) =>
        executor.query(`ALTER TABLE ${executor.tableRef(Note)} ADD COLUMN "heading" TEXT`)
      )
    ];

    it('声明迁移：回填旧行', async () => {
      const dbName = await libraryOf(Todo, { completed: null });

      const { entities, rows } = await open(dbName, [Todo], async ([Current]) => {
        let declared: MigrationType[] = [];
        class Recording {
          constructor(options: { migrations: MigrationType[] }) {
            declared = options.migrations;
          }
          connect = () => Promise.resolve();
        }
        await evaluate(exampleIn(doc.path, doc.declare).replace(/^import .*$/gm, ''), {
          AiaoRx: Recording,
          Todo: Current
        });
        return declared;
      });

      expect(await rows(entities[0])).toMatchObject([{ completed: false }]);
    });

    it('补列的同时回填：旧行有值，回填与之后的改动都进日志', async () => {
      const dbName = await libraryOf(NoteBefore, { title: '旧行' });

      const { entities, rows, save } = await open(dbName, [NoteWithLevel], migrationIn(doc.addField));

      expect(await rows(entities[0])).toMatchObject([{ title: '旧行', level: 'normal' }]);
      expect((await rows(AiaoRxChange)).at(-1)).toMatchObject({ type: 'UPDATE', patch: { level: 'normal' } });
      await save(entities[0], { title: '新行', level: 'high' });
      expect((await rows(AiaoRxChange)).at(-1)).toMatchObject({ type: 'INSERT', patch: { level: 'high' } });
    });

    it.each([
      ['表里缺这一列', () => libraryOf(NoteBefore, { title: '旧行' }), ['normal']],
      ['表里已经有这一列', () => libraryOf(NoteWithRequiredLevel, { title: '旧行', level: 'low' }), ['low']],
      ['库里还没有这张表', () => libraryOf(Todo), []]
    ])('在迁移里加列：%s，照样打得开，旧行已回填，新列的改动进日志', async (_state, previous, levels) => {
      const { entities, rows, save } = await open(await previous(), [NoteWithRequiredLevel], addColumn);
      expect((await rows(entities[0])).map(({ level }) => level)).toEqual(levels);

      await save(entities[0], { title: '新行', level: 'high' });

      expect((await rows(AiaoRxChange)).at(-1)).toMatchObject({ entity: 'Note', patch: { level: 'high' } });
    });

    it('在迁移里补上的必填列：漏填时旧库存成空值，新建的库报错', async () => {
      const upgraded = await open(await libraryOf(NoteBefore), [NoteWithRequiredLevel], addColumn);
      await upgraded.save(upgraded.entities[0], { title: '漏填' });
      expect(await upgraded.rows(upgraded.entities[0])).toMatchObject([{ title: '漏填', level: null }]);
      await closeAll();

      const fresh = await open(`docs-${crypto.randomUUID()}`, [NoteWithRequiredLevel]);
      await expect(fresh.save(fresh.entities[0], { title: '漏填' })).rejects.toThrow();
    });

    it('连接之后给新列回填，每条分支各写一次，再删旧列：来回切换值都在', async () => {
      const dbName = await libraryWithBranch();
      const withBoth = await open(dbName, [NoteWithBoth], addHeading);
      const backfill = exampleIn(doc.path, doc.backfill).replace(/^import .*$/gm, '');
      await evaluate(backfill, { db: withBoth.rx, Note: withBoth.entities[0], firstValueFrom });
      expect((await withBoth.rx.versionManager.getCurrentBranch())?.id).toBe('main');

      expect(await roundTrip(withBoth, 'title', 'heading')).toEqual({
        feature: [['分支之前', '分支之前']],
        main: [
          ['分支之前', '分支之前'],
          ['分支之后', '分支之后']
        ]
      });
      await closeAll();

      const dropped = await open(dbName, [NoteWithHeading], async entities => [
        ...(await addHeading(entities)),
        ...(await dropColumn(entities))
      ]);
      expect(await roundTrip(dropped, 'heading')).toEqual({
        feature: [['分支之前']],
        main: [['分支之前'], ['分支之后']]
      });
    });

    it.each([
      ['表里有旧列', NoteBefore, { title: '旧行' }, [{ heading: null }]],
      ['库里还没有这张表', Todo, undefined, []]
    ])('删旧列：%s，照样打得开，之后的改动进日志', async (_state, Previous, values, expected) => {
      const dbName = await libraryOf(Previous, values);
      const migrate = async (entities: EntityType[]) => [
        ...(Previous === NoteBefore ? await addHeading(entities) : []),
        ...(await dropColumn(entities))
      ];

      const { entities, rows, save } = await open(dbName, [NoteWithHeading], migrate);

      expect(await rows(entities[0])).toMatchObject(expected);
      await save(entities[0], { heading: '新行' });
      expect((await rows(AiaoRxChange)).at(-1)).toMatchObject({ patch: { heading: '新行' } });
    });

    it('直接改列名，没有分支：数据都在', async () => {
      const { entities, rows } = await open(
        await libraryOf(NoteBefore, { title: '旧行' }),
        [NoteWithHeading],
        renameColumn()
      );
      expect(await rows(entities[0])).toMatchObject([{ heading: '旧行' }]);
    });

    it('直接改列名，有分支：列必填时切不回来，列可空时值变空', async () => {
      const required = await open(await libraryWithBranch(), [NoteWithHeading], renameColumn());
      expect(await required.rows(required.entities[0])).toHaveLength(2);
      await expect(roundTrip(required, 'heading')).rejects.toThrow('switch branch main failed');
      await closeAll();

      const optional = await open(await libraryWithBranch(NoteWithOptionalTitle), [NoteWithHeading], renameColumn());
      expect(await roundTrip(optional, 'heading')).toEqual({
        feature: [['分支之前']],
        main: [['分支之前'], [null]]
      });
    });

    it('迁移里已经填过的值：原样再存不算改动；改成别的再改回来，切换之后还在', async () => {
      const fill = async (entities: EntityType[]): Promise<MigrationType[]> => [
        ...(await addHeading(entities)),
        migration('0003-fill-heading', (executor: TransactionExecutor) =>
          executor.query(`UPDATE ${executor.tableRef(entities[0])} SET "heading" = 'filled'`)
        )
      ];
      const saveAll = async ({ rx, entities, rows }: Awaited<ReturnType<typeof open>>, ...values: string[]) => {
        for (const branchId of ['feature', 'main']) {
          await rx.versionManager.switchBranch(branchId);
          for (const row of await rows(entities[0])) {
            for (const heading of values) await Object.assign(row as unknown as EntityBase, { heading }).save();
          }
        }
      };
      const filled = await open(await libraryWithBranch(), [NoteWithBoth], fill);
      for (const row of await filled.rows(filled.entities[0])) {
        await Object.assign(row as unknown as EntityBase, { heading: 'filled' }).save();
      }
      expect((await roundTrip(filled, 'heading'))['main']).toEqual([['filled'], [null]]);
      await closeAll();

      const resaved = await open(await libraryWithBranch(), [NoteWithBoth], fill);
      await saveAll(resaved, 'other', 'filled');
      expect(await roundTrip(resaved, 'heading')).toEqual({ feature: [['filled']], main: [['filled'], ['filled']] });
    });

    it('改完表再 ensureSchema：触发器建回来，后面的写入进日志；写在改名之前也不碍事', async () => {
      const ensure =
        (entities: EntityType[]) =>
        (executor: MigrationExecutor): Promise<void> =>
          executor.ensureSchema(entities);
      const early = await open(await libraryOf(NoteBefore, { title: '旧行' }), [NoteWithHeading], async entities => [
        migration('0001-ensure', ensure(entities)),
        ...(await renameColumn()(entities))
      ]);
      expect(await early.rows(early.entities[0])).toMatchObject([{ heading: '旧行' }]);
      await closeAll();

      const dbName = await libraryOf(NoteBefore, { title: '旧行' });
      const { entities, rows } = await open(dbName, [NoteWithHeading], async entities => [
        ...(await renameColumn()(entities)),
        migration('0004-ensure', ensure(entities)),
        migration('0005-write', (executor: TransactionExecutor) =>
          executor.query(`UPDATE ${executor.tableRef(entities[0])} SET "heading" = '改过'`)
        )
      ]);

      expect(await rows(entities[0])).toMatchObject([{ heading: '改过' }]);
      expect((await rows(AiaoRxChange)).at(-1)).toMatchObject({
        patch: { heading: '改过' },
        inversePatch: { heading: '旧行' }
      });
    });

    describe('必填改成可空', () => {
      const REQUIRED = noteLevelled({});
      const NULLABLE = noteLevelled({ nullable: true });
      const REPLACE = 'SQLite 低于 3.53';
      /** 这种库能用的写法；换成新列的那一种，新引擎上也跑得通 */
      const ways = backend === 'SQLite' ? ([backend, REPLACE] as const) : ([backend] as const);
      const relaxColumn = (way: keyof typeof doc.relaxColumnIn, edit?: (code: string) => string) =>
        migrationIn(doc.dropColumn, doc.relaxColumnIn[way], edit);
      const edited = (code: string, pattern: RegExp, replacement: string) => {
        if (!pattern.test(code)) throw new Error('示例里没有要改的那一句');
        return code.replace(pattern, replacement);
      };
      const table = backend === 'SQLite' ? '"app$note"' : '"app"."note"';
      const newName = () => `docs-${crypto.randomUUID()}`;
      const NOT_NULL = /not[ -]null constraint/i;

      /** 别的设备在 `Version` 上依次写下的变更，照它的变更日志原样交给远端；最后还写了另一个实体 */
      const writtenBy = async (Version: EntityType, write: (note: EntityType) => Promise<void>) => {
        const { entities, rows, save } = await open(newName(), [Version, Todo]);
        await write(entities[0]);
        await save(entities[1], { completed: true });
        const changes = await rows(AiaoRxChange);
        await closeAll();
        return changes.map((change, index) => ({
          ...change,
          id: index + 1,
          clientId: 'other'
        })) as unknown as RemoteChange[];
      };
      const noteOf = async (Note: EntityType, values: Row): Promise<EntityBase & Row> => {
        const note = Object.assign(new (Note as new () => EntityBase & Row)(), values);
        await note.save();
        return note;
      };
      const leftEmpty = async (Note: EntityType): Promise<void> => void (await noteOf(Note, { title: '没填的' }));
      const cleared = (field: string) => async (Note: EntityType) => {
        const note = await noteOf(Note, { title: '清空的', [field]: 'high' });
        await Object.assign(note, { [field]: null }).save();
      };
      const levels = async ({ entities, rows }: Awaited<ReturnType<typeof open>>) =>
        Object.fromEntries((await rows(entities[0])).map(({ title, level }) => [title, level]));

      it.each([
        ['别的设备没填', leftEmpty],
        ['别的设备清空了', cleared('level')]
      ])('直接改，%s：旧库整轮拉取都不写，重试也一样；本机照样推得上去，自己也存不了空值', async (_what, write) => {
        const log = await writtenBy(NULLABLE, write);
        const dbName = await libraryOf(REQUIRED, { title: '旧行', level: 'low' });
        const library = await open(dbName, [NULLABLE, Todo], undefined, log);

        for (let attempt = 0; attempt < 2; attempt++) {
          await expect(library.rx.syncManager.pull()).rejects.toThrow(NOT_NULL);
          expect(await levels(library)).toEqual({ 旧行: 'low' });
          expect(await library.rows(library.entities[1])).toEqual([]);
        }
        await expect(library.save(library.entities[0], { title: '没填' })).rejects.toThrow(NOT_NULL);
        await library.rx.syncManager.push();
        expect(library.pushed).toMatchObject([{ title: '旧行', level: 'low' }]);
      });

      it.each(ways.flatMap(way => [[way, '普通字段', {}] as const, [way, '唯一字段', { unique: true }] as const]))(
        '照示例放开旧列（%s），%s：拉得下来，存得了空值，分支、唯一约束和变更日志都照旧',
        async (way, _what, declared) => {
          const Version = noteLevelled({ ...declared, nullable: true });
          const log = await writtenBy(Version, async Note => {
            await leftEmpty(Note);
            await cleared('level')(Note);
          });
          const dbName = newName();
          const before = await open(dbName, [noteLevelled(declared)]);
          await before.save(before.entities[0], { title: '分支之前', level: 'a' });
          await before.rx.versionManager.createBranch('feature');
          await before.save(before.entities[0], { title: '分支之后', level: 'b' });
          const recorded = (await before.rows(AiaoRxChange)).length;
          await closeAll();

          const library = await open(dbName, [Version, Todo], relaxColumn(way), log);
          expect(await library.rows(AiaoRxChange), '放开旧列不是应用的改动').toHaveLength(recorded);
          expect((await library.rx.syncManager.pull()).failures).toEqual([]);
          const expected = { 分支之前: 'a', 分支之后: 'b', 没填的: null, 清空的: null };
          expect(await levels(library)).toEqual(expected);
          expect(await library.rows(library.entities[1])).toHaveLength(1);
          await roundTrip(library, 'level');
          expect(await levels(library)).toEqual(expected);

          await noteOf(library.entities[0], { title: '新行' });
          expect((await library.rows(AiaoRxChange)).at(-1)).toMatchObject({ patch: { title: '新行', level: null } });
          const duplicate = library.save(library.entities[0], { title: '重复', level: 'a' });
          if ('unique' in declared) await expect(duplicate).rejects.toThrow(/unique/i);
          else await duplicate;
          await closeAll();

          const again = await open(dbName, [Version, Todo], relaxColumn(way), log);
          expect(await levels(again)).toMatchObject({ ...expected, 新行: null });
        }
      );

      it.each(ways)('列上原来的默认值留着（%s）：加字段之前的旧行切走再切回来不变', async way => {
        const dbName = await libraryWithBranch();
        await open(dbName, [noteLevelled({ default: 'normal' })]);
        await closeAll();
        const library = await open(dbName, [NULLABLE], relaxColumn(way));
        await roundTrip(library, 'level');
        expect(await levels(library)).toEqual({ 分支之前: 'normal', 分支之后: 'normal' });
      });

      it('字段现在带着默认值，也写到列上：拉取加字段之前的旧记录，与新装的设备一样', async () => {
        const Version = noteLevelled({ nullable: true, default: 'normal' });
        const log = await writtenBy(NoteBefore, leftEmpty);
        const relaxed = relaxColumn(backend === 'SQLite' ? REPLACE : backend, code =>
          backend === 'SQLite' ?
            edited(
              edited(code, /const byDefault = .*;/, `const byDefault = " DEFAULT 'normal'";`),
              /"notnull" = 1/,
              'dflt_value IS NULL'
            )
          : edited(
              code,
              /await executor\.query\(`ALTER TABLE .*\n/,
              `$&await executor.query(\`ALTER TABLE ${table} ALTER COLUMN "level" SET DEFAULT 'normal'\`);\n`
            )
        );
        const addedInMigration = await libraryOf(NoteBefore);
        await open(addedInMigration, [REQUIRED], async ([Note]) => [
          migration('0003-add-note-level', async executor => {
            await executor.addColumn(Note, { name: 'level', type: PropertyType.string });
          })
        ]);
        await closeAll();
        for (const dbName of [await libraryOf(REQUIRED), addedInMigration]) {
          const upgraded = await open(dbName, [Version, Todo], relaxed, log);
          await upgraded.rx.syncManager.pull();
          expect(await levels(upgraded)).toEqual({ 没填的: 'normal' });
          await closeAll();
        }
        const installed = await open(newName(), [Version, Todo], relaxed, log);
        await installed.rx.syncManager.pull();
        expect(await levels(installed)).toEqual({ 没填的: 'normal' });
      });

      it.each([
        ['必填的那一版上建的库', REQUIRED, { title: '旧行', level: 'low' }, 'low'],
        ['可空的那一版上建的库', NULLABLE, { title: '旧行' }, null]
      ])('另起一个可空字段，旧字段给默认值，%s：拉得下来，存得了空值', async (_what, Previous, values, old) => {
        const Version = noteLevelled({ default: '' }, HEADING);
        const log = await writtenBy(Version, async Note => {
          await leftEmpty(Note);
          await cleared('heading')(Note);
        });
        const library = await open(await libraryOf(Previous, values), [Version, Todo], undefined, log);
        const [row] = (await library.rows(library.entities[0])) as (EntityBase & Row)[];
        await Object.assign(row, { heading: row['level'] ?? 'moved' }).save();
        expect((await library.rx.syncManager.pull()).failures).toEqual([]);
        await noteOf(library.entities[0], { title: '新行' });
        expect(
          (await library.rows(library.entities[0])).map(note => [note['title'], note['level'], note['heading']])
        ).toEqual(
          expect.arrayContaining([
            ['旧行', old, old ?? 'moved'],
            ['没填的', '', null],
            ['清空的', '', null],
            ['新行', '', null]
          ])
        );
        await closeAll();

        const notUpgraded = await open(newName(), [REQUIRED, Todo], undefined, log);
        expect((await notUpgraded.rx.syncManager.pull()).failures).toEqual([]);
        expect(await levels(notUpgraded)).toEqual({ 没填的: '', 清空的: '' });
      });

      it.each(
        ways.flatMap(way => [
          [way, '这一列本来就可空', () => libraryOf(NULLABLE, { title: '旧行' })] as const,
          [way, '库里还没有这张表', () => libraryOf(Todo)] as const
        ])
      )('照示例放开旧列（%s），%s：照样打得开，存得了空值', async (way, _state, previous) => {
        const { entities, save } = await open(await previous(), [NULLABLE], relaxColumn(way));
        await expect(save(entities[0], { title: '没填' })).resolves.toBeUndefined();
      });

      it.each(
        ways.flatMap(way => [
          [way, '枚举', { type: PropertyType.enum, enum: ['low', 'high'] }, 'low'] as const,
          [way, '布尔', { type: PropertyType.boolean }, true] as const
        ])
      )(
        '建表时就带着取值检查的列（%s，%s）：换成新列的写法换不了，旧数据没动；别的放得开',
        async (way, _what, kind, level) => {
          const Before = noteLevelled(kind);
          const dbName = await libraryOf(Before, { title: '旧行', level });
          const relaxed = open(dbName, [noteLevelled({ ...kind, nullable: true })], relaxColumn(way));
          if (way !== REPLACE) {
            const { entities, save } = await relaxed;
            await save(entities[0], { title: '新行' });
            return;
          }
          await expect(relaxed).rejects.toThrow('删不掉 app/Note 的列 level');
          await closeAll();
          expect(await levels(await open(dbName, [Before]))).toEqual({ 旧行: level });
        }
      );

      const withReference = (code: string) =>
        edited(code, /\$\{byDefault\}`/, '${byDefault} REFERENCES "app$todo"("id")`');
      it.each([
        ...ways.map(way => [way, '原样照抄', undefined, way === REPLACE ? 0 : 1] as const),
        ...(backend === 'SQLite' ? [[REPLACE, '补上 REFERENCES', withReference, 1] as const] : [])
      ])('关系的外键列（%s，%s）：换成新列时漏了 REFERENCES，外键约束就没了', async (way, _what, edit, left) => {
        const dbName = newName();
        await open(dbName, [noteLinked(false), Todo]);
        await closeAll();
        const { query } = await open(dbName, [noteLinked(true), Todo], relaxColumn(way, edit));
        const constraints = await query(
          backend === 'SQLite' ?
            `SELECT "from" FROM pragma_foreign_key_list('app$note')`
          : `SELECT conname FROM pg_constraint WHERE conrelid = 'app.note'::regclass AND contype = 'f'`
        );
        expect(constraints).toHaveLength(left);
      });

      it.each(ways)('同一次升级里先写过这张带外键的表，再放开（%s）', async way => {
        const relations = [
          { name: 'todo', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'Todo', mappedProperty: 'id', nullable: true }
        ] as const;
        const linked = (nullable: boolean): EntityType => {
          const level = { name: 'level', type: PropertyType.string, nullable } as const;
          @Entity({ ...NOTE, properties: [TITLE, level], relations: [...relations] })
          class NoteWithTodo extends EntityBase {}
          return NoteWithTodo;
        };
        const dbName = newName();
        const before = await open(dbName, [linked(false), Todo]);
        await before.save(before.entities[0], { title: '旧行', level: 'low' });
        const todo = await noteOf(before.entities[1], { completed: true });
        await closeAll();

        const library = await open(dbName, [linked(true), Todo], async entities => [
          migration('0001-link', (executor: TransactionExecutor) =>
            executor.query(`UPDATE ${executor.tableRef(entities[0])} SET "todoId" = '${String(todo['id'])}'`)
          ),
          ...(await relaxColumn(way)(entities))
        ]);
        await library.save(library.entities[0], { title: '新行' });
        expect(await levels(library)).toEqual({ 旧行: 'low', 新行: null });
      });
    });

    it('应用自己的触发器先删掉、删完列再建回来：示例照抄就行', async () => {
      const isSqlite = backend === 'SQLite';
      const audit = isSqlite ? '"audit"' : '"app"."audit"';
      const createTrigger =
        isSqlite ?
          'CREATE TRIGGER "note_audit" AFTER DELETE ON "app$note" BEGIN INSERT INTO "audit" SELECT "title" FROM "app$note"; END'
        : 'CREATE TRIGGER "note_audit" AFTER DELETE ON "app"."note" FOR EACH ROW EXECUTE FUNCTION "app"."audit"()';
      const auditFunction = (value: string) =>
        `CREATE OR REPLACE FUNCTION "app"."audit"() RETURNS trigger AS $$ BEGIN INSERT INTO ${audit} VALUES (${value}); RETURN OLD; END; $$ LANGUAGE plpgsql`;
      /** PGlite 上换成文档里说的写法：查表、删触发器的那一句，触发器本身也换成 PostgreSQL 的 */
      const edit = (code: string): string => {
        if (isSqlite) return code;
        const [created] = /`\s*CREATE TRIGGER[^`]*`/.exec(code) ?? [];
        const [checked] = /'SELECT name FROM pragma_table_info.*\]/.exec(code) ?? [];
        expect([created, checked]).not.toContain(undefined);
        const exists = `SELECT 1 FROM information_schema.tables WHERE table_schema = 'app' AND table_name = 'note'`;
        return code
          .replace(checked!, JSON.stringify(exists))
          .replace('IF EXISTS "note_audit"', 'IF EXISTS "note_audit" ON "app"."note"')
          .replace(created!, JSON.stringify(createTrigger));
      };
      const dbName = await libraryOf(NoteBefore, { title: '旧行' });
      const before = await open(dbName, [NoteBefore]);
      await before.query(`CREATE TABLE ${audit} ("note_id" TEXT)`);
      if (!isSqlite) await before.query(auditFunction('OLD."title"'));
      await before.query(createTrigger);
      await closeAll();
      await expect(open(dbName, [NoteWithHeading], dropColumn)).rejects.toThrow('note_audit');
      await closeAll();

      const { entities, rows, query } = await open(dbName, [NoteWithHeading], async all => [
        ...(isSqlite ? [] : [migration('0001-audit', executor => executor.query(auditFunction('OLD."id"')))]),
        ...(await migrationIn(doc.dropColumn, doc.dropTriggerFirst, edit)(all))
      ]);

      const [row] = await rows(entities[0]);
      await (row as unknown as EntityBase).remove();
      expect(await query(`SELECT "note_id" FROM ${audit}`)).toEqual([[row['id']]]);
      await closeAll();

      const skipped = await open(
        await libraryOf(Todo),
        [NoteWithHeading],
        migrationIn(doc.dropColumn, doc.dropTriggerFirst, edit)
      );
      await skipped.save(skipped.entities[0], { heading: '跳过了加这个实体的那一版' });
      expect(await skipped.rows(skipped.entities[0])).toHaveLength(1);
    });

    describe('表在同一次升级里先改了名，触发器仍叫旧表名', () => {
      const renameTable = migration('0001-rename-table', (executor: TransactionExecutor) =>
        executor.query(
          backend === 'SQLite' ?
            'ALTER TABLE "app$note" RENAME TO "app$memo"'
          : 'ALTER TABLE "app"."note" RENAME TO "memo"'
        )
      );
      const write = ([Note]: EntityType[]) =>
        migration('0004-write', (executor: TransactionExecutor) =>
          executor.query(`UPDATE ${executor.tableRef(Note)} SET "heading" = 'kept'`)
        );
      const expectKept = async ({ entities, rows, save }: Awaited<ReturnType<typeof open>>) => {
        expect(await rows(entities[0])).toMatchObject([{ heading: 'kept' }]);
        await save(entities[0], { heading: '新行' });
        expect((await rows(AiaoRxChange)).at(-1)).toMatchObject({ patch: { heading: '新行' } });
      };

      it('删列的示例照抄就行', async () => {
        const dbName = await libraryOf(NoteBefore, { title: '旧行' });

        await expectKept(
          await open(dbName, [NoteMoved], async entities => [
            renameTable,
            ...(await addHeading(entities)),
            ...(await dropColumn(entities)),
            write(entities)
          ])
        );
      });

      it('改列名：新旧两个名字都删才写得进去', async () => {
        const newName = (code: string) =>
          code.replaceAll('app$note_', 'app$memo_').replaceAll('"note_', '"memo_').replaceAll("'note'", "'memo'");
        const bothNames = (code: string) => {
          const [drop] = /await executor\.query\(`DROP TRIGGER IF EXISTS .*\n/.exec(code) ?? [];
          if (!drop) throw new Error('示例里没有删触发器的那一句');
          return newName(code).replace(newName(drop), `${newName(drop)}${drop}`);
        };
        const upgrade = (edit: (code: string) => string) => async (entities: EntityType[]) => [
          renameTable,
          ...(await renameColumn(edit)(entities)),
          write(entities)
        ];
        const dbName = await libraryOf(NoteBefore, { title: '旧行' });

        // SQLite 改列名时会把触发器里的列名一起改掉，漏删也打得开
        for (let attempt = 0; backend === 'PGlite' && attempt < 2; attempt++) {
          await expect(open(dbName, [NoteMoved], upgrade(newName))).rejects.toThrow();
          await closeAll();
        }
        await expectKept(await open(dbName, [NoteMoved], upgrade(bothNames)));
      });
    });
  });
});

afterAll(stopReopenableLocals);
