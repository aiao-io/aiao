/**
 * @fileoverview PGlite 数据库变更事件处理器
 *
 * 将 PGlite NOTIFY 事件转换为 AiaoRx 标准事件。
 * 支持 AiaoRxChange 表的双重事件触发机制。
 *
 * @module handle_rx_change
 */

import {
  AiaoRxChange,
  type AiaoRxEntityId,
  type AiaoRxEntityLocalCreatedEventData,
  type AiaoRxEntityLocalRemovedEventData,
  type AiaoRxEntityLocalUpdatedEventData,
  type EntityData,
  EntityLocalCreatedEvent,
  EntityLocalRemovedEvent,
  EntityLocalUpdatedEvent,
  type EntityMetadata,
  type EntityType,
  getEntityMetadata,
  isAdapterShutdownError,
  LOCAL_ONLY_REMOTE_ID
} from '@aiao/rx';
import { chunk, unionBy } from '@aiao/utils';
import { AiaoRxAdapterPGlite } from './AiaoRxAdapterPGlite.js';
import { PGliteChangeEvent, PGliteChangeType } from './pglite.interface.js';
import { PGliteRepository } from './repository/PGliteRepository.js';

const MAX_ROW_IDS_PER_QUERY = 200;
const RX_SYSTEM_TABLES = new Set(['rx_change', 'rx_branch', 'rx_migration']);

type EntityId = AiaoRxEntityId;
type EventEntity = EntityData & { id: EntityId };
type EventEntityType = EntityType<object, EventEntity>;

const rowIdKey = (rowId: EntityId) => String(rowId);

const getTableNameInfo = (tableName: string): [string, string] => {
  const sep = tableName.indexOf('$');
  if (sep !== -1) return [tableName.slice(0, sep), tableName.slice(sep + 1)];
  if (RX_SYSTEM_TABLES.has(tableName)) return ['rx', tableName];
  return ['public', tableName];
};

const isAiaoRxChangeMetadata = (metadata: EntityMetadata): boolean => {
  const changeMetadata = getEntityMetadata(AiaoRxChange);
  return metadata.tableName === changeMetadata.tableName;
};

const isEntityId = (value: unknown): value is EntityId =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint';

const getRecordAt = (entity: object, fallback: Date): Date => {
  const createdAt = Reflect.get(entity, 'createdAt');
  return createdAt instanceof Date ? createdAt : fallback;
};

const toEventEntity = (entity: object): EventEntity | undefined => {
  const id = Reflect.get(entity, 'id');
  if (!isEntityId(id)) return undefined;
  return { ...entity, id };
};

const isAiaoRxChangeEntity = (entity: object): entity is AiaoRxChange => {
  const id = Reflect.get(entity, 'id');
  const type = Reflect.get(entity, 'type');
  return (
    typeof id === 'number' &&
    (type === 'INSERT' || type === 'UPDATE' || type === 'DELETE') &&
    typeof Reflect.get(entity, 'namespace') === 'string' &&
    typeof Reflect.get(entity, 'entity') === 'string' &&
    isEntityId(Reflect.get(entity, 'entityId'))
  );
};

/**
 * 由变更行派实体事件。
 *
 * @param adapter - 适配器
 * @param changes - 变更行
 *
 * @remarks
 * 本机自己退回的那一步（{@link LOCAL_ONLY_REMOTE_ID}）不派：表变没变、变了什么，写表的那一头已经派过。
 */
