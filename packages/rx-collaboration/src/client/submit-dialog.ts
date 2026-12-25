/**
 * 送审对话框（ADMIN-US-262「客户端」）：送审、推送并送审、请求合并、推送并请求合并与一键合并到主干共用一个对话框，取代分三步时的
 * 「新建变更请求」。
 *
 * @remarks
 * 原生 `dialog` 的模态对话框（`elements.ts` 的 `modal()`）：标题预填分支名（送审升级前未送审的那一条时预填它原来的标题与说明）、
 * 说明、只读的目标（主干）、审核或合并的是哪些已推送的版本、本机还有多少未推送的修改不纳入，以及谁能看到。推送并送审时上半部分先列出
 * 将推送的记录（「我的修改」页的同一份清单）。合并模式（`merge-to-main`，步骤四）上半部分列出将进入主干的记录（同一种读法），写明不需要
 * 批准、合并后分支归档，确认按钮是「合并到主干」。标题去掉首尾空白之后为空时，确认保留、停用并写明原因。Esc 与「取消」交回 null。
 */
import type { SchemaManifest } from '../model.js';
import { maxTextLength } from '../records.js';
import { alert, button, element, input, modal, modalActions, textarea } from './elements.js';
import { shortId } from './format.js';
import type { IconName } from './icons.js';
import type { PendingRow } from './pending-rows.js';
import { recordGroups } from './push-records.js';
import { tx } from './translate.js';

/**
 * 对话框的模式：送审，无需审核时的请求合并（与送审同一条命令），或无需审核、有合并权时的一键合并到主干（`merge_branch`，
 * ADMIN-US-262 步骤四）。
 */
export type SubmitDialogMode = 'submit' | 'request-merge' | 'merge-to-main';

/** 打开对话框要的内容。 */
export interface SubmitDialogInput {
  readonly mode: SubmitDialogMode;
  /** 分支名（用户内容） */
  readonly branchName: string;
  /** 预填的标题：新建时是分支名，送审升级前未送审的那一条时是它原来的标题 */
  readonly title: string;
  /** 预填的说明 */
  readonly description: string;
  /**
   * 已推送的版本数（推送并送审时是推送之前的）；从变更请求页送审另一条分支上未送审的那一条时本机不知道，为 null，只写截至的版本
   */
  readonly versions: number | null;
  /** 云端分支头：审核或合并的版本截至它 */
  readonly head: string;
  /** 推送并送审：将推送的记录；合并到主干：将进入主干的记录（都是一条记录一行）；只送审时为空 */
  readonly rows: readonly PendingRow[];
  /** 本机还有、这次不纳入的未推送项数 */
  readonly unpushed: number;
  /** 数据模式清单：清单里实体与字段的显示名；没有时显示原名 */
  readonly schema: SchemaManifest | undefined;
  /** 重新确认的原因（已翻译，例如分支在确认之前有了新的版本）；没有时为 null */
  readonly notice: string | null;
}

/** 确认时交回的标题（去掉首尾空白）与说明。 */
export interface SubmitAnswer {
  readonly title: string;
  readonly description: string;
}

/**
 * 打开送审对话框。
 *
 * @param request - 模式、分支名、预填的标题与说明、版本、将推送的记录与说明
 * @returns 确认时为标题与说明；取消、Esc 或别的方式关闭为 null
 */
export function confirmSubmit(request: SubmitDialogInput): Promise<SubmitAnswer | null> {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const direct = request.mode === 'merge-to-main';
  const merge = request.mode !== 'submit';
  const pushing = !direct && request.rows.length > 0;
  const { dialog, box, close } = modal(dialogTitle(request), {
    icon: direct ? 'git-merge' : 'git-pull-request',
    description: tx('目标：主干'),
    wide: request.rows.length > 0
  });
  dialog.dataset['testid'] = 'submit-dialog';
  dialog.dataset['mode'] = request.mode;
  if (request.notice) {
    const notice = alert(request.notice, 'warning');
    notice.dataset['testid'] = 'submit-dialog-notice';
    box.append(notice);
  }
  if (direct) box.append(...mergePart(request));
  if (pushing) box.append(...pushPart(request, merge));
  box.append(...facts(request, merge));
  const title = input('变更请求标题', request.title, 'text', { size: 'md' });
  title.control.dataset['testid'] = 'submit-dialog-title';
  title.control.maxLength = maxTextLength;
  const description = textarea('变更请求说明', request.description, { placeholder: '说明这次改了什么、为什么改' });
  description.control.dataset['testid'] = 'submit-dialog-description';
  description.control.maxLength = maxTextLength;
  box.append(title.wrapper, description.wrapper);
  return new Promise(resolve => {
    let settled = false;
    const finish = (value: SubmitAnswer | null) => {
      if (settled) return;
      settled = true;
      close();
      opener?.focus();
      resolve(value);
    };
    const cancel = button('取消', () => finish(null), false, { tone: 'ghost' });
    cancel.dataset['testid'] = 'submit-dialog-cancel';
    const confirm = button(
      confirmLabel(request.mode, pushing),
      () => {
        if (title.control.value.trim())
          finish({ title: title.control.value.trim(), description: description.control.value });
      },
      false,
      { tone: 'primary', icon: confirmIcon(request.mode, pushing) }
    );
    confirm.dataset['testid'] = 'submit-dialog-confirm';
    const reason = element('span', '标题不能为空', 'sr-only');
    reason.id = `${dialog.getAttribute('aria-labelledby')}-reason`;
    // 标题为空：确认保留、可聚焦并写明原因（点了不交回），填回之后恢复
    const guard = () => {
      const blank = !title.control.value.trim();
      confirm.classList.toggle('btn-disabled', blank);
      confirm.classList.toggle('pointer-events-auto', blank);
      reason.hidden = !blank;
      if (!blank) {
        confirm.removeAttribute('aria-disabled');
        confirm.removeAttribute('aria-describedby');
        return;
      }
      confirm.setAttribute('aria-disabled', 'true');
      confirm.setAttribute('aria-describedby', reason.id);
    };
    title.control.addEventListener('input', guard);
    guard();
    box.append(modalActions(cancel, confirm), reason);
    dialog.addEventListener('cancel', () => finish(null));
    // 标题栏的「关闭」与协作界面卸载时的 closeModals() 只有 close
    dialog.addEventListener('close', () => finish(null));
    dialog.showModal();
    title.control.focus();
  });
}

