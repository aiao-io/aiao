import {
  AiaoRxChange,
  AiaoRxEntityLocalCreatedEventData,
  AiaoRxEntityLocalEventData,
  AiaoRxEntityLocalRemovedEventData,
  AiaoRxEntityLocalUpdatedEventData,
  EntityLocalCreatedEvent,
  EntityLocalRemovedEvent,
  EntityLocalUpdatedEvent,
  EntityType,
  getEntityMetadata,
  getEntityStatus,
  LOCAL_ONLY_REMOTE_ID
} from '@aiao/rx';
import type { AiaoRxAdapterSqliteBase } from './AiaoRxAdapterSqliteBase.js';
import { SqliteRepository } from './repository/SqliteRepository.js';
import { SQLiteChangeType } from './sqlite-backend.interface.js';
import { getAiaoRxChangeEventType, SqliteChangeEvent } from './sqlite-core.interface.js';
import { AiaoRxAdapterSqliteError } from './sqlite-core.utils.js';
import { unenvelopePlaintextPatches } from './system/encrypt-patch.js';
import { get_table_name_info } from './table-name-resolver.js';

type EntityMetadata = ReturnType<typeof getEntityMetadata>;
type EntityPatch<T extends EntityType> = Readonly<Partial<InstanceType<T>>>;
type EntityFull<T extends EntityType> = Readonly<InstanceType<T>>;

/** 一条变更行，以及解回明文后的 patch / inversePatch */
interface DecryptedChange {
  change: AiaoRxChange;
  patch: Record<string, unknown> | null;
  inversePatch: Record<string, unknown> | null;
}

/**
 * 把变更行里的加密列解回明文。
 *
 * @remarks
 * 触发器写进 change 行的是物理列的原值，而加密列在库里是 TEXT 信封 —— 不解 envelope
 * 就直接派发，等于把密文交给 QueryManager/UI（SQLC-011）。
 *
 * 解密结果只存在于返回值里，**不回写变更行**：change 表自身的元事件仍要携带原始信封。
 *
 * `unenvelopePlaintextPatches` 只处理字符串值，因此 SQLC-011 修复前写下的加密 boolean
 * 历史行（触发器把信封压成了数字 0/1）会原样透传，而不是在解密处炸掉整条变更流。
 */
const decrypt_change_patches = async (
  adapter: AiaoRxAdapterSqliteBase,
  change: AiaoRxChange
): Promise<DecryptedChange> => {
  const patch = (change.patch ?? null) as Record<string, unknown> | null;
  const inversePatch = (change.inversePatch ?? null) as Record<string, unknown> | null;
  const { keyring } = adapter.encryptionContext;
  if (!keyring) return { change, patch, inversePatch };
  const entity = adapter.rx.schemaManager.getEntityMetadata(change.entity, change.namespace);
  if (!entity?.encryptedPropertyMap?.size) return { change, patch, inversePatch };

  const primaryKeyString = change.entityId;
  const unenvelope = (target: Record<string, unknown>): Promise<Record<string, unknown>> =>
    unenvelopePlaintextPatches({ entity, primaryKeyString, patch: target, keyring });
  return {
    change,
    patch: patch === null ? null : await unenvelope(patch),
    inversePatch: inversePatch === null ? null : await unenvelope(inversePatch)
  };
};

/**
 * 由变更行派实体事件。
 *
 * @remarks
 * 事件沿用变更行写入时记录的 `tableSetSuffix`，不依赖分支持有关系；主表集上的事件形状不变。
 * 本机自己退回的那一步（{@link LOCAL_ONLY_REMOTE_ID}）不派：表变没变、变了什么，写表的那一头已经派过。
 */
