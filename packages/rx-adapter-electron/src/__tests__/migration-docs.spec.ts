/**
 * @fileoverview 公开文档「Schema 迁移」里的迁移示例，原样执行。
 *
 * 照抄示例的应用，库要在每一种用户手里都打得开：逐版升级的、跳过几版直接升的、表里早就有那一列的。
 * 文档写明的限制与绕开办法也各跑一遍：用了分支的回填、直接改列名、表先改过名。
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

/** 示例所在的文档与标题；`renameColumnIn` 是两种库各自的改名示例前面那一行 */
const DOCS = {
  中文: {
    path: 'website/docs/migration/schema.md',
    declare: '声明迁移',
    addField: '给实体加字段',
    addColumn: '在迁移里加列',
    backfill: '连接之后给新列回填',
    dropColumn: '在迁移里改名、删列',
    renameColumnIn: {
      SQLite: 'SQLite 系列上每张表三个触发器，名字是 `<物理表名>_insert`、`<物理表名>_update`、`<物理表名>_delete`：',
      PGlite: 'PGlite 上每张表一个，名字是 `<表名>_change_trigger`：'
    }
  },
  英文: {
    path: 'website/i18n/en/docusaurus-plugin-content-docs/current/migration/schema.md',
    declare: 'Declaring migrations',
    addField: 'Adding a field to an entity',
    addColumn: 'Adding a column in a migration',
    backfill: 'Backfilling a new column after connecting',
    dropColumn: 'Renaming or dropping a column in a migration',
    renameColumnIn: {
      SQLite:
        'The SQLite family has three triggers per table, named `<physical table>_insert`, `<physical table>_update`, and `<physical table>_delete`:',
      PGlite: 'PGlite has one per table, named `<table>_change_trigger`:'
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
