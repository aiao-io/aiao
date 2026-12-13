import { Entity, EntityBase, PropertyType, RxDB, RxDBBranch, SyncType } from '@aiao/rxdb';
import { rxDBPluginHistory } from '@aiao/rxdb-plugin-history';
import { Todo } from '@aiao/rxdb-test/entities';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RxDBAdapterPGlite } from '../../RxDBAdapterPGlite.js';
import { generateDbName } from '../test-utils.js';

/**
 * @fileoverview US-222：订阅分支表的活查询跟得上建分支、删分支。
 *
 * @remarks
 * 分支表不写变更日志，本地事件靠 `NOTIFY` 给的行号回查行再派发；删除时行已经没了，回查为空。
 * 判定基准是库里的行：每一步之后活查询发出的行要与之一致。SQLite 系的同一条用例在共享分支套件里。
 */
/** 关掉变更日志的业务实体：删行之后活查询要立刻反映，与分支表走同一条事件路径 */
@Entity({
  name: 'UnloggedNote',
  tableName: 'unlogged_note',
  log: false,
  properties: [{ name: 'title', type: PropertyType.string, nullable: true }]
})
class UnloggedNote extends EntityBase {
  title?: string | null;
}

describe('分支表的活查询跟得上建分支、删分支（US-222）', () => {
  let rxdb: RxDB;

  beforeEach(async () => {
    rxdb = new RxDB({
      dbName: generateDbName(),
      entities: [Todo, UnloggedNote],
      sync: { local: { adapter: 'pglite' }, type: SyncType.None }
    });
    rxdb.adapter('pglite', db => new RxDBAdapterPGlite(db, { store: 'memory' }));
    rxdb.use(rxDBPluginHistory);
    await rxdb.connect('pglite');
  });

  afterEach(async () => {
    if (rxdb) await rxdb.disconnectAll();
  });

  it('建分支、删分支、合并时删源分支之后，订阅分支表的活查询发出的行与库里一致', async () => {
    const all = { where: { combinator: 'and' as const, rules: [] } };
    let latest: string[] = [];
    const subscription = rxdb.entityManager
      .getRepository(RxDBBranch)
      .findAll(all)
      .subscribe(rows => (latest = rows.map(row => row.id).sort()));
    try {
      await expect.poll(() => latest).toEqual(['main']);
      await rxdb.versionManager.createBranch('feature');
      await expect.poll(() => latest).toEqual(['feature', 'main']);
      await rxdb.versionManager.removeBranch('feature');
      await expect.poll(() => latest).toEqual(['main']);

      await rxdb.versionManager.createBranch('merged');
      await rxdb.versionManager.switchBranch('merged');
      const todo = new Todo();
      todo.title = 'from-merged';
      await todo.save();
      await rxdb.versionManager.switchBranch('main');
      await rxdb.versionManager.mergeBranch('merged', { deleteSource: true });
      await expect.poll(() => latest).toEqual(['main']);
    } finally {
      subscription.unsubscribe();
    }
  });

  it('切走之后，分支上插入又改过的行不再留在列表活查询里；切回来又出现', async () => {
    await rxdb.versionManager.createBranch('edited');
    await rxdb.versionManager.switchBranch('edited');
    const todo = new Todo();
    todo.title = 'first';
    await todo.save();
    // 改的时候 updatedAt 至少前进 1ms：身份缓存里的实例因此比插入时的那一版新
    await new Promise(resolve => setTimeout(resolve, 5));
    todo.title = 'second';
    await todo.save();
    let latest: string[] = [];
    const subscription = rxdb.entityManager
      .getRepository(Todo)
      .findByCursor({ where: { combinator: 'and', rules: [] }, orderBy: [{ field: 'id', sort: 'asc' }], limit: 20 })
      .subscribe(rows => (latest = rows.map(row => String(row.title))));
    try {
      await expect.poll(() => latest).toEqual(['second']);
      await rxdb.versionManager.switchBranch('main');
      await expect.poll(() => latest).toEqual([]);
      await rxdb.versionManager.switchBranch('edited');
      await expect.poll(() => latest).toEqual(['second']);
    } finally {
      subscription.unsubscribe();
    }
  });

  it.each(['entity', 'adapter'] as const)('%s 删除不记日志的实体后，活查询立即移除它', async mode => {
    const note = new UnloggedNote();
    note.title = 'unlogged';
    await note.save();
    let latest: string[] = [];
    const subscription = rxdb.entityManager
      .getRepository(UnloggedNote)
      .findAll({ where: { combinator: 'and', rules: [] } })
      .subscribe(rows => (latest = rows.map(row => String(row.title))));
    try {
      await expect.poll(() => latest).toEqual(['unlogged']);
      if (mode === 'adapter') await (await rxdb.getAdapter('pglite')).removeMany([note]);
      else await note.remove();
      await expect.poll(() => latest).toEqual([]);
    } finally {
      subscription.unsubscribe();
    }
  });
});
