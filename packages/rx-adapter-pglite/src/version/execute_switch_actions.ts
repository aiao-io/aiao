import {
  EntityLocalCreatedEvent,
  EntityLocalRemovedEvent,
  EntityLocalUpdatedEvent,
  getEntityType,
  toStorageConstraintViolationError,
  type AiaoRxChange,
  type AiaoRxEntityId,
  type AiaoRxEntityLocalCreatedEventData,
  type AiaoRxEntityLocalRemovedEventData,
  type AiaoRxEntityLocalUpdatedEventData,
  type EntityData,
  type EntityType,
  type WorktreeTableSet
} from '@aiao/rx';
import type { Results } from '@electric-sql/pglite';
import type { PGliteTransactionExecutor } from '../transaction/PGliteTransactionExecutor.js';

import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { getEntityObjectFromResult } from '../pglite.utils.js';
import { settleCommitted } from '../transaction/durability.js';
import { remove_entity_ids_from_cache, transaction_pglite_result } from '../transaction_pglite_result.js';
import { executeSwitchStatements } from './execute_switch_statements.js';
import { SwitchVersionSqlItem, SwitchVersionSqlResult } from './switch-result.interface.js';
import { withTriggersDisabled } from './with_triggers_disabled.js';

type EntityId = AiaoRxEntityId;
type SwitchEntity = EntityData & { id: EntityId; createdAt?: Date; updatedAt?: Date };
type SwitchEntityType = EntityType<object, SwitchEntity>;
type SwitchChange = SwitchVersionSqlItem['changes'] extends Map<EntityId, infer Change> ? Change : never;

const requireChange = (action: SwitchVersionSqlItem, id: EntityId): SwitchChange => {
  const change = action.changes.get(id);
  if (!change)
    throw new TypeError(`Missing switch change for ${action.metadata.namespace}.${action.metadata.name}:${id}`);
  return change;
};

const requirePatch = (patch: EntityData | null, label: string): EntityData => {
  if (!patch) throw new TypeError(`Missing ${label} patch`);
  return patch;
};

/**
 * 执行一项插入 / 更新并回填结果；存储约束违约归一后原样上抛。
 *
 * @remarks
 * 同步拉取遇本地约束拒绝远端行时，归一后的错误（CHECK / 区间排他）不被吞，消息点名实体与
 * 约束名（US-030「与既有写入路径的交互」）。冲突值取自本项的 patch。
 */
const applySwitchWrite = async (sink: AiaoRxAdapterPGlite, action: SwitchVersionSqlItem): Promise<void> => {
  try {
    action.successResults = await executeSwitchStatements(sink, action.sql);
  } catch (error) {
    throw toStorageConstraintViolationError(
      error,
      action.metadata,
      Array.from(action.changes.values()).map(change => change.patch ?? {})
    );
  }
};

/**
 * 按 删除 → 插入 → 更新 的顺序应用一组切换 SQL，并回填各自的结果。
 *
 * @param sink - **当前事务**的门面（见 {@link execute_switch_actions} 的说明）
 * @param switchAction - 已转换的 SQL 操作集合；`successResults` 就地写回
 *
 * @remarks
 * 声明了区间排他的实体，其更新项（`beforeInserts`）提到全部插入之前：「截止旧行 + 新开一行」
 * 一起重放时，先插新行就会经过重叠的中间态（US-030 AC#14，见核心 `exclusion-write-order`）。
 * undo / redo / 同步拉取与切分支（`switch_branch`）共用这一份，顺序只写一次。
 */
export async function applySwitchActions(
  sink: AiaoRxAdapterPGlite,
  switchAction: SwitchVersionSqlResult
): Promise<void> {
  for (const deleteAction of switchAction.deletes) {
    deleteAction.successResults = await executeSwitchStatements(sink, deleteAction.sql, deleteAction.params);
  }
  for (const updateAction of switchAction.updates.filter(action => action.beforeInserts)) {
    await applySwitchWrite(sink, updateAction);
  }
  for (const insertAction of switchAction.inserts) {
    await applySwitchWrite(sink, insertAction);
  }
  for (const updateAction of switchAction.updates.filter(action => !action.beforeInserts)) {
    await applySwitchWrite(sink, updateAction);
  }
}

export async function execute_switch_actions(
  adapter: AiaoRxAdapterPGlite,
  switchAction: SwitchVersionSqlResult,
  localChanges?: Omit<AiaoRxChange, 'id'>[],
  disableTriggers = false
): Promise<void> {
  void localChanges;
  // 用 runInTransaction 而非 transaction：调用方（如 merge_branch 的 normal 策略）
  // 可能已经开了事务把多次 mergeChanges 包起来，此时必须复用当前事务而不是再入队自锁。
  const committing = adapter.runInTransaction(async executor => {
    // ⚠️ 必须用回调收到的 executor 的**门面**，不能用闭包里的 `adapter`。
    // 从真实适配器进来时（`adapter.mergeChanges()` 直调），`runInTransaction` 会开一个事务并
    // 占住队列唯一槽位；此时闭包里的 `adapter.query()` 是外部调用，会重新入队排在自己身后 ——
    // 永久挂起。sqlite 侧的同名函数一直用的是回调参数 `tx`，所以没这个问题。
    const sink = (executor as PGliteTransactionExecutor).adapter;
    const apply = () => applySwitchActions(sink, switchAction);

    // 拉取回填摘、挂的是本实例这套表的触发器，只重挂、不碰分支表（US-314 B1.3，见 withTriggersDisabled）
    await (disableTriggers ? withTriggersDisabled(sink, sink.tableSet, apply) : apply());
  }, false);

  await settleCommitted(committing, () => dispatch_switch_events(adapter, switchAction));
}

