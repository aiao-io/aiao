import { AiaoRx, SyncType } from '@aiao/rx';
import { aiaoRxPluginTree } from '@aiao/rx-plugin-tree';
import { MenuSimple, Todo } from '@aiao/rx-test/entities';
import { beforeAll, describe, expect, it } from 'vitest';
import { AiaoRxAdapterSupabase } from '../index.js';
import { createAuthenticatedTestClient } from './test-utils.js';

describe('AiaoRX Supabase 适配器', () => {
  let rx: AiaoRx;
  let adapter: AiaoRxAdapterSupabase;

  beforeAll(async () => {
    rx = new AiaoRx({
      context: { userId: 'userId' },
      dbName: 'db',
      entities: [Todo, MenuSimple],
      sync: {
        remote: {
          adapter: 'supabase'
        },
        type: SyncType.None
      }
    });
    // 树实体的 `TreeRepository` 由 `@aiao/rx-plugin-tree` 注册，不装插件 `init()` 直接抛。
    rx.use(aiaoRxPluginTree);

    rx.adapter(
      'supabase',
      async db =>
        new AiaoRxAdapterSupabase(db, {
          client: createAuthenticatedTestClient()
        })
    );
    rx.init();
    adapter = (await rx.getAdapter('supabase')) as AiaoRxAdapterSupabase;
    await adapter.connect();
  });

  it("rx.connect('supabase') 连接数据库后能返回插件实例", async () => {
    expect(adapter).toBeInstanceOf(AiaoRxAdapterSupabase);
  });

  it('adapter.version() 能返回数据库版本', async () => {
    const version = await adapter.version();
    expect(version).toMatch(/^PostgreSQL \d+\./);
  });

  it('isTableExisted(Todo) 应该能正确检查表是否存在', async () => {
    const exists = await adapter.isTableExisted(Todo);
    expect(exists).toEqual(true);
  });

  it('isTableExisted(MenuSimple) 应该能正确检查表是否存在', async () => {
    const exists = await adapter.isTableExisted(MenuSimple);
    expect(exists).toEqual(false);
  });

  it('create todo', async () => {
    const todo = new Todo();
    todo.title = 'Fanny';
    const repository = adapter.getRepository(Todo);
    await repository.create(todo);
    const todos = await repository.find({
      where: {
        combinator: 'and',
        rules: [
          {
            field: 'id',
            operator: '=',
            value: todo.id
          }
        ]
      }
    });
    expect(todos[0].title).toEqual('Fanny');
    await repository.remove(todos[0]);
  });
});
