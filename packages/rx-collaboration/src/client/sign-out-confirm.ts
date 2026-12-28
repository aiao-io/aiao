/**
 * 退出确认（ADMIN-US-234 AC#1、AC#2）：此设备上还有未推送的修改时，「退出账号」先弹确认，逐行列出分支名与项数，写明这些修改只保存在
 * 此设备、退出会清除此账号的本机数据与未推送修改、其他设备看不到；动作是取消、先去推送与清理后退出。
 *
 * @remarks
 * 账号菜单在首屏的轻量入口里，不能为了读项数去加载协作包其余部分或打开团队库：汇总只读本机记录（{@link TaskLedger}，`localStorage`
 * 同步可读），每条分支的未推送记录数由同步工作台内核在每次重算 ↑N 时写进它（口径同 ADMIN-US-229 的 ↑N）。「先去推送」把要切到的
 * 分支记进会话存储，再导航到「我的修改」页；内核进入工作台之后读一次即清，切到那条分支（{@link takeGotoPush}）。
 */
import { type UnpushedAppData } from './app-local-data.js';
import { alert, button, element, modal, modalActions, toned } from './elements.js';
import { TaskLedger, type LedgerStorage } from './task-ledger.js';
import { tx } from './translate.js';
import { unpushedExportButton } from './unpushed-exporter.js';

/** 一条有未推送修改的分支（读本机记录，不打开团队库）。 */
export interface UnpushedBranch {
  /** 分支的云端标识（本机记录的键） */
  readonly taskId: string;
  /** 分支名（用户内容） */
  readonly name: string;
  /** 未推送记录数 */
  readonly unpushed: number;
}

/**
 * 当前账号在此设备上有未推送修改的分支，按建分支时间排列；别的账号的记录不读。
 *
 * @param storage - 本机记录所在的存储（浏览器里是 `localStorage`）
 * @param userId - 当前账号
 * @returns 有未推送修改的分支
 */
export function unpushedBranches(storage: LedgerStorage, userId: string): UnpushedBranch[] {
  return new TaskLedger(storage)
    .list(userId)
    .filter(entry => entry.unpushed > 0)
    .map(entry => ({ taskId: entry.context.taskId, name: entry.name, unpushed: entry.unpushed }));
}

/** 「先去推送」要切到的分支（会话存储，按账号一个键）。 */
const gotoPushKey = (userId: string) => `admin-collaboration-goto-push:${userId}`;

/**
 * 记下「先去推送」要切到的分支，供进入工作台之后的内核读取。
 *
 * @param storage - 会话存储
 * @param userId - 当前账号
 * @param taskId - 第一条有未推送修改的分支
 */
export function requestGotoPush(storage: Pick<Storage, 'setItem'>, userId: string, taskId: string): void {
  storage.setItem(gotoPushKey(userId), taskId);
}

/**
 * 取出并清掉「先去推送」要切到的分支。
 *
 * @param storage - 会话存储
 * @param userId - 当前账号
 * @returns 分支的云端标识；没有时为 null
 */
export function takeGotoPush(storage: Pick<Storage, 'getItem' | 'removeItem'>, userId: string): string | null {
  const taskId = storage.getItem(gotoPushKey(userId));
  if (taskId !== null) storage.removeItem(gotoPushKey(userId));
  return taskId;
}

/** 退出确认的结果。 */
export type SignOutChoice = 'cancel' | 'push' | 'anyway' | 'device-data';

/**
 * 弹出退出确认：逐行列出有未推送修改的分支与项数；离线时写明不能推送、未推送修改会随退出清除，「先去推送」停用并读出
 * 原因。按 Esc、点标题栏的「关闭」与「取消」一样，会话与数据不变。
 *
 * 应用自己的本机数据里未推送的操作另起一行写明条数（ADMIN-US-284 AC#12）：它们不属于任何分支，同样只保存在此设备。
 *
 * @param branches - 有未推送修改的分支；没有时 `appData` 至少有一份
 * @param online - 是否在线
 * @param deviceData - 给出前往「此设备上的数据」的入口（共用电脑上从那里移除后退出，AC#1）
 * @param appData - 有未推送操作的应用数据，读应用登记的本机记录（`app-local-data.ts`）
 * @returns 用户的选择
 */