const emit_change_event = async (adapter: AiaoRxAdapterSqliteBase, eventData: AiaoRxChange[]): Promise<void> => {
  const written = eventData.filter(({ remoteId }) => remoteId !== LOCAL_ONLY_REMOTE_ID);
  const decrypted = await Promise.all(written.map(change => decrypt_change_patches(adapter, change)));
  const tableSetTagOf = (change: AiaoRxChange): { tableSetSuffix?: string } => {
    const suffix = change.tableSetSuffix ?? undefined;
    return suffix === undefined ? {} : { tableSetSuffix: suffix };
  };
  const group = new Map<AiaoRxChange['type'], DecryptedChange[]>();
  for (const item of decrypted) {
    const items = group.get(item.change.type);
    if (items) items.push(item);
    else group.set(item.change.type, [item]);
  }

  const inserts = group.get('INSERT');
  if (inserts?.length) {
    const events = inserts.map(({ change, patch }): AiaoRxEntityLocalCreatedEventData => ({
      namespace: change.namespace!,
      entity: change.entity,
      type: change.type,
      id: change.entityId,
      patch: patch as unknown as EntityFull<EntityType>,
      inversePatch: null,
      recordAt: change.createdAt,
      ...tableSetTagOf(change)
    }));
    adapter.rx.dispatchEvent(new EntityLocalCreatedEvent(events));
  }

  const updates = group.get('UPDATE');
  if (updates?.length) {
    const events = updates.map(({ change, patch, inversePatch }): AiaoRxEntityLocalUpdatedEventData => ({
      namespace: change.namespace!,
      entity: change.entity,
      type: change.type,
      id: change.entityId,
      patch: patch as unknown as EntityPatch<EntityType>,
      inversePatch: inversePatch as unknown as EntityPatch<EntityType>,
      recordAt: change.createdAt,
      ...tableSetTagOf(change)
    }));
    adapter.rx.dispatchEvent(new EntityLocalUpdatedEvent(events));
  }

  const deletes = group.get('DELETE');
  if (deletes?.length) {
    const events = deletes.map(({ change, inversePatch }): AiaoRxEntityLocalRemovedEventData => ({
      namespace: change.namespace!,
      entity: change.entity,
      type: change.type,
      id: change.entityId,
      patch: null,
      inversePatch: inversePatch as unknown as EntityPatch<EntityType>,
      recordAt: change.createdAt,
      ...tableSetTagOf(change)
    }));
    adapter.rx.dispatchEvent(new EntityLocalRemovedEvent(events));
  }
};

const build_rx_change_meta_event = <T extends EntityType>(
  entity: InstanceType<T>,
  metadata: EntityMetadata
): AiaoRxEntityLocalCreatedEventData => ({
  namespace: metadata.namespace,
  entity: metadata.name,
  type: (entity as unknown as AiaoRxChange).type,
  id: entity.id,
  patch: { ...entity } as EntityFull<EntityType>,
  inversePatch: null,
  recordAt: entity.createdAt
});

const handle_rx_change_table = async <T extends EntityType>(
  adapter: AiaoRxAdapterSqliteBase,
  result: InstanceType<T>[],
  event: SqliteChangeEvent,
  metadata: EntityMetadata
): Promise<void> => {
  const entities = result as unknown as AiaoRxChange[];
  for (const change of entities) {
    if (!adapter.rx.schemaManager.getEntityMetadata(change.entity, change.namespace)) {
      console.warn(`Entity metadata not found for ${change.namespace}.${change.entity}`);
    }
  }

  if (event.type === SQLiteChangeType.SQLITE_INSERT) {
    // 必须等解密完成再派发元事件：两者的先后顺序是既有契约（实体事件在前）
    await emit_change_event(adapter, entities);
    const aiaoRxChangeEvent = entities.map(d => build_rx_change_meta_event(d as unknown as InstanceType<T>, metadata));
    adapter.rx.dispatchEvent(new EntityLocalCreatedEvent(aiaoRxChangeEvent));
    return;
  }

  if (event.type === SQLiteChangeType.SQLITE_UPDATE) {
    // 跨 Tab 同步 undo/redo 状态（如 revertChangeId 变更）
    const aiaoRxChangeEvent: AiaoRxEntityLocalUpdatedEventData[] = entities.map(d => ({
      namespace: metadata.namespace,
      entity: metadata.name,
      type: d.type,
      id: d.id,
      patch: { ...getEntityStatus(d).origin } as unknown as EntityPatch<EntityType>,
      inversePatch: {} as EntityPatch<EntityType>,
      recordAt: d.createdAt
    }));
    adapter.rx.dispatchEvent(new EntityLocalUpdatedEvent(aiaoRxChangeEvent));
  }
  // DELETE 操作不发出任何事件
};

const build_system_event_data = <T extends EntityType>(
  entity: InstanceType<T>,
  metadata: EntityMetadata,
  eventType: SQLiteChangeType
): AiaoRxEntityLocalEventData => {
  const id = entity.id;
  const recordAt = entity.createdAt || new Date();
  const namespace = metadata.namespace;
  const entityName = metadata.name;
  switch (eventType) {
    case SQLiteChangeType.SQLITE_INSERT:
      return {
        namespace,
        entity: entityName,
        type: 'INSERT',
        id,
        patch: { ...entity } as unknown as EntityFull<EntityType>,
        inversePatch: null,
        recordAt
      };
    case SQLiteChangeType.SQLITE_DELETE:
      return {
        namespace,
        entity: entityName,
        type: 'DELETE',
        id,
        patch: null,
        inversePatch: { ...entity } as unknown as EntityPatch<EntityType>,
        recordAt
      };
    case SQLiteChangeType.SQLITE_UPDATE:
      return {
        namespace,
        entity: entityName,
        type: 'UPDATE',
        id,
        patch: { ...getEntityStatus(entity).origin } as unknown as EntityPatch<EntityType>,
        inversePatch: {} as EntityPatch<EntityType>,
        recordAt
      };
  }
};