/** 对话框标题：送审、请求合并或合并到主干哪一条分支。 */
function dialogTitle(request: SubmitDialogInput): string {
  const values = { v0: request.branchName };
  if (request.mode === 'merge-to-main') return tx('合并分支「{v0}」到主干', values);
  return request.mode === 'request-merge' ? tx('请求合并分支「{v0}」', values) : tx('送审分支「{v0}」', values);
}

/** 合并到主干的上半部分：将进入主干的记录（读法同「我的修改」页的记录清单）。 */
function mergePart(input: SubmitDialogInput): HTMLElement[] {
  return [
    element('p', tx('将进入主干的 {v0} 条记录', { v0: input.rows.length }), 'text-sm font-medium', true),
    ...recordGroups(input.rows, input.schema)
  ];
}

/** 推送并送审的上半部分：将推送的记录与推送之后的说明。 */
function pushPart(input: SubmitDialogInput, merge: boolean): HTMLElement[] {
  return [
    element('p', tx('共 {v0} 条记录', { v0: input.rows.length }), 'text-sm font-medium', true),
    ...recordGroups(input.rows, input.schema),
    element(
      'p',
      merge ? '推送后工作台成员可见，合并的是推送之后的版本' : '推送后工作台成员可见，审核的是推送之后的版本',
      'text-sm'
    )
  ];
}

/** 审核或合并的版本、这次不纳入的未推送修改，以及之后的去向（谁能看到、由谁来批准或合并，或合并到主干之后分支归档）。 */
function facts(input: SubmitDialogInput, merge: boolean): HTMLElement[] {
  const list = element('ul', '', 'list-disc space-y-1 ps-5 text-sm text-base-content/80');
  list.append(element('li', versionsLine(input, merge), '', true));
  if (input.unpushed)
    list.append(
      element(
        'li',
        tx('本机还有 {v0} 项未推送的修改，不纳入这次送审', { v0: input.unpushed }),
        'font-medium text-base-content',
        true
      )
    );
  list.append(...afterwards(input));
  return [list];
}

/** 确认之后：合并到主干不需要批准、合并后分支归档；送审与请求合并写明谁能看到、由谁来批准或合并。 */
function afterwards(input: SubmitDialogInput): HTMLElement[] {
  if (input.mode === 'merge-to-main')
    return [
      element('li', '不需要批准，确认即合并进主干'),
      element('li', tx('合并后分支「{v0}」归档', { v0: input.branchName }), '', true)
    ];
  return [
    element('li', '工作台里有查看权的成员都能看到这条变更请求'),
    element(
      'li',
      input.mode === 'request-merge' ?
        '不需要批准，由有合并权的成员合并'
      : '送审后合并预览随即生成，审核者批准之后才能合并'
    )
  ];
}

/** 审核或合并的是哪些已推送的版本：版本数（知道时）与截至的云端分支头。 */
function versionsLine(input: SubmitDialogInput, merge: boolean): string {
  const head = shortId(input.head);
  if (input.versions === null)
    return merge ?
        tx('合并的是已推送的版本，截至 {v0}', { v0: head })
      : tx('审核的是已推送的版本，截至 {v0}', { v0: head });
  const values = { v0: input.versions, v1: head };
  return merge ?
      tx('合并的是已推送的 {v0} 个版本，截至 {v1}', values)
    : tx('审核的是已推送的 {v0} 个版本，截至 {v1}', values);
}

/** 确认按钮的说法：送审、推送并送审、请求合并、推送并请求合并、合并到主干。 */
function confirmLabel(mode: SubmitDialogMode, pushing: boolean): string {
  if (mode === 'merge-to-main') return '合并到主干';
  if (mode === 'request-merge') return pushing ? '推送并请求合并' : '请求合并';
  return pushing ? '推送并送审' : '送审';
}

/** 确认按钮的图标：合并到主干是合并，推送类是上传，其余是发送。 */
function confirmIcon(mode: SubmitDialogMode, pushing: boolean): IconName {
  if (mode === 'merge-to-main') return 'git-merge';
  return pushing ? 'cloud-upload' : 'send';
}
