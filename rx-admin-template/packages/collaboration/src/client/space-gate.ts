/**
 * 路由的门在内容区显示的东西（ADMIN-US-242）：不放行时的无权访问页，以及授权未知时内容上方的常驻说明。三端各一个同名的门组件
 * （`SpaceAccessGate`）按 `spaceRouteGate()` 的判定挂它，自己只负责隐藏路由内容；说明页的文案与标识都在这里，三端一致。
 *
 * @remarks
 * 无权访问页沿用 ADMIN-US-237 不可进入页的标识（`space-unavailable`，原因在 `data-reason`），增加两种原因：`missing-permission`
 * 写明需要的角色与我当前的角色、给出回到工作台第一个页面的入口，另带 `data-required-role`（并列时以逗号分隔）与 `data-current-role`；
 * `grants-unknown` 写明还没取到授权、联网后自动恢复。常驻说明的标识是 `grants-unknown-notice`。门只决定呈现，不拦读取：安全边界是服务端
 * 对每条命令的重新授权与读取接口对成员关系的校验（C08）。
 */
import { roleLabel, type RoleId } from '../roles.js';
import type { SpaceGate } from '../space-features.js';
import { button, element, emptyState } from './elements.js';
import { tx, useTranslation, type Translate } from './translate.js';

/** 挂载门的说明时的选项；三端的门组件传入的内容对称。 */
export interface SpaceGateOptions {
  /** 门此刻的判定（之后经 {@link SpaceGateView.update} 换） */
  readonly gate: SpaceGate;
  /** 回到工作台的第一个页面 */
  readonly home: () => void;
  /** 应用的翻译函数，约定同 `mountCollaboration` */
  readonly translate?: Translate;
  /** 订阅应用的语言切换，收到通知后重绘；返回取消订阅函数 */
  readonly subscribeLanguage?: (listener: () => void) => () => void;
}

/** 挂好的门的说明：判定变了（授权到了、角色中途变化）时换内容，卸载时清空。 */
export interface SpaceGateView {
  update(gate: SpaceGate): void;
  dispose(): void;
}

/**
 * 在门的位置上挂说明：不放行时是无权访问页，放行且授权未知时是常驻说明，其余时候什么都不显示。
 *
 * @param host - 容器（门组件里、路由内容之前）
 * @param options - 判定、回到工作台的入口与翻译
 * @returns 换判定与卸载的入口
 */
export function mountSpaceGate(host: HTMLElement, options: SpaceGateOptions): SpaceGateView {
  if (options.translate) useTranslation(options.translate);
  let gate = options.gate;
  let disposed = false;
  /**
   * 只在显示着说明时跟随语言切换：放行且没有常驻说明时不挂订阅。订阅先登记再挂上——语言流订阅时会立即重放当前语言、同步回调重绘，
   * 先登记才不会重复订阅。
   */
  let language: { stop?: () => void } | undefined;
  const render = () => {
    if (disposed) return;
    const content =
      !gate.open ? [deniedPage(gate, options.home)]
      : gate.notice ? [grantsUnknownNotice()]
      : [];
    host.replaceChildren(...content);
    if (content.length && !language) {
      language = {};
      language.stop = options.subscribeLanguage?.(render);
    }
    if (!content.length && language) {
      language.stop?.();
      language = undefined;
    }
  };
  render();
  return {
    update(next) {
      gate = next;
      render();
    },
    dispose() {
      disposed = true;
      language?.stop?.();
      language = undefined;
      host.replaceChildren();
    }
  };
}

/** 并列的角色连成一句（「编辑者或审核者」）。 */
function rolesText(roles: readonly RoleId[]): string {
  return roles.map(role => tx(roleLabel(role))).reduce((text, next) => tx('{v0}或{v1}', { v0: text, v1: next }));
}

/** 无权访问页：同不可进入页的外观与标识，原因与需要的角色写在属性里。 */
function deniedPage(gate: Extract<SpaceGate, { open: false }>, home: () => void): HTMLElement {
  const page =
    gate.reason === 'missing-permission' ?
      emptyState(
        'lock',
        '没有权限打开这个页面',
        tx('这个页面需要{v0}的角色。你当前是{v1}，可以请管理员调整你的角色', {
          v0: rolesText(gate.requiredRoles),
          v1: tx(roleLabel(gate.currentRole ?? 'custom'))
        }),
        [homeButton(home)]
      )
    : emptyState('cloud-off', '还没取到你的权限', '还没取到你在工作台的权限，联网后自动恢复，不需要刷新');
  page.dataset['testid'] = 'space-unavailable';
  page.dataset['reason'] = gate.reason;
  page.dataset['feature'] = gate.feature;
  if (gate.reason === 'missing-permission') {
    page.dataset['requiredRole'] = gate.requiredRoles.join(',');
    page.dataset['currentRole'] = gate.currentRole ?? 'custom';
  }
  return page;
}

function homeButton(home: () => void): HTMLButtonElement {
  const node = button('回到工作台', home, false, { tone: 'primary', icon: 'layout-dashboard' });
  node.dataset['testid'] = 'space-unavailable-home';
  return node;
}

/** 授权未知时内容上方的常驻说明（实体页由 EntityList 的提示条负责，不经这里）。 */
function grantsUnknownNotice(): HTMLElement {
  const node = element(
    'p',
    '还没取到你在工作台的权限：可以浏览，修改数据的入口都已关闭；联网后自动恢复',
    'alert alert-warning alert-soft text-base-content mx-4 mt-2 text-sm'
  );
  node.setAttribute('role', 'status');
  node.dataset['testid'] = 'grants-unknown-notice';
  return node;
}
