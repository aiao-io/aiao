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
  type MigrationType,
  PropertyType,
  SyncType,
  type TransactionExecutor
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { firstValueFrom } from 'rxjs';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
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

@Entity({ ...NOTE, properties: [TITLE, { name: 'level', type: PropertyType.string }] })
class NoteWithRequiredLevel extends EntityBase {}

@Entity({ ...NOTE, properties: [TITLE, { name: 'level', type: PropertyType.boolean }] })
class NoteWithRequiredFlag extends EntityBase {}

@Entity({ ...NOTE, properties: [TITLE, { name: 'level', type: PropertyType.boolean, nullable: true }] })
class NoteWithOptionalFlag extends EntityBase {}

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

/** 示例所在的文档与标题；`addColumnIn`、`dropColumnIn`、`relaxIn` 是两种库各自的示例前面那一行 */
const DOCS = {
  中文: {
    path: 'website/docs/migration/schema.md',
    declare: '声明迁移',
    addColumn: '在迁移里手写加列',
    backfill: '连接之后给新列回填',
    dropColumn: '在迁移里改名、删列',
    addColumnIn: { SQLite: 'SQLite 系列：', PGlite: 'PGlite：' },
    dropColumnIn: {
      SQLite: 'SQLite 系列上每张表三个触发器，名字是 `<物理表名>_insert`、`<物理表名>_update`、`<物理表名>_delete`：',
      PGlite: 'PGlite 上每张表一个，名字是 `<表名>_change_trigger`：'
    },
    relaxIn: {
      SQLite: [
        'SQLite 3.53 及以上（`rx-adapter-wa-sqlite`、`rx-adapter-sqlite-wasm`、`rx-adapter-sqlite` 与小程序自带的都够；Electron 先用 `SELECT sqlite_version()` 查）：',
        '更低的 SQLite 没有这一句（`rx-adapter-sqliteai` 是 3.50.4，`rx-adapter-tauri` 是 3.48.0），要换成一个新列：'
      ],
      PGlite: ['PGlite：']
    }
  },
  英文: {
    path: 'website/i18n/en/docusaurus-plugin-content-docs/current/migration/schema.md',
    declare: 'Declaring migrations',
    addColumn: 'Adding a column by hand in a migration',
    backfill: 'Backfilling a new column after connecting',
    dropColumn: 'Renaming or dropping a column in a migration',
    addColumnIn: { SQLite: 'SQLite family:', PGlite: 'PGlite:' },
    dropColumnIn: {
      SQLite:
        'The SQLite family has three triggers per table, named `<physical table>_insert`, `<physical table>_update`, and `<physical table>_delete`:',
      PGlite: 'PGlite has one per table, named `<table>_change_trigger`:'
    },
    relaxIn: {
      SQLite: [
        'SQLite 3.53 and later (the versions bundled with `rx-adapter-wa-sqlite`, `rx-adapter-sqlite-wasm`, `rx-adapter-sqlite` and the Mini Program adapter are recent enough; on Electron, check with `SELECT sqlite_version()` first):',
        'Earlier SQLite versions do not have this statement (`rx-adapter-sqliteai` bundles 3.50.4, `rx-adapter-tauri` 3.48.0). Replace the column with a new one instead:'
      ],
      PGlite: ['PGlite:']
    }
  }
} as const;

/** 标题下、`after` 那一行之后的第一段示例代码 */
const exampleIn = (path: string, heading: string, after = ''): string => {
  const markdown = readFileSync(fileURLToPath(new URL(`../../../../${path}`, import.meta.url)), 'utf8');
  const start = markdown.indexOf(`\n## ${heading}\n`);
  const from = start < 0 ? -1 : markdown.indexOf(`${after}\n`, start);
  const [, code] = (from < 0 ? null : /```typescript\n([\s\S]*?)```/.exec(markdown.slice(from))) ?? [];
  if (!code) throw new Error(`${path} 的「${heading}」里没有示例代码`);
  return code;
};

