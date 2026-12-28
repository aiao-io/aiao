/**
 * @fileoverview 应用迁移动过哪些表与列（US-045）：前后比对看不出来的补列、被表名晃过去的补列、引用不到对端的外键。
 */
import { describe, expect, it } from 'vitest';
import { cloneEntityClasses } from '../../entity/clone-entity-classes.js';
import { EntityBase } from '../../entity/entity-base.js';
import { Entity } from '../../entity/entity.decorator.js';
import type { EntityType } from '../../entity/entity.interface.js';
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

  it('dropColumn 删掉的列又加了回来：前后比对看不出来，照样算补上的；没有加回来的不算', () => {
    const log = newLog();
    log.columnAdded(LogNote, 'slug');
    log.columnDropped(LogNote, 'slug');
    expect(log.addedColumns(LogNote, state())).toEqual([]);
    expect(log.migratedColumns(LogNote, state(), state())).toEqual(['slug']);
    expect(log.migratedColumns(LogNote, state(), state('slug'))).toEqual([]);

    log.columnDropped(LogNote, 'retired');
    expect(log.migratedColumns(LogNote, state(), state('slug')), '实体不再声明的').toEqual([]);
  });

  /** 迁移 `0002` 要加、要删这几列时，表还不存在 */
  const skipping = async (...columns: readonly (readonly ['addColumn' | 'dropColumn', string])[]) => {
    const log = newLog();
    for (const [method, column] of columns)
      await log.columnSkipped(executorRunning('0002-change'), LogNote, column, method);
    return log;
  };
  /** 这些实体的表，标识都是同一个 */
  const tablesOf = (EntityTypes: readonly EntityType[], id = 1): Map<EntityType, number> =>
    new Map(EntityTypes.map(EntityType => [EntityType, id]));
  const skippedNames = (log: MigrationSchemaLog, EntityTypes: readonly EntityType[], id?: number) =>
    log.skippedColumns(tablesOf(EntityTypes, id)).map(({ column }) => column);

  it('加列、删列时表还不存在，后来却有了：报错点名迁移、方法、列与表', async () => {
    const log = await skipping(['addColumn', 'slug'], ['dropColumn', 'legacy']);
    const skipped = log.skippedColumns(tablesOf([LogNote, LogFolder]));

    expect(() => log.assertNothingLost([])).not.toThrow();
    expect(() => log.assertNothingLost(skipped)).toThrow(
      '- 迁移 0002-change 的 addColumn：log/LogNote.slug，那时还没有表 log_note\n' +
        '- 迁移 0002-change 的 dropColumn：log/LogNote.legacy，那时还没有表 log_note\n'
    );
  });

  it('表一直没有、或者是平台自己建出来的：那就没有旧行，不算跳过', async () => {
    const log = await skipping(['addColumn', 'slug'], ['dropColumn', 'legacy']);

    expect(skippedNames(log, [LogFolder])).toEqual([]);
    await log.tablesCreated(executorRunning('0003-create'), tablesOf([LogNote]));
    expect(skippedNames(log, [LogNote])).toEqual([]);
  });

  it('认得出表是不是平台途中建的：没建过的、后来换成了改过名的旧表的都不是', async () => {
    const log = newLog();
    expect(log.isCreatedTable(LogNote, 7)).toBe(false);
    expect(log.isCreatedTable(LogNote, undefined)).toBe(false);
    await log.tablesCreated(executorRunning('0003-create'), tablesOf([LogNote], 7));
    expect(log.isCreatedTable(LogNote, 7)).toBe(true);
    expect(log.isCreatedTable(LogNote, 8)).toBe(false);
    expect(log.isCreatedTable(LogFolder, 7)).toBe(false);
  });

  it('平台建出来的表后来被换成了改过名的旧表：旧表里有旧行，照样算跳过', async () => {
    const log = await skipping(['addColumn', 'slug'], ['dropColumn', 'legacy']);
    await log.tablesCreated(executorRunning('0003-create'), tablesOf([LogNote], 7));

    expect(skippedNames(log, [LogNote], 7)).toEqual([]);
    expect(skippedNames(log, [LogNote], 8)).toEqual(['slug', 'legacy']);
  });

  it('那一列后来由 addColumn 补上了，或者由 dropColumn 删掉了：没有东西被跳过', async () => {
    const log = await skipping(['addColumn', 'slug'], ['dropColumn', 'legacy']);
    log.columnAdded(LogNote, 'title');
    log.columnDropped(LogNote, 'title');
    expect(skippedNames(log, [LogNote])).toEqual(['slug', 'legacy']);

    log.columnAdded(LogNote, 'slug');
    expect(skippedNames(log, [LogNote])).toEqual(['legacy']);
    log.columnDropped(LogNote, 'slug');
    log.columnDropped(LogNote, 'legacy');
    expect(skippedNames(log, [LogNote])).toEqual([]);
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
    [
      'SQLite 的语句里才有表名',
      'wa-sqlite execute() failed for SQL "ALTER TABLE "log$log_note" ADD x": duplicate column name: x'
    ],
    ['不是 Error', 'NOT NULL constraint failed: log$log_note.title']
  ])('迁移撞上平台途中建的表（%s）：补上是哪条迁移建的，原来的错误在 cause 里', async (kind, message) => {
    const log = newLog();
    await log.tablesCreated(executorRunning('0002-create'), tablesOf([LogNote, LogFolder]));
    const cause: unknown = kind === '不是 Error' ? message : new Error(message);

    const failure: unknown = await log.runMigrations(() => Promise.reject(cause)).catch((error: unknown) => error);

    expect(failure).toMatchObject({ cause });
    const { message: described } = failure as Error;
    expect(described.startsWith(`${message}\n`)).toBe(true);
    expect(described).toContain('- 迁移 0002-create：log/LogNote（表 log_note）\n');
    expect(described).not.toContain('LogFolder');
  });

  it.each([
    ['别的表', 'no such column: log$log_note_archive.title'],
    ['唯一冲突', 'UNIQUE constraint failed: log$log_note.slug'],
    ['没有这个函数', 'execute() failed for SQL "UPDATE "log$log_note" SET "slug" = nope()": no such function: nope'],
    [
      '语句里碰巧有这几个字',
      `execute() failed for SQL "UPDATE "log$log_note" SET a = 'already exists'": disk I/O error`
    ]
  ])('迁移的失败与平台途中建的表无关（%s）：原样抛出', async (_kind, message) => {
    const log = newLog();
    const unrelated = new Error(message);
    await log.tablesCreated(executorRunning('0002-create'), tablesOf([LogNote]));
    await expect(log.runMigrations(() => Promise.reject(unrelated))).rejects.toBe(unrelated);
  });

  it('平台建的表，外键引用的列在对端还没有：说明缺哪些列、改哪条迁移', async () => {
    const log = new MigrationSchemaLog([LogFolder, LogNote, LogAttachment]);
    const mismatch = (child: string) =>
      new Error(
        `execute() failed for SQL "DELETE FROM x": foreign key mismatch - "${child}" referencing "log$log_note"`
      );
    await log.tablesCreated(executorRunning('0002-attach'), tablesOf([LogAttachment]));

    await expect(log.runMigrations(() => Promise.reject(mismatch('log$log_attachment')))).rejects.toThrow(
      /foreign key mismatch[\s\S]*迁移 0002-attach[\s\S]*log\/LogAttachment[\s\S]*log\/LogNote 的 slug、id[\s\S]*缺列[\s\S]*唯一索引[\s\S]*method[\s\S]*用 ensureSchema 点名 log\/LogAttachment/
    );
    // 不是这次建的表：以前的版本留下的，照样说明怎么救
    await expect(log.runMigrations(() => Promise.reject(mismatch('log$retired')))).rejects.toThrow(
      /foreign key mismatch[\s\S]*log\$retired 的复合外键引用的列上现在没有唯一索引[\s\S]*DROP TABLE/
    );
  });

  it('撞上平台途中补建的唯一索引：说明是哪条迁移里建的；别的唯一冲突原样抛出', async () => {
    const log = new MigrationSchemaLog([LogFolder, LogNote]);
    await log.indexesBuilt([], executorRunning('0001-none'));
    await log.indexesBuilt(
      [
        {
          target: getEntityMetadata(LogNote),
          index: { name: 'idx_note_key', columns: ['slug', 'code'], unique: true, normalized: false }
        }
      ],
      executorRunning('0002-owner')
    );
    const failing = (reason: string) =>
      log.runMigrations(() => Promise.reject(new Error(`execute() failed for SQL "UPDATE x": ${reason}`)));
    const origin = /迁移 0002-owner 里[\s\S]*log\/LogNote 的 slug、code[\s\S]*idx_note_key/;
    await expect(failing('UNIQUE constraint failed: log$log_note.slug, log$log_note.code')).rejects.toThrow(origin);
    await expect(failing('duplicate key value violates unique constraint "idx_note_key"')).rejects.toThrow(origin);
    await expect(failing('index idx_note_key already exists')).rejects.toThrow(origin);
    await expect(failing('relation "idx_note_key" already exists')).rejects.toThrow(origin);
    await expect(failing('error in index idx_note_key after drop column: no such column: code')).rejects.toThrow(
      /0002-owner 里[\s\S]*DROP INDEX IF EXISTS/
    );
    for (const reason of [
      'UNIQUE constraint failed: log$log_note.slug',
      'UNIQUE constraint failed: log$log_folder.slug, log$log_folder.code',
      'UNIQUE constraint failed: log$log_note.slug, log$log_note.codeName',
      'UNIQUE constraint failed: other$log_note.slug, other$log_note.code',
      'index idx_note_key_2 already exists'
    ])
      await expect(failing(reason)).rejects.not.toThrow(/0002-owner/);
  });

  it('两个命名空间里有同名的表：PostgreSQL 的报错分不出是哪一个的索引，不归给补建的那个', async () => {
    @Entity({ name: 'OtherNote', namespace: 'other', tableName: 'log_note', properties: [] })
    class OtherNote extends EntityBase {}
    const log = new MigrationSchemaLog([LogNote, OtherNote]);
    const index = { name: 'idx_log_note_slug', columns: ['slug'], unique: true, normalized: false };
    await log.indexesBuilt([{ target: getEntityMetadata(LogNote), index }], executorRunning('0002-owner'));
    const failing = (reason: string) => log.runMigrations(() => Promise.reject(new Error(reason)));
    await expect(failing('violates unique constraint "idx_log_note_slug"')).rejects.not.toThrow(/0002-owner/);
    await expect(failing('UNIQUE constraint failed: log$log_note.slug')).rejects.toThrow(/0002-owner/);

    // SQLite 的索引名里带着命名空间，分得清
    const qualified = { ...index, name: 'idx_log$log_note_slug' };
    await log.indexesBuilt([{ target: getEntityMetadata(LogNote), index: qualified }], executorRunning('0003-owner'));
    await expect(failing('index idx_log$log_note_slug already exists')).rejects.toThrow(/0003-owner/);
  });

  it('迁移跑完了什么都不做', async () => {
    const log = newLog();
    await expect(log.runMigrations(async () => undefined)).resolves.toBeUndefined();
  });

  it('外键列里有值、对端没有那一行：报错点名哪张表、哪一列、有几行', () => {
    expect(() => newLog().assertReferencesExist([])).not.toThrow();
    expect(() => newLog().assertReferencesExist([{ metadata, column: 'folderId', rows: 2 }])).toThrow(
      '- log/LogNote.folderId：有 2 行引用了 log/LogFolder 里没有的行'
    );
  });
});
