import { AiaoRx, AiaoRxPluginBase, getEntityMetadata, IAiaoRxPlugin, Plugin, type EntityType } from '@aiao/rx';
import type { WorkingTreeManager } from '@aiao/rx-plugin-working-tree';
import type { LifecycleScope } from '@aiao/utils';
import type { SupabaseClient } from '@supabase/supabase-js';
import { assertTeamPresenceFields, TeamChannel } from './channel.js';
import type { TeamCommitPartition } from './commit-protocol.js';
import { TeamCommitSync, type TeamCommitCheckout } from './commit-sync.js';
import { TeamCommitClient } from './commits.js';
import { TeamMembersClient } from './members.js';
import { TeamPullClient, TeamPullSession } from './pulls.js';
import { TeamReviewInbox } from './review-inbox.js';
import type { TeamSession } from './types.js';

/**
 * 实体的写入模式：`pr-only` 只经数据 PR 改变共享数据（US-322），`direct` 是其余实体（日志同步与 RLS 直写，或只在本机）。
 *
 * @public
 */
export type TeamWriteMode = 'pr-only' | 'direct';

/**
 * 「仅经 PR」的声明（US-322）。
 *
 * @public
 */
export interface TeamPrOnlyOptions {
  /** 仅经 PR 的实体：本地写只进任务分支的工作树，经提交交换上传、经数据 PR 合并进主干；它们不能走日志同步 */
  readonly entities: readonly EntityType[];
  /** 主干引用名（与工作台登记的一致），默认 `main` */
  readonly trunk?: string;
}

/** {@link aiaoRxPluginTeam} 的选项。 */
export interface AiaoRxPluginTeamOptions {
  /** 以当前用户身份连接的 Supabase 客户端（与 Supabase 适配器用同一个）。 */
  supabase: SupabaseClient;
  /**
   * 提交交换的命令入口（US-321）：地址（Edge Function 为 `<SUPABASE_URL>/functions/v1/<函数名>`），以及可选的取令牌方式
   * （缺省读 `supabase.auth.getSession()`）与 fetch。不给时 {@link AiaoRxPluginTeam.commitSync} 不可用。
   */
  commands?: {
    url: string;
    accessToken?: () => Promise<string | null | undefined>;
    fetch?: typeof globalThis.fetch;
  };
  /**
   * 仅经 PR 的实体（US-322）。声明了的实体在本库上的生效同步配置（`rx.entitySync`：实例覆盖 > 装饰器 > 数据库默认）不能有远端
   * （推送与离线重放都不会带上它们）；本库推送到主干在发出之前就被拒，主干只经数据 PR 的合并推进。
   */
  prOnly?: TeamPrOnlyOptions;
  /**
   * 应用登记的在线字段（US-343，如 `['prId', 'branchId']`）：交给 {@link AiaoRxPluginTeam.channel} 打开的每个频道，
   * `view()` 带上它们一并上报，在线列表的每个会话带 `fields`，发送前与接收后都按它过滤（未登记的字段、超长的值整条丢弃）。
   * 至多 16 个、不重复，每个以字母开头、只含字母数字与下划线。不给时与之前相同。
   */
  presenceFields?: readonly string[];
}

/**
 * 仅经 PR 的实体必须只在本机：生效同步配置里有远端，推送与离线重放就会带着它们直写共享数据。
 * 按本实例的解析器判（继承的数据库默认、`syncOverrides` 与装饰器同一口径），不回读装饰器上的 `sync`。
 */
function assertLocalOnly(rx: AiaoRx, entity: EntityType): string {
  const metadata = getEntityMetadata(entity);
  if (rx.entitySync.resolve(entity)?.remote !== undefined)
    throw new Error(
      `aiaoRxPluginTeam: ${metadata.namespace}.${metadata.name} is declared pr-only and must not sync to a remote (its effective sync on this database has a remote)`
    );
  return `${metadata.namespace}.${metadata.name}`;
}