export function confirmSignOut(
  branches: readonly UnpushedBranch[],
  online: boolean,
  deviceData = false,
  appData: readonly UnpushedAppData[] = []
): Promise<SignOutChoice> {
  return new Promise(resolve => {
    const { dialog, box, close } = modal('退出账号', {
      icon: 'log-out',
      description:
        '这些修改只保存在此设备，其他设备看不到；退出会清除此设备上的当前账号数据，未推送修改将永久丢失，已推送的内容可重新登录后从云端恢复。'
    });
    dialog.dataset['testid'] = 'sign-out-confirm';
    const list = element('ul', '', 'list-disc space-y-1 ps-5 text-sm');
    for (const branch of branches) {
      const row = element('li', tx('{v0}：{v1} 项未推送的修改', { v0: branch.name, v1: branch.unpushed }), '', true);
      row.dataset['testid'] = 'sign-out-confirm-row';
      row.dataset['branchId'] = branch.taskId;
      row.dataset['unpushed'] = String(branch.unpushed);
      list.append(row);
    }
    for (const { data, unpushed } of appData) {
      const row = element('li', tx(data.texts.signOut, { v0: unpushed }), '', true);
      row.dataset['testid'] = `sign-out-confirm-${data.key}`;
      row.dataset['unpushed'] = String(unpushed);
      list.append(row);
    }
    box.append(list);
    // 被浏览器挂起的后台标签页收不到也回不了询问（AC#2）：如实写明
    box.append(
      element(
        'p',
        '可能还有标签页没有应答（例如被浏览器挂起的后台标签页），其中未保存的输入在退出后会丢失',
        'text-sm text-base-content/70'
      )
    );
    const reasonId = `${dialog.getAttribute('aria-labelledby') ?? 'sign-out'}-push-reason`;
    if (!online) {
      const offline = toned('p', tx('当前离线，不能推送；未推送的修改会在退出时删除'), 'warning', 'text-sm');
      offline.id = reasonId;
      box.append(offline);
    }
    // 先定下选择再关：关闭本身算取消
    const settle = (choice: SignOutChoice) => {
      resolve(choice);
      close();
    };
    const cancel = button('取消', () => settle('cancel'), false, { tone: 'ghost', testid: 'sign-out-cancel' });
    // 离线时停用但可聚焦并读出原因（同同步按钮的停用写法）
    const push = button(
      '先去推送',
      () => {
        if (online) settle('push');
      },
      false,
      { tone: 'ghost', testid: 'sign-out-goto-push' }
    );
    if (!online) {
      push.setAttribute('aria-disabled', 'true');
      push.setAttribute('aria-describedby', reasonId);
      push.classList.add('btn-disabled');
    }
    const anyway = button('清理并退出', () => settle('anyway'), false, {
      tone: 'danger',
      icon: 'log-out',
      testid: 'sign-out-anyway'
    });
    const extra: HTMLElement[] = [];
    if (deviceData)
      extra.push(
        button('此设备上的数据', () => settle('device-data'), false, {
          tone: 'ghost',
          icon: 'hard-drive',
          testid: 'sign-out-device-data'
        })
      );
    // 导出修改清单：一个文件覆盖这些分支（AC#1、AC#4），导出不改变任何修改
    const exported = unpushedExportButton(message => box.append(alert(message, 'error')));
    box.append(modalActions(cancel, exported, ...extra, push, anyway));
    dialog.addEventListener('close', () => resolve('cancel'));
    dialog.showModal();
    cancel.focus();
  });
}
