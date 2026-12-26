import {
  EntityMetadata,
  EntityPropertyMetadataOptions,
  PropertyType,
  RelationKind,
  transitionMetadata,
  WorktreeTableSet
} from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import generate_entity_insert_sql, { type InsertSqlOptions } from '../../entity/insert_sql.js';

describe('insert_sql (PGlite)', () => {
  const createMetadata = (properties: Array<[string, PropertyType]>): EntityMetadata =>
    transitionMetadata({
      name: 'TestEntity',
      namespace: 'test',
      properties: properties.map(([name, type]) => ({ name, type })) as EntityPropertyMetadataOptions[]
    });

  it('应该生成基本的 INSERT SQL', async () => {
    const metadata = createMetadata([
      ['id', PropertyType.uuid],
      ['name', PropertyType.string],
      ['age', PropertyType.integer]
    ]);

    const entity = { id: 'test-id', name: 'Test Name', age: 25 };
    const result = await generate_entity_insert_sql(metadata, WorktreeTableSet.MAIN, entity);

    expect(result.sql).toContain('INSERT INTO "test"."TestEntity"');
    expect(result.sql).toContain('RETURNING *');
    expect(result.params.length).toBeGreaterThanOrEqual(3);
  });

  it('应该使用 $1, $2 等参数化占位符', async () => {
    const metadata = createMetadata([
      ['id', PropertyType.uuid],
      ['name', PropertyType.string]
    ]);

    const entity = { id: 'test-id', name: 'Test Name' };
    const result = await generate_entity_insert_sql(metadata, WorktreeTableSet.MAIN, entity);

    expect(result.sql).toContain('$1');
    expect(result.sql).toContain('$2');
    expect(result.sql).not.toContain('?');
  });

  it('应该从 context 中设置 createdBy', async () => {
    const metadata = createMetadata([
      ['id', PropertyType.uuid],
      ['name', PropertyType.string],
      ['createdBy', PropertyType.uuid]
    ]);

    const entity = { id: 'test-id', name: 'Test Name' };
    const context = { userId: 'user-123' };
    const result = await generate_entity_insert_sql(metadata, WorktreeTableSet.MAIN, entity, context);

    expect(result.sql).toContain('"createdBy"');
    expect(result.params).toContain('user-123');
  });

  it('应该从 context 中设置 updatedBy', async () => {
    const metadata = createMetadata([
      ['id', PropertyType.uuid],
      ['name', PropertyType.string],
      ['updatedBy', PropertyType.uuid]
    ]);

    const entity = { id: 'test-id', name: 'Test Name' };
    const context = { userId: 'user-456' };
    const result = await generate_entity_insert_sql(metadata, WorktreeTableSet.MAIN, entity, context);

    expect(result.sql).toContain('"updatedBy"');
    expect(result.params).toContain('user-456');
  });

  it('当 returning = false 时不应包含 RETURNING 子句', async () => {
    const metadata = createMetadata([
      ['id', PropertyType.uuid],
      ['name', PropertyType.string]
    ]);

    const entity = { id: 'test-id', name: 'Test Name' };
    const context = { returning: false } as const;
    const result = await generate_entity_insert_sql(metadata, WorktreeTableSet.MAIN, entity, context);

    expect(result.sql).not.toContain('RETURNING');
    expect(result.sql).toMatch(/;$/);
  });

  it('默认应该包含 RETURNING 子句', async () => {
    const metadata = createMetadata([
      ['id', PropertyType.uuid],
      ['name', PropertyType.string]
    ]);

    const entity = { id: 'test-id', name: 'Test Name' };
    const result = await generate_entity_insert_sql(metadata, WorktreeTableSet.MAIN, entity);

    expect(result.sql).toContain('RETURNING *');
  });

  it('应该处理 JSON 类型值', async () => {
    const metadata = createMetadata([
      ['id', PropertyType.uuid],
      ['data', PropertyType.json]
    ]);

    const entity = { id: 'test-id', data: { key: 'value', nested: { prop: 123 } } };
    const result = await generate_entity_insert_sql(metadata, WorktreeTableSet.MAIN, entity);

    const jsonParam = result.params.find(p => typeof p === 'string' && p.includes('key'));
    expect(jsonParam).toBeDefined();
  });

  it('应该只包含 metadata 中定义的属性', async () => {
    const metadata = createMetadata([
      ['id', PropertyType.uuid],
      ['name', PropertyType.string]
    ]);

    const entity = { id: 'test-id', name: 'Test', extraField: 'should be ignored' };
    const result = await generate_entity_insert_sql(metadata, WorktreeTableSet.MAIN, entity);

    expect(result.sql).not.toContain('extraField');
  });

  it('应该保留外键字段', async () => {
    const metadata = transitionMetadata({
      name: 'Post',
      namespace: 'blog',
      properties: [
        { name: 'id', type: PropertyType.uuid },
        { name: 'title', type: PropertyType.string }
      ],
      relations: [
        {
          name: 'author',
          kind: RelationKind.MANY_TO_ONE,
          mappedEntity: 'User',
          mappedProperty: 'posts'
        }
      ]
    });

    const entity = { id: 'post-123', title: 'My Post', authorId: 'user-456' };
    const result = await generate_entity_insert_sql(metadata, WorktreeTableSet.MAIN, entity);

    expect(result.sql).toContain('"authorId"');
    expect(result.params).toContain('user-456');
  });

  it('应该正确生成占位符数量', async () => {
    const metadata = createMetadata([
      ['id', PropertyType.uuid],
      ['field1', PropertyType.string],
      ['field2', PropertyType.number],
      ['field3', PropertyType.boolean],
      ['field4', PropertyType.integer]
    ]);

    const entity = { id: 'test', field1: 'a', field2: 1.5, field3: true, field4: 10 };
    const result = await generate_entity_insert_sql(metadata, WorktreeTableSet.MAIN, entity);

    const placeholderCount = (result.sql.match(/\$\d+/g) || []).length;
    expect(placeholderCount).toBe(result.params.length);
  });

  it('应该使用参数化查询防止 SQL 注入', async () => {
    const metadata = createMetadata([
      ['id', PropertyType.uuid],
      ['name', PropertyType.string]
    ]);

    const entity = { id: 'test-id', name: "'; DROP TABLE users; --" };
    const result = await generate_entity_insert_sql(metadata, WorktreeTableSet.MAIN, entity);

    expect(result.sql).not.toContain("'; DROP TABLE");
    expect(result.params).toContain("'; DROP TABLE users; --");
  });

  it('值为 undefined 的属性整列不写，交给建表时的 DB 端默认值', async () => {
    // 实体实例上「没赋值」长什么样：`updatedAt!: Date` 这行字段声明本身就会装出一个
    // 值为 `undefined` 的自有属性（target es2025 默认开启 useDefineForClassFields），
    // 所以 `key in entity` 恒真——判定只能看值。写成 NULL 的后果是 DEFAULT now() 永远不生效，
    // 而 `rx_working_tree_state.updatedAt` 这类 NOT NULL + DEFAULT 的列会直接 23502 建库失败。
    const metadata = createMetadata([
      ['id', PropertyType.uuid],
      ['name', PropertyType.string],
      ['updatedAt', PropertyType.date]
    ]);

    const entity = { id: 'test-id', name: 'Test Name', updatedAt: undefined };
    const result = await generate_entity_insert_sql(metadata, WorktreeTableSet.MAIN, entity);

    expect(result.sql).not.toContain('"updatedAt"');
    expect(result.columns).not.toContain('updatedAt');
    expect(result.params).not.toContain(null);
  });

  it('显式写 null 仍然照写，不与 undefined 混为一谈', async () => {
    // 「没给值」和「就是要清空」是两件事，只有后者该压过 DB 端默认值。
    const metadata = createMetadata([
      ['id', PropertyType.uuid],
      ['name', PropertyType.string],
      ['updatedAt', PropertyType.date]
    ]);

    const entity = { id: 'test-id', name: 'Test Name', updatedAt: null };
    const result = await generate_entity_insert_sql(metadata, WorktreeTableSet.MAIN, entity);

    expect(result.columns).toContain('updatedAt');
    expect(result.params).toContain(null);
  });

  it('默认值是当前时刻的列没给值：写入时填上；重放旧记录时留空', async () => {
    const metadata = transitionMetadata({
      name: 'TestEntity',
      namespace: 'test',
      properties: [
        { name: 'id', type: PropertyType.uuid, primary: true },
        { name: 'seenAt', columnName: 'seen_at', type: PropertyType.date, default: 'CURRENT_TIMESTAMP' }
      ]
    });
    const columnsOf = async (options?: InsertSqlOptions) =>
      (await generate_entity_insert_sql(metadata, WorktreeTableSet.MAIN, { id: 'row-1' }, options)).columns;

    expect(await columnsOf()).toContain('seen_at');
    expect(await columnsOf({ defaultsFilled: true })).not.toContain('seen_at');
  });

  it('没有值可写的列：写成库里这一行现在的值，不算在按给的值写的列里', async () => {
    const metadata = transitionMetadata({
      name: 'TestEntity',
      namespace: 'test',
      properties: [
        { name: 'id', columnName: 'row_key', type: PropertyType.uuid, primary: true },
        { name: 'title', type: PropertyType.string },
        { name: 'level', type: PropertyType.string }
      ]
    });
    const entity = { title: '标题', id: 'row-1' };
    const { sql, params, columns } = await generate_entity_insert_sql(metadata, WorktreeTableSet.MAIN, entity, {
      returning: false,
      defaultsFilled: true,
      keptColumns: ['level']
    });

    const position = columns.indexOf('row_key') + 1;
    expect(sql).toContain(',"level") VALUES ($1,$2,(SELECT "level" FROM "test"."TestEntity" WHERE "row_key" = ');
    expect(sql).toContain(`"row_key" = $${position}));`);
    expect(params[position - 1]).toBe('row-1');
    expect(columns).not.toContain('level');
  });
});
