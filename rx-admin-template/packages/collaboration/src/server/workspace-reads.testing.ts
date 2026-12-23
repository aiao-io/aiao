import { candidateContent, commitContent, historyPage, type SharedBranch } from '../derive.js';
import {
  demand,
  type Candidate,
  type CommitContent,
  type CommitPage,
  type HistoryQuery,
  type Identity,
  type SharedRecords,
  type Workspace
} from '../model.js';
import { sortRecords } from '../records.js';
import { authorize, prFor, taskFor } from './access.js';
import type { MemoryCommitStore } from './memory.testing.js';
import { referenceSummary, type ReferenceSummary } from './reference.testing.js';

/**
 * 内存里的工作台怎么读（测试用）：由完整的状态与提交存储推导，规则与浏览器的只读投影相同。只跑引擎的 `MemoryWorkspace` 与走平台命令入口的
 * `AdminTestStack` 共用这一份；只读不发命令的夹具按这个类型收工作台，两种都能交进去。
 */
export abstract class WorkspaceReads {
  /** 完整的逻辑状态：始终是同一个对象，测试可以直接读改 */
  abstract readonly state: Workspace;
  /** 此刻的提交与主干内容 */
  abstract readonly store: MemoryCommitStore;

  /**
   * 参照模型下的整页读取（见 `reference.testing.ts`）；授权失败以被拒绝的 Promise 报告，与读取路径一致。
   *
   * @param user - 读取的人
   * @returns 他读得到的整页内容
   */
  async summary(user: Identity): Promise<ReferenceSummary> {
    return referenceSummary(this.state, user);
  }
  /**
   * 共享分支当前的全部记录与头提交。
   *
   * @param user - 读取的人，需要 read 权限
   * @returns 头提交与按标识排好的记录
   */
  async records(user: Identity): Promise<SharedRecords> {
    authorize(this.state, user, 'read');
    return { head: this.state.head, records: sortRecords(await this.store.shared()) };
  }
  /**
   * 一个提交的完整内容，推导与浏览器读取同一份 `derive.ts`。
   *
   * @param user - 读取的人，需要 read 权限
   * @param id - 提交标识
   * @returns 元数据、自身的单元与推导出的整份记录
   */
  async commit(user: Identity, id: string): Promise<CommitContent> {
    authorize(this.state, user, 'read');
    return commitContent(this.store, this.branch(), id);
  }
  /**
   * 一个合并候选的完整内容。
   *
   * @param user - 读取的人，需要 read 权限
   * @param id - 候选标识；不存在以 `not_found` 拒绝
   * @returns 候选的元数据与最终记录
   */
  async candidate(user: Identity, id: string): Promise<Candidate> {
    authorize(this.state, user, 'read');
    demand(Object.hasOwn(this.state.candidates, id), 'not_found', '合并预览不存在');
    return structuredClone(await candidateContent(this.store, this.branch(), this.state.candidates[id]));
  }
  /**
   * 提交历史的一页：共享分支、任务分支或 PR 的来源任务三者恰好取一。
   *
   * @param user - 读取的人，需要 read 权限
   * @param query - 哪条分支、从哪里往前、几条
   * @returns 一页提交的元数据
   */
  async history(user: Identity, query: HistoryQuery): Promise<CommitPage> {
    authorize(this.state, user, 'read');
    const selectors = [query.branch, query.taskId, query.prId].filter(value => value !== undefined);
    demand(selectors.length === 1, 'invalid', '请求字段不合法');
    if (query.branch !== undefined) {
      demand(query.branch === 'shared', 'invalid', '请求字段不合法');
      return historyPage(this.store, { head: this.state.head, until: this.state.root }, query);
    }
    const task = taskFor(this.state, query.taskId ?? prFor(this.state, query.prId!).taskId);
    return historyPage(this.store, { head: task.head, until: task.base }, query);
  }
  /** 共享分支的头与根：推导内容用。 */
  protected branch(): SharedBranch {
    return { head: this.state.head, root: this.state.root };
  }
}