/**
 * 团队插件：成员与邀请命令的客户端，以及团队私有频道。
 *
 * @remarks
 * 经 {@link AiaoRxPluginTeam.channel} 打开的频道收到点名本会话成员的撤权事件时（只被降级、仍持有 read 的也算），插件立即调
 * `rx.grants.refresh()` 重读授权快照（Supabase 适配器读 `rx_caller_grants()`，被撤掉的作用域与权限随之消失）；
 * 刷新失败（离线等）只记日志，下一次同步进门时核心照常再读。断开连接时插件离开它打开的全部频道（只离开、不结束：
 * 重新连接后可以再 `join()`）。配了命令入口（`commands`）时，{@link AiaoRxPluginTeam.commitSync} 把本库的工作树与
 * 服务端的提交图接起来（US-321），{@link AiaoRxPluginTeam.pull} 给出数据 PR 的会话（US-322）；声明了仅经 PR 的实体时
 * （`prOnly`），推送到主干在发出之前就被拒。拿实例走 `rx.getPlugins('team')`。
 *
 * @example
 * ```ts
 * rx.use(aiaoRxPluginTeam, { supabase });
 * const [team] = rx.getPlugins('team') as AiaoRxPluginTeam[];
 * const channel = team.channel('acme', { userId, sessionId: crypto.randomUUID() });
 * channel.join();
 * ```
 */
export class AiaoRxPluginTeam extends AiaoRxPluginBase implements IAiaoRxPlugin {
  readonly #supabase: SupabaseClient;
  readonly #channels = new Set<TeamChannel>();
  readonly #prOnly: ReadonlySet<string>;
  readonly #presenceFields: readonly string[];
  /** 作用域式生命周期：断开连接时离开打开的频道。 */
  readonly lifecycle = 'scoped' as const;
  /** 插件名。 */
  name: Uncapitalize<string> = 'team';
  /** 成员与邀请命令的客户端。 */
  readonly members: TeamMembersClient;
  /** 提交交换的客户端（上传、下载与读头）；没配命令入口时为 `null`。 */
  readonly commits: TeamCommitClient | null;
  /** 数据 PR 的客户端（US-322）；没配命令入口时为 `null`。 */
  readonly pulls: TeamPullClient | null;
  /** 主干引用名（仅经 PR 的声明里的，默认 `main`）。 */
  readonly trunk: string;

