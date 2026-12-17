import {
  AiaoRx,
  AiaoRxEntityLocalUpdatedEventData,
  ENTITY_LOCAL_UPDATE_EVENT,
  EntityLocalUpdatedEvent,
  SyncType
} from '@aiao/rx';
import { Todo } from '@aiao/rx-test/entities';
import { ENTITIES } from '@aiao/rx-test/shop';
import { cloneEntityClasses as coreCloneEntityClasses } from '@aiao/rx/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { cleanup_db, cloneEntityClasses, generateDbName } from '../testing.js';

describe('testing cleanup_db integration & cloneEntityClasses metadata', () => {
  let rx: AiaoRx | undefined;

  afterEach(async () => {
    if (rx) {
      await rx.disconnectAll();
      rx = undefined;
    }
  });

  const connect = async () => {
    rx = new AiaoRx({
      dbName: generateDbName(),
      context: { userId: 'test-user' },
      entities: [...ENTITIES, Todo],
      sync: { local: { adapter: 'pglite' }, type: SyncType.None }
    });
    let adapter!: AiaoRxAdapterPGlite;
    rx.adapter('pglite', async db => {
      adapter = new AiaoRxAdapterPGlite(db, { store: 'memory' });
      return adapter;
    });
    await rx.connect('pglite');
    return adapter;
  };

  it('cleanup_db runs remove/truncate/main-branch reinstall paths', async () => {
    const adapter = await connect();
    const repo = adapter.getRepository(Todo);
    const todo = new Todo();
    todo.title = 'cleanup-me';
    await repo.create(todo);

    // 写入额外的 change 行，使 truncate 路径中的 public/rx 表非空。
    await expect(cleanup_db(adapter)).resolves.toBeUndefined();

    expect((await adapter.internalQuery(`SELECT id FROM "public"."todos"`)).rows).toEqual([]);
    expect((await adapter.internalQuery(`SELECT id FROM "rx"."rx_change"`)).rows).toEqual([]);

    const branch = await adapter.internalQuery(`SELECT id, activated FROM "rx"."rx_branch" WHERE id = 'main'`);
    expect(branch.rows.length).toBeGreaterThanOrEqual(1);
    expect((branch.rows[0] as { activated: boolean }).activated).toBe(true);

    const nextTodo = new Todo();
    nextTodo.title = 'writable-after-cleanup';
    await expect(repo.create(nextTodo)).resolves.toBeDefined();

    // 第二次调用验证重建的触发器语句。
    await expect(cleanup_db(adapter)).resolves.toBeUndefined();
  });

  // cleanup_db 曾经复用 `generateSwitchBranchSql`，把里面那条「激活目标分支」的
  // `UPDATE ... RETURNING *` 一并执行。TRUNCATE + 重新 INSERT main(activated=TRUE) 之后
  // 这条语句在取值上是空操作，却照样触发行级 NOTIFY：通知经 16ms 去抖后异步派发，
  // 落进**下一个**用例的监听窗口，变成一条 `inversePatch:{}` 的裸 AiaoRxBranch UPDATE 事件。
  // switch_branch.spec.ts 里 `branchEvents.find(e => e.id === 'main')` 于是拿到它而不是
  // switch 自己发的那条，断言 `patch.activated` 随机翻车（CI 上偶发 expected true to be false）。
  it('cleanup_db 不得残留 AiaoRxBranch 的 UPDATE 事件到下一个用例', async () => {
    const adapter = await connect();
    const repo = adapter.getRepository(Todo);
    const todo = new Todo();
    todo.title = 'noise-source';
    await repo.create(todo);

    const leaked: AiaoRxEntityLocalUpdatedEventData[] = [];
    const listener = (event: EntityLocalUpdatedEvent) => {
      for (const entity of event.entities) {
        if (entity.entity === 'AiaoRxBranch') leaked.push(entity);
      }
    };
    rx!.addEventListener(ENTITY_LOCAL_UPDATE_EVENT, listener);
    try {
      await cleanup_db(adapter);
      // 通知批处理是 16ms 尾部去抖，必须等过窗口才能确认「确实没有」而不是「还没到」。
      await new Promise(resolve => setTimeout(resolve, 300));
    } finally {
      rx!.removeEventListener(ENTITY_LOCAL_UPDATE_EVENT, listener);
    }

    expect(leaked).toEqual([]);
  });

  it('cloneEntityClasses 是核心 @aiao/rx/testing 那一份，不是本包的副本', () => {
    // 元数据槽位怎么找、原型链怎么上溯，判据全部归核心的
    // `packages/rx/src/__tests__/testing/clone-entity-classes.spec.ts`。
    // 这里原本用 `Symbol('ɵMetadata')` 造夹具自测一遍——而核心真正的槽位是
    // `Symbol.for('@aiao/rx/ɵMetadata')`，那个夹具喂的是生产里不存在的输入。
    expect(cloneEntityClasses).toBe(coreCloneEntityClasses);
  });
});
