/**
 * 工作台页面代码取不到时的说明页（ADMIN-US-237 AC#5）：三端把工作台路由的懒加载失败换成它，不报错、不空白。
 *
 * @remarks
 * 离线外壳只缓存此设备打开过的页面代码。此设备从没打开过工作台（例如登录后只去过本机数据）时离线打开工作台地址，工作台布局的
 * 分包取不到：这时与「首次载入没有完成」同属 `offline-first-entry`，写明首次进入需要联网。联网时取不到（多半是部署换了版本）是
 * `load-failed`，「重试」整页重新载入。联网状态变化时随之切换，不需刷新。
 * 约定同 `mountAccount()`：轻量入口导出的一份原生 DOM，三端各一个薄宿主；不导入同步工作台内核。
 */
import { mountSpaceUnavailable } from './space-unavailable.js';
import { useTranslation, type Translate } from './translate.js';

/** 挂载说明页的选项。 */
export interface WorkbenchUnreachableOptions {
  /** 整页重新载入（「重试」）；缺省 `location.reload()` */
  readonly reload?: () => void;
  /** 应用的翻译函数，约定同 `mountCollaboration`。 */
  readonly translate?: Translate;
  /** 订阅应用的语言切换，收到通知后重绘；返回取消订阅函数。 */
  readonly subscribeLanguage?: (listener: () => void) => () => void;
  /** `online` / `offline` 事件的来源；缺省 `window` */
  readonly events?: EventTarget;
  /** 当前是否联网；缺省读 `navigator.onLine` */
  readonly online?: () => boolean;
}

/**
 * 挂载工作台页面代码取不到时的说明页。
 *
 * @param host - 容器元素（工作台路由的出口位置）；卸载时清空
 * @param options - 重新载入、翻译、语言订阅与联网状态
 * @returns 卸载函数
 */
export function mountWorkbenchUnreachable(host: HTMLElement, options: WorkbenchUnreachableOptions = {}): () => void {
  useTranslation(options.translate);
  const online = options.online ?? (() => navigator.onLine);
  const events = options.events ?? window;
  const reload = options.reload ?? (() => location.reload());
  let unmountPage: (() => void) | undefined;
  const render = () => {
    unmountPage?.();
    unmountPage = mountSpaceUnavailable(host, {
      reason: online() ? 'load-failed' : 'offline-first-entry',
      actions: { signIn: () => undefined, retry: reload, reload },
      events,
      online
    });
  };
  const unsubscribeLanguage = options.subscribeLanguage?.(render);
  events.addEventListener('online', render);
  events.addEventListener('offline', render);
  render();
  return () => {
    unsubscribeLanguage?.();
    events.removeEventListener('online', render);
    events.removeEventListener('offline', render);
    unmountPage?.();
    unmountPage = undefined;
  };
}
