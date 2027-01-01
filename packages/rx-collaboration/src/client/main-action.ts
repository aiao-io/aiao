/**
 * 主动作的入口（ADMIN-US-262「客户端」）：「我的修改」页页底推送按钮旁的 `my-changes-main-action` 与分支菜单里的 `branch-main-action`
 * 读同一份判定（同步工作台内核快照的 `mainAction`），执行也走同一个函数 {@link runMainAction}。入口可以经 `exclude` 排除某几种
 * （「我的修改」页不挂「合并到主干」与「查看变更请求」）。主动作不进顶栏（D-26 第 1 项）。
 *
 * @remarks
 * 入口带 `data-action`（`submit`、`push-and-submit`、`request-merge`、`push-and-request-merge`、`merge-to-main`、`view-change-request`）；停用时保留、
 * 可聚焦，`aria-disabled` 并经 `aria-describedby` 读出原因与下一步（停用原因表的文案），原因码记在 `data-disabled-reason`。
 */
import type { MainActionKind } from '../submission.js';
import { changeRequestPath } from './change-request-path.js';
import { element } from './elements.js';
import { icon, type IconName } from './icons.js';
import { steadyPaint } from './press-hold.js';
import type { SubmitOutcome } from './submit-command.js';
import type { SyncDisabledReason } from './sync-reasons.js';
import type { SyncMainAction, SyncWorkbench } from './sync-workbench.js';
import { tx, useTranslation, type Translate } from './translate.js';

/** 六种主动作的说法（中文原文，经词条表翻译）。 */
export const mainActionLabels: Readonly<Record<MainActionKind, string>> = {
  submit: '送审',
  'push-and-submit': '推送并送审',
  'request-merge': '请求合并',
  'push-and-request-merge': '推送并请求合并',
  'merge-to-main': '合并到主干',
  'view-change-request': '查看变更请求'
};

/** 六种主动作的图标。 */
const mainActionIcons: Readonly<Record<MainActionKind, IconName>> = {
  submit: 'send',
  'push-and-submit': 'cloud-upload',
  'request-merge': 'send',
  'push-and-request-merge': 'cloud-upload',
  'merge-to-main': 'git-merge',
  'view-change-request': 'git-pull-request'
};

/** 入口要用的内核成员与站内导航。 */
export interface MainActionHost {
  readonly workbench: Pick<SyncWorkbench, 'state' | 'subscribe' | 'submit'>;
  /** 站内导航：打开变更请求页 */
  readonly navigate: (path: string) => void;
}

/** 挂载入口的选项：内核、导航、入口的标识与翻译。 */
export interface MainActionOptions extends MainActionHost {
  /** 入口的 testid（「我的修改」页是 `my-changes-main-action`） */
  readonly testid: string;
  /** 不在这个入口出现的主动作（「我的修改」页不挂「合并到主干」与「查看变更请求」，分支菜单仍按同一份判定挂它们） */
  readonly exclude?: readonly MainActionKind[];
  readonly translate?: Translate;
  readonly subscribeLanguage?: (listener: () => void) => () => void;
}

let sequence = 0;

/**
 * 执行主动作：查看变更请求直接打开它；送审类与合并到主干打开送审对话框（内核的 {@link SyncWorkbench.submit}），送出去了或分支已有
 * 审核中的那一条时打开它；合并到主干成功（结果提示写明已合并，ADMIN-US-262 步骤四）与没有送出时停在原地。停用或没有主动作时什么都
 * 不做（入口另外读出原因）。
 *
 * @param main - 此刻的主动作（内核快照的 `mainAction`）
 * @param submit - 送审类动作的执行（内核的 `submit()`）
 * @param navigate - 站内导航
 */
export async function runMainAction(
  main: SyncMainAction | null,
  submit: () => Promise<SubmitOutcome>,
  navigate: (path: string) => void
): Promise<void> {
  if (!main || main.disabledReason) return;
  if (main.action === 'view-change-request') {
    if (main.prId) navigate(changeRequestPath(main.prId));
    return;
  }
  const outcome = await submit();
  if (outcome.kind === 'submitted' || outcome.kind === 'exists') navigate(changeRequestPath(outcome.prId));
}

/**
 * 原因与下一步连成一句（同「我的修改」页与顶栏同步按钮）。
 *
 * @param reason - 停用原因
 * @returns 读屏读出的一句
 */
export function mainActionReasonText(reason: SyncDisabledReason): string {
  return tx('{v0}。{v1}', { v0: reason.reason, v1: reason.next });
}

/**
 * 「我的修改」页的主动作按钮：挂进页底推送按钮旁的挂载点（`my-changes-main-actions`），按快照变化重绘；没有主动作时不渲染。
 *
 * @param host - 挂载点
 * @param options - 内核、导航、入口标识与翻译
 * @returns 卸载函数
 */
export function mountMainAction(host: HTMLElement, options: MainActionOptions): () => void {
  useTranslation(options.translate);
  const reasonId = `main-action-reason-${++sequence}`;
  const draw = () => {
    const main = options.workbench.state.mainAction;
    const shown = main && !options.exclude?.includes(main.action) ? main : null;
    const focused = host.contains(host.ownerDocument.activeElement);
    host.replaceChildren(...(shown ? actionButton(shown, options, reasonId) : []));
    if (focused) host.querySelector<HTMLElement>('button')?.focus();
  };
  const paint = steadyPaint(draw, host);
  const unsubscribe = options.workbench.subscribe(paint.follow);
  const unsubscribeLanguage = options.subscribeLanguage?.(paint.follow);
  paint.now();
  return () => {
    paint.dispose();
    unsubscribe();
    unsubscribeLanguage?.();
    host.replaceChildren();
  };
}

/** 主动作按钮与停用时读出的原因。 */
function actionButton(main: SyncMainAction, options: MainActionOptions, reasonId: string): HTMLElement[] {
  const node = element('button', '', 'btn btn-sm gap-1.5 font-medium');
  node.type = 'button';
  node.dataset['testid'] = options.testid;
  node.dataset['focusKey'] = options.testid;
  node.dataset['action'] = main.action;
  node.append(icon(mainActionIcons[main.action], 'size-4'), document.createTextNode(tx(mainActionLabels[main.action])));
  node.addEventListener(
    'click',
    () => void runMainAction(options.workbench.state.mainAction, () => options.workbench.submit(), options.navigate)
  );
  const reason = main.disabledReason;
  if (!reason) return [node];
  const text = mainActionReasonText(reason);
  node.setAttribute('aria-disabled', 'true');
  node.dataset['disabledReason'] = reason.code;
  node.setAttribute('aria-describedby', reasonId);
  node.classList.add('btn-disabled', 'pointer-events-auto');
  node.title = text;
  const described = element('span', text, 'sr-only', true);
  described.id = reasonId;
  described.dataset['testid'] = `${options.testid}-reason`;
  described.dataset['code'] = reason.code;
  return [node, described];
}