const dispatch_system_event = (
  adapter: AiaoRxAdapterSqliteBase,
  type: ReturnType<typeof getAiaoRxChangeEventType>,
  events: AiaoRxEntityLocalEventData[]
): void => {
  switch (type) {
    case 'UPDATE':
      adapter.rx.dispatchEvent(new EntityLocalUpdatedEvent(events as AiaoRxEntityLocalUpdatedEventData[]));
      return;
    case 'DELETE':
      adapter.rx.dispatchEvent(new EntityLocalRemovedEvent(events as AiaoRxEntityLocalRemovedEventData[]));
      return;
    case 'INSERT':
      adapter.rx.dispatchEvent(new EntityLocalCreatedEvent(events as AiaoRxEntityLocalCreatedEventData[]));
      return;
  }
};

const handle_system_table = <T extends EntityType>(
  adapter: AiaoRxAdapterSqliteBase,
  result: InstanceType<T>[],
  event: SqliteChangeEvent,
  metadata: EntityMetadata
): void => {
  const events = result.map(entity => build_system_event_data(entity, metadata, event.type));
  dispatch_system_event(adapter, getAiaoRxChangeEventType(event.type), events);
};

/**
 * 处理 SQLite 变更事件，将 update_hook 触发的行变更转换为 AiaoRx 实体事件。
 *
 * 设计为 fire-and-forget：由 update_hook 同步调用，内部异步查询不阻塞调用方。
 * 失败通过 {@link AiaoRxAdapterSqliteBase.emitChangeError} 上报（无监听器时降级为
 * `console.error`）；这条路径没有调用方，抛出只会变成 unhandled rejection（SQLC-012）。
 * 高频场景下事件处理可能堆积，但由于 SqliteClient 内部队列保证串行执行，不会产生并发问题。
 */
export const handle_rx_change = <T extends EntityType>(
  adapter: AiaoRxAdapterSqliteBase,
  event: SqliteChangeEvent
): Promise<void> => {
  const { tableName } = event;
  const [namespace, table_name] = get_table_name_info(tableName);
  const EntityType = adapter.rx.schemaManager.getEntityTypeByTableName<T>(table_name, namespace);
  if (!EntityType) return Promise.resolve();
  const metadata = getEntityMetadata(EntityType);
  // 关掉变更日志的表，删除由删行路径直接派（US-222）。按行号回查查不到被删的行，只会撞上实体缓存里的旧实体
  // 或复用了这个行号的新行：测试清库裸删 main 又补回，这样一条迟到的删除会把补回的 main 从活查询里抹掉
  if (event.type === SQLiteChangeType.SQLITE_DELETE && metadata.log === false) return Promise.resolve();
  const repository = adapter.getRepository<T, SqliteRepository<T>>(EntityType);
  const rx_change_meta = getEntityMetadata(AiaoRxChange);

  // 退回保存点再写的一批，两趟用的是同样的行号，钩子各报一次
  const rowIds = [...new Set(event.rowIds)];
  return repository
    .findByRowIds(rowIds, event.type === SQLiteChangeType.SQLITE_UPDATE)
    .then(async result => {
      try {
        if (metadata === rx_change_meta) {
          await handle_rx_change_table(adapter, result, event, metadata);
        } else {
          handle_system_table(adapter, result, event, metadata);
        }
      } catch (error) {
        // 派事件前还要回查分支的持有者（US-314 B2.3），同样可能撞上断开：与下面查变更行同口径，不算失败
        if (error instanceof AiaoRxAdapterSqliteError && error.code === 'adapter_disconnected') return;
        adapter.emitChangeError({ error, tableName, rowIds, phase: 'process' });
      }
    })
    .catch(error => {
      // 断开期间被取消的查询不是失败：没有变更丢失，只是这个 adapter 不再服务
      if (error instanceof AiaoRxAdapterSqliteError && error.code === 'adapter_disconnected') return;
      adapter.emitChangeError({ error, tableName, rowIds, phase: 'query' });
    });
};
