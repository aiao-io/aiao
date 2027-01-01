/**
 * 「更新前的历史」（ADMIN-US-256 步骤三，AC#3）：已推送的分支更新之后，原分支（已被接替、只读留档）上的版本在这里只读列出——说明、作者与时间，
 * 可展开看各自的改动；没有勾选、对比、恢复等任何编辑入口。原分支自己也是接替出来的（更新过不止一次）时，「更早」翻到被它接替的那条，可以
 * 一直往前翻。入口在分支菜单里（`branch-prior-history`，当前分支是接替出来的时）与更新分支的结果提示里。ADMIN-US-258 交付的历史页入口之后
 * 再并到分支版本列表顶部。
 *
 * @remarks
 * 版本列表读控制器的分支历史缓存（`commitHistory({ taskId })`，范围是原分支的云端头到它的起点，不含起点；原分支不在团队页里时先按标识
 * 补读分支清单 `historyBranches()`），行与历史页同一个渲染
 * （`history-view.ts` 的 `versionRow()`，不给动作）；三端共用这一份原生 DOM。控制器变化（读到一页、读到改动）时重绘，展开状态保留。
 */
import type { Task } from '../model.js';
import type { CollaborationController } from './controller.js';
import type { Disclosures } from './disclosure.js';
import { button, element, focusKeyIn, loading, modal, modalActions, refocus, withUserContent } from './elements.js';
import { versionRow, type HistoryRowSource } from './history-view.js';
import { steadyPaint } from './press-hold.js';

/** 「更新前的历史」用到的控制器成员。 */
export type PriorHistorySource = HistoryRowSource &
  Pick<
    CollaborationController,
    | 'commitHistory'
    | 'loadEarlierCommits'
    | 'historyBranches'
    | 'versionFacts'
    | 'addEventListener'
    | 'removeEventListener'
  >;

/** {@link priorHistoryDialog} 的句柄。 */
export interface PriorHistoryDialog {
  /** 关闭并移除对话框，不再跟随控制器的变化。 */
  close(): void;
}

/**
 * 打开「更新前的历史」（`prior-history-dialog`，`data-task-id` 是此刻列出的原分支）：模态对话框，只读列出那条分支起点之后的版本。
 *
 * @param source - 控制器
 * @param taskId - 被接替的原分支（结果提示里的 `priorTaskId`，或当前分支的「接替自」）
 * @returns 句柄
 */
export function priorHistoryDialog(source: PriorHistorySource, taskId: string): PriorHistoryDialog {
  const {
    dialog,
    box,
    close: remove
  } = modal('更新前的历史', {
    icon: 'history',
    wide: true,
    description: '这条分支更新之前的版本，只读；展开一行可以查看那个版本的改动'
  });
  dialog.dataset['testid'] = 'prior-history-dialog';
  const opened = new Set<string>();
  let shown = taskId;
  const body = element('div', '', 'space-y-3');
  const draw = () => {
    dialog.dataset['taskId'] = shown;
    const focus = focusKeyIn(body);
    body.replaceChildren(
      ...content(source, shown, disclosures, earlier => {
        shown = earlier;
        paint.now();
      })
    );
    refocus(body, focus, { preventScroll: true });
  };
  const paint = steadyPaint(draw, body);
  const disclosures: Disclosures = { isOpen: key => opened.has(key), reveal: () => queueMicrotask(paint.now) };
  // 展开与收起在捕获阶段记下：行自己的「首次展开」通知会在目标之后的监听之前就重绘（同「我的修改」页的历史页签）
  body.addEventListener(
    'toggle',
    event => {
      const details = event.target as HTMLDetailsElement | null;
      const key = details?.dataset['disclosureKey'];
      if (!key) return;
      if (details.open) opened.add(key);
      else opened.delete(key);
    },
    true
  );
  source.addEventListener('change', paint.follow);
  /** 不再跟随控制器的变化。 */
  const leave = () => {
    source.removeEventListener('change', paint.follow);
    paint.dispose();
  };
  const close = () => {
    leave();
    remove();
  };
  dialog.addEventListener('cancel', leave);
  const done = button('关闭', close, false, { tone: 'ghost' });
  done.dataset['testid'] = 'prior-history-close';
  box.append(body, modalActions(done));
  paint.now();
  dialog.showModal();
  return { close };
}

