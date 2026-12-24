import { adminSignalOf } from '../team-signal.js';

/**
 * 集成用例读广播时的写法（ADMIN-US-290 阶段 E1）：Admin 的失效通知改在平台的团队私有频道 `rx:team:<团队>` 上发（编码见
 * `team-signal.ts`），撤权事件由平台成员表上的触发器发（带平台的团队修订号与 `keepsRead`）。用例原来按阶段 E1 之前
 * `collab:<团队>:<应用>` 的形状比对（金样照旧）：这里把团队频道上这个工作台的广播解码回那个形状。只给用例用。
 */

/** 团队私有频道名（平台 `teamChannelTopic()` 的写法）。 */
export const teamTopic = (teamId: string) => `rx:team:${teamId}`;

/** 一条广播：事件与载荷（`realtime.messages` 的两列）。 */
export interface BroadcastRow {
  readonly event: string;
  readonly payload: Record<string, unknown>;
}

/**
 * 团队频道上这个工作台的广播解码回阶段 E1 之前的形状：Admin 的 `changed` 是 `{revision, kinds, prIds, noticeUserIds}`；平台的 `revoked`
 * 只留失去 read 的成员 `{revision, userIds}`（只被降级的那一条不出现），修订号取同一批里 Admin 失效通知的修订号（成员触发器与 Admin 的
 * 修订号在同一个事务里各加一，平台的团队修订号不比）。平台自己的 `changed`（成员、PR、引用等）与别的应用的 Admin 事件不出现。
 *
 * @param rows - 一批广播（同一步写下的）
 * @param appId - 工作台所在的应用
 * @returns 解码之后的广播，顺序同输入
 */
export function adminBroadcastsOf(rows: readonly BroadcastRow[], appId: string): BroadcastRow[] {
  const changed = rows.flatMap(row => {
    if (row.event !== 'changed') return [];
    const { revision, kinds, ids } = row.payload;
    const signal = adminSignalOf(
      { revision: typeof revision === 'number' ? revision : null, kinds: kinds as string[], ids: ids as string[] },
      appId
    );
    return signal ? [signal] : [];
  });
  const adminRevision = Math.max(0, ...changed.map(signal => signal.revision));
  const out: BroadcastRow[] = changed.map(signal => ({ event: 'changed', payload: { ...signal } }));
  for (const row of rows) {
    if (row.event !== 'revoked') continue;
    const kept = (row.payload['keepsRead'] as string[] | undefined) ?? [];
    const lost = (row.payload['userIds'] as string[]).filter(id => !kept.includes(id));
    if (lost.length > 0) out.push({ event: 'revoked', payload: { revision: adminRevision, userIds: lost } });
  }
  return out;
}
