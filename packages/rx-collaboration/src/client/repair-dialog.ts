/**
 * 本机副本修复的引导（ADMIN-US-236）：轻修复「搬到新分支」的新分支名称与确认。
 *
 * @remarks
 * 确认是 `mirror-dirty` 遮罩上的第二步（同 ADMIN-US-250 `moved` 遮罩的放弃输入二次确认），不另开对话框：遮罩是 UI SDK 的常驻层，
 * 叠在它上面的新模态框里的点击可能被早先打开的实体表单当作外部按下吞掉。重修复「重新载入本机副本」的修复对话框（`repair-dialog`）由
 * 「我的修改」页的条目或 `repairing` 遮罩上的「继续修复」打开，开始之前本页已没有打开着的表单（导出要卸载编辑界面）。
 */
import type { SchemaManifest } from '../model.js';
import { button, element, modal, modalActions, userElement, withUserContent } from './elements.js';
import { readableError } from './error-text.js';
import { dateTime } from './format.js';
import { entityText, fieldText } from './labels.js';
import type {
  LocalCopyReload,
  ReloadCheck,
  ReloadCheckState,
  ReloadOutcome,
  ReloadStage,
  ReloadStepName
} from './local-copy-reload.js';
import { shownValue } from './pending-text.js';
import { tx } from './translate.js';

/**
 * 「搬到新分支」的新分支名称（ADMIN-US-236 AC#2）：「找回」加按界面语言写的日期与时间，系统起名；与我已有的分支重名时内核在末尾加序号。
 *
 * @param now - 此刻（毫秒）
 * @returns 名称（已翻译）
 */
export function mirrorMoveName(now: number): string {
  return tx('找回 {v0}', { v0: dateTime(now) });
}

/** 「搬到新分支」确认的输入。 */
export interface MirrorMoveConfirm {
  /** 要搬的修改条数（遮罩上列出的记录数） */
  readonly count: number;
  /** 新分支的名称（{@link mirrorMoveName}） */
  readonly name: string;
  /** 本页有未保存的输入：搬动要先卸载编辑界面，这些输入将被放弃 */
  readonly unsaved: boolean;
  /** 返回上一步（不搬） */
  readonly cancel: () => Promise<void>;
  /** 确认搬走 */
  readonly accept: () => Promise<void>;
}

/**
 * 「搬到新分支」的确认（ADMIN-US-236 AC#2）：写明搬几条、搬到哪条新分支、搬完回到原来的位置、全程在此设备上完成；本页有未保存的输入时
 * 写明将被放弃。动作是返回与确认搬走。
 *
 * @param options - 条数、名称、未保存的输入与两个动作
 * @returns 说明与动作行
 */
export function mirrorMoveConfirm(options: MirrorMoveConfirm): HTMLElement[] {
  const text = withUserContent(
    '把这 {v0} 条修改搬到新分支「{v1}」？搬完回到原来的位置；全程在此设备上完成，不需要联网',
    { v0: options.count, v1: options.name },
    'v1',
    'block text-sm'
  );
  text.dataset['testid'] = 'mirror-move-confirm';
  const parts: HTMLElement[] = [text];
  if (options.unsaved) {
    const unsaved = element('p', '表单里未保存的输入将被放弃，不能恢复', 'text-sm text-warning');
    unsaved.dataset['testid'] = 'mirror-move-unsaved';
    parts.push(unsaved);
  }
  const cancel = button('返回', options.cancel, false, { tone: 'ghost', testid: 'mirror-move-cancel' });
  const accept = button('确认搬走', options.accept, false, { tone: 'primary', testid: 'mirror-move-accept' });
  return [...parts, modalActions(cancel, accept)];
}

/** 修复对话框用到的重修复流程（{@link LocalCopyReload}）。 */
export type ReloadDriver = Pick<LocalCopyReload, 'prepare' | 'run' | 'release' | 'abandon' | 'cancel' | 'acknowledge'>;

