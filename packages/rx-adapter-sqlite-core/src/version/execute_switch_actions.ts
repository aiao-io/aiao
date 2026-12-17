import {
  AiaoRxChange,
  AiaoRxEntityId,
  AiaoRxEntityLocalCreatedEventData,
  AiaoRxEntityLocalRemovedEventData,
  AiaoRxEntityLocalUpdatedEventData,
  EntityData,
  EntityLocalCreatedEvent,
  EntityLocalRemovedEvent,
  EntityLocalUpdatedEvent,
  getEntityMetadata,
  getEntityType,
  toStorageConstraintViolationError,
  WorktreeTableSet
} from '@aiao/rx';
import type { AiaoRxAdapterSqliteBase } from '../AiaoRxAdapterSqliteBase.js';
import { get_sql_value, getEntityObjectFromResult, quote_sql_identifier } from '../sqlite-core.utils.js';
import { envelopePlaintextPatches } from '../system/encrypt-patch.js';
import { get_table_name_by_metadata } from '../table-name-resolver.js';
import { remove_entity_ids_from_cache, transaction_sqlite_result } from '../transaction_sqlite_result.js';
import {
  executeSqliteSelectStatements,
  executeSqliteStatements,
  type SqlStatementSink
} from './execute-sql-statements.js';
import type { SwitchVersionSqlItem, SwitchVersionSqlResult } from './switch-result.utils.js';
import { withTriggersDisabled } from './with_triggers_disabled.js';

/**
 * 执行一项插入 / 更新并回填 SELECT 结果；存储约束违约归一后原样上抛。
 *
 * @remarks
 * 同步拉取遇本地约束拒绝远端行时，归一后的错误（CHECK / 区间排他）不被吞，消息点名实体与
 * 约束名（US-030「与既有写入路径的交互」）。冲突值取自本项的 patch。
 */
async function applySwitchWrite(tx: SqlStatementSink, action: SwitchVersionSqlItem): Promise<void> {
  try {
    await executeSqliteStatements(tx, action.statements);
  } catch (error) {
    throw toStorageConstraintViolationError(
      error,
      action.metadata,
      Array.from(action.changes.values()).map(change => change.patch ?? {})
    );
  }
  action.successResults = await executeSqliteSelectStatements(tx, action.selectStatements);
}

/**
 * 按 删除 → 插入 → 更新 的顺序应用一组 SQL 操作，并回填各自的 SELECT 结果。
 *
 * @param tx - 当前事务的执行器
 * @param switchAction - 已转换的 SQL 操作集合；`successResults` 就地写回
 *
 * @remarks
 * 声明了区间排他的实体，其更新项（`beforeInserts`）提到全部插入之前：「截止旧行 + 新开一行」
 * 一起重放时，先插新行就会经过重叠的中间态（US-030 AC#14，见核心 `exclusion-write-order`）。
 *
 * 抽成独立函数是为了让触发器三明治（{@link withTriggersDisabled}）能整段包住它 ——
 * 内联在事务回调里会把嵌套顶到四层；切分支（`switch_branch`）也走这一份，顺序只写一次。
 */
export async function applySwitchActions(tx: SqlStatementSink, switchAction: SwitchVersionSqlResult): Promise<void> {
  for (const deleteAction of switchAction.deletes) {
    // 删除事件要用删除时行的真实状态（见 dispatch_switch_events）：在 DELETE 之前读回行。
    deleteAction.successResults = await executeSqliteSelectStatements(tx, deleteAction.selectStatements);
    await executeSqliteStatements(tx, deleteAction.statements);
  }
  for (const updateAction of switchAction.updates.filter(action => action.beforeInserts)) {
    await applySwitchWrite(tx, updateAction);
  }
  for (const insertAction of switchAction.inserts) {
    await applySwitchWrite(tx, insertAction);
  }
  for (const updateAction of switchAction.updates.filter(action => !action.beforeInserts)) {
    await applySwitchWrite(tx, updateAction);
  }
}

/**
 * 执行 SwitchVersionSqlResult 中的 SQL 操作并发送事件
 *
 * @param adapter - SQLite adapter 实例
 * @param switchAction - 已转换的 SQL 操作集合
 * @param disableTriggers - 是否禁用触发器（用于 pull 等操作，避免创建 AiaoRxChange）
 * @param localChanges - pull 场景下需要记录到 AiaoRxChange 表的变更
 */
