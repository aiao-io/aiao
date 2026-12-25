/**
 * 数据模式升级用例的本机副本（ADMIN-US-246、ADMIN-US-292）：同一台设备上，升级前后各用自己的注册清单打开同一个工作台副本。
 *
 * 副本按 `teamDatabaseOptions()` 建、经 `openTeamDatabase()` 打开，与三端应用的工作台副本同一份配置；库落在哪里、装哪些应用侧的插件由
 * {@link CopyHost} 定：Node 里是 `copy-host-node.testing.ts`，真实浏览器里的 sqlite-wasm 见 `added-columns.browser.spec.ts`。
 */
import { AiaoRx, type EntityType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import type { Observable } from 'rxjs';
import type { Records } from '../model.js';
import {
  openTeamDatabase,
  teamDatabaseOptions,
  type TeamDatabase,
  type TeamDatabaseFactory,
  type TeamDatabaseOpenOptions,
  type TeamScope,
  type TreeStatus
} from './team-database.js';
import { grantsSession, teamIdentity } from './team-session.testing.js';

/** 副本落在哪里：本地适配器与它的存储。 */
export interface CopyHost {
  /** 适配器名 */
  readonly adapter: string;
  /** 给还没初始化的库接上本地适配器（与应用侧的插件） */
  attach(rx: AiaoRx): AiaoRx;
  /** 库都关掉之后收拾存储 */
  dispose(): Promise<void>;
}

/** 一台设备：同一个作用域与库，按给定的注册清单打开工作台副本。 */
export class CopyDevice {
  readonly scope: TeamScope = { userId: crypto.randomUUID(), teamId: 'team', appId: 'assets' };

  constructor(
    private readonly bench: CopyBench,
    private readonly name: string
  ) {}

  /**
   * 打开（第一次是新建）副本。
   *
   * @param entities - 应用此刻的注册清单
   * @param options - 打开选项（只读等）
   * @param superseded - 更新的应用可写地打开过这份副本没有（内核按台账判定）；不给时没有
   * @param changes - 上面那个答案可能变了的时候发一次；不给时不变
   * @returns 打开着的副本，用例结束时由 {@link CopyBench.dispose} 关闭
   */
  open(
    entities: readonly EntityType[],
    options?: TeamDatabaseOpenOptions,
    superseded?: () => boolean,
    changes?: Observable<unknown>
  ): Promise<TeamDatabase> {
    return this.bench.open(this.name, this.scope, entities, options, superseded, changes);
  }

  /** 关闭副本，模拟应用升级前页面被关掉。 */
  close(database: TeamDatabase): Promise<void> {
    return this.bench.close(database);
  }
}

/** 一组设备，与它们共用的存储。 */
export class CopyBench {
  readonly #opened: TeamDatabase[] = [];

  constructor(private readonly host: CopyHost) {}

  /** @param name - 库名前缀，一台设备一个 */
  device(name: string): CopyDevice {
    return new CopyDevice(this, name);
  }

  async open(
    name: string,
    scope: TeamScope,
    entities: readonly EntityType[],
    options?: TeamDatabaseOpenOptions,
    superseded?: () => boolean,
    changes?: Observable<unknown>
  ): Promise<TeamDatabase> {
    const { host } = this;
    const factory: TeamDatabaseFactory = (at, identity, given) =>
      host.attach(
        new AiaoRx(teamDatabaseOptions(name, at, identity, entities, host.adapter, given)).use(aiaoRxPluginHistory)
      );
    const { session } = grantsSession(scope);
    const database = await openTeamDatabase(factory, scope, teamIdentity(scope), session, options, superseded, changes);
    this.#opened.push(database);
    return database;
  }

  async close(database: TeamDatabase): Promise<void> {
    this.#opened.splice(this.#opened.indexOf(database), 1);
    await database.close();
  }

  /** 关掉还开着的副本，再收拾存储。 */
  async dispose(): Promise<void> {
    for (const database of this.#opened.splice(0)) await database.close();
    await this.host.dispose();
  }
}

/** 工作树命令要带的三个捕获位。 */
export const credentials = (status: TreeStatus) => ({
  expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
  expectedHeadRevision: status.headRevision,
  expectedWorkingTreeRevision: status.workingTreeRevision
});

/** 把工作树的全部修改存成一个版本，交回版本 ID。 */
export async function commitAll(database: TeamDatabase, message: string): Promise<string> {
  const status = await database.tree.status();
  const result = await database.tree.commit(message, {
    ...credentials(status),
    authorId: database.scope.userId,
    operationId: crypto.randomUUID()
  });
  if (!result.ok) throw new Error(`版本「${message}」没有存下：${JSON.stringify(result.conflict)}`);
  return result.commitId;
}

/** 一条记录。 */
export const row = (entity: string, fields: Records[string]['fields']): Records => ({
  [crypto.randomUUID()]: { entity, fields }
});

/** {@link row} 那条记录的标识。 */
export const idOf = (records: Records): string => Object.keys(records)[0];

/** 当前分支上一个实体的全部记录的指定字段（按 ID 排序）。 */
export async function rowsOf(database: TeamDatabase, entity: string, ids: readonly string[], field: string) {
  const found = await database.readRecords(entity, ids, [field]);
  return Object.entries(found)
    .map(([id, value]) => ({ id, [field]: value.fields[field] }))
    .sort((a, b) => a.id.localeCompare(b.id));
}