/** 打开修复对话框的选项。 */
export interface ReloadDialogOptions {
  /** 重修复的流程（控制器的 `reloadCopy()`） */
  readonly reload: ReloadDriver;
  /** 继续一次中断的修复（`repairing` 遮罩与条目上的「继续修复」）：跳过导出与预检，从修复包记下的那一步执行 */
  readonly resume: boolean;
  /** 数据模式清单（核对清单里字段的标签与取值的写法）；还没读到时按字段名与原值 */
  readonly schema: () => SchemaManifest | undefined;
}

/** 各步骤的说法（`repair-step` 的文字）。 */
const stepLabels: Readonly<Record<ReloadStepName, string>> = {
  export: '正在导出修改清单…',
  precheck: '正在检查能不能开始…',
  reload: '正在移除并从云端重新载入本机副本…',
  restore: '正在放回未推送的修改…',
  finish: '正在回到修复前的位置…'
};

/** 核对清单里各状态的说法。 */
const checkLabels: Readonly<Record<ReloadCheckState, string>> = {
  restored: '已放回',
  'in-cloud': '已在云端',
  'needs-review': '需核对',
  abandoned: '已放弃'
};

/**
 * 重修复的修复对话框（ADMIN-US-236 步骤二，`repair-dialog`）：导出 → 预检 → 确认 → 移除并重新载入（进度）→ 放回 → 核对清单。停在要用户
 * 决定的地方时写明原因与出路：读不出的分支逐条确认放弃（AC#7）、没有编辑权时放弃后继续或取消（AC#10）、预检没过时再试一次；这些地方
 * 取消都是零变化。执行期间不能关闭；失败时写明原因，可以继续修复（结果与一次完成相同，AC#6）。核对清单逐条写明「已放回」「已在云端」
 * 「需核对」「已放弃」，「需核对」的并排列出导出的改前、改后与当前值，逐条点「我已核对」之后才收尾（AC#5）。
 *
 * @param options - 流程、是否继续中断的修复与数据模式清单
 * @returns 对话框关闭时完成
 */
