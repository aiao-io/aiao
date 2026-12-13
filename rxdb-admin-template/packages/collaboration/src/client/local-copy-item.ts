import { attentionActions, type AttentionDetail, type AttentionItem } from './attention.js';

/** 一条「本机副本需要修复」条目的事实（{@link localCopyItem}）。 */
export type LocalCopyFacts =
  | {
      readonly subkind: 'mirror';
      /** 成因码 */
      readonly cause: string;
      /** 发现的时刻（毫秒） */
      readonly at: number;
      /** 主干镜像上的条目数 */
      readonly count: number;
    }
  | {
      readonly subkind: 'reload';
      readonly cause: string;
      readonly at: number;
      /** 此设备上将保留的未推送修改条数（各分支本机记录里的 ↑N 之和） */
      readonly unpushed: number;
      /** 有未推送修改的分支名（用户内容） */
      readonly branches: readonly string[];
      /** 版本图损坏的是当前分支：条目挂在它上面并拦它的推送；其余为 null */
      readonly current: { readonly taskId: string; readonly name: string } | null;
      /** 平台给出的分支与版本标识（技术详情） */
      readonly branchId: string | null;
      readonly commitId: string | null;
      /** 重新载入在中途被打断（修复包已过了导出那一步）：条目标明修复未完成，动作换成「继续修复」（AC#6） */
      readonly unfinished: boolean;
    };

/**
 * 「本机副本需要修复」条目（`kind` 为 `local-copy`，标识 `local-copy:<子类>`，同一工作台同一子类只有一条）：原因写明发生了什么与
 * 修改的去向，技术详情只有成因码与标识。误写的动作是「搬到新分支」，重新载入的是「重新载入本机副本」；重新载入在中途被打断时
 * 条目标明修复未完成，动作是「继续修复」。
 *
 * @param facts - 子类与事实
 * @returns 条目
 */
export function localCopyItem(facts: LocalCopyFacts): AttentionItem {
  const base = {
    id: `local-copy:${facts.subkind}`,
    kind: 'local-copy' as const,
    subkind: facts.subkind,
    createdAt: facts.at,
    relatesTo: null
  };
  if (facts.subkind === 'mirror')
    return {
      ...base,
      branchId: null,
      branchName: null,
      reason: '有 {v0} 条修改存到了不该存的位置，修改没有丢',
      values: { v0: facts.count },
      actions: [attentionActions['move-mirror']],
      details: [{ label: '错误码', value: facts.cause }],
      blocks: false
    };
  const details: AttentionDetail[] = [{ label: '错误码', value: facts.cause }];
  if (facts.branchId) details.push({ label: '分支', value: facts.branchId });
  if (facts.commitId) details.push({ label: '版本', value: facts.commitId });
  if (facts.unfinished)
    return {
      ...base,
      branchId: null,
      branchName: null,
      reason: '本机副本修复未完成：导出的修改仍在此设备上，修复完成之前不能编辑；点继续修复，结果与一次做完相同',
      values: {},
      actions: [attentionActions.resume],
      details,
      blocks: false
    };
  return {
    ...base,
    branchId: facts.current?.taskId ?? null,
    branchName: facts.current?.name ?? null,
    ...(facts.unpushed > 0 ?
      {
        reason: '本机副本与云端对不上，需要重新载入；将保留 {v0} 项未推送的修改，涉及分支：{v1}',
        values: { v0: facts.unpushed, v1: facts.branches.join('、') }
      }
    : { reason: '本机副本与云端对不上，需要重新载入；此设备没有未推送的修改' }),
    actions: [attentionActions.reload],
    details,
    blocks: facts.current !== null
  };
}
