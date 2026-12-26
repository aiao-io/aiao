/**
 * @fileoverview 推送从哪条变更之后挑起。
 *
 * @remarks
 * 每条分支从自己推到的地方挑起，不拿别的分支的来比：取小了，两边都处理过的那一段又翻出来，建了又删、互相抵消的只挑到半对，
 * 就单独发出去一条删除；取大了，更早的改动永远挑不到。
 *
 * 挑变更与判断「这一行还有没有要推的」必须是同一条规则：判断得比挑的多，被拒的就会去等一条永远不会推的改动，每次推送都重发。
 */
import type { AiaoRxChange, AiaoRxChangeRuleGroup } from '@aiao/rx';

/** 分支 → 推到哪条变更；没推过为 0。推送带上的每条分支都要有 */
export type PushedUpTo = ReadonlyMap<string, number>;

/** 这条变更排在它那条分支推到的地方之后 */
export const isBeyondPushed = (
  { id, branchId }: Pick<AiaoRxChange, 'id' | 'branchId'>,
  pushedUpTo: PushedUpTo | undefined
): boolean => id > (pushedUpTo?.get(branchId!) ?? 0);

/** {@link isBeyondPushed} 的查询写法；几条分支推到的地方不同时，先按最小的那个缩小范围 */
export function beyondPushedRules(pushedUpTo: PushedUpTo): AiaoRxChangeRuleGroup['rules'] {
  const least = Math.min(...pushedUpTo.values());
  const rules: AiaoRxChangeRuleGroup['rules'] = least === 0 ? [] : [{ field: 'id', operator: '>', value: least }];
  if (new Set(pushedUpTo.values()).size === 1) return rules;
  const byBranch = [...pushedUpTo].map(([branchId, id]) => ({
    combinator: 'and' as const,
    rules: [
      { field: 'branchId' as const, operator: '=' as const, value: branchId },
      { field: 'id' as const, operator: '>' as const, value: id }
    ]
  }));
  return [...rules, { combinator: 'or', rules: byBranch }];
}
