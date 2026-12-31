/**
 * @packageDocumentation
 * 远端交回的行 id 在本地库里可能是什么样子。
 *
 * @remarks
 * 远端日志里的行 id 一律是字符串，本地的整数主键是数字；变更表里还分数字与 bigint 两种写法。
 * 只按字符串去找，整数主键的行一条都找不到，而且不报错。
 */
import { getAiaoRxChangeEntityIdQueryValues, type AiaoRxEntityId } from '@aiao/rx';

const INTEGER_ID = /^-?(?:0|[1-9]\d*)$/;

/**
 * 业务表里这一行的主键可能是哪些值
 *
 * @param entityId - 远端交回的行 id
 * @returns 原值在最前；字符串写的安全整数再加上对应的数字
 */
export function localIdCandidates(entityId: AiaoRxEntityId): AiaoRxEntityId[] {
  const result: AiaoRxEntityId[] = [entityId];
  if (typeof entityId === 'string' && INTEGER_ID.test(entityId)) {
    const number = Number(entityId);
    if (Number.isSafeInteger(number)) result.push(number);
  }
  return result;
}

/**
 * 变更表里这些行的 `entityId` 可能存成哪些值
 *
 * @param entityIds - 远端交回的行 id
 * @returns 可以直接放进 `in` 条件的存储值
 */
export function storedEntityIds(entityIds: readonly AiaoRxEntityId[]): string[] {
  const candidates = entityIds.flatMap(entityId =>
    typeof entityId === 'string' && INTEGER_ID.test(entityId) ?
      [...localIdCandidates(entityId), BigInt(entityId)]
    : [entityId]
  );
  return getAiaoRxChangeEntityIdQueryValues([...new Set(candidates)]);
}