/** 把示例代码写成模块执行；`names` 是示例里直接用到的名字 */
const evaluate = async <T>(code: string, names: Record<string, unknown>): Promise<T> => {
  const directory = mkdtempSync(join(tmpdir(), 'rx-docs-'));
  try {
    const file = join(directory, 'example.mjs');
    writeFileSync(file, `export default async (${Object.keys(names).join(', ')}) => {${code}\n};`);
    const { default: run } = (await import(/* @vite-ignore */ pathToFileURL(file).href)) as {
      default: (...args: unknown[]) => Promise<T>;
    };
    return await run(...Object.values(names));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};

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
      declare: (entities: EntityType[]) => Promise<MigrationType[]> = async () => []
    ) => {
      const entities = cloneEntityClasses(versions);
      const rx = new AiaoRx({
        dbName,
        context: { clientId: 'device' },
        entities,
        migrations: await declare(entities),
        sync: { type: SyncType.None, local: { adapter: local.adapter } }
      });
      rx.adapter(local.adapter, db => local.create(db) as unknown as IAiaoRxAdapter);
      rx.use(aiaoRxPluginHistory);
      opened.push(rx);
      const adapter = (await rx.connect(local.adapter)) as unknown as LocalAiaoRxAdapter;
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
      return { rx, entities, rows, save };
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
      (heading: string, after: string, edit = (code: string) => code) =>
      async ([Note]: EntityType[]): Promise<MigrationType[]> => [
        await evaluate<MigrationType>(`return ${edit(exampleIn(doc.path, heading, after))}`, { Note })
      ];
    const addColumn = migrationIn(doc.addColumn, doc.addColumnIn[backend]);
    const dropColumn = (edit?: (code: string) => string) =>
      migrationIn(doc.dropColumn, doc.dropColumnIn[backend], edit);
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

    it.each([
      ['表里缺这一列', () => libraryOf(NoteBefore, { title: '旧行' })],
      ['表里已经有这一列', () => libraryOf(NoteWithLevel, { title: '旧行' })],
      ['库里还没有这张表', () => libraryOf(Todo)]
    ])('手写加列：%s，照样打得开，新列的改动进日志', async (_state, previous) => {
      const { entities, rows, save } = await open(await previous(), [NoteWithLevel], addColumn);

      await save(entities[0], { title: '新行', level: 'high' });

      expect(await rows(entities[0])).toContainEqual(expect.objectContaining({ title: '新行', level: 'high' }));
      expect((await rows(AiaoRxChange)).at(-1)).toMatchObject({ entity: 'Note', patch: { level: 'high' } });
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
        ...(await dropColumn()(entities))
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
        ...(await dropColumn()(entities))
      ];

      const { entities, rows, save } = await open(dbName, [NoteWithHeading], migrate);

      expect(await rows(entities[0])).toMatchObject(expected);
      await save(entities[0], { heading: '新行' });
      expect((await rows(AiaoRxChange)).at(-1)).toMatchObject({ patch: { heading: '新行' } });
    });

    const renameColumn = dropColumn(code =>
      code
        .replace(/DROP COLUMN (IF EXISTS )?"title"/, 'RENAME COLUMN "title" TO "heading"')
        .replace('ALTER TABLE IF EXISTS', 'ALTER TABLE')
    );

    it('直接改列名，没有分支：数据都在', async () => {
      const { entities, rows } = await open(
        await libraryOf(NoteBefore, { title: '旧行' }),
        [NoteWithHeading],
        renameColumn
      );
      expect(await rows(entities[0])).toMatchObject([{ heading: '旧行' }]);
    });

    it('直接改列名，有分支：列必填时切不回来，列可空时值变空', async () => {
      const required = await open(await libraryWithBranch(), [NoteWithHeading], renameColumn);
      expect(await required.rows(required.entities[0])).toHaveLength(2);
      await expect(roundTrip(required, 'heading')).rejects.toThrow('switch branch main failed');
      await closeAll();

      const optional = await open(await libraryWithBranch(NoteWithOptionalTitle), [NoteWithHeading], renameColumn);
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

    it('表在同一次升级里先改了名：触发器仍叫旧表名，新旧两个名字都删才打得开', async () => {
      const renameTable = migration('0001-rename-table', (executor: TransactionExecutor) =>
        executor.query(
          backend === 'SQLite' ?
            'ALTER TABLE "app$note" RENAME TO "app$memo"'
          : 'ALTER TABLE "app"."note" RENAME TO "memo"'
        )
      );
      const newName = (code: string) => code.replaceAll('app$note_', 'app$memo_').replaceAll('"note_', '"memo_');
      const bothNames = (code: string) => {
        const [drop] = /await executor\.query\(`DROP TRIGGER IF EXISTS .*\n/.exec(code) ?? [];
        if (!drop) throw new Error('示例里没有删触发器的那一句');
        return newName(code).replace(newName(drop), `${newName(drop)}${drop}`);
      };
      const upgrade = (edit: (code: string) => string) => async (entities: EntityType[]) => [
        renameTable,
        ...(await addHeading(entities)),
        ...(await dropColumn(edit)(entities)),
        migration('0004-write', (executor: TransactionExecutor) =>
          executor.query(`UPDATE ${executor.tableRef(entities[0])} SET "heading" = 'kept'`)
        )
      ];
      const dbName = await libraryOf(NoteBefore, { title: '旧行' });

      const failsToOpen = async () => {
        await expect(open(dbName, [NoteMoved], upgrade(newName))).rejects.toThrow();
        await closeAll();
      };
      await failsToOpen();
      await failsToOpen();
      const { entities, rows, save } = await open(dbName, [NoteMoved], upgrade(bothNames));

      expect(await rows(entities[0])).toMatchObject([{ heading: 'kept' }]);
      await save(entities[0], { heading: '新行' });
      expect((await rows(AiaoRxChange)).at(-1)).toMatchObject({ patch: { heading: '新行' } });
    });

    describe.each(doc.relaxIn[backend].map((after, index) => [index + 1, after] as const))(
      '必填改成可空，第 %i 种写法',
      (way, after) => {
        const relax = migrationIn(doc.dropColumn, after);

        it('不带迁移存不了空值；带上之后存得了，旧值还在，改动进日志，切换分支不受影响', async () => {
          const dbName = `docs-${crypto.randomUUID()}`;
          const old = await open(dbName, [NoteWithRequiredLevel]);
          await old.save(old.entities[0], { title: '分支之前', level: 'a' });
          await old.rx.versionManager.createBranch('feature');
          await old.save(old.entities[0], { title: '分支之后', level: 'b' });
          await closeAll();
          const stuck = await open(dbName, [NoteWithLevel]);
          await expect(stuck.save(stuck.entities[0], { title: '没填' })).rejects.toThrow(/not[ -]null constraint/i);
          const logged = await stuck.rows(AiaoRxChange);
          await closeAll();

          const relaxed = await open(dbName, [NoteWithLevel], relax);

          expect(await relaxed.rows(AiaoRxChange)).toEqual(logged);
          await relaxed.save(relaxed.entities[0], { title: '没填' });
          expect((await relaxed.rows(AiaoRxChange)).at(-1)).toMatchObject({ patch: { title: '没填' } });
          expect(await roundTrip(relaxed, 'title', 'level')).toEqual({
            feature: [['分支之前', 'a']],
            main: [
              ['分支之前', 'a'],
              ['分支之后', 'b'],
              ['没填', null]
            ]
          });
        });

        it.each([
          ['这一列本来就可空', () => libraryOf(NoteWithLevel, { title: '旧行' })],
          ['库里还没有这张表', () => libraryOf(Todo)]
        ])('%s，照样打得开', async (_state, previous) => {
          const { entities, save } = await open(await previous(), [NoteWithLevel], relax);
          await expect(save(entities[0], { title: '没填' })).resolves.toBeUndefined();
        });

        it('同一次升级里先写过这张表，照样放得开', async () => {
          const dbName = await libraryOf(NoteWithRequiredLevel, { title: '旧行', level: 'a' });
          const { entities, rows } = await open(dbName, [NoteWithLevel], async versions => [
            migration('0001-write', (executor: TransactionExecutor) =>
              executor.query(`UPDATE ${executor.tableRef(versions[0])} SET "level" = 'b'`)
            ),
            ...(await relax(versions))
          ]);
          expect(await rows(entities[0])).toMatchObject([{ title: '旧行', level: 'b' }]);
        });

        it('布尔列：换成新列的写法打不开，旧数据不动；另外两种放得开', async () => {
          const dbName = await libraryOf(NoteWithRequiredFlag, { title: '旧行', level: true });
          const upgrade = open(dbName, [NoteWithOptionalFlag], relax);
          if (way === 2) {
            await expect(upgrade).rejects.toThrow('drop column');
            await closeAll();
            const { entities, rows } = await open(dbName, [NoteWithRequiredFlag]);
            expect(await rows(entities[0])).toMatchObject([{ title: '旧行', level: true }]);
            return;
          }
          const { entities, save } = await upgrade;
          await expect(save(entities[0], { title: '没填' })).resolves.toBeUndefined();
        });
      }
    );
  });
});

afterAll(stopReopenableLocals);
