/**
 * @fileoverview 应用迁移动过哪些表与列（US-045）：前后比对看不出来的补列、被表名晃过去的补列、引用不到对端的外键。
 */
import { describe, expect, it } from 'vitest';
import { cloneEntityClasses } from '../../entity/clone-entity-classes.js';
import { EntityBase } from '../../entity/entity-base.js';
import { Entity } from '../../entity/entity.decorator.js';
import { PropertyType, RelationKind } from '../../entity/metadata-options.interface.js';
import { getEntityMetadata } from '../../rx-utils.js';
import { MigrationSchemaLog } from '../../system/migration-schema-log.js';
import { AiaoRxMigration } from '../../system/migration.js';
import type { TransactionExecutor } from '../../transaction/transaction-executor.interface.js';

@Entity({ name: 'LogFolder', namespace: 'log', properties: [{ name: 'label', type: PropertyType.string }] })
class LogFolder extends EntityBase {}

@Entity({
  name: 'LogNote',
  namespace: 'log',
  tableName: 'log_note',
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'slug', type: PropertyType.string, nullable: true }
  ],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'LogFolder',
      mappedNamespace: 'log',
      mappedProperty: 'id',
      nullable: true
    }
  ]
})
class LogNote extends EntityBase {}

/** 复合外键引用 `LogNote` 的 `(slug, id)` */
@Entity({
  name: 'LogAttachment',
  namespace: 'log',
  tableName: 'log_attachment',
  properties: [
    { name: 'noteSlug', type: PropertyType.string },
    { name: 'noteId', type: PropertyType.uuid }
  ],
  foreignKeys: [
    {
      name: 'attachment_note',
      properties: ['noteSlug', 'noteId'],
      mappedEntity: 'LogNote',
      mappedNamespace: 'log',
      mappedProperties: ['slug', 'id']
    }
  ]
})
class LogAttachment extends EntityBase {}

const metadata = getEntityMetadata(LogNote);
const state = (...missing: string[]) => ({ metadata, missing, extra: [] });
const newLog = () => new MigrationSchemaLog([LogFolder, LogNote]);

/** 迁移表里最新的一条是正在跑的迁移 */
const executorRunning = (name: string) =>
  ({
    getRepository: (EntityType: unknown) => {
      expect(EntityType).toBe(AiaoRxMigration);
      return { find: async () => [{ name }] };
    }
  }) as unknown as TransactionExecutor;

