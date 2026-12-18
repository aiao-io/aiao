import { AiaoRx, AiaoRxPluginBase, IAiaoRxPlugin, Plugin } from '@aiao/rx';
import type { LifecycleScope } from '@aiao/utils';
import type { SupabaseClient } from '@supabase/supabase-js';
import { TeamChannel } from './channel.js';
import { TeamMembersClient } from './members.js';
import type { TeamSession } from './types.js';

/** {@link aiaoRxPluginTeam} 的选项。 */
export interface AiaoRxPluginTeamOptions {
  /** 以当前用户身份连接的 Supabase 客户端（与 Supabase 适配器用同一个）。 */
  supabase: SupabaseClient;
}

/**
 * 团队插件：成员与邀请命令的客户端，以及团队私有频道。
 *
 * @remarks
 * 经 {@link AiaoRxPluginTeam.channel} 打开的频道收到点名本会话成员的撤权事件时，插件立即调 `rx.grants.refresh()` 重读授权快照
 * （Supabase 适配器读 `rx_caller_grants()`，被撤掉的作用域随之消失）；刷新失败（离线等）只记日志，下一次同步进门时核心照常再读。
 * 断开连接时插件离开它打开的全部频道。拿实例走 `rx.getPlugins('team')`。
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
  /** 作用域式生命周期：断开连接时离开打开的频道。 */
  readonly lifecycle = 'scoped' as const;
  /** 插件名。 */
  name: Uncapitalize<string> = 'team';
  /** 成员与邀请命令的客户端。 */
  readonly members: TeamMembersClient;

  /**
   * @param rx - 宿主实例
   * @param options - Supabase 客户端
   * @throws Error 没有传 Supabase 客户端
   */
  constructor(rx: AiaoRx, options: AiaoRxPluginTeamOptions | undefined) {
    super(rx);
    if (!options?.supabase)
      throw new Error('aiaoRxPluginTeam needs { supabase }: the client the Supabase adapter uses');
    this.#supabase = options.supabase;
    this.members = new TeamMembersClient(options.supabase);
  }

  /** 断开连接时离开本插件打开的全部频道。 */
  install(scope: LifecycleScope): void {
    scope.acquire(
      () => () => {
        for (const channel of this.#channels) channel.dispose();
        this.#channels.clear();
      },
      'team:channels'
    );
  }

  /**
   * 打开一个团队的私有频道（还没加入，调 `join()` 加入）；收到点名本会话成员的撤权事件时重读授权快照。
   *
   * @param teamId - 团队标识
   * @param session - 当前用户与本页面的会话标识
   * @returns 团队频道
   */
  channel(teamId: string, session: TeamSession): TeamChannel {
    const channel = new TeamChannel(this.#supabase, {
      teamId,
      session,
      onRevoked: () => {
        this.rx.grants.refresh().catch((error: unknown) => {
          console.warn('[AiaoRX] team: refreshing grants after a revocation failed', error);
        });
      }
    });
    this.#channels.add(channel);
    return channel;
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
