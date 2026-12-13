import type { CollaborationController } from './controller.js';
import { button, input, modal, modalActions } from './elements.js';
import { tx } from './translate.js';

/** 另存为新分支用到的控制器部分。 */
export type ForkController = Pick<CollaborationController, 'task' | 'online' | 'fork'>;

/**
 * 「另存为新分支」对话框（ADMIN-US-249 AC#17）：入口在分支菜单里，只对已合并、还留着未推送修改的分支（D-28 撤下实体页上方的操作条之后，
 * ADMIN-US-238）。已保存的修改先存成版本，再以云端头为起点另存成一条新分支；原分支与它的变更请求保持原来的云端版本。名称预填
 * 「〈原名〉（分叉）」；离线时确认按钮停用。
 *
 * @param controller - 当前分支、联网状态与另存动作
 * @param run - 执行确认后的另存（挂载方负责忙碌状态、失败提示与焦点）
 */
export function forkDialog(controller: ForkController, run: (work: () => Promise<unknown>) => void): void {
  const task = controller.task;
  if (!task) return;
  const { dialog, box, close } = modal('另存为新分支', {
    icon: 'git-fork',
    description:
      '已保存的修改先存成版本，再另存为一条新分支；原分支与它的变更请求保持原来的云端版本，之后可以拉取跟随。'
  });
  const name = input('新分支名称', tx('{v0}（分叉）', { v0: task.name }), 'text', { size: 'md' });
  box.append(
    name.wrapper,
    modalActions(
      button('取消', close, false, { tone: 'ghost' }),
      button(
        '另存为新分支',
        () => {
          close();
          run(() => controller.fork(name.control.value));
        },
        !controller.online,
        { tone: 'primary', icon: 'git-fork' }
      )
    )
  );
  dialog.showModal();
}
