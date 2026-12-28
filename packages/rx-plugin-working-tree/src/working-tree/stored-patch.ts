/**
 * @fileoverview 把补丁统一成落库形态：`bigint` / `binary` 是信封，其余字段不动。
 *
 * @remarks
 * 先解码再编码，不直接编码。交进来的补丁可能是原生值（变更日志、拉取的清单），可能已经是信封（从业务表读回的旧值），
 * 也可能是 0.0.32 及更早存坏的字节（`{"0":9,…}`）。解码三种都认，所以这里幂等，不会编两次。
 *
 * 不从包入口导出：它是捕获、提交与 `diff()` 之间的接缝。
 */

import type { AiaoRx } from '@aiao/rx';
import type { WorkingTreeDiff, WorkingTreeDiffEntry } from './diff.js';
import {
  decodeWorkingTreePatch,
  encodeWorkingTreePatch,
  type WorkingTreePatchCodecContext,
  type WorkingTreePatchTarget
} from './working-tree-patch-codec.js';

type Patch = Readonly<Record<string, unknown>> | null;

/** 一条变更单元里与编解码有关的部分 */
interface PatchedUnit extends WorkingTreePatchTarget {
  readonly patch: Patch;
  readonly inversePatch: Patch;
}

/**
 * 由数据库登记的实体建出编解码上下文；目标实体与外键对端都从这里找
 *
 * @param schema - 数据库的 `schemaManager`
 * @returns 见 {@link WorkingTreePatchCodecContext}
 */
export const patchCodecOf = (
  schema: Pick<AiaoRx['schemaManager'], 'getEntityMetadata'>
): Required<WorkingTreePatchCodecContext> => {
  const resolve = (entity: string, namespace: string) => schema.getEntityMetadata(entity, namespace);
  return { resolveTargetMetadata: resolve, resolveEntityMetadata: resolve };
};

/**
 * 一份补丁的落库形态
 *
 * @param codec - 元数据解析上下文
 * @param target - 补丁所属的实体
 * @param patch - 原生值、信封或旧版本存坏的字节，可以混在一份里
 * @returns 浅拷贝，入参不变
 * @throws {@link UnknownWorkingTreePatchEntityError} 目标实体没有在本进程注册
 * @throws `TypeError` 有认不出来的值；消息里带实体名与字段名
 */
export const storedPatchOf = (
  codec: WorkingTreePatchCodecContext,
  target: WorkingTreePatchTarget,
  patch: Patch
): Record<string, unknown> | null =>
  encodeWorkingTreePatch(codec, target, decodeWorkingTreePatch(codec, target, patch));

/**
 * 把读出来的条目换成落库形态，旧版本存坏的字节在这里还原
 *
 * @param codec - 元数据解析上下文
 * @param unit - 从库里读出来的一条
 * @returns 换过两份补丁的浅拷贝；目标实体没有在本进程注册时原样返回，与 {@link decodeWorkingTreePatch} 同口径
 * @throws `TypeError` 有认不出来的值；消息里带实体名与字段名
 */
export const restoreStoredUnit = <T extends PatchedUnit>(codec: WorkingTreePatchCodecContext, unit: T): T => {
  if (!codec.resolveTargetMetadata(unit.entity, unit.namespace)) return unit;
  return {
    ...unit,
    patch: storedPatchOf(codec, unit, unit.patch),
    inversePatch: storedPatchOf(codec, unit, unit.inversePatch)
  };
};

/**
 * 对一次 `diff()` 的每一条做 {@link restoreStoredUnit}，使看到的与提交的是同一份
 *
 * @param codec - 元数据解析上下文
 * @param diff - 读出来的差异
 * @returns 补丁都是落库形态的差异
 */
export const restoreStoredDiff = (codec: WorkingTreePatchCodecContext, diff: WorkingTreeDiff): WorkingTreeDiff => {
  const restore = (entries: readonly WorkingTreeDiffEntry[]) => entries.map(entry => restoreStoredUnit(codec, entry));
  return {
    ...diff,
    entries: restore(diff.entries),
    transactions: diff.transactions.map(group => ({ ...group, entries: restore(group.entries) }))
  };
};
