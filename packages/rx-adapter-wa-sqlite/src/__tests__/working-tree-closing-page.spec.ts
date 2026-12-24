/**
 * @fileoverview 提交途中真的关掉页面、恢复之后真的刷新，再重开同一个库（epic-006 发布门禁 3，US-307 US1-AC3）。
 *
 * @remarks
 * 一致性套件 §2.1、§2.4 用抛异常模拟崩溃：异常会触发回滚，证的是「事务体抛错时整笔撤掉」。关掉页面时没有人回滚，
 * 能不能回到一致只看库文件里留下了什么。所以这里开一个真的浏览器页面，在它里面提交或恢复，做到一半把它关掉，
 * 再由用例所在的页面打开同一个库。页面停在哪里、为什么停得准，见 `working-tree-closing-page.ts`。
 *
 * 关页的几条都比「重开后读到的」与「关页之前的」：HEAD、历史、草稿、业务表，外加提交与变更单元的行数——
 * 少了最后一项，一个没有分支指向的半截提交不会被发现。
 *
 * 「返回」与「落盘」之间有没有空当，不靠抢时间关页来验：那段空当只有一两毫秒，关得晚一点就看不出来。
 * 「commit() 返回时……」那条直接看返回的那一刻还有没有没完成的 IndexedDB 写事务。
 */

import type { AiaoRx, TransactionExecutor } from '@aiao/rx';
import { uuid } from '@aiao/rx';
import { ConformanceNote } from '@aiao/rx-plugin-working-tree/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  commitAll,
  credentialsOf,
  hasPendingTransaction,
  openDatabase,
  pageChannelName,
  type CommitStop,
  type PageReport,
  type PageTask
} from './working-tree-closing-page.js';

const opened: AiaoRx[] = [];
const pages: Window[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const page of pages.splice(0)) page.close();
  for (const database of opened.splice(0)) await database.disconnectAll();
});

const freshDbName = (): string => `wt-closing-page-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const open = async (dbName: string): Promise<AiaoRx> => {
  const database = await openDatabase(dbName);
  opened.push(database);
  return database;
};

/** 在一个事务里写业务表；建行走 `createEntityRef()` 的理由见 `working-tree-cross-connection.spec.ts` 的 `writeNote` */
const write = async (database: AiaoRx, run: (executor: TransactionExecutor) => Promise<unknown>): Promise<void> => {
  const adapter = await database.getAdapter('wa-sqlite');
  await adapter.transaction(run);
};

const createNote = async (database: AiaoRx, title: string): Promise<string> => {
  const id = uuid();
  const note = database.entityManager.createEntityRef(ConformanceNote, { id, title, body: null });
  await write(database, executor => executor.getRepository(ConformanceNote).create(note));
  return id;
};

/** 读出一条 note 再改它或删它 */
const withNote = (
  database: AiaoRx,
  id: string,
  run: (executor: TransactionExecutor, note: ConformanceNote) => Promise<unknown>
): Promise<void> =>
  write(database, async executor => {
    const [note] = await executor.getRepository(ConformanceNote).find({
      where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: id }] }
    });
    if (!note) throw new Error(`库里没有 note ${id}`);
    await run(executor, note);
  });

const renameNote = (database: AiaoRx, id: string, title: string): Promise<void> =>
  withNote(database, id, (executor, note) => executor.getRepository(ConformanceNote).update(note, { title }));

const removeNote = (database: AiaoRx, id: string): Promise<void> =>
  withNote(database, id, (executor, note) => executor.getRepository(ConformanceNote).remove(note));

/** 业务表里的全部标题，读原始行 */
const titlesOf = async (database: AiaoRx): Promise<unknown[]> => {
  const adapter = await database.getAdapter('wa-sqlite');
  return adapter.transaction(async (executor: TransactionExecutor) => {
    const { rows } = await executor.query(`SELECT "title" FROM ${executor.tableRef(ConformanceNote)} ORDER BY "title"`);
    return rows.map(row => row[0]);
  }, false);
};

/** 提交与变更单元两张表的行数，不管有没有分支指向它们 */
const historyRowsOf = async (database: AiaoRx): Promise<unknown[]> => {
  const adapter = await database.getAdapter('wa-sqlite');
  return adapter.transaction(async (executor: TransactionExecutor) => {
    const { rows } = await executor.query(
      'SELECT (SELECT count(*) FROM "rx$rx_commit"), (SELECT count(*) FROM "rx$rx_commit_change_set")'
    );
    return rows[0];
  }, false);
};

/** 一个库此刻的 HEAD、历史、草稿与业务表 */
const snapshotOf = async (database: AiaoRx) => ({
  status: await database.workingTree.status(),
  history: await database.workingTree.listCommits(),
  drafts: await database.workingTree.diff(),
  titles: await titlesOf(database),
  historyRows: await historyRowsOf(database)
});

/** 这个库上的 Web Lock，拿着的与排队的都算；页面死后由浏览器收走 */
const locksOf = async (storageName: string): Promise<string[]> => {
  const { held = [], pending = [] } = await navigator.locks.query();
  return [...held, ...pending].map(lock => lock.name ?? '').filter(name => name.includes(storageName));
};

/** 写事务拿着的那把锁 */
const writeLockOf = (storageName: string): string => `lock##IDB(IDBBatchAtomicVFS):/${storageName}.sqlite##reserved`;

