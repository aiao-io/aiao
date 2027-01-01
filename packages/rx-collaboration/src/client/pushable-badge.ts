/**
 * 侧栏工作台菜单上的未推送条数（ADMIN-US-231）：「我的修改」入口上是 ↑N（`my-changes-nav-count`），各实体菜单上是该实体的未推送
 * 记录数（`menu-pushable-count`，`data-entity` 为 `命名空间/实体名`）；为 0 时不渲染。各实体之和等于 ↑N（同一次读取，契约 C07）。
 * 「我的修改」入口上另有需要处理数（ADMIN-US-232，`sync-attention-count`，带 `data-count`，为 0 时不渲染）：读内核 `attention` 的
 * 条目数，与该页需要处理区块的标题是同一个数，不进状态标识的文字；入口的可访问名称一并读出（「需要处理 2 项」）。
 * 设置组「用量与配额」入口上是接近上限的文字标记（ADMIN-US-248 AC#4，`menu-settings-near-limit`，带 `data-items`）：读内核的
 * `quotaNearLimit`，任一项达到配额的 80% 时出现，写「接近上限」，与「用量与配额」页上那一项的标记是同一个判定。
 *
 * @remarks
 * 在轻量入口 `@aiao/rx-collaboration/auth` 里：只订阅外壳的位置信号，在工作台且首次载入已完成时才动态导入协作包主入口、
 * 读同步工作台内核（写法同同步部件的槽位）；位置变回本机数据或变为载入中时卸载。三端的薄宿主挂在根 `AdminLayout` 的菜单附加内容
 * 上——侧栏在工作台的 Provider 之外渲染，不能经库取数。
 */
import { steadyPaint } from './press-hold.js';
import { shellLocation, showsSyncGroup, type ShellLocationSignal } from './shell-location.js';
import type { SyncWorkbench } from './sync-workbench.js';
import { tx, useTranslation, type Translate } from './translate.js';

/** 动态导入后用到的主入口成员。 */
export interface PushableBadgeModule {
  defaultSyncWorkbench: typeof import('./sync-workbench.js').defaultSyncWorkbench;
}

/** 挂载徽标的选项。 */
export interface PushableBadgeOptions {
  /** 某个实体（`命名空间/实体名`）的未推送数；不给时是「我的修改」入口上的 ↑N */
  readonly entity?: string;
  /** 挂在设置组「用量与配额」入口上：只画接近上限的标记（ADMIN-US-248），不画未推送数 */
  readonly usage?: boolean;
  readonly translate?: Translate;
  readonly subscribeLanguage?: (listener: () => void) => () => void;
  /** 位置信号；缺省全应用共用的那一个 */
  readonly signal?: ShellLocationSignal;
  /** 导入主入口；缺省 `import('../index.js')`（单测替身） */
  readonly load?: () => Promise<PushableBadgeModule>;
}

/**
 * 挂载侧栏菜单项上的未推送条数。
 *
 * @param host - 容器元素（菜单项的附加内容位）；卸载时清空
 * @param options - 实体、翻译与语言订阅
 * @returns 卸载函数
 */
export function mountPushableBadge(host: HTMLElement, options: PushableBadgeOptions = {}): () => void {
  useTranslation(options.translate);
  const signal = options.signal ?? shellLocation;
  const load = options.load ?? (() => import('../index.js'));
  let attached: (() => void) | undefined;
  let attempt = 0;
  let disposed = false;
  const detach = () => {
    attached?.();
    attached = undefined;
    host.replaceChildren();
  };
  const attach = (workbench: Pick<SyncWorkbench, 'state' | 'subscribe'>) => {
    const draw = () =>
      host.replaceChildren(
        ...(options.usage ?
          nearLimitMarker(workbench.state.quotaNearLimit)
        : [
            ...badge(workbench.state, options.entity),
            ...(options.entity === undefined ? attentionBadge(workbench.state.attention.length) : [])
          ])
      );
    // 徽标在菜单项里：按在徽标上时它被换掉，菜单项同样收不到这次点击
    const paint = steadyPaint(draw, host);
    const unsubscribe = workbench.subscribe(paint.follow);
    const unsubscribeLanguage = options.subscribeLanguage?.(paint.follow);
    paint.now();
    attached = () => {
      paint.dispose();
      unsubscribe();
      unsubscribeLanguage?.();
    };
  };
  const update = () => {
    if (!showsSyncGroup(signal.value)) {
      attempt++;
      detach();
      return;
    }
    if (attached) return;
    const current = ++attempt;
    void load().then(module => {
      if (disposed || current !== attempt || attached || !showsSyncGroup(signal.value)) return;
      attach(module.defaultSyncWorkbench());
    });
  };
  const unsubscribe = signal.subscribe(update);
  update();
  return () => {
    disposed = true;
    unsubscribe();
    detach();
  };
}

/**
 * 徽标本身：数字带标识，读屏读带单位的说法；为 0 时不渲染。
 *
 * @param state - 内核快照里的 ↑N 与按实体的未推送数
 * @param entity - 实体（`命名空间/实体名`）；不给时取 ↑N
 * @returns 徽标与读屏文字；为 0 时为空
 */
function badge(state: Pick<SyncWorkbench['state'], 'pushable' | 'pushableByEntity'>, entity?: string): HTMLElement[] {
  const count = entity === undefined ? state.pushable : (state.pushableByEntity[entity] ?? 0);
  if (!count) return [];
  const node = document.createElement('span');
  node.className = 'badge badge-primary badge-xs';
  node.dataset['testid'] = entity === undefined ? 'my-changes-nav-count' : 'menu-pushable-count';
  if (entity !== undefined) node.dataset['entity'] = entity;
  node.textContent = String(count);
  node.setAttribute('aria-hidden', 'true');
  const spoken = document.createElement('span');
  spoken.className = 'sr-only';
  spoken.textContent = tx('未推送 {v0} 条记录', { v0: count });
  return [node, spoken];
}

/**
 * 「我的修改」入口上的需要处理数（ADMIN-US-232）：警示色徽标，数字带标识与 `data-count`，读屏读「需要处理 n 项」；为 0 时不渲染。
 *
 * @param count - 需要处理的条目数（内核快照 `attention` 的长度）
 * @returns 徽标与读屏文字；为 0 时为空
 */
function attentionBadge(count: number): HTMLElement[] {
  if (!count) return [];
  const node = document.createElement('span');
  node.className = 'badge badge-warning badge-xs';
  node.dataset['testid'] = 'sync-attention-count';
  node.dataset['count'] = String(count);
  node.textContent = String(count);
  node.setAttribute('aria-hidden', 'true');
  const spoken = document.createElement('span');
  spoken.className = 'sr-only';
  spoken.textContent = tx('需要处理 {v0} 项', { v0: count });
  return [node, spoken];
}

/**
 * 「用量与配额」入口上的接近上限标记（ADMIN-US-248 AC#4）：任一项达到配额的 80% 时写「接近上限」（文字，不只靠颜色），`data-items` 列出是
 * 哪几项；都没有时不渲染。
 *
 * @param items - 内核快照里达到 80% 的项
 * @returns 标记；没有时为空
 */
function nearLimitMarker(items: SyncWorkbench['state']['quotaNearLimit']): HTMLElement[] {
  if (!items.length) return [];
  const node = document.createElement('span');
  node.className = 'badge badge-warning badge-xs whitespace-nowrap';
  node.dataset['testid'] = 'menu-settings-near-limit';
  node.dataset['items'] = items.map(item => item.item).join(' ');
  node.textContent = tx('接近上限');
  return [node];
}
