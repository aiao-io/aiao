import { TeamChannel, type TeamChannelState, type TeamChannelStatus, type TeamPresence } from '@aiao/rx-plugin-team';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Subscription } from 'rxjs';
import type { Presence, WorkspaceSignal } from '../model.js';
import { adminSignalOf } from '../team-signal.js';

/**
 * 频道状态：已订阅（首次或断线重连后）、订阅被拒、加入超时，或加入之后被服务端关闭（平台的频道正在换一个新频道重新加入）。
 */
export type FeedStatus = 'SUBSCRIBED' | 'CHANNEL_ERROR' | 'TIMED_OUT' | 'CLOSED';
/** 频道上发生的事：失效通知、失去 read 的成员、在线会话的最新全集与频道状态变化。 */
export interface FeedEvents {
  changed(signal: WorkspaceSignal): void;
  /** 失去 read 的成员（撤权事件里只被降级、仍持有 read 的不在其中）；点名本人即被移出工作台 */
  revoked(userIds: string[]): void;
  presence(sessions: Presence[]): void;
  status(status: FeedStatus): void;
}
/** 本页面上报的位置：正在查看的变更请求与记录、所在的已登记分支；没有的为 null。 */
export type PresenceContext = Pick<Presence, 'prId' | 'recordId' | 'branchId'>;
/** 上报在线状态的会话：当前用户与本页面的会话标识（也是 Presence 的键）。 */
export interface FeedSession {
  userId: string;
  sessionId: string;
}

/**
 * Admin 在平台在线信息里登记的字段（US-343）：所在的应用、正在看的变更请求与所在的已登记分支，记录用平台自带的 `recordId`。
 * 频道按团队，应用用来只留这个工作台的会话。
 */
const presenceFields = ['appId', 'prId', 'branchId'] as const;

/** 平台的在线会话换成 Admin 的形状。 */
const presenceOf = (session: TeamPresence): Presence => ({
  userId: session.userId,
  sessionId: session.sessionId,
  prId: session.fields?.['prId'] ?? null,
  recordId: session.recordId,
  branchId: session.fields?.['branchId'] ?? null
});

/**
 * 平台频道的状态对 Admin 的频道状态。加入之后被服务端关闭时平台先离开再加入，中间经过 `idle`：已加入之后的 `idle` 报 `CLOSED`；
 * 还没加入、首次加入中的不报。
 */
function statusOf(status: TeamChannelStatus, previous: TeamChannelStatus | undefined): FeedStatus | undefined {
  if (status === 'joined') return 'SUBSCRIBED';
  if (status === 'denied') return 'CHANNEL_ERROR';
  if (status === 'timed-out') return 'TIMED_OUT';
  return status === 'idle' && previous === 'joined' ? 'CLOSED' : undefined;
}

/**
 * 当前工作台的实时通道（ADMIN-US-290 阶段 E1）：平台的团队私有频道 `rx:team:<团队>`（{@link TeamChannel}），只有团队的可读成员能加入
 * （平台的频道策略按授权快照判定）。
 * - 广播 `changed`：Admin 的失效通知（命令提交后由 `admin_private.broadcast()` 经平台发出，修订号是 Admin 的版本行修订号，编码见
 *   `team-signal.ts`），只转交这个工作台的；平台自己的事件不转交（Admin 的每次写入都另有自己的失效通知）。
 * - 撤权 `revoked`：平台成员表上的触发器发出；只转交失去 read 的成员，平台随之把他们从在线列表去掉。
 * - Presence：本页面会话以会话标识为键上报所在的应用、当前查看的变更请求、记录与所在的已登记分支，不写数据库、不授予任何权限；每次
 *   （重新）订阅成功后重新上报。频道按团队，在线列表只留同一个应用的会话。加入之后被服务端关闭时平台自己换一个新频道重新加入。
 * 切换工作台、离线任务或退出时 {@link WorkspaceFeed.stop} 结束旧频道，旧频道迟到的回调一律丢弃。
 */
export class WorkspaceFeed {
  private channel?: TeamChannel;
  private subscriptions: Subscription[] = [];
  private appId: string | null = null;
  private context: PresenceContext = { prId: null, recordId: null, branchId: null };
  /**
   * 是否加入了频道：{@link WorkspaceFeed.start} 之后、{@link WorkspaceFeed.stop} 之前为 true——订阅还没成功、断线后客户端自己重试期间
   * 也是。离线进入工作台的页面没有加入过频道，恢复联网时据此补上（ADMIN-US-252）。
   */
  get active(): boolean {
    return !!this.channel;
  }
  constructor(
    private readonly auth: SupabaseClient,
    private readonly events: FeedEvents
  ) {}
  /** 加入工作台所在团队的频道并开始上报在线状态；先结束上一个频道。 */
  start(workspace: { teamId: string; appId: string }, session: FeedSession): void {
    this.stop();
    const channel = new TeamChannel(this.auth, { teamId: workspace.teamId, session, presenceFields });
    this.channel = channel;
    this.appId = workspace.appId;
    const here = (session: TeamPresence) => session.fields?.['appId'] === workspace.appId;
    let previous: TeamChannelState | undefined;
    this.subscriptions = [
      channel.state$.subscribe(state => {
        const status = state.status === previous?.status ? undefined : statusOf(state.status, previous?.status);
        if (status) this.events.status(status);
        if (previous && state.presence !== previous.presence)
          this.events.presence(state.presence.filter(here).map(presenceOf));
        previous = state;
      }),
      channel.changes$.subscribe(event => {
        const signal = adminSignalOf(event, workspace.appId);
        if (signal) this.events.changed(signal);
      }),
      channel.revocations$.subscribe(event => {
        const kept = event.keepsRead ?? [];
        const lost = event.userIds.filter(id => !kept.includes(id));
        if (lost.length > 0) this.events.revoked(lost);
      })
    ];
    this.report();
    channel.join();
  }
  /**
   * 本页面当前查看的变更请求与记录、所在的已登记分支（ADMIN-US-254 AC#2）：与上次上报不同才重新上报（尚未订阅成功时先记下，订阅成功后
   * 上报）。
   */
  view(context: PresenceContext): void {
    this.context = { prId: context.prId, recordId: context.recordId, branchId: context.branchId };
    this.report();
  }
  /** 离开频道（服务端随之移除本会话的在线状态，其他成员收到离开）并结束它，之后旧频道的回调不再生效。 */
  stop(): void {
    for (const subscription of this.subscriptions) subscription.unsubscribe();
    this.subscriptions = [];
    const channel = this.channel;
    this.channel = undefined;
    channel?.dispose();
  }
  private report(): void {
    const { prId, recordId, branchId } = this.context;
    this.channel?.view({ recordId, fields: { appId: this.appId, prId, branchId } });
  }
}
