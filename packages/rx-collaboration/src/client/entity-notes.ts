import type { CollaborationController } from './controller.js';
import { alert } from './elements.js';

/** 实体页上方跟随当前分支的历史恢复说明（ADMIN-US-258）。 */
export function entityPageNotes(controller: Pick<CollaborationController, 'task'>): HTMLElement[] {
  return controller.task?.restoring ? [alert('修改来自历史版本的恢复，推送后形成新的版本', 'info')] : [];
}
