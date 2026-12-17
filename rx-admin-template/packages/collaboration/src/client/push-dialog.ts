/**
 * 推送弹窗（ADMIN-US-229，2026-12-10 用户拍板）：顶栏同步按钮的推送态与联网提示里的「推送」在任何页面上都弹在原地、不跳转，弹窗里挂的是
 * 「我的修改」页的提交视图（`mountMyChanges` 的 `embedded` 形态，复用整页的清单、详情与推送框，不另写一份）。
 *
 * @remarks
 * 形态是原生 `dialog` 的模态对话框（`elements.ts` 的 `modal()`，挂在 `document.body` 上、不随页面重绘）：左栏是筛选栏（筛选框、放弃修改与树形 / 列表切换）与
 * 按实体分组的记录清单，底部是推送说明（预填自动摘要，可改）与「推送到 〈分支〉」；右栏是选中那一行字段的改前 → 改后，顶部最右边是「隐藏相同项」；窄屏上一栏一栏切换。
 * 打开后焦点落在说明框。这里面没有「历史」页签与需要处理区块——那是整页的事。
 *
 * 弹窗只负责核对与确认（同旧确认条的流程）：点「推送到 〈分支〉」时弹窗关闭、交回说明与渲染清单时的捕获位（{@link SyncPushRequest}），推送由内核
 * 在弹窗关闭之后执行——顶栏显示进行中与结果，用户可以接着干活；右上角关闭与 Esc 是取消，交回 `null`。焦点回到打开它的按钮，用户留在原来的页面。
 *
 * 收尾只有一处（{@link openPushDialog} 里的 `finish`，幂等）：Esc 时 `modal()` 在 `cancel` 里把对话框移出文档，浏览器随后不再发 `close`，
 * 所以 `cancel` 与 `close` 都要听——只听 `close` 会让弹窗关了而内核还以为开着（再点推送没反应）；先关掉对话框再取回焦点，模态开着时页面其余部分是
 * 惰性的，焦点放不过去。
 */
import { button, element, modal } from './elements.js';
import { mountMyChanges, type MyChangesOptions } from './my-changes.js';
import type { SyncPushRequest } from './sync-workbench.js';
import { tx } from './translate.js';

/** 打开推送弹窗的选项。 */
export interface PushDialogOptions {
  /**
   * 「我的修改」页的选项（页面宿主那一份）去掉只属于整页的项：地址与页签、送审类的主动作、历史里的变更请求入口。弹窗里的站内导航
   * （记录显示名的链接等）先关弹窗再跳。
   */
  readonly page: Omit<
    MyChangesOptions,
    'embedded' | 'tab' | 'selectTab' | 'address' | 'mainActions' | 'openChangeRequest'
  >;
  /** 关闭之后把焦点还给打开它的按钮（顶栏同步组重绘后按钮已是新元素）；不给时还给打开前有焦点的元素 */
  readonly restoreFocus?: () => void;
}

/**
 * 打开推送弹窗。
 *
 * @param options - 页面选项与取回焦点的函数
 * @returns 弹窗关闭时兑现：点了推送按钮是说明与捕获位，取消（右上角关闭、Esc、协作界面卸载）是 `null`
 */
export function openPushDialog(options: PushDialogOptions): Promise<SyncPushRequest | null> {
  const { page } = options;
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const { dialog, box, close } = modal(tx('推送到分支「{v0}」', { v0: page.controller.task?.name ?? '' }), {
    icon: 'cloud-upload'
  });
  dialog.dataset['testid'] = 'push-dialog';
  // 大对话框：宽屏左右两栏放得下，窄屏几乎占满；内容区自己滚动，页头不动
  box.className =
    'fixed inset-auto top-1/2 left-1/2 m-0 flex h-[min(88dvh,48rem)] max-h-[88dvh] w-[min(96vw,84rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 overflow-hidden rounded-box bg-base-100 p-4 text-base-content shadow-xl outline-none';
  // 收尾的唯一出口：下面的按钮、页面与监听都经它（定义在后面，调用时已就绪）
  let finish: (request: SyncPushRequest | null) => void;
  const header = box.firstElementChild as HTMLElement;
  header.classList.add('shrink-0', 'items-center');
  const closeButton = button('关闭', () => finish(null), false, {
    tone: 'ghost',
    size: 'sm',
    icon: 'x',
    iconOnly: true
  });
  closeButton.dataset['testid'] = 'push-dialog-close';
  closeButton.classList.add('ms-auto');
  header.append(closeButton);
  const body = element(
    'div',
    '',
    'min-h-0 min-w-0 flex-1 overflow-auto rounded-box border border-base-300 bg-base-100'
  );
  box.append(body);
  const answered = new Promise<SyncPushRequest | null>(resolve => {
    let done = false;
    const unmount = mountMyChanges(body, {
      ...page,
      navigate: path => {
        finish(null);
        page.navigate(path);
      },
      embedded: { submit: request => finish(request) }
    });
    finish = request => {
      if (done) return;
      done = true;
      close();
      unmount();
      if (options.restoreFocus) options.restoreFocus();
      else opener?.focus();
      resolve(request);
    };
  });
  // 关闭的各种途径：右上角与推送按钮直接调 finish；Esc 只有 cancel；协作界面卸载时的 closeModals() 只有 close
  dialog.addEventListener('cancel', () => finish(null));
  dialog.addEventListener('close', () => finish(null));
  dialog.showModal();
  body.querySelector<HTMLElement>('[data-testid="my-changes-message"]')?.focus();
  return answered;
}