  /**
   * @param rx - 宿主实例
   * @param options - Supabase 客户端、命令入口、仅经 PR 的声明与登记的在线字段
   * @throws Error 没有传 Supabase 客户端；仅经 PR 的实体在本库上的生效同步配置有远端；登记的在线字段名不合规
   */
  constructor(rx: AiaoRx, options: AiaoRxPluginTeamOptions | undefined) {
    super(rx);
    if (!options?.supabase)
      throw new Error('aiaoRxPluginTeam needs { supabase }: the client the Supabase adapter uses');
    const supabase = options.supabase;
    this.#supabase = supabase;
    this.members = new TeamMembersClient(supabase);
    this.commits = options.commands ? new TeamCommitClient({ supabase, ...options.commands }) : null;
    const accessToken =
      options.commands?.accessToken ?? (async () => (await supabase.auth.getSession()).data.session?.access_token);
    this.pulls =
      options.commands ?
        new TeamPullClient({ url: options.commands.url, accessToken, fetch: options.commands.fetch })
      : null;
    this.#prOnly = new Set((options.prOnly?.entities ?? []).map(entity => assertLocalOnly(rx, entity)));
    this.trunk = options.prOnly?.trunk ?? 'main';
    this.#presenceFields = options.presenceFields ?? [];
    assertTeamPresenceFields(this.#presenceFields);
  }

  /** 断开连接时离开本插件打开的全部频道；频道不结束，重新连接后再加入的，下一次断开照样离开。 */
  install(scope: LifecycleScope): void {
    scope.acquire(
      () => () => {
        for (const channel of this.#channels) channel.leave();
      },
      'team:channels'
    );
  }

  /**
   * 打开一个团队的私有频道（还没加入，调 `join()` 加入），带上插件选项登记的在线字段；收到点名本会话成员的撤权事件时
   * （只被降级的也算）重读授权快照。
   *
   * @param teamId - 团队标识
   * @param session - 当前用户与本页面的会话标识
   * @returns 团队频道
   */
  channel(teamId: string, session: TeamSession): TeamChannel {
    const channel = new TeamChannel(this.#supabase, {
      teamId,
      session,
      presenceFields: this.#presenceFields,
      onRevoked: () => {
        this.rx.grants.refresh().catch((error: unknown) => {
          console.warn('[AiaoRX] team: refreshing grants after a revocation failed', error);
        });
      }
    });
    this.#channels.add(channel);
    // 应用自己结束（dispose）的频道不能再加入：它的状态流结束时插件就不再持有它，断开连接也不再碰它
    channel.state$.subscribe({ complete: () => this.#channels.delete(channel) });
    return channel;
  }

  /**
   * 本库的工作树与一个分区的服务端提交图之间的交换（推送当前分支的新提交、拉取一条引用的新提交）。
   * 本库装了历史插件时一并给出本机的分支操作（US-336），拉主干时可以带 `landing` 落地压缩合并。
   *
   * @param partition - 分区：团队 × 应用
   * @returns 提交交换（状态流给三端的 `useTeamCommitSync` 订阅）
   * @throws Error 没配命令入口（`commands`），或本库没装工作树插件
   */
  commitSync(partition: TeamCommitPartition): TeamCommitSync {
    if (!this.commits) throw new Error('aiaoRxPluginTeam needs { commands: { url } } for commit exchange');
    if (!('workingTree' in this.rx)) throw new Error('commit exchange needs aiaoRxPluginWorkingTree on this database');
    const protectedRef = this.#prOnly.size > 0 ? this.trunk : undefined;
    const { workingTree } = this.rx;
    const checkout = this.#checkout(workingTree);
    return new TeamCommitSync({ client: this.commits, partition, workingTree, protectedRef, ...checkout });
  }

  /**
   * 实体的写入模式（US-322）。
   *
   * @param entity - 实体
   * @returns 声明为仅经 PR 时为 `pr-only`，否则 `direct`
   */
  writeModeOf(entity: EntityType): TeamWriteMode {
    const metadata = getEntityMetadata(entity);
    return this.#prOnly.has(`${metadata.namespace}.${metadata.name}`) ? 'pr-only' : 'direct';
  }

  /**
   * 一个数据 PR 的会话（US-322）：读它、按它的状态发命令，状态流给三端的 `useTeamPull` 订阅。
   *
   * @param partition - 分区：团队 × 应用
   * @param pullId - PR；`null` 表示还没有，由会话的 `submit()` 或 `mergeBranch()` 建出（US-338）
   * @returns 会话（还没读，调 `refresh()` 读）
   * @throws Error 没配命令入口（`commands`）
   */
  pull(partition: TeamCommitPartition, pullId: string | null): TeamPullSession {
    if (!this.pulls) throw new Error('aiaoRxPluginTeam needs { commands: { url } } for data pull requests');
    return new TeamPullSession({ client: this.pulls, partition, pullId });
  }

  /**
   * 一个分区里当前用户的审核收件箱（US-342）：能批准、尚未批准的打开着的 PR，状态流给三端的 `useTeamReviewInbox` 订阅。
   *
   * @param partition - 分区：团队 × 应用
   * @returns 收件箱（还没读，调 `refresh()` 读）
   * @throws Error 没配命令入口（`commands`）
   */
  inbox(partition: TeamCommitPartition): TeamReviewInbox {
    if (!this.pulls) throw new Error('aiaoRxPluginTeam needs { commands: { url } } for the review inbox');
    return new TeamReviewInbox({ client: this.pulls, partition });
  }

  /** 本机的分支操作：工作树的导入与汇总，加上历史插件的切换分支；没装历史插件时不给。 */
  #checkout(workingTree: WorkingTreeManager): { readonly checkout?: TeamCommitCheckout } {
    if (!('versionManager' in this.rx)) return {};
    const { versionManager } = this.rx;
    return {
      checkout: {
        importCommitsToBranch: (branchId, commits, options) =>
          workingTree.importCommitsToBranch(branchId, commits, options),
        branchSummary: baseBranchId => workingTree.branchSummary(baseBranchId),
        switchBranch: branchId => versionManager.switchBranch(branchId)
      }
    };
  }
}

/**
 * 团队插件工厂。
 *
 * @param db - 宿主实例
 * @param options - Supabase 客户端
 *
 * @example
 * ```ts
 * import { aiaoRxPluginTeam } from '@aiao/rx-plugin-team';
 *
 * rx.use(aiaoRxPluginTeam, { supabase });
 * ```
 */
export const aiaoRxPluginTeam: Plugin<AiaoRxPluginTeamOptions> = (db: AiaoRx, options?: AiaoRxPluginTeamOptions) =>
  new AiaoRxPluginTeam(db, options);
