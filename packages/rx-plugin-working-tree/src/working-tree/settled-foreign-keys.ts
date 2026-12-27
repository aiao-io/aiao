/**
 * @fileoverview 落进历史之前，把条目里写着的复合外键改成业务表里此刻的值。
 *
 * @remarks
 * 撤销、重做与合并让上级换了号，数据库跟着改下级，而条目不记这一步，下级的条目里还写着旧号。照原样提交出去，
 * 旧号又有别的上级接手时，别的设备分不出下级该跟着谁。照业务表改正之后，提交说的就是这台设备上真正的样子。
 *
 * 只改条目里本来就写着的列。没写外键的下级不用补：导入时它也跟着上级走。
 *
 * 混着拉来的改动时不改：它们没有记级联，别的设备照拉取的规则写，下级要写着上级改号之前的旧号才跟得过去。
 */

import {
  decodeAiaoRxChangeEntityId,
  getEntityType,
  type EntityMetadata,
  type EntityType,
  type TransactionExecutor
} from '@aiao/rx';
import { loggedUnitsOf } from './recorded-cascades.js';
import { StoredRowReader } from './stored-rows.js';
import type { WorkingTreeEntry } from './working-tree-entry.entity.js';
import type { WorkingTreePatchCodecContext } from './working-tree-patch-codec.js';

type Side = 'patch' | 'inversePatch';

const referringFieldsOf = ({ foreignKeys }: EntityMetadata): string[] => [
  ...new Set((foreignKeys ?? []).flatMap(({ properties }) => properties))
];

const rowIdOf = ({ entityId }: WorkingTreeEntry): string => String(decodeAiaoRxChangeEntityId(entityId));

/** 写着复合外键的条目，按实体归到一起 */
const referringEntriesOf = (
  codec: WorkingTreePatchCodecContext,
  entries: readonly WorkingTreeEntry[],
  side: Side
): Map<EntityMetadata, WorkingTreeEntry[]> => {
  const groups = new Map<EntityMetadata, WorkingTreeEntry[]>();
  for (const entry of entries) {
    const metadata = codec.resolveTargetMetadata(entry.entity, entry.namespace);
    const values = entry[side];
    if (!metadata || !values || !referringFieldsOf(metadata).some(field => Object.hasOwn(values, field))) continue;
    const group = groups.get(metadata);
    if (group) group.push(entry);
    else groups.set(metadata, [entry]);
  }
  return groups;
};

/** 这几个实体，与它们的关系指着的实体：关系的外键列照那一头主键的类型读 */
const entitiesNear = (codec: WorkingTreePatchCodecContext, metadatas: readonly EntityMetadata[]): EntityType[] => {
  const targets = metadatas.flatMap(({ namespace, foreignKeyRelations }) =>
    (foreignKeyRelations ?? []).flatMap(
      ({ mappedEntity, mappedNamespace }) =>
        codec.resolveTargetMetadata(mappedEntity, mappedNamespace ?? namespace) ?? []
    )
  );
  return [...new Set([...metadatas, ...targets])].map(getEntityType);
};

/**
 * 照业务表此刻的行，改正条目里写着的复合外键。
 *
 * @param executor - 提交或恢复的事务
 * @param codec - 按名字找实体元数据
 * @param entries - 要改的条目，就地改；业务表里没有的行不动
 * @param side - 业务表此刻是改之后的样子（提交时）就改 `patch`，还是改之前的样子（恢复动手前）就改 `inversePatch`
 * @returns 核对过没有；没有谁写外键，或混着拉来的改动，就不核对，一条也不改
 */
export const settleForeignKeys = async (
  executor: TransactionExecutor,
  codec: WorkingTreePatchCodecContext,
  entries: readonly WorkingTreeEntry[],
  side: Side
): Promise<boolean> => {
  const units = entries.map(entry => ({
    namespace: entry.namespace,
    entity: entry.entity,
    patch: entry[side],
    origin: entry.origin
  }));
  if (!(await loggedUnitsOf(executor, codec)(units))) return false;
  const groups = referringEntriesOf(codec, entries, side);
  const reader = new StoredRowReader(executor, entitiesNear(codec, [...groups.keys()]));
  for (const [metadata, referring] of groups) {
    const fields = referringFieldsOf(metadata);
    const rows = await reader.readByIds(metadata, fields, referring.map(rowIdOf));
    for (const entry of referring) {
      const values = entry[side]!;
      const row = rows.get(rowIdOf(entry));
      const wrong = fields.filter(
        field => row && Object.hasOwn(values, field) && !reader.isSame(metadata, field, values[field], row[field])
      );
      if (wrong.length === 0) continue;
      entry[side] = { ...values, ...Object.fromEntries(wrong.map(field => [field, row![field]])) };
    }
  }
  return true;
};
