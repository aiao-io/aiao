/**
 * @fileoverview 平台读取入口的内存替身与夹具（ADMIN-US-290 阶段 E2，D-49 第 2 项）：单测里 `CollaborationReader` 的第二个参数。
 * 替身按平台命令入口的 GET 同一份规则筛选、排序与翻页（`pull-page` 按更新时间新的在前、游标是 `<更新时间>~<标识>`），并记下每次调用。
 */
import {
  TeamCommitError,
  type TeamCandidate,
  type TeamCommitPage,
  type TeamCommitPartition,
  type TeamJsonObject,
  type TeamPull,
  type TeamPullEntries,
  type TeamPullListItem,
  type TeamPullPageQuery,
  type TeamPullView,
  type TeamReview,
  type TeamWorkbench
} from '@aiao/rx-plugin-team';
import type { PlatformReads } from './platform-reads.js';

/** 第 `order` 秒的时刻（2026-01-01 起，毫秒精度的 ISO 8601）：夹具用它排出创建与更新的先后。 */
export const instant = (order: number): string => new Date(Date.UTC(2026, 0, 1, 0, 0, order)).toISOString();

/** 调用者在 PR 上全部没有入口（单测不关心入口，读取层也不用它）。 */
export const noEntries: TeamPullEntries = {
  generateCandidate: false,
  approve: false,
  requestChanges: false,
  dismiss: false,
  merge: false,
  close: false,
  reopen: false,
  approveAndMerge: false,
  enableAutoMerge: false,
  disableAutoMerge: false,
  refreshCandidate: false,
  edit: false,
  convertToDraft: false,
  markReady: false,
  retarget: false
};

/**
 * 一个平台 PR：来源是分支 `task`，创建与更新都在第 `order` 秒，作者 alice、打开着、修订号 1、没有候选；`overrides` 改其余的。
 *
 * @param id - PR 标识
 * @param task - 来源分支标识
 * @param order - 创建先后（秒）
 * @param overrides - 覆盖的字段
 * @returns 平台 PR
 */
export function teamPull(id: string, task: string, order: number, overrides: Partial<TeamPull> = {}): TeamPull {
  return {
    pullId: id,
    sourceRef: `tasks/${task}`,
    title: id,
    authorId: 'alice',
    state: 'open',
    revision: 1,
    candidateId: null,
    mergeCommitId: null,
    mergedBy: null,
    autoMerge: null,
    createdAt: instant(order),
    updatedAt: instant(order),
    ...overrides
  };
}

/**
 * 一条平台审核记录：接受顺序 `seq`，理由为空、代次 1，创建在第 `seq` 秒；`overrides` 改其余的。
 *
 * @param seq - 接受顺序
 * @param reviewerId - 审核者
 * @param verdict - 结论
 * @param candidateId - 针对的候选
 * @param overrides - 覆盖的字段
 * @returns 平台审核记录
 */
export function teamReview(
  seq: number,
  reviewerId: string,
  verdict: TeamReview['verdict'],
  candidateId: string | null,
  overrides: Partial<TeamReview> = {}
): TeamReview {
  return {
    seq,
    reviewerId,
    verdict,
    candidateId,
    generation: 1,
    dismissedReviewerId: null,
    reason: '',
    createdAt: instant(seq),
    ...overrides
  };
}

/**
 * 一个平台候选：属于 PR `pullId`，基准 `base`、来源 `<pullId>-source`、目标 `merge-1`，数据模式版本 1、规则版本 2，批准归属是自己，由 alice
 * 在第 5 秒生成；`overrides` 改其余的。
 *
 * @param id - 候选标识
 * @param pullId - 所属的 PR
 * @param overrides - 覆盖的字段
 * @returns 平台候选
 */
export function teamCandidate(id: string, pullId: string, overrides: Partial<TeamCandidate> = {}): TeamCandidate {
  return {
    candidateId: id,
    pullId,
    base: 'base',
    source: `${pullId}-source`,
    target: 'merge-1',
    resolutions: [],
    conflicts: [],
    summary: { inserted: 0, updated: 0, deleted: 0 },
    digest: `digest-${id}`,
    findings: [],
    schemaVersion: 1,
    policyRevision: 2,
    approvalBase: id,
    sourceAuthors: [],
    createdBy: 'alice',
    createdAt: instant(5),
    ...overrides
  };
}

/**
 * 一个平台工作台：主干 `shared`、数据模式版本 1、规则版本 2、一个审核阶段（一人批准即可、不指定审核人、不保留批准）、档位 `review`；
 * `overrides` 改其余的。
 *
 * @param overrides - 覆盖的字段
 * @returns 平台工作台
 */
export function teamWorkbench(overrides: Partial<TeamWorkbench> = {}): TeamWorkbench {
  return {
    trunk: 'shared',
    schema: { version: 1, entities: [] },
    policy: { stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }], keepApprovals: false },
    policyRevision: 2,
    protection: 'review',
    ...overrides
  };
}

