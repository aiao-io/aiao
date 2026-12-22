/**
 * @fileoverview 平台扩展的规则与附表要的 Admin 事实从哪里来（ADMIN-US-290 阶段 E2，判据 C24）：分支的登记行、讨论、数据模式清单、用量、合并的
 * 拦截项要看的行。规则与附表只认 {@link HookFacts}，有两份来处：
 * - {@link storedFacts}：每次都去读。接替登记里的改指来源与平台只读的接口用它，那里没有守卫先读过；
 * - {@link guardedFacts}：平台的命令入口上，守卫在同一次尝试里已经读过这些行，从那里取，不再往返。取的都是守卫读过之后到提交之前别的命令
 *   改不了的行：变更请求的命令持有团队行与变更请求行，推送持有来源分支的引用；写下之后不变的预览也在其中。推送不持有的（配额与用量）由收尾
 *   在最后重读时再判一次。守卫没读过的照旧去读。
 */
import type { TeamPull, TeamReview } from '@aiao/rx-plugin-team';
import type { TeamPullHookContext } from '@aiao/rx-plugin-team/server';
import type { SchemaManifest, Thread, Workspace } from '../model.js';
import {
  blockingReviewOf,
  type AdminAppStore,
  type AdminCommandStore,
  type LineageFacts,
  type TeamTaskRow,
  type TxScratch
} from './team-app-store.js';
import { branchOf, schemaOf, taskOf, workbenchOf } from './team-hook-reads.js';

/** 配额判定要的三项（`quota.ts` 的 `quotaGuard()`）。 */
export type UsageFacts = Pick<Workspace, 'quota' | 'usage' | 'memberUsage'>;

/** 规则与附表要的 Admin 事实，见文件说明。交出的都不得改。 */
export interface HookFacts {
  /** 分支的登记与状态行；没有登记是内部错误 */
  task(taskId: string): Promise<TeamTaskRow>;
  /** 分支此刻的头；没有引用为 `null` */
  head(sourceRef: string): Promise<string | null>;
  /** 分支名下全部变更请求（任何状态）的标识 */
  pulls(sourceRef: string): Promise<readonly string[]>;
  /** 一条变更请求上的全部讨论，按创建的先后 */
  threads(pullId: string): Promise<readonly Thread[]>;
  /** 工作台当前的数据模式清单；`version` 是刚生成或正要合并的预览绑定的那一版，就是当前的 */
  schema(version: number): Promise<SchemaManifest>;
  /** 工作台的配额与用量、这个写入者的分支用量 */
  usage(userId: string): Promise<UsageFacts>;
  /**
   * 判定合并拦截项要看的行（{@link AdminCommandStore.lineage}）；`reviews` 是平台此刻读到的这条变更请求的审核记录，按写入的先后，连同一条
   * 命令里刚写的
   */
  lineage(pull: Pick<TeamPull, 'pullId' | 'sourceRef'>, reviews: readonly TeamReview[]): Promise<LineageFacts>;
  /** 一份预览存下的检查有几条；附表还没写（同一条组合命令里刚生成）为 `null` */
  checks(candidateId: string): Promise<number | null>;
}

/** 读这些事实用到的上下文：各个钩子的上下文都满足它。 */
export type FactsContext = Pick<TeamPullHookContext<AdminAppStore>, 'app' | 'reads' | 'partition'>;

/**
 * 平台交来的 Admin 存储总带着 {@link AdminCommandStore} 的读法，钩子的类型里却只写着 {@link AdminAppStore}。两个接口合成一个之后删掉。
 *
 * @param app - 钩子拿到的 Admin 存储
 * @returns 同一个存储
 */
export function fullStore(app: AdminAppStore): AdminCommandStore {
  if (!('lineage' in app)) throw new Error('a read hook got an Admin store without the reads of a whole command');
  return app as AdminCommandStore;
}

/**
 * 每次都去读的一份。
 *
 * @param context - 钩子的上下文
 * @returns 见 {@link HookFacts}
 */
export function storedFacts({ app, reads, partition }: FactsContext): HookFacts {
  return {
    task: taskId => taskOf(app, partition, taskId),
    head: sourceRef => reads.readHead(partition, sourceRef),
    pulls: sourceRef => app.pullIdsOf(partition, sourceRef),
    threads: pullId => app.threads(partition, [pullId]),
    schema: () => schemaOf(app, reads, partition),
    usage: async userId => {
      const { quota, usage } = await workbenchOf(app, partition);
      return { quota, usage, memberUsage: { [userId]: await app.memberUsage(partition, userId) } };
    },
    lineage: ({ sourceRef }) => fullStore(app).lineage(partition, branchOf(sourceRef)),
    checks: async candidateId => {
      const meta = (await app.candidateMeta(partition, [candidateId]))[candidateId];
      return meta === undefined ? null : meta.checks.length;
    }
  };
}

/** 守卫按来源链读过的状态里，判定合并拦截项要看的行；`fresh` 是守卫读过之后这条命令自己写下的审核记录，排在最后。 */
const lineageIn = (before: Workspace, fresh: LineageFacts['reviews']): LineageFacts => ({
  tasks: Object.values(before.tasks),
  prs: Object.values(before.prs),
  reviews: [...before.reviews, ...fresh],
  threads: Object.values(before.threads).filter(thread => thread.required && !thread.resolved)
});

/**
 * 从守卫读过的状态里取的一份；守卫没有跑过（平台只读的接口）就是 {@link storedFacts}。
 *
 * @param context - 钩子的上下文
 * @param scratch - 这次尝试的暂存
 * @returns 见 {@link HookFacts}
 */
export function guardedFacts(context: FactsContext, { before, lineage }: TxScratch): HookFacts {
  const stored = storedFacts(context);
  if (before === null) return stored;
  const taskIn = (taskId: string) => (Object.hasOwn(before.tasks, taskId) ? before.tasks[taskId] : null);
  return {
    task: async taskId => taskIn(taskId) ?? stored.task(taskId),
    head: async sourceRef => taskIn(branchOf(sourceRef))?.head ?? stored.head(sourceRef),
    // 只有推送问自己的那条分支：名下的都读过，其间多出来的由收尾重读之后核对
    pulls: async sourceRef =>
      Object.values(before.prs)
        .filter(pr => pr.taskId === branchOf(sourceRef))
        .map(pr => pr.id),
    // 守卫读过要重算预览的那条变更请求的全部讨论；这条命令新建的还没有讨论
    threads: async pullId => Object.values(before.threads).filter(thread => thread.prId === pullId),
    schema: async version => (version === before.schemaVersion ? before.schema : stored.schema(version)),
    usage: async () => before,
    lineage: async (pull, reviews) => {
      if (lineage !== true) return stored.lineage(pull, reviews);
      const known = before.reviews.filter(review => review.prId === pull.pullId).length;
      const fresh = reviews.slice(known).map(review => blockingReviewOf(pull.pullId, review));
      return lineageIn(before, fresh);
    },
    checks: async candidateId =>
      Object.hasOwn(before.candidates, candidateId) ?
        before.candidates[candidateId].checks.length
      : stored.checks(candidateId)
  };
}
