/**
 * @fileoverview 把调用方给的变更写进变更日志。对照 sqlite-core 的 `execute_switch_actions.ts` 里同一件事。
 */
import {
  AiaoRxChange,
  encodeAiaoRxChangeEntityId,
  encodeAiaoRxChangePatch,
  getEntityMetadata,
  WorktreeTableSet
} from '@aiao/rx';
import { isEnvelope } from '@aiao/rx-adapter-encrypted';
import { chunk } from '@aiao/utils';
import type { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { quoteIdentifier } from '../pglite.utils.js';
import { getTableNameByMetadata } from '../table-name-resolver.js';

const COLUMNS = [
  'type',
  'namespace',
  'entity',
  'branchId',
  'tableSetSuffix',
  'transactionId',
  'entityId',
  'remoteId',
  'inversePatch',
  'patch'
] as const;

/** 一条语句写几条变更：一条语句最多绑 65535 个参数 */
const LOCAL_CHANGES_PER_STATEMENT = 200;

/**
 * 一个补丁在变更日志里的样子，与触发器记下的能一样读回来。
 *
 * @remarks
 * 加密列收的是信封，原样写下，与 `mergeChanges` 的动作同一种形式：再封一层的话，读回来解出的是信封串而不是原值。
 *
 * @throws TypeError 加密列给的不是信封：写下去明文就进了历史表（FR-006）
 */
const loggedPatchOf = (
  adapter: AiaoRxAdapterPGlite,
  { namespace, entity }: Omit<AiaoRxChange, 'id'>,
  patch: object | null | undefined
): string | null => {
  if (patch == null) return null;
  const metadata = adapter.rx.schemaManager.getEntityMetadata(entity, namespace);
  if (!metadata) return JSON.stringify(patch);
  for (const [field, { columnName }] of metadata.encryptedPropertyMap) {
    const value: unknown = Reflect.get(patch, field);
    if (value == null || isEnvelope(value)) continue;
    throw new TypeError(`${metadata.tableName}.${columnName} 要原样写下信封，拿到的却是明文`);
  }
  return JSON.stringify(
    encodeAiaoRxChangePatch(metadata, { ...patch }, adapter.encryptionContext.resolveEntityMetadata)
  );
};

const valuesOf = (adapter: AiaoRxAdapterPGlite, change: Omit<AiaoRxChange, 'id'>): unknown[] => [
  change.type,
  change.namespace,
  change.entity,
  change.branchId,
  change.tableSetSuffix ?? null,
  change.transactionId ?? null,
  encodeAiaoRxChangeEntityId(change.entityId),
  change.remoteId ?? null,
  loggedPatchOf(adapter, change, change.inversePatch),
  loggedPatchOf(adapter, change, change.patch)
];

/**
 * 把几条变更写进变更日志，次序与入参一致。
 *
 * @param sink - **当前事务**的门面
 * @param localChanges - 要写的变更，值与从仓库读出来的变更一样：主键、bigint、二进制是解码后的，加密列是信封；空数组什么也不写
 */
export const writeLocalChanges = async (
  sink: AiaoRxAdapterPGlite,
  localChanges: readonly Omit<AiaoRxChange, 'id'>[]
): Promise<void> => {
  const table = getTableNameByMetadata(getEntityMetadata(AiaoRxChange), WorktreeTableSet.MAIN);
  const columns = COLUMNS.map(quoteIdentifier).join(', ');
  for (const changes of chunk(localChanges, LOCAL_CHANGES_PER_STATEMENT)) {
    const rows = changes.map(change => valuesOf(sink, change));
    const placeholders = rows.map(
      (row, index) => `(${row.map((_, column) => `$${index * COLUMNS.length + column + 1}`).join(', ')})`
    );
    await sink.query(`INSERT INTO ${table} (${columns}) VALUES ${placeholders.join(', ')};`, rows.flat());
  }
};
