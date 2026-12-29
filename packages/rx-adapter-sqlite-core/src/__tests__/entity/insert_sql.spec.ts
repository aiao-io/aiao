import {
  PropertyType,
  RelationKind,
  transitionMetadata,
  WorktreeTableSet,
  type EntityMetadata,
  type EntityPropertyMetadataOptions,
  type EntityRelationMetadataOptions
} from '@aiao/rx';
import { createKeyring, type KeyringRow } from '@aiao/rx-adapter-encrypted';
import { describe, expect, it } from 'vitest';
import {
  getEntityObjectFromResult,
  generate_entity_insert_sql as insert_sql,
  type EncryptionContext,
  type InsertSqlOptions
} from '../../index.js';

/** 已解锁的加密上下文：密钥环存在内存里 */
const createEncryption = async (): Promise<EncryptionContext> => {
  let row: KeyringRow | null = null;
  const keyring = createKeyring({
    namespace: 'insert-sql-test',
    storage: {
      readSingleton: async () => row,
      writeSingleton: async next => {
        row = next;
      }
    }
  });
  await keyring.unlock({ keyBytes: new Uint8Array(32).fill(7) });
  return { keyring, namespace: 'insert-sql-test' };
};

/** INSERT 语句的列清单，顺序与参数一一对应 */
const insertedColumns = (sql: string): string[] => {
  const list = /\(([^)]*)\) VALUES/.exec(sql)?.[1];
  if (list === undefined) throw new Error(`not an INSERT statement: ${sql}`);
  return list.split(',').map(column => column.replaceAll('"', ''));
};

// 模拟 Entity 类。
class TestEntity {
  id: string = 'test-id';
  name: string = 'Test Name';
  age: number = 25;
  createdAt?: Date;
  updatedAt?: Date;
  createdBy?: string;
  updatedBy?: string;
}

