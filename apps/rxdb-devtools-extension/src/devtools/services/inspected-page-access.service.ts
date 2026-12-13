import { inject, Injectable, OnDestroy, signal } from '@angular/core';
import { executeInInspectedWindow, type DevToolsHostAccess } from '@modules/rxdb-devtools-panel';
import { PortService } from './port.service';

/**
 * 当前 inspected page 的按需 host 权限状态。
 *
 * @remarks
 * 与面板的 `DevToolsHostAccessState` 是同一组取值；此处保留别名只为扩展内部的可读性，
 * 真正的契约以 library 侧的 token 类型为准。
 */
export type InspectedPageAccessState = 'checking' | 'required' | 'requesting' | 'granted' | 'unsupported';

/**
 * 把 inspected page URL 转为 Chrome host permission pattern。
 *
 * @returns 可请求的当前 host pattern；不支持的协议或非法 URL 返回 `null`
 *
 * @remarks
 * 只放行 Chromium 扩展 match pattern 认得的 scheme。Electron 桌面应用生产入口用的自定义
 * `app:` scheme **不在**其中：US-904 阶段 D 实测三种 `host_permissions` 写法
 *（`app://-/*`、`<all_urls>`、两者并列）全部无法让 `chrome.scripting` 注入成功。
 * 因此这里返回 `null`、状态落到 `unsupported`、面板明说「当前页面不支持扩展注入」，
 * 而不是伪装成 `granted` 后永远停在「Waiting for RxDB connection...」。
 */
export function permissionPatternForUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol === 'file:') return 'file:///*';
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return `${url.protocol}//${url.hostname}/*`;
  } catch {
    return null;
  }
}

/**
 * {@link DevToolsHostAccess} 的 Chrome 实现：按需站点权限 + inspected page 重载与注入求值。
 *
 * @remarks
 * 站点权限与主文档的判断止于 Chrome 宿主，面板只认 token。
 */
@Injectable({ providedIn: 'root' })
export class InspectedPageAccessService implements DevToolsHostAccess, OnDestroy {
  private readonly portService = inject(PortService);
  private readonly navigationListener = (url: string): void => {
    void this.refresh(url);
  };
  private revision = 0;
  private permissionPattern: string | null = null;
  private documentId: string | null = null;
  private destroyed = false;

  readonly state = signal<InspectedPageAccessState>('checking');
  readonly error = signal<string | null>(null);

  constructor() {
    chrome.devtools.network.onNavigated.addListener(this.navigationListener);
    void this.refresh();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.revision++;
    chrome.devtools.network.onNavigated.removeListener(this.navigationListener);
  }

  async requestAccess(): Promise<boolean> {
    const pattern = this.permissionPattern;
    if (!pattern) return false;
    this.state.set('requesting');
    this.error.set(null);
    const granted = !this.hasRuntimePermissionsApi() || (await chrome.permissions.request({ origins: [pattern] }));
    // 本轮请求发起时绑定的 pattern 才算数：await 期间销毁或导航到另一 origin/不支持页面
    // 会推进 revision 并改写 permissionPattern，此时旧结果一律作废，不更新 state 也不 activate。
    // 同源导航（pattern 不变）revision 虽然也会推进，但旧请求对当前页面仍然有效，照常生效。
    if (this.destroyed || this.permissionPattern !== pattern) return false;
    // 授权结果比此前发起、尚未返回的 contains() 新：同源导航的那次查询可能在授权前就得出了 false，
    // 推进 revision 让它作废，否则它晚回时会把刚生效的 granted 改回 required。
    const revision = ++this.revision;
    if (granted) return this.activate(revision);
    this.state.set('required');
    this.error.set('未授予当前站点访问权限');
    return false;
  }

  /** 重载 inspected page。 */
  reloadInspectedPage(): void {
    chrome.devtools.inspectedWindow.reload({});
  }

  /**
   * 在 inspected page 启动脚本并等待匹配 `requestId` 的异步结果。
   *
   * @throws 页面拒绝启动、脚本执行失败或等待超时时抛出错误
   */
  evaluate<T>(code: string, requestId: string): Promise<T> {
    return executeInInspectedWindow<T>(this.portService, chrome.devtools.inspectedWindow, code, requestId);
  }

  private async refresh(url?: string): Promise<void> {
    const revision = ++this.revision;
    const pattern = permissionPatternForUrl(url ?? (await this.getInspectedUrl()) ?? '');
    if (revision !== this.revision) return;

    let documentId: string | null = null;
    if (pattern && pattern === this.permissionPattern && this.documentId !== null) {
      documentId = await this.getInspectedDocumentId();
      if (revision !== this.revision || documentId === this.documentId) return;
    }

    this.permissionPattern = pattern;
    this.documentId = null;
    if (url !== undefined) this.portService.notifyNavigation();
    this.state.set('checking');
    this.error.set(null);
    if (!pattern) {
      this.state.set('unsupported');
      return;
    }
    const granted = !this.hasRuntimePermissionsApi() || (await chrome.permissions.contains({ origins: [pattern] }));
    if (revision !== this.revision) return;
    if (!granted) {
      this.state.set('required');
      return;
    }
    await this.activate(revision, documentId);
  }

  private async activate(revision: number, documentId: string | null = null): Promise<boolean> {
    const currentDocumentId = documentId ?? (await this.getInspectedDocumentId());
    if (revision !== this.revision) return false;
    this.documentId = currentDocumentId;
    this.state.set('granted');
    this.portService.activateTab();
    return true;
  }

  /** 从主帧的注入结果读取浏览器分配的文档 ID。 */
  private async getInspectedDocumentId(): Promise<string | null> {
    try {
      const [mainFrame] = await chrome.scripting.executeScript({
        target: { tabId: chrome.devtools.inspectedWindow.tabId },
        injectImmediately: true,
        func: () => 0
      });
      return mainFrame?.documentId ?? null;
    } catch {
      return null;
    }
  }

  /**
   * 宿主是否有运行时权限 API。
   *
   * @remarks
   * Electron 43+ 没有 `chrome.permissions` 命名空间（US-904 阶段 A 记录的 variance）：
   * manifest 声明的静态 host permission 在安装时即生效，不存在运行时授权模型。
   * 没有这个判定，`refresh()` 会在 `chrome.permissions.contains` 处抛 TypeError，
   * `activateTab()` 永不执行、面板的 INIT 永不发出，完整握手在 Electron 上不可达成。
   */
  private hasRuntimePermissionsApi(): boolean {
    return typeof chrome?.permissions?.contains === 'function';
  }

  private getInspectedUrl(): Promise<string | null> {
    return new Promise(resolve => {
      chrome.devtools.inspectedWindow.eval<string>('location.href', (result, exceptionInfo) => {
        resolve(exceptionInfo?.isError || exceptionInfo?.isException || typeof result !== 'string' ? null : result);
      });
    });
  }
}
