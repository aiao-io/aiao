/**
 * @fileoverview 团队频道上的 Admin 失效通知（ADMIN-US-290 阶段 E1）：Admin 的 `changed` 改在平台的团队私有频道 `rx:team:<团队>` 上发，
 * 平台的载荷只有修订号、类别与标识（`public.rx_team_broadcast()` 只收这几项），Admin 的类别带 `admin:` 前缀，标识按 `app:`（工作台所在的
 * 应用）、`pr:`（行或详情有变化的变更请求）与 `notice:`（通知有变化的成员）区分。服务端的 `admin_private.broadcast()`（迁移
 * `202611180001_service_role.sql`）按同一口径编码，客户端的 `WorkspaceFeed` 与集成用例按这里解码。纯函数。
 */
import { signalKinds, type SignalKind, type WorkspaceSignal } from './model.js';

/** Admin 类别在团队频道上的前缀：与平台自己的类别（`members`、`pulls`、`refs` 等）分开。 */
const kindPrefix = 'admin:';
/** 团队频道上的一条变更通知（平台 `TeamChangeEvent` 的形状）。 */
export interface TeamSignalPayload {
  readonly revision: number | null;
  readonly kinds: readonly string[];
  readonly ids: readonly string[];
}

/**
 * Admin 的失效通知编码成团队频道上的载荷。
 *
 * @param signal - 失效通知（修订号是 Admin 的版本行修订号）
 * @param appId - 工作台所在的应用
 * @returns 平台载荷：类别加 `admin:` 前缀，标识依次是应用、变更请求与通知的收件人
 */
export function teamSignalPayload(
  signal: WorkspaceSignal,
  appId: string
): { revision: number; kinds: string[]; ids: string[] } {
  return {
    revision: signal.revision,
    kinds: signal.kinds.map(kind => `${kindPrefix}${kind}`),
    ids: [`app:${appId}`, ...signal.prIds.map(id => `pr:${id}`), ...signal.noticeUserIds.map(id => `notice:${id}`)]
  };
}

const known = (kind: string): kind is SignalKind => (signalKinds as readonly string[]).includes(kind);

/**
 * 团队频道上的一条变更通知解码成 Admin 的失效通知：只认带修订号、类别全是认识的 `admin:` 类别、标识里有这个应用的那些；
 * 平台自己的事件与别的应用的事件交回 undefined（Admin 照旧只按自己的修订号补齐）。
 *
 * @param event - 团队频道上的变更通知
 * @param appId - 当前工作台所在的应用
 * @returns Admin 的失效通知；不是这个工作台的 Admin 事件为 undefined
 */
export function adminSignalOf(event: TeamSignalPayload, appId: string): WorkspaceSignal | undefined {
  if (event.revision === null || event.kinds.length === 0) return undefined;
  const kinds = event.kinds.map(kind => (kind.startsWith(kindPrefix) ? kind.slice(kindPrefix.length) : ''));
  if (!kinds.every(known)) return undefined;
  const prIds: string[] = [];
  const noticeUserIds: string[] = [];
  let app = false;
  for (const id of event.ids) {
    if (id === `app:${appId}`) app = true;
    else if (id.startsWith('pr:')) prIds.push(id.slice(3));
    else if (id.startsWith('notice:')) noticeUserIds.push(id.slice(7));
    else return undefined;
  }
  return app ? { revision: event.revision, kinds, prIds, noticeUserIds } : undefined;
}
