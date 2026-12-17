import { beforeAll, describe, expect, it } from 'vitest';
import { AiaoRx } from '../../AiaoRx.js';
import { AiaoRxError } from '../../AiaoRxError.js';
import { EntityBase } from '../../entity/entity-base.js';
import { Entity } from '../../entity/entity.decorator.js';
import { PropertyType, SyncType } from '../../entity/metadata-options.interface.js';
import type { IAiaoRxAdapter } from '../../rx-adapter.js';
import { getEntityMetadata, uuid } from '../../rx-utils.js';
import { registerAiaoRxTeardown } from '../fixtures/rx-lifecycle.js';

const { trackSharedAiaoRx } = registerAiaoRxTeardown();

describe('@Entity', () => {
  @Entity({
    name: 'Todo',
    properties: [
      { name: 'title', type: PropertyType.string },
      { name: 'completed', type: PropertyType.boolean, default: false }
    ]
  })
  class Todo extends EntityBase {}

  beforeAll(async () => {
    const rx = trackSharedAiaoRx(
      new AiaoRx({
        dbName: 'Todo',
        entities: [Todo],
        sync: {
          local: {
            adapter: 'sqlite'
          },
          type: SyncType.None
        }
      })
    );
    rx.adapter(
      'sqlite',
      () =>
        ({
          init: () => {
            // 模拟。
          },
          create: () => {
            // 模拟。
          },
          destroy: () => {
            // 模拟。
          },
          internalQuery: () => {
            // 模拟。
          },
          getRepository: () => ({
            find: async () => [],
            count: async () => 0,
            create: async () => {
              // 模拟。
            },
            update: async () => {
              // 模拟。
            },
            remove: async () => {
              // 模拟。
            }
          })
        }) as unknown as IAiaoRxAdapter
    );
    rx.init();
  });

  it('通过类获取 metadata 正确', async () => {
    const meta = getEntityMetadata(Todo);
    expect(meta).toMatchInlineSnapshot(`
      {
        "checks": [],
        "computedProperties": [],
        "displayName": "Todo",
        "exclusions": [],
        "extends": [
          "EntityBase",
        ],
        "foreignKeys": [],
        "indexes": [],
        "name": "Todo",
        "namespace": "public",
        "properties": [
          {
            "columnName": "title",
            "name": "title",
            "type": "string",
          },
          {
            "columnName": "completed",
            "default": false,
            "name": "completed",
            "type": "boolean",
          },
        ],
        "relations": [],
        "repository": "Repository",
        "tableName": "Todo",
      }
    `);
  });

  it('通过实例获取 metadata 正确', async () => {
    const todo = new Todo({ id: uuid(), title: 'title' });
    const meta = getEntityMetadata(todo);
    expect(meta).toMatchInlineSnapshot(`
      {
        "checks": [],
        "computedProperties": [],
        "displayName": "Todo",
        "exclusions": [],
        "extends": [
          "EntityBase",
        ],
        "foreignKeys": [],
        "indexes": [],
        "name": "Todo",
        "namespace": "public",
        "properties": [
          {
            "columnName": "title",
            "name": "title",
            "type": "string",
          },
          {
            "columnName": "completed",
            "default": false,
            "name": "completed",
            "type": "boolean",
          },
        ],
        "relations": [],
        "repository": "Repository",
        "tableName": "Todo",
      }
    `);
  });

  it('new Todo()', async () => {
    const todo = new Todo({ id: uuid(), title: 'title' });
    expect(todo).instanceOf(Todo);
  });

  it('创建未在 rx 中的实体会报错', async () => {
    @Entity({
      name: 'Todo2',
      properties: []
    })
    class Todo2 extends EntityBase {}

    expect(() => new Todo2()).toThrow(AiaoRxError);
    expect(() => new Todo2()).toThrow('need init rx');
  });
});