const PAGE_MODULE = new URL('./working-tree-closing-page.ts', import.meta.url).href;

/** 开一个新页面做一件事，等它停住并回报；交回这个页面 */
const runInNewPage = async (task: PageTask): Promise<{ page: Window; report: PageReport }> => {
  const channel = new BroadcastChannel(pageChannelName(task.dbName));
  const reported = new Promise<PageReport>(resolve => {
    channel.onmessage = (event: MessageEvent<PageReport>) => resolve(event.data);
  });
  const page = window.open('about:blank', '_blank');
  if (!page) throw new Error('浏览器没有放行新页面');
  pages.push(page);
  // vitest 把动态 import 改写成经这个全局调用；它只存在于测试页面里，新页面要自己有一份
  Object.assign(page, { __vitest_browser_runner__: { wrapDynamicImport: (load: () => unknown) => load() } });
  const script = page.document.createElement('script');
  script.type = 'module';
  script.textContent = `import { runPageTask } from ${JSON.stringify(PAGE_MODULE)}; void runPageTask(${JSON.stringify(task)});`;
  page.document.head.append(script);
  const report = await reported;
  channel.close();
  return { page, report };
};

/** 关掉页面，等浏览器收走它在这个库上的锁：锁还在就说明它还活着 */
const closePage = async (page: Window, storageName: string): Promise<void> => {
  expect(await locksOf(storageName)).not.toEqual([]);
  page.close();
  await expect.poll(() => locksOf(storageName), { timeout: 10_000 }).toEqual([]);
  expect(page.closed).toBe(true);
};

/** 从现在起记下本页面开的 IndexedDB 写事务：一共开了几笔，还有几笔没完成 */
const watchStorageWrites = (): { readonly started: () => number; readonly unfinished: () => number } => {
  const openTransaction = IDBDatabase.prototype.transaction;
  const unfinished = new Set<IDBTransaction>();
  let started = 0;
  vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
    const transaction = openTransaction.apply(this, args);
    if (transaction.mode !== 'readwrite') return transaction;
    started += 1;
    unfinished.add(transaction);
    for (const end of ['complete', 'abort']) transaction.addEventListener(end, () => unfinished.delete(transaction));
    return transaction;
  });
  return { started: () => started, unfinished: () => unfinished.size };
};

/** 一次提交之后，改、删、建各留一条草稿，然后断开 */
const seedDrafts = async (dbName: string) => {
  const database = await openDatabase(dbName);
  await database.workingTree.enable();
  const renamed = await createNote(database, '改名之前');
  const removed = await createNote(database, '会被删掉');
  await commitAll(database, '第一次提交');
  await renameNote(database, renamed, '草稿里改了名');
  await removeNote(database, removed);
  await createNote(database, '草稿里新建');
  const before = await snapshotOf(database);
  await database.disconnectAll();
  expect(before.status).toMatchObject({ clean: false, entryCount: 3 });
  return { before, storageName: database.config.dbName };
};