describe('insert_sql', () => {
  const createMetadata = (properties: EntityPropertyMetadataOptions[]): EntityMetadata =>
    transitionMetadata({
      name: 'TestEntity',
      namespace: 'test',
      properties
    });

  const createMetadataWithRelations = (
    name: Capitalize<string>,
    properties: EntityPropertyMetadataOptions[],
    relations: EntityRelationMetadataOptions[]
  ): EntityMetadata => transitionMetadata({ name, namespace: 'blog', properties, relations });

  it('应该生成基本的 INSERT SQL', async () => {
    const metadata = createMetadata([
      { name: 'id', type: PropertyType.uuid },
      { name: 'name', type: PropertyType.string },
      { name: 'age', type: PropertyType.integer }
    ]);

    const entity = new TestEntity();
    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, entity);

    expect(result.sql).toContain('INSERT INTO "test$TestEntity"');
    expect(result.sql).toContain('("id","name","age")');
    expect(result.sql).toContain('VALUES (?,?,?)');
    expect(result.sql).toContain('RETURNING rowid as __rowid, *');
    expect(result.params).toEqual(['test-id', 'Test Name', 25]);
  });

  it('useReplace 应按主键更新现有记录', async () => {
    const metadata = createMetadata([
      { name: 'id', type: PropertyType.uuid },
      { name: 'name', type: PropertyType.string }
    ]);

    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, new TestEntity(), { useReplace: true });

    expect(result.sql).toContain('INSERT INTO "test$TestEntity"');
    expect(result.sql).toContain('ON CONFLICT ("id") DO UPDATE SET "name" = excluded."name"');
    expect(result.sql).not.toContain('REPLACE');
  });

  it('useReplace 应使用自定义物理主键列', async () => {
    const metadata = createMetadata([
      { name: 'id', columnName: 'entity_id', type: PropertyType.uuid },
      { name: 'name', columnName: 'display_name', type: PropertyType.string }
    ]);

    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, new TestEntity(), { useReplace: true });

    expect(result.sql).toContain('("entity_id","display_name")');
    expect(result.sql).toContain('ON CONFLICT ("entity_id") DO UPDATE SET "display_name" = excluded."display_name"');
  });

  it('useReplace 仅包含主键时应忽略同主键冲突', async () => {
    const metadata = createMetadata([{ name: 'id', type: PropertyType.uuid }]);

    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, new TestEntity(), { useReplace: true });

    expect(result.sql).toContain('ON CONFLICT ("id") DO NOTHING');
  });

  it('自定义主键列 + 加密列：密文的 AAD 用真实主键，读侧解得开', async () => {
    // 读侧从水合后的实体取 `id` 进 AAD；写侧拿到的是按物理列名为键的数据，主键在 `pk_id` 下
    const metadata = createMetadata([
      { name: 'id', columnName: 'pk_id', type: PropertyType.uuid, primary: true },
      { name: 'secret', type: PropertyType.string, encrypted: true, nullable: true }
    ]);
    const encryption = await createEncryption();

    const { sql, params } = await insert_sql(
      metadata,
      WorktreeTableSet.MAIN,
      { id: 'row-1', secret: 'top' },
      { encryption }
    );

    await expect(getEntityObjectFromResult(metadata, insertedColumns(sql), params!, encryption)).resolves.toEqual({
      id: 'row-1',
      secret: 'top'
    });
  });

  it('应该自动添加 createdAt 时间戳', async () => {
    const metadata = createMetadata([
      { name: 'id', type: PropertyType.uuid },
      { name: 'name', type: PropertyType.string },
      { name: 'createdAt', type: PropertyType.date }
    ]);

    const entity = new TestEntity();
    const beforeCreate = new Date();
    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, entity);
    const afterCreate = new Date();

    expect(result.sql).toContain('createdAt');
    expect(result.params!).toHaveLength(3);
    const createdAtParam = result.params![2] as string;
    const createdAtDate = new Date(createdAtParam);
    expect(createdAtDate.getTime()).toBeGreaterThanOrEqual(beforeCreate.getTime());
    expect(createdAtDate.getTime()).toBeLessThanOrEqual(afterCreate.getTime());
  });

  it('应该自动添加 updatedAt 时间戳', async () => {
    const metadata = createMetadata([
      { name: 'id', type: PropertyType.uuid },
      { name: 'name', type: PropertyType.string },
      { name: 'updatedAt', type: PropertyType.date }
    ]);

    const entity = new TestEntity();
    const beforeCreate = new Date();
    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, entity);
    const afterCreate = new Date();

    expect(result.sql).toContain('updatedAt');
    expect(result.params!).toHaveLength(3);
    const updatedAtParam = result.params![2] as string;
    const updatedAtDate = new Date(updatedAtParam);
    expect(updatedAtDate.getTime()).toBeGreaterThanOrEqual(beforeCreate.getTime());
    expect(updatedAtDate.getTime()).toBeLessThanOrEqual(afterCreate.getTime());
  });

  it('应该从 context 中设置 createdBy', async () => {
    const metadata = createMetadata([
      { name: 'id', type: PropertyType.uuid },
      { name: 'name', type: PropertyType.string },
      { name: 'createdBy', type: PropertyType.uuid }
    ]);

    const entity = new TestEntity();
    const context: InsertSqlOptions = { userId: 'user-123' };
    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, entity, context);

    expect(result.sql).toContain('createdBy');
    expect(result.params).toContain('user-123');
  });

  it('应该从 context 中设置 updatedBy', async () => {
    const metadata = createMetadata([
      { name: 'id', type: PropertyType.uuid },
      { name: 'name', type: PropertyType.string },
      { name: 'updatedBy', type: PropertyType.uuid }
    ]);

    const entity = new TestEntity();
    const context: InsertSqlOptions = { userId: 'user-456' };
    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, entity, context);

    expect(result.sql).toContain('updatedBy');
    expect(result.params).toContain('user-456');
  });

  it('应该使用 context 提供的 createdAt', async () => {
    const metadata = createMetadata([
      { name: 'id', type: PropertyType.uuid },
      { name: 'name', type: PropertyType.string },
      { name: 'createdAt', type: PropertyType.date }
    ]);

    const entity = new TestEntity();
    const customDate = new Date('2025-01-01T00:00:00.000Z');
    const context: InsertSqlOptions = { createdAt: customDate };
    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, entity, context);

    expect(result.params).toContain('2025-01-01T00:00:00.000Z');
  });

  it('应该使用 context 提供的 updatedAt', async () => {
    const metadata = createMetadata([
      { name: 'id', type: PropertyType.uuid },
      { name: 'name', type: PropertyType.string },
      { name: 'updatedAt', type: PropertyType.date }
    ]);

    const entity = new TestEntity();
    const customDate = new Date('2025-06-15T12:30:00.000Z');
    const context: InsertSqlOptions = { updatedAt: customDate };
    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, entity, context);

    expect(result.params).toContain('2025-06-15T12:30:00.000Z');
  });

  // 审计字段的「只在缺省时才填」探测必须按**物理列名**读写：normalizeCreateEntity 的产物
  // 以列名为键，按 JS 属性名探测永远探到 undefined，于是 context 传进来的时间戳被本机时钟
  // 静默盖掉（备份恢复 / 历史导入 / sync-pull 保源时间戳全中招），而默认列名下一切正常。
  it('列名被重命名时仍使用 context 提供的 createdAt / updatedAt', async () => {
    const metadata = createMetadata([
      { name: 'id', type: PropertyType.uuid },
      { name: 'createdAt', columnName: 'created_at', type: PropertyType.date },
      { name: 'updatedAt', columnName: 'updated_at', type: PropertyType.date }
    ]);

    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, new TestEntity(), {
      createdAt: new Date('2025-01-01T00:00:00.000Z'),
      updatedAt: new Date('2025-06-15T12:30:00.000Z')
    });

    expect(result.sql).toContain('("id","created_at","updated_at")');
    expect(result.params).toEqual(['test-id', '2025-01-01T00:00:00.000Z', '2025-06-15T12:30:00.000Z']);
  });

  it('列名被重命名时 createdBy / updatedBy 只落到物理列上', async () => {
    const metadata = createMetadata([
      { name: 'id', type: PropertyType.uuid },
      { name: 'createdBy', columnName: 'created_by', type: PropertyType.string },
      { name: 'updatedBy', columnName: 'updated_by', type: PropertyType.string }
    ]);

    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, new TestEntity(), { userId: 'user-123' });

    expect(result.sql).toContain('("id","created_by","updated_by")');
    expect(result.params).toEqual(['test-id', 'user-123', 'user-123']);
  });

  it('当 returning = false 时不应包含 RETURNING 子句', async () => {
    const metadata = createMetadata([
      { name: 'id', type: PropertyType.uuid },
      { name: 'name', type: PropertyType.string }
    ]);

    const entity = new TestEntity();
    const context: InsertSqlOptions = { returning: false };
    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, entity, context);

    expect(result.sql).not.toContain('RETURNING');
    expect(result.sql).toMatch(/;$/);
  });

  it('默认应该包含 RETURNING 子句', async () => {
    const metadata = createMetadata([
      { name: 'id', type: PropertyType.uuid },
      { name: 'name', type: PropertyType.string }
    ]);

    const entity = new TestEntity();
    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, entity);

    expect(result.sql).toContain('RETURNING rowid as __rowid, *');
  });

  it('应该处理布尔类型值', async () => {
    const metadata = createMetadata([
      { name: 'id', type: PropertyType.uuid },
      { name: 'active', type: PropertyType.boolean }
    ]);

    const entity = Object.assign(new TestEntity(), { active: true });
    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, entity);

    expect(result.params).toContain(1); // true 转换为 1
  });

  it('应该处理 JSON 类型值', async () => {
    const metadata = createMetadata([
      { name: 'id', type: PropertyType.uuid },
      { name: 'data', type: PropertyType.json }
    ]);

    const entity = Object.assign(new TestEntity(), { data: { key: 'value', nested: { prop: 123 } } });
    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, entity);

    expect(result.params).toContain(JSON.stringify({ key: 'value', nested: { prop: 123 } }));
  });

  it('应该处理数组类型值', async () => {
    const metadata = createMetadata([
      { name: 'id', type: PropertyType.uuid },
      { name: 'tags', type: PropertyType.stringArray }
    ]);

    const entity = Object.assign(new TestEntity(), { tags: ['tag1', 'tag2', 'tag3'] });
    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, entity);

    expect(result.params).toContain(JSON.stringify(['tag1', 'tag2', 'tag3']));
  });

  it('应该只包含 metadata 中定义的属性', async () => {
    const metadata = createMetadata([
      { name: 'id', type: PropertyType.uuid },
      { name: 'name', type: PropertyType.string }
    ]);

    const entity = Object.assign(new TestEntity(), { name: 'Test', extraField: 'should be ignored' });
    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, entity);

    expect(result.sql).not.toContain('extraField');
    expect(result.params).toHaveLength(2);
  });

  it('应该保留外键字段', async () => {
    const metadata = createMetadataWithRelations(
      'Post',
      [
        { name: 'id', type: PropertyType.uuid },
        { name: 'title', type: PropertyType.string }
      ],
      [
        {
          name: 'author',
          kind: RelationKind.MANY_TO_ONE,
          mappedEntity: 'User',
          mappedProperty: 'posts',
          columnName: 'authorId'
        }
      ]
    );

    const entity = Object.assign(new TestEntity(), { id: 'post-123', title: 'My Post', authorId: 'user-456' });
    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, entity);

    expect(result.sql).toContain('authorId');
    expect(result.params).toContain('user-456');
  });

  it('应该处理多个外键', async () => {
    const metadata = createMetadataWithRelations(
      'Comment',
      [
        { name: 'id', type: PropertyType.uuid },
        { name: 'content', type: PropertyType.string }
      ],
      [
        {
          name: 'post',
          kind: RelationKind.MANY_TO_ONE,
          mappedEntity: 'Post',
          mappedProperty: 'comments',
          columnName: 'postId'
        },
        {
          name: 'author',
          kind: RelationKind.MANY_TO_ONE,
          mappedEntity: 'User',
          mappedProperty: 'comments',
          columnName: 'authorId'
        }
      ]
    );

    const entity = Object.assign(new TestEntity(), {
      id: 'comment-123',
      content: 'Nice post!',
      postId: 'post-456',
      authorId: 'user-789'
    });
    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, entity);

    expect(result.sql).toContain('postId');
    expect(result.sql).toContain('authorId');
    expect(result.params).toContain('post-456');
    expect(result.params).toContain('user-789');
  });

  it('应该正确生成占位符数量', async () => {
    const metadata = createMetadata([
      { name: 'id', type: PropertyType.uuid },
      { name: 'field1', type: PropertyType.string },
      { name: 'field2', type: PropertyType.number },
      { name: 'field3', type: PropertyType.boolean },
      { name: 'field4', type: PropertyType.integer }
    ]);

    const entity = Object.assign(new TestEntity(), {
      id: 'test',
      field1: 'a',
      field2: 1.5,
      field3: true,
      field4: 10
    });
    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, entity);

    const placeholderCount = (result.sql.match(/\?/g) || []).length;
    expect(placeholderCount).toBe(result.params!.length);
  });

  it('应该同时设置所有上下文字段', async () => {
    const metadata = createMetadata([
      { name: 'id', type: PropertyType.uuid },
      { name: 'name', type: PropertyType.string },
      { name: 'createdAt', type: PropertyType.date },
      { name: 'updatedAt', type: PropertyType.date },
      { name: 'createdBy', type: PropertyType.uuid },
      { name: 'updatedBy', type: PropertyType.uuid }
    ]);

    const entity = new TestEntity();
    const context: InsertSqlOptions = {
      userId: 'user-999',
      createdAt: new Date('2025-01-01'),
      updatedAt: new Date('2025-01-02')
    };
    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, entity, context);

    expect(result.sql).toContain('createdAt');
    expect(result.sql).toContain('updatedAt');
    expect(result.sql).toContain('createdBy');
    expect(result.sql).toContain('updatedBy');
    expect(result.params).toContain('user-999');
    expect(result.params!.filter(p => p === 'user-999')).toHaveLength(2);
  });

  it('值为 undefined 的属性不写成 null：常量默认值交给库，当前时刻取本次写入的时刻', async () => {
    // 实体实例上「没赋值」长什么样：`capturedAt?: Date` 这行字段声明本身就会装出一个
    // 值为 `undefined` 的自有属性（target es2025 默认开启 useDefineForClassFields），
    // 所以 `key in entity` 恒真——判定只能看值。写成 NULL 的话，NOT NULL + DEFAULT 的列直接插不进去。
    // 当前时刻不交给库：后来加的列上没有这个默认值，SQLite 加列时不收它（US-045）。
    // 这里特意不用 createdAt / updatedAt：那两列被 insert_sql 按列名单独兜了本机时间，
    // 遮住的正是本条规则。
    const metadata = createMetadata([
      { name: 'id', type: PropertyType.uuid },
      { name: 'name', type: PropertyType.string },
      { name: 'state', type: PropertyType.string, default: 'draft' },
      { name: 'capturedAt', type: PropertyType.date, default: 'CURRENT_TIMESTAMP' }
    ]);

    const entity = { id: 'test-id', name: 'Test Name', state: undefined, capturedAt: undefined };
    const before = new Date().toISOString();
    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, entity);

    expect(result.sql).toContain('("id","name","capturedAt")');
    expect(result.params).toEqual(['test-id', 'Test Name', expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/)]);
    expect(String(result.params?.[2]) >= before).toBe(true);
  });

  it('显式写 null 仍然照写，不与 undefined 混为一谈', async () => {
    // 「没给值」和「就是要清空」是两件事，只有后者该压过 DB 端默认值。
    const metadata = createMetadata([
      { name: 'id', type: PropertyType.uuid },
      { name: 'name', type: PropertyType.string },
      { name: 'capturedAt', type: PropertyType.date, default: 'CURRENT_TIMESTAMP' }
    ]);

    const entity = { id: 'test-id', name: 'Test Name', capturedAt: null };
    const result = await insert_sql(metadata, WorktreeTableSet.MAIN, entity);

    expect(result.sql).toContain('capturedAt');
    expect(result.params).toContain(null);
  });

  it('没有值可写的列：写成库里这一行现在的值；已经补上了值的不用', async () => {
    const metadata = createMetadata([
      { name: 'id', columnName: 'row_key', type: PropertyType.uuid, primary: true },
      { name: 'level', type: PropertyType.string },
      { name: 'createdAt', type: PropertyType.date }
    ]);
    const tableName = '"test$TestEntity"';
    const { sql, params } = await insert_sql(metadata, WorktreeTableSet.MAIN, { id: 'row-1' } as never, {
      returning: false,
      useReplace: true,
      filledColumns: new Set(['level', 'createdAt']),
      keptColumns: ['level', 'createdAt']
    });

    expect(insertedColumns(sql)).toEqual(['row_key', 'createdAt', 'level']);
    expect(sql).toContain(`VALUES (?,?,(SELECT "level" FROM ${tableName} WHERE "row_key" = ?))`);
    expect(sql).not.toContain('"level" = excluded');
    expect(params).toEqual(['row-1', expect.any(String), 'row-1']);
  });
});