const emitChangeEvent = (adapter: AiaoRxAdapterPGlite, changes: AiaoRxChange[]): void => {
  const created: AiaoRxEntityLocalCreatedEventData<EventEntityType>[] = [];
  const updated: AiaoRxEntityLocalUpdatedEventData<EventEntityType>[] = [];
  const removed: AiaoRxEntityLocalRemovedEventData<EventEntityType>[] = [];

  for (const change of changes) {
    if (change.remoteId === LOCAL_ONLY_REMOTE_ID) continue;
    if (!change.namespace || !change.entity) {
      console.warn(`AiaoRxChange record missing namespace or entity: id=${change.id}`);
      continue;
    }

    if (!adapter.rx.schemaManager.getEntityMetadata(change.entity, change.namespace)) {
      console.warn(`Entity metadata not found for ${change.namespace}.${change.entity}`);
    }

    const suffix = change.tableSetSuffix ?? undefined;
    const base = {
      namespace: change.namespace,
      entity: change.entity,
      id: change.entityId,
      recordAt: change.createdAt,
      ...(suffix === undefined ? {} : { tableSetSuffix: suffix })
    };

    switch (change.type) {
      case 'INSERT':
        if (!change.patch) {
          console.warn(`AiaoRxChange INSERT missing patch: id=${change.id}`);
          continue;
        }
        created.push({
          ...base,
          type: 'INSERT',
          patch: { ...change.patch, id: change.entityId },
          inversePatch: null
        });
        break;
      case 'UPDATE':
        if (!change.patch || !change.inversePatch) {
          console.warn(`AiaoRxChange UPDATE missing patch pair: id=${change.id}`);
          continue;
        }
        updated.push({
          ...base,
          type: 'UPDATE',
          patch: change.patch,
          inversePatch: change.inversePatch
        });
        break;
      case 'DELETE':
        if (!change.inversePatch) {
          console.warn(`AiaoRxChange DELETE missing inverse patch: id=${change.id}`);
          continue;
        }
        removed.push({
          ...base,
          type: 'DELETE',
          patch: null,
          inversePatch: change.inversePatch
        });
        break;
    }
  }

  if (created.length > 0) adapter.rx.dispatchEvent(new EntityLocalCreatedEvent(created));
  if (updated.length > 0) adapter.rx.dispatchEvent(new EntityLocalUpdatedEvent(updated));
  if (removed.length > 0) adapter.rx.dispatchEvent(new EntityLocalRemovedEvent(removed));
};

const dispatchAiaoRxChangeTableEvent = (
  adapter: AiaoRxAdapterPGlite,
  eventType: PGliteChangeType,
  changes: AiaoRxChange[],
  fallbackRecordAt: Date
): void => {
  const metadata = getEntityMetadata(AiaoRxChange);

  if (eventType === PGliteChangeType.INSERT) {
    const events: AiaoRxEntityLocalCreatedEventData<typeof AiaoRxChange>[] = changes.map(change => ({
      namespace: metadata.namespace,
      entity: metadata.name,
      type: 'INSERT',
      id: change.id,
      patch: change,
      inversePatch: null,
      recordAt: getRecordAt(change, fallbackRecordAt)
    }));
    adapter.rx.dispatchEvent(new EntityLocalCreatedEvent(events));
    return;
  }

  if (eventType === PGliteChangeType.UPDATE) {
    const events: AiaoRxEntityLocalUpdatedEventData<typeof AiaoRxChange>[] = changes.map(change => ({
      namespace: metadata.namespace,
      entity: metadata.name,
      type: 'UPDATE',
      id: change.id,
      patch: change,
      inversePatch: {},
      recordAt: getRecordAt(change, fallbackRecordAt)
    }));
    adapter.rx.dispatchEvent(new EntityLocalUpdatedEvent(events));
  }
};