/**
 * 发送 switch 操作对应的本地事件
 *
 * @param adapter - PGlite 适配器
 * @param switchAction - 已执行的切换 SQL
 * @param tableSet - 这批写落在哪套表上，缺省是派发时本实例挂的那套；事件按它打上表集标记（US-314 B2.3）
 */
export async function dispatch_switch_events(
  adapter: AiaoRxAdapterPGlite,
  switchAction: SwitchVersionSqlResult,
  tableSet: WorktreeTableSet = adapter.tableSet
): Promise<void> {
  for (const deleteAction of switchAction.deletes) {
    const entityType = getEntityType(deleteAction.metadata) as SwitchEntityType;
    const ids = Array.from(deleteAction.ids);
    remove_entity_ids_from_cache(adapter, entityType, ids);

    const metadata = deleteAction.metadata;
    const returnedEntities = await Promise.all(
      requireResults(deleteAction).rows.map(row => getEntityObjectFromResult(metadata, row, adapter.encryptionContext))
    );
    const returnedById = new Map<EntityId, EntityData>(
      returnedEntities.flatMap(entity => {
        const id = Reflect.get(entity, 'id');
        return typeof id === 'string' || typeof id === 'number' || typeof id === 'bigint' ?
            [[id, entity] as const]
          : [];
      })
    );
    const events: AiaoRxEntityLocalRemovedEventData<SwitchEntityType>[] = ids.map(id => {
      const change = requireChange(deleteAction, id);
      // 删除事件的 inversePatch 用 RETURNING 读回的删除时行，而不是历史的陈旧折叠快照：
      // switch 重写不回写历史（getSwitchUpdatedAt），历史 updatedAt 可能早于实际行，
      // 核心陈旧守卫会把带着旧快照的新鲜删除误判成乱序旧事件拦掉，活查询视图留下已删的行。
      const inversePatch = returnedById.get(id) ?? change.inversePatch;
      return {
        namespace: metadata.namespace,
        entity: metadata.name,
        type: 'DELETE',
        id,
        patch: null,
        inversePatch: requirePatch(inversePatch ?? null, 'DELETE inverse'),
        recordAt: new Date(),
        ...tableSet.eventTagOf(metadata)
      };
    });
    adapter.rx.dispatchEvent(new EntityLocalRemovedEvent(events));
  }

  for (const insertAction of switchAction.inserts) {
    const entityType = getEntityType(insertAction.metadata) as SwitchEntityType;
    const pgliteResult = convertResultsToPGliteExecuteResult(requireResults(insertAction));
    // 缓存实体上还有未保存的修改时逐字段避让、基线前移，不整行覆盖：整行覆盖会让一次已经发起、排在切换事务之后的
    // 保存成为空操作（与 SQLite 端 dispatch_switch_events 同口径，Admin 阶段 0 验证 V4）
    const result = await transaction_pglite_result(adapter, entityType, pgliteResult, true, true);
    const metadata = insertAction.metadata;

    const events: AiaoRxEntityLocalCreatedEventData<SwitchEntityType>[] = result.map(entity => {
      const change = requireChange(insertAction, entity.id);
      return {
        namespace: metadata.namespace,
        entity: metadata.name,
        type: 'INSERT',
        id: entity.id,
        patch: requirePatch(change.patch, 'INSERT') as SwitchEntity,
        inversePatch: null,
        recordAt: entity.createdAt ?? new Date(),
        ...tableSet.eventTagOf(metadata)
      };
    });
    adapter.rx.dispatchEvent(new EntityLocalCreatedEvent(events));
  }

  for (const updateAction of switchAction.updates) {
    const entityType = getEntityType(updateAction.metadata) as SwitchEntityType;
    const pgliteResult = convertResultsToPGliteExecuteResult(requireResults(updateAction));
    // 与上面 INSERT 同口径
    const result = await transaction_pglite_result(adapter, entityType, pgliteResult, true, true);
    const metadata = updateAction.metadata;

    const events: AiaoRxEntityLocalUpdatedEventData<SwitchEntityType>[] = result.map(entity => {
      const change = requireChange(updateAction, entity.id);
      return {
        namespace: metadata.namespace,
        entity: metadata.name,
        type: 'UPDATE',
        id: entity.id,
        patch: requirePatch(change.patch, 'UPDATE'),
        inversePatch: requirePatch(change.inversePatch, 'UPDATE inverse'),
        recordAt: entity.updatedAt ?? entity.createdAt ?? new Date(),
        ...tableSet.eventTagOf(metadata)
      };
    });
    adapter.rx.dispatchEvent(new EntityLocalUpdatedEvent(events));
  }
}

const requireResults = (action: SwitchVersionSqlItem): Results<Record<string, unknown>> => {
  if (!action.successResults) {
    throw new TypeError(`Switch SQL for ${action.metadata.namespace}.${action.metadata.name} has not been executed`);
  }
  return action.successResults;
};

function convertResultsToPGliteExecuteResult<T>(results: Results<T>): {
  rows: T[];
  rowsAffected: number;
  elapsed: number;
} {
  return {
    rows: results.rows,
    rowsAffected: results.affectedRows ?? results.rows.length,
    elapsed: 0
  };
}