describe('提交途中关掉页面，再重开同一个库（门禁 3）', () => {
  /** 停在哪一步，关页之后库文件里有没有留下写了一半的事务 */
  const INTERRUPTED: ReadonlyArray<readonly [stopAt: CommitStop, leftPending: boolean]> = [
    ['change-sets-written', false],
    ['pages-stored', true]
  ];

  for (const [stopAt, leftPending] of INTERRUPTED) {
    it(`${stopAt}：HEAD、历史、草稿与业务表都是提交之前的，能再提交`, async () => {
      const dbName = freshDbName();
      const { before, storageName } = await seedDrafts(dbName);

      const { page, report } = await runInNewPage({ kind: 'commit', dbName, message: '没提交完的', stopAt });
      expect(report).toEqual({ reached: stopAt });
      // 页面还拿着写锁：关的时候这笔事务确实在途
      expect(await locksOf(storageName)).toContain(writeLockOf(storageName));
      await closePage(page, storageName);
      expect(await hasPendingTransaction(storageName)).toBe(leftPending);

      const reopened = await open(dbName);
      expect(await snapshotOf(reopened)).toEqual(before);

      const commitId = await commitAll(reopened, '重开之后提交');
      const after = await snapshotOf(reopened);
      expect(after.status).toMatchObject({ clean: true, entryCount: 0, headRevision: before.status.headRevision + 1 });
      expect(after.history.entries.map(entry => entry.commitId)).toEqual([
        commitId,
        ...before.history.entries.map(entry => entry.commitId)
      ]);
      expect((await reopened.workingTree.commitChanges(commitId)).entries).toHaveLength(before.status.entryCount);
      expect(after.titles).toEqual(before.titles);
    });
  }

  it('returned：新提交整个在，草稿整个清了', async () => {
    const dbName = freshDbName();
    const { before, storageName } = await seedDrafts(dbName);

    const { page, report } = await runInNewPage({ kind: 'commit', dbName, message: '提交完的', stopAt: 'returned' });
    expect(report).toEqual({ reached: 'returned' });
    await closePage(page, storageName);

    const reopened = await open(dbName);
    const after = await snapshotOf(reopened);
    expect(after.status).toMatchObject({ clean: true, entryCount: 0, headRevision: before.status.headRevision + 1 });
    expect(after.drafts.entries).toEqual([]);
    const [head, ...older] = after.history.entries;
    expect(head).toMatchObject({ message: '提交完的', changeSetCount: before.status.entryCount });
    expect(older).toEqual(before.history.entries);
    expect((await reopened.workingTree.commitChanges(head.commitId)).entries).toHaveLength(before.status.entryCount);
    expect(after.titles).toEqual(before.titles);
  });

  it('commit() 返回时，它的 IndexedDB 写事务都已完成：返回之后立刻关页也不会丢', async () => {
    const database = await open(freshDbName());
    await database.workingTree.enable();
    await createNote(database, '草稿');
    const credentials = await credentialsOf(database);
    const writes = watchStorageWrites();

    const result = await database.workingTree.commit('返回即落盘', {
      ...credentials,
      authorId: 'closing-page',
      operationId: uuid()
    });
    const unfinished = writes.unfinished();

    expect(result).toMatchObject({ ok: true });
    expect(writes.started()).toBeGreaterThan(0);
    // 连接的 `synchronous` 低于 FULL 时，VFS 只等写请求发出：这里会剩一笔，此刻关页，这次提交可能就丢了
    expect(unfinished).toBe(0);
  });
});

describe('恢复之后刷新页面（门禁 3，US-307 US1-AC3）', () => {
  it('重开后仍是「恢复后未提交」：HEAD 与历史不动，业务表是目标的数据；接着能提交，再重开也一致', async () => {
    const dbName = freshDbName();
    const seeding = await openDatabase(dbName);
    await seeding.workingTree.enable();
    const renamed = await createNote(seeding, '目标里的标题');
    const target = await commitAll(seeding, '目标');
    const atTarget = await titlesOf(seeding);
    await renameNote(seeding, renamed, '目标之后改了名');
    await createNote(seeding, '目标之后新建');
    const head = await commitAll(seeding, 'HEAD');
    const before = await snapshotOf(seeding);
    await seeding.disconnectAll();

    const { page, report } = await runInNewPage({ kind: 'restore', dbName, commitId: target });
    expect(report).toEqual({ reached: 'restored' });
    await closePage(page, seeding.config.dbName);

    const refreshed = await open(dbName);
    const restored = await snapshotOf(refreshed);
    expect(restored.status).toMatchObject({
      clean: false,
      entryCount: 2,
      restoring: true,
      conflicted: false,
      headRevision: before.status.headRevision
    });
    expect(await refreshed.workingTree.restoreSession()).toMatchObject({ targetCommitId: target });
    expect(restored.drafts.baseHeadCommitId).toBe(head);
    expect(restored.drafts.entries.map(entry => entry.operation).sort()).toEqual(['delete', 'update']);
    expect(restored.titles).toEqual(atTarget);
    expect(restored.history).toEqual(before.history);

    const commitId = await commitAll(refreshed, '提交恢复结果');
    const committed = await snapshotOf(refreshed);
    expect(committed.status).toMatchObject({ clean: true, restoring: false, conflicted: false });
    expect(committed.history.entries[0]).toMatchObject({ commitId, firstParentId: head, changeSetCount: 2 });
    expect(committed.history.entries.slice(1)).toEqual(before.history.entries);
    expect(committed.titles).toEqual(atTarget);

    await refreshed.disconnectAll();
    expect(await snapshotOf(await open(dbName))).toEqual(committed);
  });
});
