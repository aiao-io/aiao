/**
 * @fileoverview 工作树与服务端之间的提交交换（US-321）：把 `exportCommits()` 的提交分批上传、把下载的页逐页交给
 * `importCommits()`，状态流给三端绑定订阅。
 */
import type {
  CommitImportResult,
  WorkingTreeBranchSummary,
  WorkingTreeBranchSummaryEntry,
  WorkingTreeManager,
  WorkingTreeStatus
} from '@aiao/rx-plugin-working-tree';
import { serializeCommitExchangeRecord, type CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { BehaviorSubject, type Observable } from 'rxjs';
import {
  teamCommitBatchLimit,
  teamCommitBodyLimit,
  TeamCommitError,
  teamCommitPageLimit,
  type TeamCommitPartition
} from './commit-protocol.js';
import type { TeamCommitClient, TeamCommitPage } from './commits.js';
import type { TeamSquashMerge } from './pull-protocol.js';

/**
 * 交换用到的工作树入口（`rx.workingTree`）。
 *
 * @public
 */
export type TeamCommitWorkingTree = Pick<WorkingTreeManager, 'status' | 'exportCommits' | 'importCommits'>;

/**
 * 交换用到的客户端（{@link TeamCommitClient}）。
 *
 * @public
 */
export type TeamCommitTransport = Pick<TeamCommitClient, 'upload' | 'download'>;

/**
 * 落地压缩合并要的本机分支操作（US-336）：导入非激活分支与分支汇总取自 `rx.workingTree`，切换分支取自
 * `rx.versionManager.switchBranch`。`team.commitSync()` 在本库装了历史插件时给出。
 *
 * @public
 */
export interface TeamCommitCheckout extends Pick<WorkingTreeManager, 'importCommitsToBranch' | 'branchSummary'> {
  /**
   * 切换激活分支：被合并的分支是当前分支、没有未推送修改时切回主干分支
   *
   * @param branchId - 目标分支
   */
  switchBranch(branchId: string): Promise<void>;
}

/**
 * {@link TeamCommitSync} 的选项。
 *
 * @public
 */
export interface TeamCommitSyncOptions {
  /** 上传与下载 */
  readonly client: TeamCommitTransport;
  /** 分区 */
  readonly partition: TeamCommitPartition;
  /** 本机的工作树 */
  readonly workingTree: TeamCommitWorkingTree;
  /** 请求体的字节上限，默认 4 MiB（与命令入口一致）；只在测试里改 */
  readonly bodyLimit?: number;
  /**
   * 受保护的主干（US-322，仅经 PR 的工作台）：推送到它只在主干还不存在、这次只有一个空的根时放行，其余在发出之前就以
   * `forbidden`（`protected_ref`）拒绝——主干只经数据 PR 的合并推进，服务端同样拒绝
   */
  readonly protectedRef?: string;
  /** 本机的分支操作（US-336）：拉取带 `landing` 时必须有 */
  readonly checkout?: TeamCommitCheckout;
}

/**
 * 一次推送：把当前分支在服务端之后的提交传到一条引用上。
 *
 * @public
 */
export interface TeamCommitPushOptions {
  /** 目标引用 */
  readonly ref: string;
  /** 这条引用在服务端的头（上次推送或拉取之后记下的）；引用还不存在时为 `null` */
  readonly expectedHead: string | null;
  /**
   * 从哪个提交之后导出：服务端已有的、当前分支历史上的最后一个提交。缺省等于 `expectedHead`；
   * 另存为新分支时是分叉点（新引用的 `expectedHead` 为 `null`），为 `null` 时导出整条历史（含根）
   */
  readonly since?: string | null;
}

/**
 * 推送的结果：成功带新头；别的设备先推进了这条引用时带回服务端的头（之后另存为新分支再推）。其余失败抛 {@link TeamCommitError}。
 *
 * @public
 */
export type TeamCommitPushResult =
  | {
      readonly ok: true;
      /** 引用的新头；没有要传的提交时是 `expectedHead` */
      readonly head: string | null;
      /** 服务端此刻已有的、这次导出的提交数 */
      readonly uploaded: number;
      /** 这次新写入服务端的提交数 */
      readonly created: number;
    }
  | {
      readonly ok: false;
      readonly reason: 'diverged';
      /** 服务端此刻的头 */
      readonly head: string | null;
      /** 被拒之前已经传上去的提交数 */
      readonly uploaded: number;
    };

/**
 * 一次拉取：把一条引用在某个已知提交之后的提交导入当前分支。
 *
 * @public
 */
export interface TeamCommitPullOptions {
  /** 引用 */
  readonly ref: string;
  /**
   * 本机已有的、这条引用上的最后一个提交；第一次拉取为 `null`（从根开始）。
   *
   * 带 `landing` 时给应用自己保存的「上一次成功落地的拉取的 `head`」（只在结果 `ok` 时更新），不要用本机主干头，也不要用失败
   * 结果的 `head`：失败的拉取可能已经导入了几页，从那里接着拉就不再报出这几页里的压缩合并。已导入的提交再拉一次不重复写入
   */
  readonly afterCommitId: string | null;
  /** 一页几个提交（1～100），默认 100 */
  readonly pageSize?: number;
  /**
   * 落地压缩合并（US-336，拉工作台的主干时给）：主干的提交导入本机的主干分支（当前分支不是它时导入非激活分支，下载与导入期间
   * 不切换），拉取结束时把已导入各页的压缩合并对上本机分支、落地一次，成功的结果带 `landing`；不给时导入当前分支，与之前相同
   */
  readonly landing?: TeamCommitLandingOptions;
}

/**
 * 一条推到服务端的本机分支。
 *
 * @public
 */
export interface TeamCommitTrackedBranch {
  /** 本机分支 */
  readonly branchId: string;
  /** 它推到的远端引用 */
  readonly ref: string;
  /** 这条引用在服务端的头（上次推送或拉取之后记下的）；本机分支头不是它即还有没推送的提交 */
  readonly remoteHead: string | null;
}

/**
 * 拉主干时怎样落地压缩合并（US-336）。
 *
 * @public
 */
export interface TeamCommitLandingOptions {
  /** 本机的主干分支：拉到的主干提交导入它 */
  readonly trunkBranch: string;
  /** 本机推到服务端的分支：压缩合并的来源引用对上其中一条，这条本机分支就是被合并的那条 */
  readonly branches: readonly TeamCommitTrackedBranch[];
}

/**
 * 一条被压缩合并的本机分支（US-336）。
 *
 * @public
 */
export interface TeamCommitMergedBranch {
  /** 本机分支 */
  readonly branchId: string;
  /** 它推到的远端引用（压缩合并的来源引用） */
  readonly ref: string;
  readonly pullId: string;
  /** 候选引用 */
  readonly candidateId: string;
  /** 主干上的压缩合并版本 */
  readonly commitId: string;
  /** 合并时的来源头 */
  readonly sourceHead: string;
  /** 本机这条分支还有未推送的修改（未提交的条目，或分支头不是服务端的头）：修改留在分支上，不丢 */
  readonly unpushed: boolean;
  /** 这次拉取从它切回了主干分支（它是当前分支、没有未推送修改时） */
  readonly returned: boolean;
}

/**
 * 一次拉取的落地结果（US-336）：拉取之后的当前分支与被合并的本机分支。
 *
 * @public
 */
export interface TeamCommitLanding {
  /** 拉取之后的激活分支：切回了主干时是主干分支 */
  readonly branchId: string;
  /** 这次拉到的压缩合并里来源引用对上本机分支的，按主干上的顺序 */
  readonly merged: readonly TeamCommitMergedBranch[];
}

/**
 * 拉取的结果：成功带本机此刻与服务端对齐的头；本机拒绝导入某一页时停在那里，带回 `importCommits()` 的结果。
 *
 * @public
 */
export type TeamCommitPullResult =
  | {
      readonly ok: true;
      /** 导入之后与服务端对齐的头；服务端没有这条引用时为 `null` */
      readonly head: string | null;
      /** 新写入本机的提交数 */
      readonly imported: number;
      /** 落地结果（US-336）：拉取带 `landing` 时才有 */
      readonly landing?: TeamCommitLanding;
    }
  | {
      readonly ok: false;
      readonly reason: 'import_rejected';
      /** 被拒的那一页 `importCommits()` 的结果 */
      readonly rejection: Exclude<CommitImportResult, { ok: true }>;
      /** 被拒之前已经导入到的头；带 `landing` 时不要当成下一次的 `afterCommitId`，见 {@link TeamCommitPullOptions.afterCommitId} */
      readonly head: string | null;
      readonly imported: number;
    };

/**
 * 一次拉取的落地结果（US-336）：成功、且拉取带了 `landing` 时是它，其余（还没拉取、拉取被拒、不带 `landing`）为 `null`。
 * 三端 `useTeamCommitSync` 的 `landing` 都按它从 `lastPull` 推出，同一份结果。
 *
 * @param pull - 拉取的结果（`TeamCommitSyncState.lastPull`）
 * @returns 落地结果或 `null`
 *
 * @example
 * ```ts
 * const landing = teamCommitLandingOf(sync.snapshot.lastPull);
 * const merged = landing?.merged.find(branch => branch.returned);
 * ```
 *
 * @public
 */
export function teamCommitLandingOf(pull: TeamCommitPullResult | null): TeamCommitLanding | null {
  if (pull?.ok !== true || pull.landing === undefined) return null;
  return pull.landing;
}

/**
 * 进行中的操作：`idle` 空闲，`pushing` 推送中，`pulling` 拉取中。
 *
 * @public
 */
export type TeamCommitSyncStatus = 'idle' | 'pushing' | 'pulling';

/**
 * 交换的状态：进行中的操作、上一次推送与拉取的结果、上一次操作抛出的错误（下一次开始时清空）。
 *
 * @public
 */
export interface TeamCommitSyncState {
  readonly status: TeamCommitSyncStatus;
  readonly lastPush: TeamCommitPushResult | null;
  readonly lastPull: TeamCommitPullResult | null;
  readonly error: Error | null;
}

const initialState: TeamCommitSyncState = Object.freeze({
  status: 'idle',
  lastPush: null,
  lastPull: null,
  error: null
});

/** 请求体里提交之外的部分（操作 ID、引用、预期头与键名）留的字节数。 */
const envelopeBytes = 1024;
const encoder = new TextEncoder();

/** 一次导入的三个捕获位，取自导入之前的 `status()`。 */
const credentialsOf = (status: WorkingTreeStatus) => ({
  expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
  expectedHeadRevision: status.headRevision,
  expectedWorkingTreeRevision: status.workingTreeRevision
});

/** 由内容决定的操作 ID：同一批提交接在同一个头之后，重试时就是同一个 ID，服务端返回原回执。 */
async function operationIdOf(
  partition: TeamCommitPartition,
  ref: string,
  expectedHead: string | null,
  batch: readonly CommitExchangeRecord[]
): Promise<string> {
  const text = JSON.stringify([partition.teamId, partition.appId, ref, expectedHead, batch.map(c => c.commitId)]);
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** 汇总里的一条分支：分支汇总列出全部本地分支，没有即这条分支不存在。 */
function branchIn(summary: WorkingTreeBranchSummary, branchId: string): WorkingTreeBranchSummaryEntry {
  const entry = summary.branches.find(item => item.branchId === branchId);
  if (entry === undefined) throw new Error(`本机没有分支 ${branchId}`);
  return entry;
}

/** 推送到受保护的主干：只有「主干还不存在、这次只有一个空的根」放行（与服务端同一条规则）。 */
function assertTrunkSeed(options: TeamCommitPushOptions, commits: readonly CommitExchangeRecord[]): void {
  const [first] = commits;
  const seed =
    options.expectedHead === null && commits.length === 1 && first.parentIds.length === 0 && first.units.length === 0;
  if (!seed)
    throw new TeamCommitError('forbidden', '主干只经数据 PR 的合并推进，请推到任务分支再建数据 PR', {
      problem: 'protected_ref',
      ref: options.ref
    });
}

/**
 * 工作树与服务端之间的提交交换：推送当前分支的新提交、拉取一条引用的新提交。
 *
 * @remarks
 * - **推送**导出 `since`（缺省为预期头）之后的提交，按 100 个与 4 MiB 分批上传，每批的预期头是上一批的新头；操作 ID 由
 *   （分区、引用、预期头、这批提交）决定，超时重推就是同一个 ID。服务端的头恰好是自己这一批里的某个提交（上一次传上去了
 *   但回执丢了）时，从它之后接着传；是别的提交时交回 `diverged`。
 * - **拉取**按页下载、逐页 `importCommits()`，每页导入之前读一次 `status()` 取三个捕获位；下一页从上一页的最后一个提交之后。
 *   带 `landing`（US-336）时导入本机的主干分支（不是当前分支即 `importCommitsToBranch()`），页里的压缩合并对上本机分支的，
 *   这条分支标为已合并；它是当前分支、没有未推送修改时切回主干分支，有未推送修改时留在分支上、修改不丢。落地只在拉取结束时做一次，
 *   下载期间保存的修改因此仍在来源分支上；某页被拒或抛错时，先落地已经导入的各页再交回失败。没有成功的拉取不交 `landing`，从原来的
 *   `afterCommitId` 再拉一次即可拿到全部已合并的分支（已导入的提交不重复写入，已经切回时不再切换）。
 * - 推送与拉取排队执行，{@link TeamCommitSync.state$} 交出进行中的操作与上一次的结果，Angular / React / Vue 的
 *   `useTeamCommitSync` 只订阅它。
 *
 * 远端的头由调用方记着（推送的回执、拉取的结果都带着它；带 `landing` 的拉取从哪里开始见
 * {@link TeamCommitPullOptions.afterCommitId}），本对象不持久化任何东西。
 *
 * @example
 * ```ts
 * const sync = team.commitSync({ teamId: 'acme', appId: 'notes' });
 * const pushed = await sync.push({ ref: 'tasks/42', expectedHead: remoteHead });
 * if (!pushed.ok) {
 *   // 别人先推进了：另存为新分支，从分叉点之后推到新引用
 *   await rx.workingTree.createBranchFromCommit('tasks-42-mine', localHead);
 *   await rx.versionManager.switchBranch('tasks-42-mine');
 *   await sync.push({ ref: 'tasks/42-mine', expectedHead: null, since: remoteHead });
 * }
 * ```
 *
 * @public
 */
export class TeamCommitSync {
  readonly #options: TeamCommitSyncOptions;
  readonly #state$ = new BehaviorSubject<TeamCommitSyncState>(initialState);
  #queue: Promise<unknown> = Promise.resolve();

  /** 状态流：由 BehaviorSubject 支撑，订阅当场交出当前快照。 */
  readonly state$: Observable<TeamCommitSyncState> = this.#state$.asObservable();

  /** 当前快照。 */
  get snapshot(): TeamCommitSyncState {
    return this.#state$.value;
  }

  /** @param options - 见 {@link TeamCommitSyncOptions} */
  constructor(options: TeamCommitSyncOptions) {
    this.#options = options;
  }

  /**
   * 推送当前分支的新提交。
   *
   * @param options - 见 {@link TeamCommitPushOptions}
   * @returns 见 {@link TeamCommitPushResult}
   * @throws {@link TeamCommitError} 单个提交超过请求体上限（`limit`）、推进受保护的主干（`forbidden`，US-322），
   *   或上传失败（见 `TeamCommitClient.upload`）
   */
  push(options: TeamCommitPushOptions): Promise<TeamCommitPushResult> {
    return this.#run(
      'pushing',
      () => this.#push(options),
      result => ({ lastPush: result })
    );
  }

  /**
   * 拉取一条引用的新提交，导入当前分支。
   *
   * @param options - 见 {@link TeamCommitPullOptions}
   * @returns 见 {@link TeamCommitPullResult}
   * @throws {@link TeamCommitError} 下载失败（见 `TeamCommitClient.download`）
   */
  pull(options: TeamCommitPullOptions): Promise<TeamCommitPullResult> {
    return this.#run(
      'pulling',
      () => this.#pull(options),
      result => ({ lastPull: result })
    );
  }

  /** 排在前一个操作之后执行，进出时更新状态。 */
  #run<T>(
    status: Exclude<TeamCommitSyncStatus, 'idle'>,
    work: () => Promise<T>,
    record: (result: T) => Partial<TeamCommitSyncState>
  ): Promise<T> {
    const run = this.#queue.then(async () => {
      this.#patch({ status, error: null });
      try {
        const result = await work();
        this.#patch({ status: 'idle', ...record(result) });
        return result;
      } catch (error) {
        this.#patch({ status: 'idle', error: error instanceof Error ? error : new Error(String(error)) });
        throw error;
      }
    });
    // 队列只管先后，不管成败：前一个失败不挡后一个
    this.#queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  #patch(patch: Partial<TeamCommitSyncState>): void {
    this.#state$.next(Object.freeze({ ...this.#state$.value, ...patch }));
  }

  /** 从 `start` 起取一批：至多 100 个、序列化之后不超过请求体上限。 */
  #batchFrom(commits: readonly CommitExchangeRecord[], start: number): readonly CommitExchangeRecord[] {
    const budget = (this.#options.bodyLimit ?? teamCommitBodyLimit) - envelopeBytes;
    let bytes = 0;
    let end = start;
    while (end < commits.length && end - start < teamCommitBatchLimit) {
      const size = encoder.encode(JSON.stringify(serializeCommitExchangeRecord(commits[end]))).byteLength + 1;
      if (bytes + size > budget) break;
      bytes += size;
      end++;
    }
    if (end === start)
      throw new TeamCommitError('limit', '单个提交超过了请求体上限，无法上传', {
        problem: 'commit_too_large',
        commitId: commits[start].commitId
      });
    return commits.slice(start, end);
  }

  async #push(options: TeamCommitPushOptions): Promise<TeamCommitPushResult> {
    const { client, partition, workingTree } = this.#options;
    const since = options.since === undefined ? options.expectedHead : options.since;
    const { commits } = await workingTree.exportCommits(since === null ? {} : { afterCommitId: since });
    if (options.ref === this.#options.protectedRef) assertTrunkSeed(options, commits);
    let head = options.expectedHead;
    let position = 0;
    let created = 0;
    while (position < commits.length) {
      const batch = this.#batchFrom(commits, position);
      const operationId = await operationIdOf(partition, options.ref, head, batch);
      const result = await client.upload(partition, {
        operationId,
        ref: options.ref,
        expectedHead: head,
        commits: batch
      });
      if (result.ok) {
        head = result.receipt.head;
        position += batch.length;
        created += result.receipt.created;
        continue;
      }
      // 服务端的头是这次导出里的某个提交：之前已经传上去了，从它之后接着传
      const landed = commits.findIndex(commit => commit.commitId === result.head);
      if (landed < position) return { ok: false, reason: 'diverged', head: result.head, uploaded: position };
      head = result.head;
      position = landed + 1;
    }
    return { ok: true, head, uploaded: position, created };
  }

  async #pull(options: TeamCommitPullOptions): Promise<TeamCommitPullResult> {
    if (options.landing !== undefined) return this.#land(options, options.landing);
    const { workingTree } = this.#options;
    return this.#importPages(options, async page =>
      workingTree.importCommits(page.commits, credentialsOf(await workingTree.status()))
    );
  }

  /** 按页下载、逐页交给 `importPage`，直到没有下一页或某页被拒。 */
  async #importPages(
    options: TeamCommitPullOptions,
    importPage: (page: TeamCommitPage) => Promise<CommitImportResult>
  ): Promise<TeamCommitPullResult> {
    const { client, partition } = this.#options;
    let after = options.afterCommitId;
    let imported = 0;
    for (;;) {
      const page = await client.download(partition, {
        ref: options.ref,
        afterCommitId: after,
        limit: options.pageSize ?? teamCommitPageLimit
      });
      if (page.commits.length === 0) return { ok: true, head: page.head, imported };
      const result = await importPage(page);
      if (!result.ok) return { ok: false, reason: 'import_rejected', rejection: result, head: after, imported };
      imported += result.importedCount;
      after = page.commits[page.commits.length - 1].commitId;
      if (!page.more) return { ok: true, head: after, imported };
    }
  }

  /** 本机的分支操作：落地要用，没给即编程错误。 */
  #checkout(): TeamCommitCheckout {
    const { checkout } = this.#options;
    if (checkout === undefined) throw new Error('landing a squash merge needs the checkout option of TeamCommitSync');
    return checkout;
  }

  /**
   * 拉主干、导入本机的主干分支，已导入各页的压缩合并先收着，拉取结束时落地一次（US-336）：切换分支只发生在这时，下载期间保存的
   * 修改仍在来源分支上。某页被拒或抛错时先落地再交回失败；落地又抛错时交回的仍是原来的失败，落地的错误打到控制台。
   */
  async #land(options: TeamCommitPullOptions, landing: TeamCommitLandingOptions): Promise<TeamCommitPullResult> {
    const checkout = this.#checkout();
    const squashes: TeamSquashMerge[] = [];
    const settleFailed = () =>
      this.#settle(checkout, landing, squashes).catch((settleError: unknown) =>
        console.error('[TeamCommitSync] 拉取没有成功，落地已导入的压缩合并又失败:', settleError)
      );
    let pulled: TeamCommitPullResult;
    try {
      pulled = await this.#importPages(options, async page => {
        const result = await this.#importInto(checkout, landing.trunkBranch, page.commits);
        if (result.ok) squashes.push(...(page.squashes ?? []));
        return result;
      });
    } catch (error) {
      await settleFailed();
      throw error;
    }
    if (!pulled.ok) {
      await settleFailed();
      return pulled;
    }
    const merged = await this.#settle(checkout, landing, squashes);
    const { branchId } = await this.#options.workingTree.status();
    return { ...pulled, landing: { branchId, merged } };
  }

  /** 一页导入一条分支：它是当前分支时经 `importCommits()`，否则经 `importCommitsToBranch()`（激活分支不动）。 */
  async #importInto(
    checkout: TeamCommitCheckout,
    branchId: string,
    commits: readonly CommitExchangeRecord[]
  ): Promise<CommitImportResult> {
    const { workingTree } = this.#options;
    const status = await workingTree.status();
    if (status.branchId === branchId) return workingTree.importCommits(commits, credentialsOf(status));
    const target = branchIn(await checkout.branchSummary(branchId), branchId);
    return checkout.importCommitsToBranch(branchId, commits, { expectedHeadRevision: target.headRevision });
  }

  /**
   * 已导入各页的压缩合并对上的本机分支标为已合并：未提交的条目或分支头不是服务端的头即还有未推送修改；被合并的是当前分支且没有
   * 未推送修改时切回主干分支（主干分支已经快进到这次合并）。一条都对不上时什么都不读。
   */
  async #settle(
    checkout: TeamCommitCheckout,
    landing: TeamCommitLandingOptions,
    squashes: readonly TeamSquashMerge[]
  ): Promise<readonly TeamCommitMergedBranch[]> {
    const tracked = new Map(landing.branches.map(branch => [branch.ref, branch] as const));
    const hits = squashes.flatMap(squash => {
      const branch = tracked.get(squash.sourceRef);
      return branch === undefined ? [] : [{ squash, branch }];
    });
    if (hits.length === 0) return [];
    const summary = await checkout.branchSummary(landing.trunkBranch);
    const states = hits.map(({ squash, branch }) => {
      const local = branchIn(summary, branch.branchId);
      const unpushed = local.entryCount > 0 || local.headCommitId !== branch.remoteHead;
      return { squash, branch, unpushed, back: local.activated && !unpushed };
    });
    if (states.some(state => state.back)) await checkout.switchBranch(landing.trunkBranch);
    return states.map(({ squash, branch, unpushed, back }) => ({
      branchId: branch.branchId,
      ref: branch.ref,
      pullId: squash.pullId,
      candidateId: squash.candidateId,
      commitId: squash.commitId,
      sourceHead: squash.sourceHead,
      unpushed,
      returned: back
    }));
  }
}