export async function execute_switch_actions(
  adapter: AiaoRxAdapterSqliteBase,
  switchAction: SwitchVersionSqlResult,
  disableTriggers = false,
  localChanges?: Omit<AiaoRxChange, 'id'>[]
): Promise<void> {
  // 1. 在单个事务中执行所有 SQL 操作，保证原子性。
  //    用 runInTransaction 而非 transaction：调用方（如 merge_branch 的 normal 策略）
  //    可能已经开了事务把多次 mergeChanges 包起来，此时必须复用当前事务而不是再入队自锁。
  //
  //    disableTriggers 的「删触发器 → 应用变更 → 重建触发器」必须同事务完成：
  //    拆到第二次 runInTransaction / getCurrentBranch 会在 C2 嵌套事务下自死锁
  //    （见 readCurrentBranchId 注释）。
  await adapter.runInTransaction(async tx => {
    const applyActions = () => applySwitchActions(tx, switchAction);
    if (!disableTriggers) {
      await applyActions();
      return;
    }
    await withTriggersDisabled(adapter, tx, async () => {
      await applyActions();
      // 触发器被禁用时，pull 带进来的变更由调用方显式给出，手动补写 AiaoRxChange 记录
      if (localChanges?.length) {
        await tx.execute(await buildLocalChangesSql(adapter, localChanges));
      }
    });
  }, false);

  // 2. 发事件通知 UI 更新。
  //
  //    这里**不能**读成「已经提交了，随便做副作用」：上面用的是 runInTransaction，
  //    嵌套场景（merge_branch 的 normal 策略把多次 mergeChanges 包在一个外层事务里）下它映射成
  //    `executor.run()`，回调一返回就 resolve，外层事务的 COMMIT 还没发出。
  //
  //    事件本身是安全的 —— 它们经 `rx.dispatchEvent`，而 AiaoRx 在事务打开期间会把非事务事件
  //    压进当前事务上下文的队列，COMMIT 时才真正 emit、ROLLBACK 时丢弃
  //    （见 packages/rx/src/rx.transaction.ts）。所以顺序上不需要在这里等提交。
  //
  //    但 dispatch_switch_events 里还有**不走事件、立即生效**的两笔身份缓存写：
  //    remove_entity_ids_from_cache 与 transaction_sqlite_result 的 hydrate。它们不受那个队列
  //    保护，外层事务事后回滚不会撤销。这与 rx_adapter_mutations 在事务内直接改缓存
  //    是同一套既定姿态（缓存急切更新、回滚不回退），不是本函数特有的问题；
  //    要改得整条写入路径一起改。**新增副作用前先确认它属于哪一类。**
  await dispatch_switch_events(adapter, switchAction);
}

/**
 * 发送 switch 操作对应的本地事件
 *
 * @param adapter - SQLite 适配器
 * @param switchAction - 已执行的切换 SQL
 * @param tableSet - 这批写落在哪套表上，缺省是派发时本实例挂的那套；事件按它打上表集标记（US-314 B2.3）
 */
export async function dispatch_switch_events(
  adapter: AiaoRxAdapterSqliteBase,
  switchAction: SwitchVersionSqlResult,
  tableSet: WorktreeTableSet = adapter.tableSet
): Promise<void> {
  // DELETE 事件
  for (const deleteAction of switchAction.deletes) {
    const entityType = getEntityType(deleteAction.metadata);
    remove_entity_ids_from_cache(adapter, entityType, Array.from(deleteAction.ids));

    const metadata = deleteAction.metadata;
    // 删除前读回的行（applySwitchActions 在 DELETE 之前执行的 capture SELECT）：
    // 事件 inversePatch 用它——删除时行的真实状态，而不是历史的陈旧折叠快照。
    // switch 重写不回写历史（getSwitchUpdatedAt），历史 updatedAt 可能早于实际行，
    // 核心陈旧守卫（isStaleEntityRemoveEvent）会把带着旧快照的新鲜删除误判成乱序旧事件拦掉，
    // 活查询视图因此留下已从库里删掉的行。读不回行（动作是手工构造的、行本来就不在）时退回历史快照。
    const capturedById = new Map<AiaoRxEntityId, EntityData>();
    if (deleteAction.successResults) {
      for (const { columns, rows } of deleteAction.successResults.results) {
        for (const row of rows) {
          const captured = await getEntityObjectFromResult<EntityData>(
            metadata,
            columns,
            row,
            adapter.encryptionContext
          );
          const capturedId = captured['id'] as AiaoRxEntityId | undefined;
          if (capturedId !== undefined && capturedId !== null) capturedById.set(capturedId, captured);
        }
      }
    }
    const events: AiaoRxEntityLocalRemovedEventData[] = Array.from(deleteAction.ids).map(id => {
      const change = deleteAction.changes.get(id);
      return {
        namespace: metadata.namespace,
        entity: metadata.name,
        type: 'DELETE',
        id,
        patch: null,
        inversePatch: capturedById.get(id) ?? change?.inversePatch ?? {},
        recordAt: new Date(),
        ...tableSet.eventTagOf(metadata)
      };
    });
    adapter.rx.dispatchEvent(new EntityLocalRemovedEvent(events));
  }

  // INSERT 事件
  for (const insertAction of switchAction.inserts) {
    if (!insertAction.successResults) continue;
    const entityType = getEntityType(insertAction.metadata);
    // forcedUpdate=true：恢复 INSERT 常常命中缓存里那个刚被标成 removed、字段停在删除前
    // 快照的旧引用。此刻数据库是权威，必须连同 origin 一起全量 hydrate（与下面 UPDATE
    // 路径一致），否则 UI 继续显示旧数据，且下一次 patch 会把"恢复"误算成本地未保存修改（SQLC-019）。
    // mergeExternalChanges=true：缓存实体上还有未保存的修改时（例如一次已经发起、排在切换事务之后的保存）
    // 基线前移到新分支的值、逐字段保留那些修改，不整行覆盖——整行覆盖会把修改写进基线、patch 清空，
    // 那次保存随之成了空操作，平台报成功而修改不见了（Admin 阶段 0 验证 V4）。没有未保存修改的实体照旧整行覆盖。
    const result = await transaction_sqlite_result(adapter, entityType, insertAction.successResults, true, false, true);
    const metadata = insertAction.metadata;

    const events: AiaoRxEntityLocalCreatedEventData[] = result.map(entity => {
      const change = insertAction.changes.get(entity.id);
      return {
        namespace: metadata.namespace,
        entity: metadata.name,
        type: 'INSERT',
        id: entity.id,
        patch: change?.patch ?? { ...entity },
        inversePatch: null,
        recordAt: entity.createdAt,
        ...tableSet.eventTagOf(metadata)
      };
    });
    adapter.rx.dispatchEvent(new EntityLocalCreatedEvent(events));
  }

  // UPDATE 事件
  for (const updateAction of switchAction.updates) {
    if (!updateAction.successResults) continue;
    const entityType = getEntityType(updateAction.metadata);
    // 与上面 INSERT 同口径：有未保存修改的缓存实体逐字段避让，其余整行覆盖
    const result = await transaction_sqlite_result(adapter, entityType, updateAction.successResults, true, false, true);
    const metadata = updateAction.metadata;

    const events: AiaoRxEntityLocalUpdatedEventData[] = result.map(entity => {
      const change = updateAction.changes.get(entity.id);
      return {
        namespace: metadata.namespace,
        entity: metadata.name,
        type: 'UPDATE',
        id: entity.id,
        patch: change?.patch ?? { ...entity },
        inversePatch: change?.inversePatch ?? {},
        recordAt: entity.updatedAt || entity.createdAt || new Date(),
        ...tableSet.eventTagOf(metadata)
      };
    });
    adapter.rx.dispatchEvent(new EntityLocalUpdatedEvent(events));
  }
}

