import {
  AiaoRxChange,
  EntityLocalRemovedEvent,
  getEntityMetadata,
  type AiaoRxEntityId,
  type AiaoRxEntityLocalRemovedEventData
} from '@aiao/rx';
import type { AiaoRxAdapterPGlite } from './AiaoRxAdapterPGlite.js';

/**
 * 不写变更日志的实体删行之后补派删除事件（US-222）。
 *
 * @param adapter - 删行用的适配器：事务门面上挂到所属事务，提交后才派、回滚丢弃；适配器自身上当场派
 * @param entities - 刚删掉的实体（删行时手里就有的那几个）
 * @param recordAt - 事件时间
 *
 * @remarks
 * 写变更日志的实体，删除事件由变更行推导，带着 `inversePatch`。不写的表里，分支表与迁移表只有 `NOTIFY` 给的行号，
 * `handle_rx_change` 按行号回查行再派——删除时行已经没了，回查为空，活查询收不到（删分支之后分支列表照旧列着它）；
 * 其余的表连行号都没有。
 * 删行的三条路（批量写入、仓库的单删、`removeMany`）手上都有被删的实体，直接派。`NOTIFY` 那条路因此跳过这些表的删除，
 * 不再自己派。
 *
 * 事件在删行这一刻组好（`inversePatch` 是删行时的快照），什么时候派交给 {@link AiaoRxAdapterPGlite.dispatchAfterCommit}：
 * PGlite 不派核心的事务事件，核心不会把事务里派的事件排进队列（INC-002）。删完当场派的话，事务随后回滚、
 * 或 COMMIT 报延迟外键违约，行还在而删除已经通知出去了。
 *
 * 变更日志表自己除外：它的删除来自压缩与删分支，影响历史视图，不在这条修复里。
 */
export const dispatchUnloggedRemovals = (
  adapter: Pick<AiaoRxAdapterPGlite, 'dispatchAfterCommit'>,
  entities: Iterable<object>,
  recordAt: Date
): void => {
  const changeMetadata = getEntityMetadata(AiaoRxChange);
  const events: AiaoRxEntityLocalRemovedEventData[] = [];
  for (const entity of entities) {
    const metadata = getEntityMetadata(entity);
    if (metadata.log !== false || metadata === changeMetadata) continue;
    events.push({
      namespace: metadata.namespace,
      entity: metadata.name,
      type: 'DELETE',
      id: (entity as { id: AiaoRxEntityId }).id,
      patch: null,
      inversePatch: { ...entity },
      recordAt
    });
  }
  if (events.length > 0) adapter.dispatchAfterCommit(new EntityLocalRemovedEvent(events));
};
