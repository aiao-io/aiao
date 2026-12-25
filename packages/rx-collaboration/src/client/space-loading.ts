/**
 * 首次载入的进度页（ADMIN-US-239 步骤一）：此设备第一次进入工作台、把主干载入本机期间，在工作台的主区域显示「已载入 n / 共 m 个版本」；
 * 中断时停在这里写明已暂停或没有完成的原因与下一步，给出「重试」，不显示任何记录、不放行到页面。
 *
 * @remarks
 * 页面元素常驻、原地更新：进度每页一变，读屏只读状态区里变了的那一句，Tab 到「重试」之后的重绘不会让焦点丢失。状态来自控制器的
 * `spaceLoad`（同一账号的其他标签页照本机记录显示同一进度）。总数未知（上一版服务端不给剩余版本数）时只写已载入的版本数。
 */
import type { SpaceLoadState } from './controller.js';
import { button, element, iconTile, showToned, toned } from './elements.js';
import { tx } from './translate.js';

/** 进度页，见 {@link spaceLoadingPage}。 */
export interface SpaceLoadingPage {
  /** 常驻的页面元素（标识 `space-loading`，`data-state`、`data-loaded`、`data-total` 随状态更新） */
  readonly node: HTMLElement;
  /**
   * 按载入状态原地更新
   *
   * @param state - 载入状态
   */
  show(state: SpaceLoadState): void;
}

/** 各状态的标题。 */
const titles: Readonly<Record<SpaceLoadState['state'], string>> = {
  running: '正在载入工作台…',
  paused: '载入已暂停',
  failed: '载入没有完成'
};

/**
 * 首次载入的进度页。
 *
 * @param retry - 点「重试」：从已载入的版本继续
 * @returns 进度页
 */
export function spaceLoadingPage(retry: () => void): SpaceLoadingPage {
  const node = element(
    'div',
    '',
    'flex flex-col items-center gap-3 rounded-box border border-dashed border-base-300 px-6 py-10 text-center'
  );
  node.dataset['testid'] = 'space-loading';
  const title = element('p', '', 'font-medium');
  const description = element('p', '', 'max-w-md text-sm text-base-content/70 empty:hidden');
  const status = element('div', '', 'flex flex-col items-center gap-1');
  status.setAttribute('role', 'status');
  const progress = element('p', '', 'text-sm tabular-nums');
  progress.dataset['testid'] = 'space-loading-progress';
  const reason = toned('p', '', 'warning', 'max-w-md text-sm empty:hidden');
  reason.dataset['testid'] = 'space-loading-reason';
  const next = element('p', '', 'max-w-md text-sm text-base-content/70 empty:hidden');
  status.append(progress, reason, next);
  const bar = element('progress', '', 'progress progress-primary w-64');
  bar.setAttribute('aria-hidden', 'true');
  const action = button('重试', retry, false, { tone: 'primary', icon: 'refresh-cw', testid: 'space-loading-retry' });
  node.append(iconTile('refresh-cw', 'lg'), title, description, bar, status, action);
  return {
    node,
    show(state) {
      const running = state.state === 'running';
      node.dataset['state'] = state.state;
      node.dataset['loaded'] = String(state.loaded);
      if (state.total === null) node.removeAttribute('data-total');
      else node.dataset['total'] = String(state.total);
      title.textContent = tx(titles[state.state]);
      // 不适用的说明清空（不只是隐藏），读屏与文本断言都读不到
      description.textContent = running ? tx('此设备第一次进入工作台，正在载入主干；载入完成之前不显示记录') : '';
      progress.textContent =
        state.total === null ?
          tx('已载入 {v0} 个版本', { v0: state.loaded })
        : tx('已载入 {v0} / 共 {v1} 个版本', { v0: state.loaded, v1: state.total });
      // 总数未知时进度条不定长
      if (state.total === null) bar.removeAttribute('value');
      else {
        bar.max = Math.max(state.total, 1);
        bar.value = state.loaded;
      }
      showToned(reason, 'warning', state.reason === null ? '' : tx(state.reason));
      next.textContent = state.state === 'paused' ? tx('恢复联网后点「重试」，从已载入的版本继续') : '';
      action.hidden = running;
    }
  };
}
