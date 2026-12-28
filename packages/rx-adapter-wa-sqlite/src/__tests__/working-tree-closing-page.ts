/**
 * @fileoverview 「提交途中关掉页面」「恢复之后刷新」「保存完马上关掉页面」的共用半边：开同一个持久库，以及在**另一个浏览器页面**里跑的任务。
 *
 * @remarks
 * 用例（`working-tree-closing-page.spec.ts`、`live-query-closing-page.spec.ts`）用 `window.open` 开一个真的页面，页面加载本模块、跑 {@link runPageTask}，
 * 做到指定的一步就停住不动并回报；用例随即把那个页面关掉。页面里的代码从此一行都不再执行：事务没有回滚，连接没有断开，
 * IndexedDB 里写到哪就留在哪——与用户关掉标签页一样。抛异常模拟不出这一点：异常会一路走完回滚与清理。
 *
 * 后端是 `IDBBatchAtomicVFS`：库在 IndexedDB 里，另一个页面打开的是同一个库。
 */

import { AiaoRx, SyncType, uuid, type TransactionExecutor, type TransactionFun } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginWorkingTree, type WorkingTreeCredentials } from '@aiao/rx-plugin-working-tree';
import { ConformanceNote, WORKING_TREE_CONFORMANCE_USER_ID } from '@aiao/rx-plugin-working-tree/testing';

import { AiaoRxAdapterWaSqlite } from '../AiaoRxAdapterSqlite.js';
import { VFS_MODULES } from '../vfs-modules.js';
import { asyncWasmPath } from './wa-sqlite-wasm.js';

/**
 * 页面停在提交的哪一步：
 *
 * - `change-sets-written`：提交与它的变更单元已经写进事务，工作树还没清；
 * - `pages-stored`：SQL 的 COMMIT 正在执行，这笔事务的页全部落进了 IndexedDB，只差让它们生效的那一条元数据；
 * - `returned`：`commit()` 已经返回，页面也重读到了干净的工作树。
 */
export type CommitStop = 'change-sets-written' | 'pages-stored' | 'returned';

/** 页面停在哪一步：提交的某一步、恢复完、保存完（写入已返回，变更通知还没派出） */
export type PageStop = CommitStop | 'restored' | 'saved';

/** 交给页面做的事 */
export type PageTask =
  | { readonly kind: 'commit'; readonly dbName: string; readonly message: string; readonly stopAt: CommitStop }
  | { readonly kind: 'restore'; readonly dbName: string; readonly commitId: string }
  | { readonly kind: 'save'; readonly dbName: string; readonly title: string };

/** 页面的回报：停在了哪一步，或者没走到那一步就出了错 */
export type PageReport = { readonly reached: PageStop } | { readonly failed: string };

/** 停住不动：回报之后交出一个永远不兑现的 promise */
type Stop = (reached: PageStop) => Promise<never>;

/** 用例与页面之间的广播频道名 */
export const pageChannelName = (dbName: string): string => `closing-page:${dbName}`;

/**
 * 开一个新页面做一件事，等它停住并回报。
 *
 * @param task - 交给页面做的事
 * @param pages - 用例开着的页面；一开出来就登记，用例中途失败时也关得掉
 * @returns 这个页面与它的回报
 */
export const runInNewPage = async (task: PageTask, pages: Window[]): Promise<{ page: Window; report: PageReport }> => {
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
  script.textContent = `import { runPageTask } from ${JSON.stringify(import.meta.url)}; void runPageTask(${JSON.stringify(task)});`;
  page.document.head.append(script);
  const report = await reported;
  channel.close();
  return { page, report };
};

/** 开一条连到 `dbName` 的真实连接，形状与 `working-tree-cross-connection.spec.ts` 相同 */
export const openDatabase = async (dbName: string): Promise<AiaoRx> => {
  const database = new AiaoRx({
    dbName,
    context: { userId: WORKING_TREE_CONFORMANCE_USER_ID },
    entities: [ConformanceNote],
    sync: { local: { adapter: 'wa-sqlite' }, type: SyncType.None }
  });
  database.adapter(
    'wa-sqlite',
    async db =>
      new AiaoRxAdapterWaSqlite(db, {
        vfs: 'IDBBatchAtomicVFS',
        async: true,
        worker: false,
        wasmPath: asyncWasmPath,
        batchTimeout: 1
      })
  );
  database.use(aiaoRxPluginWorkingTree);
  database.use(aiaoRxPluginHistory);
  await database.connect('wa-sqlite');
  return database;
};

