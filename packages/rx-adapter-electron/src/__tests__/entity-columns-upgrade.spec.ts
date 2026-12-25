/**
 * @fileoverview 实体结构变了之后打开旧库（US-045）：对不上的列在连接时报清楚，失败时库停在升级之前。
 *
 * SQLite 与 PGlite 跑同一组用例（AC#14）。变更触发器跟着新结构走的用例见 `change-triggers-after-migration.spec.ts`。
 */
import {
  AiaoRx,
  type AiaoRxColumnDrift,
  AiaoRxColumnDriftError,
  AiaoRxMigration,
  cloneEntityClasses,
  Entity,
  EntityBase,
  type EntityType,
  type IAiaoRxAdapter,
  type LocalAiaoRxAdapter,
  type MigrationType,
  PropertyType,
  RelationKind,
  SyncType,
  type TransactionExecutor
} from '@aiao/rx';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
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
  relations: [{ name: 'folder', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'Folder', mappedNamespace: 'app' }]
})
class NoteAfter extends EntityBase {}

@Entity({ ...FOLDER, properties: [LABEL, { name: 'color', type: PropertyType.string, unique: true }] })
class FolderAfter extends EntityBase {}

type Row = Record<string, unknown>;
type Migrate = (entities: EntityType[]) => MigrationType[];
const ALL = { combinator: 'and', rules: [] } as const;

/** 把报错里给的语句原样放进迁移，必填的列随后回填 */
const migrateBy =
  (
    drifts: readonly AiaoRxColumnDrift[],
    backfill?: (executor: TransactionExecutor, entities: EntityType[]) => Promise<void>
  ): Migrate =>
  entities => [
    migration('0001-follow-the-error', async executor => {
      const columns = drifts.flatMap(({ missing, extra }) => [...missing, ...extra]);
      for (const sql of columns.flatMap(({ statements }) => statements)) await executor.query(sql);
      await backfill?.(executor, entities);
    })
  ];

/** 文档「声明迁移」一节的示例代码，原样执行，拿到它声明的迁移 */
const migrationsInDocs = async (path: string, heading: string, Todo: EntityType): Promise<MigrationType[]> => {
  const markdown = readFileSync(fileURLToPath(new URL(`../../../../${path}`, import.meta.url)), 'utf8');
  const section = markdown.slice(markdown.indexOf(`\n## ${heading}\n`));
  const [, code] = /```typescript\n([\s\S]*?)```/.exec(section) ?? [];
  if (!code) throw new Error(`${path} 的「${heading}」里没有示例代码`);
  const directory = mkdtempSync(join(tmpdir(), 'rx-docs-'));
  const file = join(directory, 'example.mjs');
  try {
    writeFileSync(file, `export default async (AiaoRx, Todo) => {${code.replace(/^import .*$/gm, '')}\n};`);
    let declared: MigrationType[] = [];
    class RecordingAiaoRx {
      constructor(options: { migrations: MigrationType[] }) {
        declared = options.migrations;
      }

      connect(): Promise<void> {
        return Promise.resolve();
      }
    }
    const { default: run } = (await import(/* @vite-ignore */ pathToFileURL(file).href)) as {
      default: (...args: unknown[]) => Promise<void>;
    };
    await run(RecordingAiaoRx, Todo);
    return declared;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};

const DOCS = [
  ['website/docs/migration/schema.md', '声明迁移'],
  ['website/i18n/en/docusaurus-plugin-content-docs/current/migration/schema.md', 'Declaring migrations']
] as const;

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

      expect(drifts.map(({ entity, missing, extra }) => [entity, missing.map(({ column }) => column), extra])).toEqual([
        ['Note', ['level', 'body', 'folderId'], []],
        ['Folder', ['color'], []]
      ]);
      expect(message).toContain('app/Note: missing column "level"');
      await expectUntouched(dbName);
    });

    it('照报错给的语句写迁移就能打开，约束与新建的库一样', async () => {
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

      // SQLite 不让删带索引或外键的列，那两列换成应用自己留着、改成可空的写法不在这里试
      const level = drifts.map(drift => ({ ...drift, extra: drift.extra.filter(({ column }) => column === 'level') }));
      const { drifts: rest } = await driftOf(open(dbName, [NoteBefore, FolderBefore], migrateBy(level)));
      expect(rest.flatMap(drift => drift.extra.map(({ column }) => column))).toEqual(['folderId', 'color']);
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

    describe.each(DOCS)('AC#2 公开文档的示例 %s', (path, heading) => {
      it('原样放进应用，给旧库加上字段并回填', async () => {
        const TODO = { name: 'Todo', namespace: 'app', tableName: 'todo' } as const;
        @Entity({ ...TODO, properties: [TITLE] })
        class TodoBefore extends EntityBase {}
        @Entity({ ...TODO, properties: [TITLE, { name: 'priority', type: PropertyType.string }] })
        class TodoAfter extends EntityBase {}
        const dbName = `entity-columns-${crypto.randomUUID()}`;
        const before = await open(dbName, [TodoBefore]);
        await save(before.entities[0], { title: '旧待办' });
        await closeAll();

        const declared = await migrationsInDocs(path, heading, TodoAfter);
        const { entities, rows } = await open(dbName, [TodoAfter], () => declared);

        expect(declared.length).toBeGreaterThan(0);
        expect(await rows(entities[0])).toMatchObject([{ title: '旧待办', priority: 'normal' }]);
      });
    });
  }
);

afterAll(stopReopenableLocals);
