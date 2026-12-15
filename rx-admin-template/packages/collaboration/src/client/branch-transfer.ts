/**
 * 移交对话框（ADMIN-US-254 AC#4、AC#7）：分支页「移交」打开，只列出有编辑权的其他有效成员（`transfer.ts` 的 `transferRecipients()`），写明
 * 先进入待接收、接收之后接收方不能审核这条分支的变更请求。确认即交给调用方发移交命令；取消零变化。没有可选的成员时写明原因，确认停用。
 */
import type { Member } from '../model.js';
import type { BranchRow } from './branch-list.js';
import { button, element, modal, modalActions, select, withUserContent } from './elements.js';

/** 打开移交对话框要的几样。 */
export interface TransferDialogOptions {
  /** 要移交的分支（只用名称：分支页的行，或遗留通知上的一条分支） */
  readonly row: Pick<BranchRow, 'name'>;
  /** 可选的接收方，按加入顺序 */
  readonly recipients: readonly Member[];
  /** 确认：发移交命令（失败由调用方统一提示） */
  readonly confirm: (toId: string) => Promise<void>;
}

/**
 * 打开移交对话框（`branch-transfer-dialog`）：接收方下拉（`branch-transfer-recipient`）、后果说明（`branch-transfer-consequence`）、确认与取消。
 *
 * @param options - 分支、可选的接收方与确认动作
 */
export function transferDialog(options: TransferDialogOptions): void {
  const { row, recipients } = options;
  const { dialog, box, close } = modal('移交分支', { icon: 'git-branch' });
  dialog.dataset['testid'] = 'branch-transfer-dialog';
  const body = element('div', '', 'flex flex-col gap-2 text-sm');
  body.append(withUserContent('把分支「{v0}」交给另一名有编辑权的成员', { v0: row.name }, 'v0', 'font-medium'));
  const consequence = element(
    'p',
    '接收方接收之后才生效。对方会看到：接收后你不能审核这条分支的变更请求',
    'text-base-content/80'
  );
  consequence.dataset['testid'] = 'branch-transfer-consequence';
  body.append(consequence);
  const picker = select(
    '接收方',
    recipients.map(member => ({ value: member.id, label: member.email })),
    recipients[0]?.id
  );
  picker.control.dataset['testid'] = 'branch-transfer-recipient';
  const accept = button(
    '移交',
    async () => {
      const toId = picker.control.value;
      close();
      await options.confirm(toId);
    },
    !recipients.length,
    { tone: 'primary' }
  );
  accept.dataset['action'] = 'transfer';
  const cancel = button('取消', close, false, { tone: 'ghost' });
  cancel.dataset['action'] = 'cancel';
  if (recipients.length) body.append(picker.wrapper);
  else body.append(element('p', '工作台里没有其他有编辑权的成员，暂时不能移交', 'text-base-content/70'));
  box.append(body, modalActions(cancel, accept));
  dialog.showModal();
  if (recipients.length) picker.trigger.focus();
  else cancel.focus();
}