/**
 * 对话框的内容：标题行、版本列表（或占位）、加载更早的版本与「更早」。原分支不在团队页里时（团队页只带我最近的分支与钉住的几条）按标识补读
 * 分支清单（历史页位置选择器的同一个读口，读到的分支控制器记下、版本列表随之读得到）；补读的清单里也没有时写明找不到。
 */
function content(
  source: PriorHistorySource,
  taskId: string,
  disclosures: Disclosures,
  open: (taskId: string) => void
): HTMLElement[] {
  const task = source.snapshot?.tasks.find(item => item.id === taskId) ?? listedTask(source, taskId);
  const heading = withUserContent(
    '分支「{v0}」更新之前的版本',
    { v0: task?.name ?? '' },
    'v0',
    'block text-sm font-medium'
  );
  if (task === null) return [heading, missingNote()];
  const history = source.commitHistory({ taskId });
  if (!history) return [heading, source.online ? loading() : offlineNote()];
  const nodes: HTMLElement[] = [heading, versionList(source, taskId, disclosures, history.commits)];
  if (history.hasEarlier)
    nodes.push(
      button('加载更早的版本', () => source.loadEarlierCommits({ taskId }), false, {
        size: 'xs',
        tone: 'ghost',
        testid: 'prior-history-more'
      })
    );
  const origin = task?.succeededFrom;
  if (origin)
    nodes.push(
      button('更早：这条分支更新之前的历史', () => open(origin), false, {
        size: 'xs',
        tone: 'ghost',
        icon: 'history',
        testid: 'prior-history-earlier'
      })
    );
  return nodes;
}

/** 版本列表：与历史页同一个行渲染，不给勾选框与动作（只读）。 */
function versionList(
  source: PriorHistorySource,
  taskId: string,
  disclosures: Disclosures,
  commits: Parameters<PriorHistorySource['versionFacts']>[0]
): HTMLElement {
  if (!commits.length) {
    const empty = element('p', '这条分支更新之前没有版本', 'text-sm text-base-content/70');
    empty.dataset['testid'] = 'prior-history-empty';
    return empty;
  }
  const list = element('ul', '', 'divide-y divide-base-300 rounded-box border border-base-300');
  list.dataset['testid'] = 'prior-history-list';
  const facts = source.versionFacts(commits);
  for (const commit of commits)
    list.append(
      versionRow(source, disclosures, commit, {
        kind: 'branch',
        pulled: true,
        fact: facts.get(commit.id),
        key: `prior-history:${taskId}`
      })
    );
  return list;
}

/**
 * 按标识补读的分支：清单还没读到（或离线读不了）时为 undefined，读到了却没有这条时为 null。
 *
 * @param source - 控制器
 * @param taskId - 原分支
 */
function listedTask(
  source: PriorHistorySource,
  taskId: string
): Pick<Task, 'id' | 'name' | 'succeededFrom'> | null | undefined {
  const listed = source.historyBranches(taskId);
  if (!listed) return undefined;
  return listed.tasks.find(item => item.id === taskId) ?? null;
}

/** 补读的分支清单里也没有这条分支：写明找不到，不一直显示加载占位。 */
function missingNote(): HTMLElement {
  const node = element('p', '找不到这条分支，读不出它更新之前的历史', 'text-sm text-base-content/70');
  node.dataset['testid'] = 'prior-history-missing';
  return node;
}

/** 离线且没读过：写明需要联网。 */
function offlineNote(): HTMLElement {
  const node = element('p', '需要联网才能读取更新前的历史', 'text-sm text-base-content/70');
  node.dataset['testid'] = 'prior-history-offline';
  return node;
}
