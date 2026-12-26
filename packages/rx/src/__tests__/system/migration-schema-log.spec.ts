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
    log.tablesCreated([LogNote]);
    expect(() => log.assertNothingLost(new Set([LogNote]))).not.toThrow();
  });

  it('外键列里有值、对端没有那一行：报错点名哪张表、哪一列、有几行', () => {
    expect(() => newLog().assertReferencesExist([])).not.toThrow();
    expect(() => newLog().assertReferencesExist([{ metadata, column: 'folderId', rows: 2 }])).toThrow(
      '- log/LogNote.folderId：有 2 行引用了 log/LogFolder 里没有的行'
    );
  });
});