const dispatchEntityTableEvent = <T extends EntityType>(
  adapter: AiaoRxAdapterPGlite,
  event: PGliteChangeEvent,
  metadata: EntityMetadata,
  entities: InstanceType<T>[]
): void => {
  const eventEntities = entities.flatMap(entity => {
    const data = toEventEntity(entity);
    if (data) return [data];
    console.warn(`Entity ${metadata.namespace}.${metadata.name} missing string, number or bigint id`);
    return [];
  });

  if (event.type === PGliteChangeType.INSERT) {
    const events: AiaoRxEntityLocalCreatedEventData<EventEntityType>[] = eventEntities.map(entity => ({
      namespace: metadata.namespace,
      entity: metadata.name,
      type: 'INSERT',
      id: entity.id,
      patch: entity,
      inversePatch: null,
      recordAt: getRecordAt(entity, event.recordAt)
    }));
    if (events.length > 0) adapter.rx.dispatchEvent(new EntityLocalCreatedEvent(events));
    return;
  }

  if (event.type === PGliteChangeType.UPDATE) {
    const events: AiaoRxEntityLocalUpdatedEventData<EventEntityType>[] = eventEntities.map(entity => ({
      namespace: metadata.namespace,
      entity: metadata.name,
      type: 'UPDATE',
      id: entity.id,
      patch: entity,
      inversePatch: {},
      recordAt: getRecordAt(entity, event.recordAt)
    }));
    if (events.length > 0) adapter.rx.dispatchEvent(new EntityLocalUpdatedEvent(events));
    return;
  }

  const events: AiaoRxEntityLocalRemovedEventData<EventEntityType>[] = eventEntities.map(entity => ({
    namespace: metadata.namespace,
    entity: metadata.name,
    type: 'DELETE',
    id: entity.id,
    patch: null,
    inversePatch: entity,
    recordAt: getRecordAt(entity, event.recordAt)
  }));
  if (events.length > 0) adapter.rx.dispatchEvent(new EntityLocalRemovedEvent(events));
};

export const handle_rx_change = <T extends EntityType = EntityType>(
  adapter: AiaoRxAdapterPGlite,
  event: PGliteChangeEvent
): Promise<void> => {
  const [namespace, name] = getTableNameInfo(event.tableName);
  const entityType = adapter.rx.schemaManager.getEntityTypeByTableName<T>(name, namespace);
  if (!entityType) return Promise.resolve();

  const metadata = adapter.rx.schemaManager.getEntityMetadataByTableName(name, namespace);
  if (!metadata) {
    console.warn(`Metadata not found for entity ${namespace}.${name}`);
    return Promise.resolve();
  }
  // 关掉变更日志的表，删除由删行路径直接派（US-222）。NOTIFY 带的是 id，按 id 回查查不到被删的行；
  // 同 id 又补回时查到的是新行（测试清库裸删 main 又补回），派出去就是一条把它从活查询里抹掉的过期删除
  if (event.type === PGliteChangeType.DELETE && metadata.log === false) return Promise.resolve();

  const uniqueRowIds = unionBy(event.rowIds, rowIdKey);
  if (uniqueRowIds.length === 0) return Promise.resolve();

  const repository = adapter.getRepository<T, PGliteRepository<T>>(entityType);
  const rowIds = isAiaoRxChangeMetadata(metadata) ? uniqueRowIds.map(String) : uniqueRowIds;
  return (async () => {
    const entities =
      rowIds.length <= MAX_ROW_IDS_PER_QUERY ?
        await repository.findByRowIds(rowIds)
      : (await Promise.all(chunk(rowIds, MAX_ROW_IDS_PER_QUERY).map(ids => repository.findByRowIds(ids)))).flat();
    if (entities.length === 0) return;

    if (isAiaoRxChangeMetadata(metadata)) {
      const changes = entities.filter(isAiaoRxChangeEntity);
      if (changes.length !== entities.length) {
        console.warn(`Invalid AiaoRxChange rows received: expected=${entities.length}, valid=${changes.length}`);
      }
      if (changes.length === 0) return;
      // 日志UPDATE只改撤销或同步元状态，业务投影已经执行，不能重放原操作。
      if (event.type === PGliteChangeType.INSERT) emitChangeEvent(adapter, changes);
      dispatchAiaoRxChangeTableEvent(adapter, event.type, changes, event.recordAt);
      return;
    }

    dispatchEntityTableEvent(adapter, event, metadata, entities);
  })().catch((error: unknown) => {
    if (isAdapterShutdownError(error)) return;
    throw error;
  });
};
