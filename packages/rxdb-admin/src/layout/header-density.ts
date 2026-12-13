/**
 * 顶栏的疏密档：按顶栏自身的宽度（而不是视口宽度）决定部件收多紧。
 *
 * @remarks
 * 侧栏与停靠在右侧的偏好面板都会挤占顶栏，视口宽度因此不能代表顶栏的可用宽度。
 * - `full`：完整，部件带文字标签；
 * - `compact`：紧凑，部件只留图标（名称仍是可访问名称与悬停提示）；
 * - `minimal`：极简，面包屑与次要的内置部件（主题、语言、时区、全屏、刷新、锁屏）也收起，
 *   它们仍可经偏好面板与命令面板使用。
 *
 * 样式读取顶栏上的 `data-density` 属性，自定义部件读取 `AdminShell.compactHeader`。
 */
export type HeaderDensity = 'full' | 'compact' | 'minimal';

/** 顶栏窄于它（rem）时部件收成图标：默认部件带文字标签约需 43rem，留出面包屑与长文案（英文）的余量。 */
export const HEADER_COMPACT_BELOW_REM = 64;

/** 顶栏窄于它（rem）时进入极简档：此时连面包屑也放不下，次要部件让位给必需的入口。 */
export const HEADER_MINIMAL_BELOW_REM = 40;

/**
 * 由顶栏宽度推导疏密档。
 * @param width - 顶栏宽度（px）。
 * @param rem - 根字号（px），阈值按它换算，字号偏好调大后同样的像素宽度会落在更紧的档。
 * @returns 疏密档。
 */
export function headerDensityOf(width: number, rem: number): HeaderDensity {
  if (width < HEADER_MINIMAL_BELOW_REM * rem) return 'minimal';
  if (width < HEADER_COMPACT_BELOW_REM * rem) return 'compact';
  return 'full';
}

/**
 * 观察顶栏的宽度，随它的变化回报疏密档。
 *
 * @remarks
 * 绑定后会立即回报一次（`ResizeObserver` 在开始观察时总会通知）；疏密档没变时回调照常触发，
 * 去重交给接收方（`ShellUi.setHeaderDensity` 对相同的值不通知）。
 * @param header - 顶栏元素（`.admin-header`）。
 * @param onChange - 回报疏密档的回调。
 * @returns 断开观察的函数。
 */
export function observeHeaderDensity(header: HTMLElement, onChange: (density: HeaderDensity) => void): () => void {
  const view = header.ownerDocument.defaultView as Window & typeof globalThis;
  const root = header.ownerDocument.documentElement;
  const observer = new view.ResizeObserver(() => {
    const rem = Number.parseFloat(view.getComputedStyle(root).fontSize);
    onChange(headerDensityOf(header.getBoundingClientRect().width, rem));
  });
  observer.observe(header);
  return () => observer.disconnect();
}