/**
 * 构建插入 AiaoRxChange 记录的 SQL
 *
 * FR-006: sync-pull 带进来的 patch 是明文，写入 rx_change 之前必须封装加密
 * 后才能落盘，避免在历史表中泄露明文。
 */
async function buildLocalChangesSql(
  adapter: AiaoRxAdapterSqliteBase,
  localChanges: Omit<AiaoRxChange, 'id'>[]
): Promise<string> {
  const aiaoRxChangeMetadata = getEntityMetadata(AiaoRxChange);
  const tableName = get_table_name_by_metadata(aiaoRxChangeMetadata, WorktreeTableSet.MAIN);
  const columns = [
    'type',
    'namespace',
    'entity',
    'branchId',
    'transactionId',
    'entityId',
    'remoteId',
    'inversePatch',
    'patch'
  ]
    .map(quote_sql_identifier)
    .join(', ');
  const { keyring } = adapter.encryptionContext;

  const values: string[] = [];
  for (const change of localChanges) {
    let patchPayload = change.patch as Record<string, unknown> | null | undefined;
    let inversePayload = change.inversePatch as Record<string, unknown> | null | undefined;
    if (keyring) {
      const meta = adapter.rx.schemaManager.getEntityMetadata(change.entity, change.namespace);
      if (meta?.encryptedPropertyMap?.size) {
        const primaryKey = change.entityId;
        if (patchPayload != null) {
          patchPayload = await envelopePlaintextPatches({
            entity: meta,
            primaryKeyString: primaryKey,
            patch: patchPayload,
            keyring
          });
        }
        if (inversePayload != null) {
          inversePayload = await envelopePlaintextPatches({
            entity: meta,
            primaryKeyString: primaryKey,
            patch: inversePayload,
            keyring
          });
        }
      }
    }

    const type = get_sql_value(change.type);
    const namespace = get_sql_value(change.namespace);
    const entity = get_sql_value(change.entity);
    const branchId = get_sql_value(change.branchId);
    const transactionId = get_sql_value(change.transactionId ?? null);
    const entityId = get_sql_value(change.entityId);
    const remoteId = get_sql_value(change.remoteId ?? null);
    const inversePatch = inversePayload != null ? get_sql_value(JSON.stringify(inversePayload)) : 'NULL';
    const patch = patchPayload != null ? get_sql_value(JSON.stringify(patchPayload)) : 'NULL';
    values.push(
      `(${type},${namespace},${entity},${branchId},${transactionId},${entityId},${remoteId},${inversePatch},${patch})`
    );
  }

  return `INSERT INTO ${quote_sql_identifier(tableName)} (${columns}) VALUES ${values.join(',\n')};`;
}