/** {@link memoryPlatform} 的夹具。 */
export interface PlatformFixture {
  /** 分区里的全部 PR。 */
  readonly pulls?: readonly TeamPull[];
  /** 分区里的全部候选（读一个 PR 交回它的当前候选，按标识读候选交回这一个；改动都为空）。 */
  readonly candidates?: readonly TeamCandidate[];
  /** 工作台（`GET workbench`）：不给时是 {@link teamWorkbench} 的缺省值；`null` 是分区还没有登记工作台。 */
  readonly workbench?: TeamWorkbench | null;
  /** 各 PR 的审核记录，以 PR 标识为键。 */
  readonly reviews?: Readonly<Record<string, readonly TeamReview[]>>;
  /** 收件箱里的 PR 标识（按给定的顺序）。 */
  readonly inbox?: readonly string[];
  /** 数据 PR 命令的回执，以操作 ID 为键。 */
  readonly receipts?: Readonly<Record<string, TeamJsonObject>>;
  /** 提交下发：按请求给出一页。 */
  readonly download?: (request: Parameters<PlatformReads['commits']['download']>[1]) => TeamCommitPage;
  /** 让某个读取方法失败：方法名到错误。 */
  readonly failures?: Readonly<
    Partial<Record<'listPage' | 'read' | 'inbox' | 'receipt' | 'candidate' | 'workbench' | 'download', Error>>
  >;
}

/** 替身记下的一次调用：方法名与参数（分区之外）。 */
export interface PlatformCall {
  readonly method: string;
  readonly args: readonly unknown[];
}

/**
 * 平台读取入口的内存替身。`listPage` 按状态、作者与来源引用筛，按更新时间新的在前（同一时刻按标识倒序）、游标翻页；`read` 交回 PR 与
 * 审核记录与当前候选（夹具里没有即 `null`）（不存在即 `not_found`）；`candidate` 按标识读候选（改动为空，`limit` 之外的不分页）。
 *
 * @param fixture - 夹具
 * @returns 入口（`platform`，给 `CollaborationReader` 的第二个参数）与记下的调用（`calls`）
 */
export function memoryPlatform(fixture: PlatformFixture = {}): {
  platform: () => PlatformReads;
  calls: PlatformCall[];
} {
  const calls: PlatformCall[] = [];
  const pulls = fixture.pulls ?? [];
  const fail = (method: keyof NonNullable<PlatformFixture['failures']>) => {
    const failure = fixture.failures?.[method];
    if (failure) throw failure;
  };
  const found = (pullId: string): TeamPull => {
    const pull = pulls.find(item => item.pullId === pullId);
    if (!pull) throw new TeamCommitError('not_found', '数据 PR 不存在', { pullId });
    return pull;
  };
  const item = (pull: TeamPull): TeamPullListItem => ({ pull, can: noEntries });
  const cursorOf = (pull: TeamPull) => `${pull.updatedAt}~${pull.pullId}`;
  const newestFirst = (a: TeamPull, b: TeamPull) =>
    a.updatedAt < b.updatedAt ? 1
    : a.updatedAt > b.updatedAt ? -1
    : a.pullId < b.pullId ? 1
    : -1;
  const platform: PlatformReads = {
    pulls: {
      async listPage(_partition: TeamCommitPartition, query: TeamPullPageQuery = {}) {
        calls.push({ method: 'listPage', args: [{ ...query }] });
        fail('listPage');
        const limit = query.limit ?? 100;
        const matching = pulls
          .filter(
            pull =>
              (query.state === undefined || pull.state === query.state) &&
              (query.authorId === undefined || pull.authorId === query.authorId) &&
              (query.sourceRef === undefined || pull.sourceRef === query.sourceRef)
          )
          .sort(newestFirst);
        const after = query.cursor === undefined ? 0 : matching.findIndex(pull => cursorOf(pull) === query.cursor) + 1;
        const page = matching.slice(after, after + limit);
        const last = page.at(-1);
        return {
          items: page.map(item),
          nextCursor: last && after + limit < matching.length ? cursorOf(last) : null
        };
      },
      async read(_partition: TeamCommitPartition, pullId: string): Promise<TeamPullView> {
        calls.push({ method: 'read', args: [pullId] });
        fail('read');
        const pull = found(pullId);
        return {
          pull,
          candidate: fixture.candidates?.find(candidate => candidate.candidateId === pull.candidateId) ?? null,
          current: true,
          reviews: fixture.reviews?.[pullId] ?? [],
          stages: [],
          changesRequestedBy: [],
          blockers: [],
          extensionBlockers: [],
          protection: 'review',
          viewer: { userId: 'alice', permissions: [], reviewRevision: 0, can: noEntries }
        };
      },
      async candidate(_partition: TeamCommitPartition, pullId: string, candidateId: string, query = {}) {
        calls.push({ method: 'candidate', args: [pullId, candidateId, { ...query }] });
        fail('candidate');
        found(pullId);
        const candidate = fixture.candidates?.find(item => item.candidateId === candidateId && item.pullId === pullId);
        if (!candidate) throw new TeamCommitError('not_found', '候选不存在', { candidateId });
        return { candidate, changes: [], total: 0, nextCursor: null };
      },
      async inbox() {
        calls.push({ method: 'inbox', args: [] });
        fail('inbox');
        return (fixture.inbox ?? []).map(id => item(found(id)));
      },
      async workbench() {
        calls.push({ method: 'workbench', args: [] });
        fail('workbench');
        return fixture.workbench === undefined ? teamWorkbench() : fixture.workbench;
      },
      async receipt(_partition: TeamCommitPartition, operationId: string) {
        calls.push({ method: 'receipt', args: [operationId] });
        fail('receipt');
        return fixture.receipts?.[operationId] ?? null;
      }
    },
    commits: {
      async download(_partition: TeamCommitPartition, request) {
        calls.push({ method: 'download', args: [{ ...request }] });
        fail('download');
        if (!fixture.download) throw new Error('the fixture has no download');
        return fixture.download(request);
      }
    }
  };
  return { platform: () => platform, calls };
}

/** 某个方法被调用时的参数，按调用顺序。 */
export const callsTo = (calls: readonly PlatformCall[], method: string): (readonly unknown[])[] =>
  calls.filter(call => call.method === method).map(call => call.args);
