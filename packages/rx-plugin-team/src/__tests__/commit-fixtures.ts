import {
  computeCommitExchangeRecordFingerprint,
  serializeCommitExchangeRecord,
  type CommitExchangeRecord,
  type CommitExchangeRecordJson
} from '@aiao/rx-plugin-working-tree/exchange';
import type { TeamCommitPartition, TeamCommitUploadBody } from '../commit-protocol.js';

/** 两名用户：标识是 uuid（与 `auth.users.id` 同形）。 */
export const alice = '11111111-1111-4111-8111-111111111111';
export const bob = '22222222-2222-4222-8222-222222222222';
export const carol = '33333333-3333-4333-8333-333333333333';

/** 用例里的分区。 */
export const acme: TeamCommitPartition = { teamId: 'acme', appId: 'notes' };

const createdAt = new Date('2026-12-18T10:00:00.000Z');

/** 补上内容指纹。 */
export const sealed = (draft: Omit<CommitExchangeRecord, 'contentFingerprint'>): CommitExchangeRecord => ({
  ...draft,
  contentFingerprint: computeCommitExchangeRecordFingerprint(draft)
});

/** 系统根节点：没有父、没有作者、没有单元。 */
export const rootCommit = (commitId = 'root'): CommitExchangeRecord =>
  sealed({
    commitId,
    parentIds: [],
    kind: 'baseline',
    message: '启用提交能力时写下的基线节点',
    authorId: null,
    createdAt,
    units: []
  });

/** 一个普通提交：插入一条笔记。 */
export const noteCommit = (commitId: string, parentId: string | null, authorId: string, title = commitId) =>
  sealed({
    commitId,
    parentIds: parentId === null ? [] : [parentId],
    kind: 'normal',
    message: `新增 ${title}`,
    authorId,
    createdAt,
    units: [
      {
        unitId: `${commitId}-unit`,
        transactionId: null,
        namespace: 'public',
        entity: 'Note',
        entityId: `note-${commitId}`,
        operation: 'insert',
        patch: { title },
        inversePatch: null,
        origin: 'local'
      }
    ]
  });

/** 接在 `parentId` 之后的一串普通提交，ID 为 `<prefix>1`、`<prefix>2`…… */
export const chainOf = (parentId: string, authorId: string, count: number, prefix: string): CommitExchangeRecord[] => {
  const commits: CommitExchangeRecord[] = [];
  let parent = parentId;
  for (let index = 1; index <= count; index++) {
    const next = noteCommit(`${prefix}${index}`, parent, authorId);
    commits.push(next);
    parent = next.commitId;
  }
  return commits;
};

/** 上传请求体（JSON 形态）。 */
export const uploadBody = (
  ref: string,
  expectedHead: string | null,
  commits: readonly CommitExchangeRecord[],
  operationId = `op-${ref}-${expectedHead ?? 'new'}-${commits.at(-1)?.commitId ?? 'none'}`.replaceAll('/', '_')
): TeamCommitUploadBody => ({
  operationId,
  ref,
  expectedHead,
  commits: commits.map(serializeCommitExchangeRecord)
});

/** 交换记录的 JSON 形态（可以改字段造坏记录）。 */
export const jsonOf = (commit: CommitExchangeRecord): CommitExchangeRecordJson => serializeCommitExchangeRecord(commit);

/**
 * 换掉存储的几个方法，其余原样转给它：模拟并发事务交错、PostgreSQL 读回的形状等。
 * 方法绑回原对象——内存存储的私有字段经代理读不到。
 */
export function overriding<S extends object>(store: S, overrides: Partial<S>): S {
  return new Proxy(store, {
    get: (target, property, receiver) => {
      if (Object.hasOwn(overrides, property)) return Reflect.get(overrides, property);
      const value: unknown = Reflect.get(target, property, receiver);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    }
  });
}
