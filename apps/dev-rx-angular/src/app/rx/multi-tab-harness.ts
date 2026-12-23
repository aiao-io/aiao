import { AiaoRx, AiaoRxChange, SyncType, type EntityType } from '@aiao/rx';
import { AiaoRxAdapterSqlite } from '@aiao/rx-adapter-sqlite-wasm';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import { Todo } from '@aiao/rx-test/entities';
import { cloneEntityClasses } from '@aiao/rx/testing';
import { firstValueFrom } from 'rxjs';
import { mainThreadIdbOptions } from './demo-rx-config';

// 多标签页共用主检出位的浏览器级用例（US-325）：两个标签页各开一个 AiaoRx，以 sqlite-wasm 主线程 + IndexedDB 连同一个库，
// 一方连续切分支，另一方持续保存。页内 API 挂在 `window.__multiTab`，由 apps/dev-rx-angular-e2e/src/multi-tab-main-checkout.spec.ts 驱动；
// e2e 项目不引用应用源码，Node 端按同一形状另写一份类型。协调做法（Web Locks 互斥加广播后重读）写在工作树插件文档的多标签页一节。

/** 一次保存的记录。 */
export interface MultiTabSaveRecord {
  /** 保存的 Todo 标题，全局唯一 */
  readonly title: string;
  /** 保存方认为自己在哪条分支上：协调时是锁内读到的，不协调时是保存前读到的 */
  readonly believed: string;
  /** 保存抛出的错误；没有抛时为 `null` */
  readonly error: string | null;
}

/** 一方连续切分支的结果。 */
export interface MultiTabSwitchReport {
  readonly switched: number;
  readonly errors: readonly string[];
  readonly finalBranch: string;
}

/** 页内测试 API。 */
export interface MultiTabHarness {
  /** 连上库之后兑现 */
  readonly ready: Promise<void>;
  /** 启用工作树（空库）并从当前分支建好这几条分支 */
  setup(branches: readonly string[]): Promise<void>;
  /** 在这几条分支之间轮流切 `rounds` 次；协调时每次切换握住互斥锁、切完广播 */
  switchRounds(branches: readonly string[], rounds: number, coordinated: boolean): Promise<MultiTabSwitchReport>;
  /** 持续保存，直到另一方广播结束；协调时每次保存握住互斥锁 */
  saveUntilStopped(coordinated: boolean): Promise<readonly MultiTabSaveRecord[]>;
  /** 每个标题落在哪几条分支上：按变更日志里新建它的那一行 */
  locate(titles: readonly string[]): Promise<Record<string, readonly string[]>>;
  /** 协调时广播收到的激活分支；不协调时为 `null` */
  believedBranch(): string | null;
  /** 此刻读到的激活分支 */
  currentBranch(): Promise<string>;
}

declare global {
  interface Window {
    __multiTab?: MultiTabHarness;
  }
}

const errorText = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

/**
 * 装上页内测试 API。
 *
 * @param baseHref - 应用的 `APP_BASE_HREF`
 * @param dbName - 两个标签页共用的库名
 * @returns 测试 API（同时挂在 `window.__multiTab`）
 */
export function installMultiTabHarness(baseHref: string, dbName: string): MultiTabHarness {
  const [TodoEntity] = cloneEntityClasses([Todo]) as [EntityType];
  const rx = new AiaoRx({
    dbName,
    context: { userId: 'multi-tab' },
    entities: [TodoEntity],
    sync: { local: { adapter: 'sqlite-wasm' }, type: SyncType.None }
  });
  rx.use(aiaoRxPluginHistory)
    .use(aiaoRxPluginWorkingTree)
    .adapter('sqlite-wasm', async db => new AiaoRxAdapterSqlite(db, mainThreadIdbOptions(baseHref)));
  rx.init();
  const lockName = `multi-tab-switch:${dbName}`;
  const channel = new BroadcastChannel(`multi-tab:${dbName}`);
  let believed: string | null = null;
  let stopped = false;
  const currentBranch = async (): Promise<string> => {
    const branch = await rx.versionManager.getCurrentBranch();
    if (!branch) throw new Error('没有激活分支');
    return branch.id;
  };
  channel.addEventListener('message', (event: MessageEvent<{ type: string }>) => {
    if (event.data.type === 'stop') stopped = true;
    // 广播后重读：不信消息里带的分支，读库
    if (event.data.type === 'switched') void currentBranch().then(branch => (believed = branch));
  });

  const ready = rx.connect('sqlite-wasm').then(() => undefined);
  let sequence = 0;
  const saveOne = async (coordinated: boolean): Promise<MultiTabSaveRecord> => {
    const title = `save-${dbName}-${(sequence += 1)}`;
    const write = async (): Promise<MultiTabSaveRecord> => {
      const branch = await currentBranch();
      try {
        const todo = rx.entityManager.instantiate(TodoEntity, { title });
        await rx.entityManager.getRepository(TodoEntity).create(todo);
        return { title, believed: branch, error: null };
      } catch (error) {
        return { title, believed: branch, error: errorText(error) };
      }
    };
    return coordinated ? navigator.locks.request(lockName, write) : write();
  };

  const harness: MultiTabHarness = {
    ready,
    setup: async branches => {
      await ready;
      await rx.workingTree.enableIfEmpty();
      for (const branch of branches) await rx.versionManager.createBranch(branch);
    },
    switchRounds: async (branches, rounds, coordinated) => {
      await ready;
      const errors: string[] = [];
      let switched = 0;
      for (let round = 0; round < rounds; round += 1) {
        const target = branches[round % branches.length];
        const switchOnce = async () => {
          await rx.versionManager.switchBranch(target);
          switched += 1;
          // 只有协调时广播：不协调就是平台的现状，另一个标签页不知道分支换了
          if (coordinated) channel.postMessage({ type: 'switched' });
        };
        await (coordinated ? navigator.locks.request(lockName, switchOnce) : switchOnce()).catch((error: unknown) =>
          errors.push(errorText(error))
        );
      }
      channel.postMessage({ type: 'stop' });
      return { switched, errors, finalBranch: await currentBranch() };
    },
    saveUntilStopped: async coordinated => {
      await ready;
      stopped = false;
      believed = coordinated ? await currentBranch() : null;
      const records: MultiTabSaveRecord[] = [];
      while (!stopped) records.push(await saveOne(coordinated));
      return records;
    },
    locate: async titles => {
      await ready;
      const adapter = await firstValueFrom(rx.localAdapter$);
      const changes = await adapter.transaction(executor =>
        executor.getRepository(AiaoRxChange).find({
          where: {
            combinator: 'and',
            rules: [
              { field: 'entity', operator: '=', value: 'Todo' },
              { field: 'type', operator: '=', value: 'INSERT' }
            ]
          },
          limit: Number.MAX_SAFE_INTEGER
        })
      );
      const wanted = new Set(titles);
      const located: Record<string, string[]> = Object.fromEntries(titles.map(title => [title, []]));
      for (const change of changes) {
        const title = (change.patch as { title?: string } | null)?.title;
        if (title !== undefined && wanted.has(title) && change.branchId) located[title].push(change.branchId);
      }
      return located;
    },
    believedBranch: () => believed,
    currentBranch
  };
  window.__multiTab = harness;
  return harness;
}
