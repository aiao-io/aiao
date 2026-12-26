import { AiaoRx, AiaoRxChange, getEntityMetadata, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { Todo } from '@aiao/rx-test/entities';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import { generateDbName } from '../test-utils.js';

/** 与 SQLite 侧 `shared-version-branch.suite.ts` 的同名一组对照。 */
describe('切分支只写净变化', () => {
  let rx: AiaoRx;
  let adapter: AiaoRxAdapterPGlite;

  beforeEach(async () => {
    rx = new AiaoRx({
      dbName: generateDbName(),
      entities: [Todo],
      sync: { local: { adapter: 'pglite' }, type: SyncType.None }
    });
    rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
    adapter = await rx.getAdapter('pglite');
    rx.use(aiaoRxPluginHistory);
    await rx.connect('pglite');
  });

  afterEach(async () => {
    if (rx) await rx.disconnectAll();
  });

  const titleOf = async (id: string) =>
    (
      await adapter.getRepository(Todo).find({
        where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: id }] }
      })
    )[0]?.title;

  /** 照拉取的写法改一行：只写表，不进变更日志 */
  const pulled = (id: string, title: string) => {
    const { namespace, name } = getEntityMetadata(Todo);
    const updates = new Map([[`${namespace}:${name}:${id}`, { patch: { title }, inversePatch: {} }]]);
    return adapter.mergeChanges({ inserts: new Map(), updates, deletes: new Map() }, undefined, true);
  };

  /** 在 main 上存一行 a，再分出 feature */
  const forked = async () => {
    const todo = new Todo();
    todo.title = 'a';
    await todo.save();
    await rx.versionManager.createBranch('feature');
    return todo;
  };

  const roundTrip = async () => {
    await rx.versionManager.switchBranch('feature');
    await rx.versionManager.switchBranch('main');
  };

  it('改了又改回去的字段：切走再切回来，拉来的值还在', async () => {
    const todo = await forked();
    todo.title = 'b';
    await todo.save();
    todo.title = 'a';
    await todo.save();
    await pulled(todo.id, 'remote');

    await roundTrip();
    expect(await titleOf(todo.id)).toBe('remote');
  });

  it('删掉又恢复的行：切走再切回来，拉来的值还在', async () => {
    const todo = await forked();
    const { id } = todo;
    await todo.remove();
    const [removal] = await adapter.getRepository(AiaoRxChange).find({
      where: { combinator: 'and', rules: [{ field: 'type', operator: '=', value: 'DELETE' }] }
    });
    await rx.versionManager.restoreEntity(todo, { changeId: String(removal.id) });
    await pulled(id, 'remote');

    await roundTrip();
    expect(await titleOf(id)).toBe('remote');
  });

  it('删掉之后用同一个 id 另建的行：两边各看到自己的那一行，创建时间也是', async () => {
    const createdAtOf = async (id: string) =>
      (
        await adapter.getRepository(Todo).find({
          where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: id }] }
        })
      )[0]?.createdAt.getTime();
    const todo = await forked();
    const { id } = todo;
    const first = await createdAtOf(id);
    await todo.remove();
    await new Promise(resolve => setTimeout(resolve, 5));
    const rebuilt = new Todo();
    rebuilt.id = id;
    rebuilt.title = 'rebuilt';
    await rebuilt.save();
    const second = await createdAtOf(id);
    expect(second).not.toBe(first);

    await rx.versionManager.switchBranch('feature');
    expect([await titleOf(id), await createdAtOf(id)]).toEqual(['a', first]);
    await rx.versionManager.switchBranch('main');
    expect([await titleOf(id), await createdAtOf(id)]).toEqual(['rebuilt', second]);
  });
});