/** 工作树当前的三个捕获位 */
export const credentialsOf = async (database: AiaoRx): Promise<WorkingTreeCredentials> => {
  const status = await database.workingTree.status();
  return {
    expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
    expectedHeadRevision: status.headRevision,
    expectedWorkingTreeRevision: status.workingTreeRevision
  };
};

/** 拿现读的三个捕获位提交整棵工作树，返回新提交的 id */
export const commitAll = async (database: AiaoRx, message: string): Promise<string> => {
  const result = await database.workingTree.commit(message, {
    ...(await credentialsOf(database)),
    authorId: 'closing-page',
    operationId: uuid()
  });
  if (!result.ok) throw new Error(`提交「${message}」没落库：${JSON.stringify(result.conflict)}`);
  return result.commitId;
};

const resultOf = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** 不经 SQLite，直接从 VFS 的共用 IndexedDB 库里读 */
const readStorage = async <T>(read: (transaction: IDBTransaction) => IDBRequest<T>): Promise<T> => {
  const storage = await resultOf(indexedDB.open('IDBBatchAtomicVFS'));
  const result = await resultOf(read(storage.transaction(['metadata', 'blocks'])));
  storage.close();
  return result;
};

/**
 * 库文件里有没有一笔写了一半的事务：VFS 在写第一页之前留下 `pendingVersion`，让整笔生效时才去掉。
 *
 * @param storageName - 库在存储里的名字，即 `database.config.dbName`（核心在用户给的库名后面加了后缀）
 */
export const hasPendingTransaction = async (storageName: string): Promise<boolean> => {
  const { pathname } = new URL(`${storageName}.sqlite`, 'file://');
  const metadata = await readStorage<{ readonly pendingVersion?: number }>(transaction =>
    transaction.objectStore('metadata').get(pathname)
  );
  return metadata.pendingVersion !== undefined;
};

/** VFS 对一个打开着的文件的记录里，这里用到的几项 */
interface AtomicFile {
  readonly path: string;
  readonly metadata: { readonly version: number };
  readonly changedPages: ReadonlySet<number>;
}

/** `IDBBatchAtomicVFS` 上这里用到的两个成员 */
interface AtomicVfs {
  readonly mapIdToFile: ReadonlyMap<number, AtomicFile>;
  jFileControl(fileId: number, op: number, arg: DataView): number | Promise<number>;
}

/** SQLite 写完这笔事务的全部页之后发给 VFS 的控制码；`IDBBatchAtomicVFS` 收到它才写让整笔生效的元数据 */
const SQLITE_FCNTL_SYNC = 21;

/** 等这笔事务的页全部落进 IndexedDB：VFS 的写是排队发出去的，收到控制码时还不一定都落了 */
const pagesStored = async (file: AtomicFile): Promise<void> => {
  const range = IDBKeyRange.bound([file.path, -Infinity], [file.path, Infinity]);
  const storedPages = async (): Promise<number> => {
    const blocks = await readStorage<{ readonly version: number }[]>(transaction =>
      transaction.objectStore('blocks').getAll(range)
    );
    return blocks.filter(block => block.version === file.metadata.version).length;
  };
  while ((await storedPages()) < file.changedPages.size) await new Promise(resolve => setTimeout(resolve, 10));
};

/**
 * 让页面停在 `pages-stored`。
 *
 * @param isCommitting - 是不是已经轮到要停的那次提交；建库与读状态也写库，不能停在它们上
 * @param stop - 停住
 *
 * @remarks
 * 要在开库之前换：VFS 登记时按方法是不是 `async` 决定 SQLite 能不能等它。
 */
