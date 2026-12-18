import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import type { TeamCommitPartition } from '../commit-protocol.js';
import type {
  TeamCommitDatabase,
  TeamCommitRefState,
  TeamCommitStore,
  TeamCommitStoredReceipt
} from '../server/commit-store.js';

/** 内存里的一份存储状态。 */
interface MemoryState {
  commits: Record<string, { record: CommitExchangeRecord; uploadedBy: string }>;
  refs: Record<string, TeamCommitRefState & { updatedBy: string }>;
  receipts: Record<string, TeamCommitStoredReceipt & { at: number }>;
}

const key = (partition: TeamCommitPartition, ...rest: string[]) =>
  [partition.teamId, partition.appId, ...rest].join('|');
const sameApp = (partition: TeamCommitPartition) => (stored: string) => stored.startsWith(key(partition, ''));

/**
 * 内存版的 {@link TeamCommitDatabase}：事务在状态副本上执行，正常返回才换上副本，抛错就丢掉——与 PostgreSQL 的
 * 回滚同一个效果。`writers` 是能上传的「团队|用户」。
 */
export class MemoryCommitDatabase implements TeamCommitDatabase {
  state: MemoryState = { commits: {}, refs: {}, receipts: {} };
  readonly writers = new Set<string>();
  /** 开过的事务数。 */
  transactions = 0;

  /** 让某个用户能往某个团队上传。 */
  allow(teamId: string, userId: string): this {
    this.writers.add(`${teamId}|${userId}`);
    return this;
  }

  /** 分区里的提交 ID，按写入顺序。 */
  commitIds(partition: TeamCommitPartition): string[] {
    return Object.keys(this.state.commits)
      .filter(sameApp(partition))
      .map(stored => stored.split('|')[2]);
  }

  /** 分区里的一个提交。 */
  commit(partition: TeamCommitPartition, commitId: string) {
    return this.state.commits[key(partition, commitId)];
  }

  /** 分区里的一条引用。 */
  ref(partition: TeamCommitPartition, ref: string) {
    return this.state.refs[key(partition, ref)];
  }

  async transaction<T>(work: (store: TeamCommitStore) => Promise<T>): Promise<T> {
    this.transactions++;
    const draft = structuredClone(this.state);
    const result = await work(this.#storeOf(draft));
    this.state = draft;
    return result;
  }

  #storeOf(draft: MemoryState): TeamCommitStore {
    const writers = this.writers;
    return {
      canWrite: async (partition, userId) => writers.has(`${partition.teamId}|${userId}`),
      readReceipt: async (partition, operationId, notBefore) => {
        const stored = draft.receipts[key(partition, operationId)];
        return stored && stored.at >= notBefore.getTime() ? stored : null;
      },
      lockRef: async (partition, ref) => draft.refs[key(partition, ref)] ?? null,
      readCommits: async (partition, commitIds) =>
        commitIds
          .map(commitId => draft.commits[key(partition, commitId)]?.record)
          .filter(record => record !== undefined),
      lockRoot: async partition =>
        Object.entries(draft.commits).find(
          ([stored, value]) => sameApp(partition)(stored) && value.record.parentIds.length === 0
        )?.[1].record.commitId ?? null,
      insertCommits: async (partition, commits, uploadedBy) => {
        for (const record of commits)
          draft.commits[key(partition, record.commitId)] = { record: structuredClone(record), uploadedBy };
      },
      writeRef: async (partition, ref, head, previous, userId) => {
        const current = draft.refs[key(partition, ref)] ?? null;
        if (current?.revision !== previous?.revision) throw new Error('ref moved under the lock');
        const revision = (previous?.revision ?? 0) + 1;
        draft.refs[key(partition, ref)] = { head, revision, updatedBy: userId };
        return revision;
      },
      writeReceipt: async (partition, operationId, receipt, at) => {
        draft.receipts[key(partition, operationId)] = { ...structuredClone(receipt), at: at.getTime() };
      },
      sweepReceipts: async (partition, before) => {
        for (const [stored, receipt] of Object.entries(draft.receipts))
          if (sameApp(partition)(stored) && receipt.at < before.getTime()) delete draft.receipts[stored];
      }
    };
  }
}