export function openReloadDialog(options: ReloadDialogOptions): Promise<void> {
  const { reload } = options;
  const { dialog, box, close } = modal('重新载入本机副本', {
    icon: 'refresh-cw',
    description:
      '先导出修改清单，再移除此设备上的工作台副本、从云端重新载入，最后把未推送的修改放回各自的分支。全程不改云端的数据。',
    wide: true
  });
  dialog.dataset['testid'] = 'repair-dialog';
  const body = element('div', '', 'space-y-3');
  box.append(body);
  /** 执行中：不能关闭（Esc 也不行） */
  let running = false;
  dialog.addEventListener('cancel', event => {
    if (running) event.preventDefault();
  });

  /** 换上一步的内容：执行中的步骤写明在做什么；停下来等决定时步骤记为预检、不显示步骤文字。 */
  const show = (step: ReloadStepName | null, ...parts: HTMLElement[]) => {
    const marker = element('p', step ? stepLabels[step] : '', 'font-medium');
    marker.dataset['testid'] = 'repair-step';
    marker.dataset['step'] = step ?? 'precheck';
    marker.hidden = step === null;
    body.replaceChildren(marker, ...parts);
  };
  const cancel = () =>
    button(
      '取消',
      async () => {
        await reload.cancel();
        close();
      },
      false,
      { tone: 'ghost', testid: 'repair-cancel' }
    );
  const failure = (error: unknown) => {
    running = false;
    const text = element('p', readableError(error).message, 'text-sm text-error');
    text.dataset['testid'] = 'repair-failure';
    const again = button('继续修复', () => execute(), false, { tone: 'primary', testid: 'repair-resume' });
    const later = button('稍后再修', async () => close(), false, { tone: 'ghost', testid: 'repair-later' });
    body.append(text, modalActions(later, again));
  };

  /** 导出并预检，按停下来的地方画出下一步。 */
  const prepare = async () => {
    running = true;
    try {
      const stage = await reload.prepare(step => show(step));
      running = false;
      decide(stage);
    } catch (error) {
      failure(error);
    }
  };

  const decide = (stage: ReloadStage) => {
    if (stage.kind === 'unreadable') return show(null, ...unreadable(stage));
    if (stage.kind === 'forbidden') return show(null, ...forbidden(stage.records, false));
    if (stage.kind === 'ready') return show(null, ...confirm(stage));
    const reason = element('p', tx(stage.reason, stage.values), 'text-sm text-warning', true);
    reason.dataset['testid'] = 'repair-blocked';
    const again = button('再试一次', () => prepare(), false, { tone: 'primary', testid: 'repair-precheck-retry' });
    show(null, reason, element('p', '本机副本没有被移除。', 'text-sm'), modalActions(cancel(), again));
  };

  const unreadable = (stage: Extract<ReloadStage, { kind: 'unreadable' }>): HTMLElement[] => {
    const list = element('ul', '', 'space-y-2');
    for (const branch of stage.branches) {
      const row = element('li', '', 'flex flex-wrap items-center gap-2 text-sm');
      row.append(
        withUserContent('读不出分支「{v0}」上未推送的修改，这些修改将无法保留', { v0: branch.name || tx('主干') }, 'v0')
      );
      const accept = button('放弃这条分支的修改', () => reload.release(branch.taskId).then(() => prepare()), false, {
        tone: 'danger',
        testid: 'repair-unreadable-confirm'
      });
      accept.dataset['branchId'] = branch.taskId;
      row.append(accept);
      list.append(row);
    }
    const note = element('p', '本机副本还没有被移除。逐条确认放弃之后才继续；取消不做任何改动。', 'text-sm');
    return [note, list, modalActions(cancel())];
  };

  const forbidden = (records: number, confirming: boolean): HTMLElement[] => {
    const text = element(
      'p',
      tx(
        '没有编辑权时这 {v0} 项修改放不回原分支。可以放弃这些修改后继续（已下载的清单文件仍在），或取消、恢复编辑权后再修复',
        { v0: records }
      ),
      'text-sm',
      true
    );
    text.dataset['testid'] = 'repair-forbidden';
    if (!confirming) {
      const next = button('放弃这些修改后继续', async () => show(null, ...forbidden(records, true)), false, {
        tone: 'danger',
        testid: 'repair-abandon-continue'
      });
      return [text, modalActions(cancel(), next)];
    }
    const sure = element(
      'p',
      tx('确认放弃这 {v0} 项修改？放弃之后不能恢复，只能凭清单文件人工补回', { v0: records }),
      'text-sm text-warning',
      true
    );
    const accept = button('确认放弃', () => reload.abandon().then(() => prepare()), false, {
      tone: 'danger',
      testid: 'repair-abandon-confirm'
    });
    return [text, sure, modalActions(cancel(), accept)];
  };

  const confirm = (stage: Extract<ReloadStage, { kind: 'ready' }>): HTMLElement[] => {
    const lines = element('ul', '', 'list-disc space-y-1 ps-5 text-sm');
    const kept = element('li');
    kept.dataset['testid'] = 'repair-confirm-kept';
    kept.dataset['records'] = String(stage.records);
    kept.append(
      stage.records ?
        withUserContent(
          '将保留 {v0} 项未推送的修改，涉及分支：{v1}',
          { v0: stage.records, v1: stage.branches.map(name => name || tx('主干')).join('、') },
          'v1'
        )
      : element('span', '此设备没有未推送的修改：只移除并从云端重新载入')
    );
    lines.append(kept);
    if (stage.others) {
      const tabs = element(
        'li',
        tx('另有 {v0} 个标签页开着此工作台：修复期间它们会被遮住，完成后不刷新即恢复', { v0: stage.others }),
        '',
        true
      );
      tabs.dataset['testid'] = 'repair-confirm-tabs';
      tabs.dataset['tabs'] = String(stage.others);
      lines.append(tabs);
    }
    const lost = element('li', '不会保留的本机状态：最近活动');
    lost.dataset['testid'] = 'repair-confirm-lost';
    lines.append(lost);
    const start = button('开始重新载入', () => execute(), false, { tone: 'primary', testid: 'repair-start' });
    return [lines, modalActions(cancel(), start)];
  };

  /** 执行：移除并重新载入、放回；结束时画核对清单。 */
  const execute = async () => {
    running = true;
    const progress = element('p', '', 'text-sm text-base-content/70', true);
    progress.dataset['testid'] = 'repair-progress';
    try {
      const outcome = await reload.run(
        step => show(step, progress),
        (loaded, total) => {
          progress.textContent =
            total === null ?
              tx('已载入 {v0} 个版本', { v0: loaded })
            : tx('已载入 {v0} / {v1} 个版本', { v0: loaded, v1: total });
        }
      );
      running = false;
      checklist(outcome);
    } catch (error) {
      failure(error);
    }
  };

  const checklist = (outcome: ReloadOutcome) => {
    const parts: HTMLElement[] = [];
    if (outcome.kind === 'done') {
      const done = element('p', '本机副本已修复，已回到修复前的位置', 'font-medium text-success');
      done.dataset['testid'] = 'repair-done';
      parts.push(done);
    } else parts.push(element('p', '还有需要核对的修改：逐条核对之后修复才完成', 'font-medium'));
    if (outcome.checks.length) {
      const list = element('ul', '', 'space-y-2');
      for (const check of outcome.checks) list.append(checkRow(check, outcome.kind === 'review'));
      parts.push(list);
    }
    const finish = button('关闭', async () => close(), outcome.kind === 'review', {
      tone: 'primary',
      testid: 'repair-close'
    });
    show('finish', ...parts, modalActions(finish));
  };

  const checkRow = (check: ReloadCheck, open: boolean): HTMLElement => {
    const row = element('li', '', 'space-y-1 rounded-box border border-base-300 px-3 py-2 text-sm');
    row.dataset['testid'] = 'repair-check-row';
    row.dataset['state'] = check.state;
    const head = element('p', '', 'flex flex-wrap items-center gap-2');
    head.append(
      element('span', checkLabels[check.state], 'badge badge-sm'),
      userElement('span', check.branch || tx('主干'), 'text-base-content/70'),
      element('span', entityText(check.entity)),
      userElement('span', check.name, 'font-medium')
    );
    row.append(head);
    if (check.state !== 'needs-review' || !open) return row;
    row.append(
      sideBySide(check),
      element('p', '仍需要这项修改时，到实体页手动改；这里不会自动写入', 'text-xs text-base-content/70')
    );
    const ack = button('我已核对', async () => checklist(await reload.acknowledge(check.key)), false, {
      tone: 'ghost',
      testid: 'repair-check-ack'
    });
    row.append(ack);
    return row;
  };

  const sideBySide = (check: ReloadCheck): HTMLElement => {
    const schema = options.schema();
    const table = element('table', '', 'table table-xs');
    const header = element('tr');
    for (const title of ['字段', '导出的改前', '导出的改后', '当前值']) header.append(element('th', title));
    table.append(header);
    const shown = (side: ReloadCheck['before'], field: string) =>
      shownValue(schema, check.entity, field, side?.[field], tx('（空）'));
    for (const field of check.fields) {
      const row = element('tr');
      row.append(
        element('td', tx(schema ? fieldText(schema, check.entity, field) : field)),
        element('td', shown(check.before, field)),
        element('td', shown(check.after, field)),
        element('td', check.current ? shown(check.current, field) : tx('（记录已不在）'))
      );
      table.append(row);
    }
    return table;
  };

  void (options.resume ? execute() : prepare());
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve());
    dialog.showModal();
  });
}