const stopWhenPagesStored = async (isCommitting: () => boolean, stop: Stop): Promise<void> => {
  const { IDBBatchAtomicVFS } = await VFS_MODULES.IDBBatchAtomicVFS();
  const { prototype } = IDBBatchAtomicVFS as unknown as { readonly prototype: AtomicVfs };
  const fileControl = prototype.jFileControl;
  prototype.jFileControl = async function (this: AtomicVfs, fileId, op, arg) {
    const file = this.mapIdToFile.get(fileId);
    if (file && op === SQLITE_FCNTL_SYNC && isCommitting()) {
      await pagesStored(file);
      return stop('pages-stored');
    }
    return fileControl.call(this, fileId, op, arg);
  };
};

/** 让页面停在 `change-sets-written`：提交写完历史之后做的第一件事就是经 `removeMany` 清工作树条目 */
const stopBeforeClearing = async (database: AiaoRx, stop: Stop): Promise<void> => {
  const adapter = await database.getAdapter('wa-sqlite');
  const transaction = adapter.transaction.bind(adapter);
  const stopping =
    (run: TransactionFun): TransactionFun =>
    executor => {
      executor.removeMany = () => stop('change-sets-written');
      return run(executor);
    };
  adapter.transaction = ((run: TransactionFun, log?: boolean) => transaction(stopping(run), log)) as typeof transaction;
};

const commitUntil = async (task: Extract<PageTask, { kind: 'commit' }>, stop: Stop): Promise<never> => {
  let committing = false;
  if (task.stopAt === 'pages-stored') await stopWhenPagesStored(() => committing, stop);
  const database = await openDatabase(task.dbName);
  const credentials = await credentialsOf(database);
  if (task.stopAt === 'change-sets-written') await stopBeforeClearing(database, stop);
  committing = true;
  const options = { ...credentials, authorId: 'closing-page', operationId: uuid() };
  const result = await database.workingTree.commit(task.message, options);
  const { clean } = await database.workingTree.status();
  if (!result.ok || !clean) throw new Error(`页面里的提交没有落库：${JSON.stringify(result)}`);
  return stop('returned');
};

const restoreThenStop = async (task: Extract<PageTask, { kind: 'restore' }>, stop: Stop): Promise<never> => {
  const database = await openDatabase(task.dbName);
  const result = await database.workingTree.restore({ commitId: task.commitId }, await credentialsOf(database));
  const { restoring } = await database.workingTree.status();
  if (!result.ok || !restoring) throw new Error(`页面里的恢复没有落库：${JSON.stringify(result)}`);
  return stop('restored');
};

/**
 * 存一条 note，写入返回就停住。
 *
 * @remarks
 * 提交之后，变更先攒批再派出（16ms 起、最多 100ms），通知别的标签页在派出之后。这段空当靠抢时间关页抓不准，
 * 所以写入之前把页面的计时器停掉：页面就停在「已经落库、还没通知」这一刻。
 */
const saveThenStop = async (task: Extract<PageTask, { kind: 'save' }>, stop: Stop): Promise<never> => {
  const database = await openDatabase(task.dbName);
  const note = database.entityManager.createEntityRef(ConformanceNote, { id: uuid(), title: task.title, body: null });
  const adapter = await database.getAdapter('wa-sqlite');
  Object.assign(globalThis, { setTimeout: () => 0 });
  await adapter.transaction((executor: TransactionExecutor) => executor.getRepository(ConformanceNote).create(note));
  return stop('saved');
};

/** 每种任务各由谁做 */
const runTask = (task: PageTask, stop: Stop): Promise<never> => {
  switch (task.kind) {
    case 'commit':
      return commitUntil(task, stop);
    case 'restore':
      return restoreThenStop(task, stop);
    case 'save':
      return saveThenStop(task, stop);
  }
};

/**
 * 页面的入口：开库、做事、停在指定的一步并回报。
 *
 * @param task - 要做的事
 */
export const runPageTask = async (task: PageTask): Promise<void> => {
  const channel = new BroadcastChannel(pageChannelName(task.dbName));
  const report = (message: PageReport): void => channel.postMessage(message);
  const stop: Stop = reached => {
    report({ reached });
    return new Promise<never>(() => undefined);
  };
  try {
    await runTask(task, stop);
  } catch (error) {
    report({ failed: String(error) });
  }
};
