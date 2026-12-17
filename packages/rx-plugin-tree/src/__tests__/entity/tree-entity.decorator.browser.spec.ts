import { AiaoRx, getEntityMetadata, PropertyType, SyncType, uuid, type IAiaoRxAdapter } from '@aiao/rx';
import { beforeAll, describe, expect, it } from 'vitest';
import { TreeAdjacencyListEntityBase } from '../../entity/tree-entity-base.js';
import { TreeEntity } from '../../entity/tree-entity.decorator.js';
import { aiaoRxPluginTree } from '../../plugin.js';

describe('@TreeEntity', () => {
  @TreeEntity({
    name: 'Menu',
    properties: [
      {
        name: 'title',
        type: PropertyType.string
      }
    ]
  })
  class Menu extends TreeAdjacencyListEntityBase {}

  beforeAll(async () => {
    const rx = new AiaoRx({
      dbName: 'Menu',
      entities: [Menu],
      sync: {
        local: {
          adapter: 'sqlite'
        },
        type: SyncType.None
      }
    });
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
    // `TreeRepository` 自 US-025 阶段 E 起由本插件在 `install()` 里注册，核心不再自带；
    // 不装这一句，`init()` 会在解析 `@TreeEntity` 的 `repository` 时直接抛「仓储未注册」。
    rx.use(aiaoRxPluginTree);
    rx.init();
  });

  it('通过类获取 metadata 正确', async () => {
    const meta = getEntityMetadata(Menu);
    expect(meta).toMatchInlineSnapshot(`
      {
        "checks": [],
        "computedProperties": [],
        "displayName": "Menu",
        "exclusions": [],
        "extends": [
          "TreeAdjacencyListEntityBase",
          "EntityBase",
        ],
        "features": {
          "tree": {
            "hasChildren": false,
            "type": "adjacency-list",
          },
        },
        "foreignKeys": [],
        "indexes": [],
        "name": "Menu",
        "namespace": "public",
        "properties": [
          {
            "columnName": "title",
            "name": "title",
            "type": "string",
          },
        ],
        "relations": [],
        "repository": "TreeRepository",
        "tableName": "Menu",
      }
    `);
  });

  it('通过实例获取 metadata 正确', async () => {
    const menu = new Menu({ id: uuid(), title: 'title' });
    const meta = getEntityMetadata(menu);
    expect(meta).toMatchInlineSnapshot(`
      {
        "checks": [],
        "computedProperties": [],
        "displayName": "Menu",
        "exclusions": [],
        "extends": [
          "TreeAdjacencyListEntityBase",
          "EntityBase",
        ],
        "features": {
          "tree": {
            "hasChildren": false,
            "type": "adjacency-list",
          },
        },
        "foreignKeys": [],
        "indexes": [],
        "name": "Menu",
        "namespace": "public",
        "properties": [
          {
            "columnName": "title",
            "name": "title",
            "type": "string",
          },
        ],
        "relations": [],
        "repository": "TreeRepository",
        "tableName": "Menu",
      }
    `);
  });

  it('new Todo()', async () => {
    const menu = new Menu({ id: uuid(), title: 'title' });
    expect(menu).instanceOf(Menu);
  });
});
