/**
 * 接替留痕在变更请求页上的呈现（ADMIN-US-257 步骤三）：差异表的行级标注（{@link traceFlags}）、「只看带标注的」筛选（{@link flagFilter}）与
 * 「与更新前相比」的摘要（{@link compareSummaryNode}）。数据全部来自服务端：覆盖标注随合并预览保存（`CandidateSummary.overrides`），比对来自
 * 接替比对投影（`PullRequestDetail.comparisons`），浏览器不自己算。
 *
 * testid：`diff-flag`（`data-flag` 取 `overrides-main`、`added-on-update`、`changed-on-update`，由差异表渲染）、`diff-flag-filter`、
 * `update-compare-summary`（`data-state` 取 `same`、`differs`、`local-only`）、`update-compare-missing`。
 */
import type { CandidateSummary, Member, Task, TaskComparison } from '../model.js';
import type { CompareMark, TraceValue } from '../overrides.js';
import type { DiffFlag } from './diff-table.js';
import { button, element, userElement, withParts } from './elements.js';
import { trunkVersionLabel } from './format.js';
import { tx } from './translate.js';

/** 一处取值在标注里的写法：没有为「（不存在）」，整条记录为「整条记录」，其余原样。 */
function valueText(value: TraceValue): string {
  if (value === null) return tx('（不存在）');
  if (typeof value === 'object') return tx('整条记录');
  return String(value);
}

const keyOf = (recordId: string, field: string | null) => `${recordId}\u0000${field ?? ''}`;

/**
 * 差异表的行级标注：覆盖了主干的更新（写明被覆盖的主干值与改它的主干版本——「合并：〈变更请求标题〉」、合并人），以及最近一次接替的
 * 「更新时新增」「取值与更新前不同」（后者写明更新前的值）。消失的修改不在改动表里，见 {@link compareSummaryNode}。
 *
 * @param candidate - 当前合并预览（带覆盖标注）
 * @param comparison - 来源分支最近一次接替的比对；没有为 undefined
 * @param members - 成员（取合并人的名字）
 * @returns 按记录与字段取标注的函数
 */
export function traceFlags(
  candidate: Pick<CandidateSummary, 'overrides'>,
  comparison: TaskComparison | undefined,
  members: readonly Pick<Member, 'id' | 'email'>[]
): (recordId: string, field: string | null) => readonly DiffFlag[] {
  const flags = new Map<string, DiffFlag[]>();
  const add = (recordId: string, field: string | null, flag: DiffFlag) =>
    flags.set(keyOf(recordId, field), [...(flags.get(keyOf(recordId, field)) ?? []), flag]);
  for (const mark of candidate.overrides) {
    const label = mark.version ? trunkVersionLabel(mark.version, members) : null;
    const text =
      label ?
        tx('覆盖了主干的更新：主干值「{v0}」，{v1}，{v2} {v3}', {
          v0: valueText(mark.main),
          v1: label.text,
          v2: label.role,
          v3: label.person
        })
      : tx('覆盖了主干的更新：主干值「{v0}」', { v0: valueText(mark.main) });
    add(mark.recordId, mark.field, { flag: 'overrides-main', text });
  }
  for (const mark of comparison?.marks ?? []) {
    if (mark.kind === 'added') add(mark.recordId, mark.field, { flag: 'added-on-update', text: tx('更新时新增') });
    if (mark.kind === 'changed')
      add(mark.recordId, mark.field, {
        flag: 'changed-on-update',
        text: tx('取值与更新前不同：更新前「{v0}」', { v0: valueText(mark.before) })
      });
  }
  return (recordId, field) => flags.get(keyOf(recordId, field)) ?? [];
}

/**
 * 「只看带标注的」开关（`diff-flag-filter`）：按钮带 `aria-pressed`，键盘可用；没有任何标注时不出现。
 *
 * @param pressed - 此刻是否只看带标注的
 * @param toggle - 切换
 * @returns 开关
 */
export function flagFilter(pressed: boolean, toggle: () => void): HTMLButtonElement {
  const node = button('只看带标注的', toggle, false, {
    tone: pressed ? 'primary' : 'ghost',
    size: 'xs',
    testid: 'diff-flag-filter'
  });
  node.setAttribute('aria-pressed', String(pressed));
  return node;
}

/** 最近一次改指到这条来源分支的接替比对；没有为 undefined。 */
export function latestComparison(comparisons: readonly TaskComparison[], taskId: string): TaskComparison | undefined {
  return comparisons.filter(item => item.taskId === taskId).at(-1);
}

/**
 * 「与更新前相比」的摘要（`update-compare-summary`）：一致时写明一致；有不一致时写明三类各几处，消失的修改逐处列出记录、字段与更新前的值
 * （`update-compare-missing`）；分支在首次推送前更新过、没有可供比对的云端版本时写明。都不适用（从未更新过）时为 null。
 *
 * @param task - 来源分支（判定首次推送前更新过：原起点不等于起点）
 * @param comparison - 最近一次接替的比对
 * @param describe - 一处在界面上的称呼（记录标题与字段标签，记录标题标为用户内容）
 * @returns 摘要，或 null
 */
export function compareSummaryNode(
  task: Pick<Task, 'base' | 'originBase'> | undefined,
  comparison: TaskComparison | undefined,
  describe: (mark: CompareMark) => HTMLElement
): HTMLElement | null {
  const node = element('div', '', 'rounded-box border border-base-300 px-3 py-2 text-sm space-y-1');
  node.dataset['testid'] = 'update-compare-summary';
  if (!comparison) {
    if (!task?.originBase || task.originBase === task.base) return null;
    node.dataset['state'] = 'local-only';
    node.append(element('p', '这条分支在首次推送前更新过，没有可供比对的云端版本'));
    return node;
  }
  const { added, missing, changed } = comparison.counts;
  if (!added && !missing && !changed) {
    node.dataset['state'] = 'same';
    node.append(element('p', '与更新前的修改一致'));
    return node;
  }
  node.dataset['state'] = 'differs';
  node.append(
    element(
      'p',
      tx('与更新前相比：更新时新增 {v0} 处、消失 {v1} 处、取值不同 {v2} 处', { v0: added, v1: missing, v2: changed }),
      'font-medium',
      true
    )
  );
  const gone = comparison.marks.filter(mark => mark.kind === 'missing');
  if (!gone.length) return node;
  const list = element('ul', '', 'list-disc ps-5');
  for (const mark of gone) {
    // 记录显示名与更新前的值是用户内容（ADMIN-US-255）：标 `data-user-content`，字段标签与句式照常翻译
    const item = element('li', '', '', true);
    item.append(
      withParts('{v0}：更新前「{v1}」', {}, { v0: describe(mark), v1: userElement('span', valueText(mark.before)) })
    );
    item.dataset['testid'] = 'update-compare-missing';
    item.dataset['recordId'] = mark.recordId;
    list.append(item);
  }
  node.append(list);
  return node;
}
