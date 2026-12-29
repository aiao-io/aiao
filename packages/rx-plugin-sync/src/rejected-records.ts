/**
 * @fileoverview 被拒的行退回远端的样子，补进变更日志的那一条。
 *
 * @remarks
 * 切换、合并分支都照日志重放。只改业务表、不进日志的话，切走再切回来，被拒的值又回来了，要删的行也长了回去。
 *
 * 补的是「日志里这一行现在的样子 → 退回之后的样子」，不是业务表动了什么：行可能早被拉取带走、只有日志里还在，
 * 也可能业务表退不退都一样。远端号记 `LOCAL_ONLY_REMOTE_ID`：不推送、不算待推、不能撤销，也不会过期清掉。
 *
 * 退回时删掉的行，日志里可能还有别的行挂在它下面、本机却早就不在那里了：拉取删掉、挪走的都不进日志。只补上级的删除，
 * 照日志重放时它们的外键就不成立，切走之后切不回来。所以它们也补到本机现在的样子。
 */
import { type AiaoRxChange, type EntityMetadata, LOCAL_ONLY_REMOTE_ID } from '@aiao/rx';
import type { BranchReach, LoggedRow } from '@aiao/rx-plugin-history';
import { isEqual } from '@aiao/utils';
import type { Row } from './push-unique-values.js';
import type { RejectedRow, RowAlignment } from './rejected-alignment.js';
import { toLocalValue } from './rejected-local-rows.js';

/** 补进日志的一条，还没有变更号 */
export type AlignmentRecord = Omit<AiaoRxChange, 'id'>;

type Patches = Pick<AlignmentRecord, 'type' | 'patch' | 'inversePatch'>;

/** 变更日志记的字段：全部属性与外键，不含主键 */
const loggedPartOf = ({ propertyMap, foreignKeyNames }: EntityMetadata, row: Row): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(row).filter(
      ([field]) => field !== 'id' && (propertyMap.has(field) || foreignKeyNames.includes(field))
    )
  );

/**
 * 这条分支看得到的被拒变更碰过、还没退过的字段，不算它自己后来写过的
 *
 * @remarks
 * 以前被拒、那次退不回去、只标记了的也算：业务表这一次整行换成远端的样子，日志不一起退，切走再切回来它们又回来了。
 */
const refusedFieldsOf = ({ refused, log }: RejectedRow, reach: BranchReach, own: Row): string[] => {
  const settling = new Set(refused.map(({ id }) => id));
  const fields = new Set<string>();
  for (const { id, remoteId, rejectedAt, patch, inversePatch } of log.changesOn(reach)) {
    const written = Object.keys({ ...patch, ...inversePatch });
    if (remoteId === LOCAL_ONLY_REMOTE_ID) for (const field of written) fields.delete(field);
    else if (rejectedAt != null || settling.has(id)) for (const field of written) fields.add(field);
  }
  return [...fields].filter(field => !(field in own));
};

/** 两边都有这一行：只记被拒的变更碰过、现在又不一样的字段 */
function updateOf(metadata: EntityMetadata, fields: readonly string[], before: Row, after: Row): Patches | undefined {
  const changed = fields.filter(
    field =>
      field in after &&
      !isEqual(toLocalValue(metadata, field, before[field]), toLocalValue(metadata, field, after[field]))
  );
  if (changed.length === 0) return undefined;
  const pick = (row: Row): Record<string, unknown> =>
    Object.fromEntries(changed.map(field => [field, row[field] ?? null]));
  return { type: 'UPDATE', patch: pick(after), inversePatch: pick(before) };
}

/**
 * 一行在一条分支上退完，日志里要补的那一条
 *
 * @param metadata - 这张表
 * @param row - 见 {@link RejectedRow}
 * @param alignment - 它在这条分支上怎么退
 * @param reach - 哪条分支
 * @param stored - 退回之前，这条分支上的这一行，照日志的写法；没有时为 `undefined`
 * @returns 日志里已经是退回之后的样子时为 `undefined`。要删的行在日志里没有新建、业务表里也没有的，同样不补：
 *   字段不全，切到更早的分支时会照着它建出残缺的一行
 */
export function recordOf(
  metadata: EntityMetadata,
  row: RejectedRow,
  alignment: RowAlignment,
  reach: BranchReach,
  stored: Row | undefined
): AlignmentRecord | undefined {
  const patches = patchesOf(metadata, row, alignment, reach, stored);
  return patches && toRecord(row.refused[0], patches, reach);
}

/** 补在哪条分支上的一条；`change` 说的是哪一行 */
const toRecord = (
  { namespace, entity, entityId }: Pick<AiaoRxChange, 'namespace' | 'entity' | 'entityId'>,
  patches: Patches,
  { id: branchId }: BranchReach
): AlignmentRecord =>
  ({ ...patches, namespace, entity, entityId, branchId, remoteId: LOCAL_ONLY_REMOTE_ID }) as AlignmentRecord;

/**
 * 上级改了被引用的列，数据库顺手改到的下级，要补的那一条，见 `rejected-cascades.ts`
 *
 * @param metadata - 这张表
 * @param id - 哪一行
 * @param before - 写表之前的样子
 * @param cascaded - 数据库改到的字段与改成的值
 * @param reach - 哪条分支
 */
export function cascadedRecordOf(
  metadata: EntityMetadata,
  id: unknown,
  before: Row,
  cascaded: Row,
  reach: BranchReach
): AlignmentRecord | undefined {
  const patches = updateOf(metadata, Object.keys(cascaded), before, { ...before, ...cascaded });
  const { namespace, name: entity } = metadata;
  return patches && toRecord({ namespace, entity, entityId: id as AiaoRxChange['entityId'] }, patches, reach);
}

/**
 * 上级退掉了，日志里还挂在它下面、本机已经不在那里的一行，要补的那一条
 *
 * @param metadata - 这张表
 * @param logged - 照这条分支的日志看，它是什么样
 * @param reach - 哪条分支
 * @param stored - 这条分支上现在的这一行；没有时为 `undefined`
 * @returns 本机没有的补删除，挪走了的补它现在的上级。日志里没有新建的不补：重放只会修改它，没有行可改就什么都不做
 */
export function strandedRecordOf(
  metadata: EntityMetadata,
  { created, last, values }: LoggedRow,
  reach: BranchReach,
  stored: Row | undefined
): AlignmentRecord | undefined {
  if (!stored) {
    if (!created) return undefined;
    return toRecord(created, { type: 'DELETE', patch: null, inversePatch: loggedPartOf(metadata, values) }, reach);
  }
  const references = [...metadata.foreignKeyNames, ...metadata.foreignKeys.flatMap(({ properties }) => properties)];
  const patches = updateOf(metadata, [...new Set(references)], values, stored);
  return patches && last && toRecord(last, patches, reach);
}

function patchesOf(
  metadata: EntityMetadata,
  row: RejectedRow,
  alignment: RowAlignment,
  reach: BranchReach,
  stored: Row | undefined
): Patches | undefined {
  const { isPresent, created, values } = row.log.on(reach);
  if (alignment.kind === 'deletes') {
    const before = stored ?? (created && values);
    return isPresent && before ?
        { type: 'DELETE', patch: null, inversePatch: loggedPartOf(metadata, before) }
      : undefined;
  }
  const { remote, own } = alignment;
  if (isPresent) return updateOf(metadata, refusedFieldsOf(row, reach, own), values, remote);
  return { type: 'INSERT', patch: loggedPartOf(metadata, { ...stored, ...remote, ...own }), inversePatch: null };
}
