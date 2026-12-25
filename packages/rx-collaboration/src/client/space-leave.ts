/**
 * 离开工作台的拦截（ADMIN-US-237 AC#8）：在轻量入口里，三端的导航守卫（React 的 `useBlocker`、Angular 的
 * `canActivateChild`、Vue 的 `beforeEach`）只问这里，不导入协作界面；协作界面挂在工作台子树里时登记判定函数。
 * 实体页还有未保存的输入时，工作台里的另一个菜单与后退都被拦下（ADMIN-US-238 AC#4）。
 */
import { routerPath } from './base-path.js';

/** 判定函数：去这个站内地址是否放行。 */
export type SpaceLeaveGuard = (pathname: string) => boolean;

let current: SpaceLeaveGuard | null = null;

/**
 * 登记判定函数（同一时刻只有一个空间页）。
 *
 * @param guard - 判定函数
 * @returns 撤销登记
 */
export function registerSpaceLeaveGuard(guard: SpaceLeaveGuard): () => void {
  current = guard;
  return () => {
    if (current === guard) current = null;
  };
}

/**
 * 导航到 `to` 是否放行：没有登记判定函数（不在空间子树里）时放行。
 *
 * @param to - 目标的站内地址（可带查询与片段）
 * @returns 是否放行
 */
export function canLeaveSpace(to: string): boolean {
  return current ? current(new URL(to, 'https://app.invalid').pathname) : true;
}

/** 接收空间实体页未保存状态的一方（协作界面挂在空间里时登记）。 */
export type SpaceUnsavedSink = (dirty: boolean) => void;

let sink: SpaceUnsavedSink | null = null;

/**
 * 登记接收方（ADMIN-US-238）：空间实体页把 `EntityList` 的未保存状态报到这里，协作界面据此标出、离开前提示，
 * 并拦下推送、拉取与切换分支。
 *
 * @param next - 接收方
 * @returns 撤销登记
 */
export function registerSpaceUnsavedSink(next: SpaceUnsavedSink): () => void {
  sink = next;
  return () => {
    if (sink === next) sink = null;
  };
}

/**
 * 空间实体页报告未保存的输入（React 的 `onDirtyChange`、Angular 的 `dirtyChange`、Vue 的 `dirty-change` 原样转过来）；
 * 页面卸载时报一次 false。没有接收方（不在空间里）时什么都不做。
 *
 * @param dirty - 有没有未保存的输入
 */
export function reportSpaceUnsaved(dirty: boolean): void {
  unsavedAt = dirty ? routerPath(location.pathname) : null;
  sink?.(dirty);
}

let unsavedAt: string | null = null;

/**
 * 报告未保存输入时实体页所在的路径（ADMIN-US-238 AC#4）：有未保存的输入时，只有留在这个路径上（只换查询参数）才放行。
 * 记在报告时，所以浏览器后退时地址栏已经变了也认得出原来的页面。
 *
 * @returns 路径；没有未保存的输入时为 null
 */
export function spaceUnsavedPath(): string | null {
  return unsavedAt;
}

/** 页面里不在对话框中、此刻有未保存输入的控件带的标记（{@link markUnsavedInput}）。 */
const unsavedInputAttribute = 'data-unsaved-input';

/**
 * 标出（或撤掉）一个不在对话框里、此刻有未保存输入的控件（订单页详情里的处理备注，ADMIN-US-287 AC#11）：被未保存的输入拦下的动作由
 * {@link focusOpenForm} 把焦点带回它。
 *
 * @param control - 控件
 * @param unsaved - 有没有未保存的输入
 */
export function markUnsavedInput(control: HTMLElement, unsaved: boolean): void {
  control.toggleAttribute(unsavedInputAttribute, unsaved);
}

/**
 * 焦点回到打开着的表单：原生对话框或 ARIA 对话框（三端实体列表的详情对话框不一定是 `<dialog>`）；没有打开着的对话框时，回到页面里
 * 标出有未保存输入的控件（{@link markUnsavedInput}）。被未保存的输入拦下的动作（离开空间、切换分支、推送、拉取）都这样把用户带回表单。
 */
export function focusOpenForm(): void {
  const inDialog = document.querySelector<HTMLElement>(
    ':is(dialog[open], [role="dialog"]) :is(input, textarea, select):not([type="hidden"]):not([disabled])'
  );
  (inDialog ?? document.querySelector<HTMLElement>(`[${unsavedInputAttribute}]:not([disabled])`))?.focus();
}
