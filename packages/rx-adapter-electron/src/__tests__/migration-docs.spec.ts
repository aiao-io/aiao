/**
 * @fileoverview 公开文档「Schema 迁移」里的迁移示例，原样执行。
 *
 * 照抄示例的应用，库要在每一种用户手里都打得开：逐版升级的、跳过几版直接升的、表里早就有那一列的。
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
  SyncType
} from '@aiao/rx';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { REOPENABLE_LOCALS, stopReopenableLocals } from './reopenable-locals.js';

const NOTE = { name: 'Note', namespace: 'app', tableName: 'note' } as const;
const TODO = { name: 'Todo', namespace: 'app', tableName: 'todo' } as const;
const TITLE = { name: 'title', type: PropertyType.string } as const;

@Entity({ ...NOTE, properties: [TITLE] })
class NoteBefore extends EntityBase {}

@Entity({ ...NOTE, properties: [TITLE, { name: 'level', type: PropertyType.string, nullable: true }] })
class NoteWithLevel extends EntityBase {}

@Entity({ ...NOTE, properties: [{ name: 'heading', type: PropertyType.string }] })
class NoteRenamed extends EntityBase {}

@Entity({ ...TODO, properties: [{ name: 'completed', type: PropertyType.boolean, nullable: true }] })
class Todo extends EntityBase {}

type Row = Record<string, unknown>;

/** 示例所在的文档与标题；`backends` 是「手写加列」里每段示例前的那一行 */
const DOCS = {
  中文: {
    path: 'website/docs/migration/schema.md',
    declare: '声明迁移',
    addColumn: '在迁移里手写加列',
    rename: '在迁移里改名、删列',
    backends: { SQLite: 'SQLite 系列：', PGlite: 'PGlite：' }
  },
  英文: {
    path: 'website/i18n/en/docusaurus-plugin-content-docs/current/migration/schema.md',
    declare: 'Declaring migrations',
    addColumn: 'Adding a column by hand in a migration',
    rename: 'Renaming or dropping a column in a migration',
    backends: { SQLite: 'SQLite family:', PGlite: 'PGlite:' }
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

describe.each(Object.entries(DOCS))('Schema 迁移的示例（%s）', (_language, doc) => {
  describe.each(Object.entries(REOPENABLE_LOCALS))('%s', { timeout: PGLITE_TEST_TIMEOUT }, (backend, local) => {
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
      opened.push(rx);
      const adapter = (await rx.connect(local.adapter)) as unknown as LocalAiaoRxAdapter;
      const rows = (EntityType: EntityType): Promise<Row[]> =>
        adapter.transaction(
          executor =>
            executor
              .getRepository(EntityType)
              .find({ where: { combinator: 'and', rules: [] }, orderBy: [{ field: 'id', sort: 'asc' }] }),
          false
        ) as Promise<Row[]>;
      const save = async (EntityType: EntityType, values: Row): Promise<void> => {
        await Object.assign(new (EntityType as new () => EntityBase & Row)(), values).save();
      };
      return { entities, rows, save };
    };

    /** 用这些实体建一个库，写进给定的行，关掉 */
    const libraryOf = async (EntityType: EntityType, values?: Row): Promise<string> => {
      const dbName = `docs-${crypto.randomUUID()}`;
      const { entities, save } = await open(dbName, [EntityType]);
      if (values) await save(entities[0], values);
      await closeAll();
      return dbName;
    };

    /** 示例是一条迁移的对象字面量 */
    const migrationIn =
      (heading: string, after?: string) =>
      async ([Note]: EntityType[]): Promise<MigrationType[]> => [
        await evaluate<MigrationType>(`return ${exampleIn(doc.path, heading, after)}`, { Note })
      ];
    const addColumn = migrationIn(doc.addColumn, doc.backends[backend as 'SQLite' | 'PGlite']);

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

    if (backend !== 'PGlite') return;

    it.each([
      ['表里还是旧名字', NoteBefore, { title: ' 旧行 ' }, [{ heading: '旧行' }]],
      ['库里还没有这张表', Todo, undefined, []]
    ])('改名之后接着写这张表：%s，照样打得开', async (_state, Previous, values, expected) => {
      const dbName = await libraryOf(Previous, values);

      const { entities, rows, save } = await open(dbName, [NoteRenamed], migrationIn(doc.rename));

      expect(await rows(entities[0])).toMatchObject(expected);
      await save(entities[0], { heading: '新行' });
      expect((await rows(AiaoRxChange)).at(-1)).toMatchObject({ patch: { heading: '新行' } });
    });
  });
});

afterAll(stopReopenableLocals);