describe('MigrationSchemaLog（US-045）', () => {
  it('按名字找注册的类：换了一份类对象也认得，停用的是 undefined，系统实体不让改', () => {
    const [clone] = cloneEntityClasses([LogNote]);
    expect(newLog().registeredEntity(clone)).toBe(LogNote);
    expect(new MigrationSchemaLog([LogFolder]).registeredEntity(LogNote)).toBeUndefined();
    expect(() => newLog().registeredEntity(AiaoRxMigration)).toThrow('是系统实体');
  });

  it('外键列引用的实体；不是外键、或对端没有注册的是 undefined', () => {
    expect(newLog().referencedEntity(metadata, 'folderId')).toBe(LogFolder);
    expect(newLog().referencedEntity(metadata, 'title')).toBeUndefined();
    expect(new MigrationSchemaLog([LogNote]).referencedEntity(metadata, 'folderId')).toBeUndefined();
  });

  it('迁移补上的列：迁移之前缺、现在有的，加上 addColumn 补的', () => {
    const log = newLog();
    expect(log.migratedColumns(LogNote, state('slug', 'folderId'), state('folderId'))).toEqual(['slug']);
    expect(log.migratedColumns(LogNote, state(), state())).toEqual([]);
    expect(log.migratedColumns(LogNote, undefined, state())).toEqual([]);

    log.columnAdded(LogNote, 'title');
    log.columnAdded(LogNote, 'slug');
    // 表在中途改了名，或者旧列改名让开后重建：前后比对看不出来
    expect(log.migratedColumns(LogNote, undefined, state())).toEqual(['title', 'slug']);
    expect(log.migratedColumns(LogNote, state('slug'), state())).toEqual(['title', 'slug']);
    expect(log.migratedColumns(LogFolder, undefined, { ...state(), metadata: getEntityMetadata(LogFolder) })).toEqual(
      []
    );
  });

  it('addColumn 补的列后来又被删掉、或者实体不再声明：不算', () => {
    const log = newLog();
    log.columnAdded(LogNote, 'slug');
    log.columnAdded(LogNote, 'retired');
    expect(log.addedColumns(LogNote, state('slug'))).toEqual([]);
    expect(log.addedColumns(LogNote, state())).toEqual(['slug']);
  });

  it('表那时不存在、后来却有了：报错点名迁移、列与表', async () => {
    const log = newLog();
    await log.columnSkipped(executorRunning('0002-add-slug'), LogNote, 'slug');

    expect(() => log.assertNothingLost(new Set([LogNote, LogFolder]))).toThrow(
      '- 迁移 0002-add-slug：log/LogNote.slug，那时还没有表 log_note'
    );
  });

  it('表一直没有、或者是平台自己建出来的：那就没有旧行，不报错', async () => {
    const log = newLog();
    await log.columnSkipped(executorRunning('0002-add-slug'), LogNote, 'slug');

    expect(() => log.assertNothingLost(new Set([LogFolder]))).not.toThrow();
    await log.tablesCreated(executorRunning('0003-create'), [LogNote]);
    expect(() => log.assertNothingLost(new Set([LogNote]))).not.toThrow();
  });

  it('那一列后来又由 addColumn 补上了：没有东西被跳过，不报错', async () => {
    const log = newLog();
    await log.columnSkipped(executorRunning('0002-add-slug'), LogNote, 'slug');
    log.columnAdded(LogNote, 'title');
    expect(() => log.assertNothingLost(new Set([LogNote]))).toThrow('log/LogNote.slug');
    log.columnAdded(LogNote, 'slug');
    expect(() => log.assertNothingLost(new Set([LogNote]))).not.toThrow();
  });

  it('列已经在了，回填有没有跑过：只有平台途中建的表、第一次点名、类型没换过的才算没跑过', async () => {
    const slug = { name: 'slug', type: PropertyType.string };
    const log = newLog();
    expect(log.awaitsBackfill(LogNote, slug)).toBe(false);

    await log.tablesCreated(executorRunning('0002-create'), [LogNote]);
    expect(log.awaitsBackfill(LogNote, slug)).toBe(true);
    expect(log.awaitsBackfill(LogNote, slug)).toBe(false);
    expect(log.awaitsBackfill(LogNote, { name: 'title', type: PropertyType.integer })).toBe(false);
    // 外键列看对端主键的类型
    expect(log.awaitsBackfill(LogNote, { name: 'folderId', type: PropertyType.uuid })).toBe(true);
    expect(log.awaitsBackfill(LogNote, { name: 'retired', type: PropertyType.string })).toBe(false);

    log.columnAdded(LogNote, 'legacy');
    expect(log.awaitsBackfill(LogNote, { name: 'legacy', type: PropertyType.string })).toBe(false);
  });

  it('外键列的类型换过的，旧迁移的回填填不进去，不算', async () => {
    const log = newLog();
    await log.tablesCreated(executorRunning('0002-create'), [LogNote]);
    expect(log.awaitsBackfill(LogNote, { name: 'folderId', type: PropertyType.string })).toBe(false);
  });

  it('要建的表用复合外键引用着还没有的列：报错点名迁移、外键与列', async () => {
    const executor = executorRunning('0002-attach');
    const attachment = getEntityMetadata(LogAttachment);
    await expect(newLog().assertReferencedColumns(executor, [attachment], [state('slug')])).rejects.toThrow(
      '迁移 0002-attach 建不了 log/LogAttachment 的表：复合外键 attachment_note 引用了 log/LogNote 的 slug，' +
        '旧表里还没有。先用 addColumn 给 log/LogNote 补上，再建这张表。'
    );
    await newLog().assertReferencedColumns(executor, [attachment], [state('folderId')]);
    // 对端也还没有表：和它一起建
    await newLog().assertReferencedColumns(executor, [attachment], []);
    await newLog().assertReferencedColumns(executor, [metadata], [state('slug')]);
  });

  it.each([
    ['SQLite', 'there is already another table or index with this name: log$log_note'],
    ['PostgreSQL', 'relation "log_note" already exists'],
    ['不是 Error', 'NOT NULL constraint failed: log$log_note.title']
  ])('迁移撞上平台途中建的表（%s）：补上是哪条迁移建的，原来的错误在 cause 里', async (kind, message) => {
    const log = newLog();
    await log.tablesCreated(executorRunning('0002-create'), [LogNote, LogFolder]);
    const cause: unknown = kind === '不是 Error' ? message : new Error(message);

    const failure: unknown = await log.runMigrations(() => Promise.reject(cause)).catch((error: unknown) => error);

    expect(failure).toMatchObject({ cause });
    const { message: described } = failure as Error;
    expect(described.startsWith(`${message}\n`)).toBe(true);
    expect(described).toContain('- 迁移 0002-create：log/LogNote（表 log_note）\n');
    expect(described).not.toContain('LogFolder');
  });

  it('迁移失败与平台途中建的表无关：原样抛出；跑完了什么都不做', async () => {
    const log = newLog();
    const unrelated = new Error('no such table: log$log_note_archive');
    await log.tablesCreated(executorRunning('0002-create'), [LogNote]);

    await expect(log.runMigrations(() => Promise.reject(unrelated))).rejects.toBe(unrelated);
    await expect(log.runMigrations(async () => undefined)).resolves.toBeUndefined();
  });

  it('外键列里有值、对端没有那一行：报错点名哪张表、哪一列、有几行', () => {
    expect(() => newLog().assertReferencesExist([])).not.toThrow();
    expect(() => newLog().assertReferencesExist([{ metadata, column: 'folderId', rows: 2 }])).toThrow(
      '- log/LogNote.folderId：有 2 行引用了 log/LogFolder 里没有的行'
    );
  });
});
