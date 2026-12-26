/**
 * @fileoverview 被拒的行退回远端的样子，补进变更日志的那一条。
 *
 * @remarks
 * 切换、合并分支都照日志重放。只改业务表、不进日志的话，切走再切回来，被拒的值又回来了，要删的行也长了回去。
 *
 * 补的是「日志里这一行现在的样子 → 退回之后的样子」，不是业务表动了什么：行可能早被拉取带走、只有日志里还在，
 * 也可能业务表退不退都一样。远端号记 `LOCAL_ONLY_REMOTE_ID`：不推送、不算待推、不能撤销，也不会过期清掉。
 */
import { type AiaoRxChange, type EntityMetadata, LOCAL_ONLY_REMOTE_ID } from '@aiao/rx';
import type { BranchReach } from '@aiao/rx-plugin-history';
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

/** 这条分支看得到的被拒变更碰过的字段，不算它自己后来写过的 */
const refusedFieldsOf = ({ refused }: RejectedRow, reach: BranchReach, own: Row): string[] => {
  const seen = refused.filter(change => reach.sees(change));
  const fields = new Set(seen.flatMap(({ patch, inversePatch }) => Object.keys({ ...patch, ...inversePatch })));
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
  if (!patches) return undefined;
  const { namespace, entity, entityId } = row.refused[0];
  return {
    ...patches,
    namespace,
    entity,
    entityId,
    branchId: reach.id,
    remoteId: LOCAL_ONLY_REMOTE_ID
  } as AlignmentRecord;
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
