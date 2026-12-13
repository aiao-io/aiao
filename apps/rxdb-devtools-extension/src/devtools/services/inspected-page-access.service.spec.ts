import { TestBed } from '@angular/core/testing';
import { INSPECTED_WINDOW_SCRIPT_RESULT } from '@modules/rxdb-devtools-panel';
import { RXDB_DEVTOOLS_MESSAGE, type DevToolsMessage } from '@modules/rxdb-devtools-panel/wire';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InspectedPageAccessService, permissionPatternForUrl } from './inspected-page-access.service';
import { PortService } from './port.service';

class PortStub {
  private listener: ((message: DevToolsMessage) => void) | null = null;

  readonly activateTab = vi.fn();
  readonly notifyNavigation = vi.fn();
  readonly unsubscribe = vi.fn(() => {
    this.listener = null;
  });
  readonly subscribe = vi.fn((listener: (message: DevToolsMessage) => void) => {
    this.listener = listener;
    return this.unsubscribe;
  });

  emitScriptResult(payload: unknown): void {
    this.listener?.({
      source: RXDB_DEVTOOLS_MESSAGE,
      direction: 'page-to-devtools',
      type: INSPECTED_WINDOW_SCRIPT_RESULT,
      payload,
      timestamp: 0,
      sequence: 0
    });
  }
}

describe('permissionPatternForUrl', () => {
  it.each([
    ['https://example.com/path?q=1', 'https://example.com/*'],
    ['http://localhost:4200/app', 'http://localhost/*'],
    ['file:///tmp/app.html', 'file:///*']
  ])('maps %s to the narrow host permission %s', (url, expected) => {
    expect(permissionPatternForUrl(url)).toBe(expected);
  });

  // `app:` 曾被放行过一版，理由是「Electron 桌面应用的 renderer 走这个 scheme」。US-904
  // 阶段 D 的实测把它推翻了：自定义 scheme 不在 Chromium 扩展 match pattern 的合法 scheme
  // 集里，`host_permissions` 怎么写都授不出去，`chrome.scripting` 一律拒绝注入
  //（三种写法的对照见 manifest.config.spec.ts）。
  //
  // 放行它的净效果是**把失败挪到看不见的地方**：状态变成 `granted`、面板不再显示
  // 「当前页面不支持扩展注入」，改成永远停在「Waiting for RxDB connection...」——
  // 用户看到的是一个像在连接的界面，而链路其实一步都走不了。这正是本仓库禁止的兜底。
  // 桌面端要跑通，得让 inspected page 本身是 http（应用的 `--serve` 路径）。
  it.each(['chrome://extensions', 'about:blank', 'not a url', 'app://-/index.html#/home'])(
    'rejects unsupported inspected URLs: %s',
    url => {
      expect(permissionPatternForUrl(url)).toBeNull();
    }
  );
});

describe('InspectedPageAccessService', () => {
  let port: PortStub;
  let contains: ReturnType<typeof vi.fn>;
  let request: ReturnType<typeof vi.fn>;
  let navigationListener: ((url: string) => void) | null;
  let removeListener: ReturnType<typeof vi.fn>;
  let reload: ReturnType<typeof vi.fn>;
  let documentId: string;
  let executeScript: ReturnType<typeof vi.fn<() => Promise<{ frameId: number; documentId: string }[]>>>;
  // 非 `location.href` 的求值（即面板注入的脚本）返回的启动应答，由用例按需设定。
  let scriptStartup: unknown;

  beforeEach(() => {
    port = new PortStub();
    contains = vi.fn(async () => false);
    request = vi.fn(async () => false);
    navigationListener = null;
    removeListener = vi.fn();
    reload = vi.fn();
    documentId = 'initial-document';
    executeScript = vi.fn(async () => [{ frameId: 0, documentId }]);
    scriptStartup = undefined;
    vi.stubGlobal('chrome', {
      permissions: { contains, request },
      scripting: { executeScript },
      devtools: {
        inspectedWindow: {
          tabId: 42,
          reload,
          eval: vi.fn((expression: string, callback: (result: unknown) => void) => {
            callback(expression === 'location.href' ? 'https://example.com/app' : scriptStartup);
          })
        },
        network: {
          onNavigated: {
            addListener: vi.fn((listener: (url: string) => void) => {
              navigationListener = listener;
            }),
            removeListener
          }
        }
      }
    } as unknown as typeof chrome);
    TestBed.configureTestingModule({
      providers: [InspectedPageAccessService, { provide: PortService, useValue: port }]
    });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
  });

  it('requires an explicit user grant before activating the inspected tab', async () => {
    const service = TestBed.inject(InspectedPageAccessService);
    await vi.waitFor(() => expect(service.state()).toBe('required'));

    expect(contains).toHaveBeenCalledWith({ origins: ['https://example.com/*'] });
    expect(port.activateTab).not.toHaveBeenCalled();

    request.mockResolvedValueOnce(true);
    await expect(service.requestAccess()).resolves.toBe(true);

    expect(request).toHaveBeenCalledWith({ origins: ['https://example.com/*'] });
    expect(service.state()).toBe('granted');
    expect(port.activateTab).toHaveBeenCalledOnce();
  });

  it('keeps denial visible and does not activate', async () => {
    const service = TestBed.inject(InspectedPageAccessService);
    await vi.waitFor(() => expect(service.state()).toBe('required'));

    await expect(service.requestAccess()).resolves.toBe(false);

    expect(service.state()).toBe('required');
    expect(service.error()).toBe('未授予当前站点访问权限');
    expect(port.activateTab).not.toHaveBeenCalled();
  });

  it('uses devtools navigation events to reset and reactivate without a timer', async () => {
    contains.mockResolvedValue(true);
    const service = TestBed.inject(InspectedPageAccessService);
    await vi.waitFor(() => expect(port.activateTab).toHaveBeenCalledOnce());
    port.activateTab.mockClear();

    navigationListener?.('https://next.example/path');
    await vi.waitFor(() => expect(port.activateTab).toHaveBeenCalledOnce());

    expect(port.notifyNavigation).toHaveBeenCalledOnce();
    expect(contains).toHaveBeenLastCalledWith({ origins: ['https://next.example/*'] });
    service.ngOnDestroy();
    expect(removeListener).toHaveBeenCalledOnce();
  });

  it('保留站内路由切换时的权限状态和连接', async () => {
    contains.mockResolvedValue(true);
    const service = TestBed.inject(InspectedPageAccessService);
    await vi.waitFor(() => expect(service.state()).toBe('granted'));

    navigationListener?.('https://example.com/other-page?q=1#details');
    await vi.waitFor(() => expect(executeScript).toHaveBeenCalledTimes(2));

    expect(executeScript).toHaveBeenLastCalledWith(expect.objectContaining({ target: { tabId: 42 } }));
    expect(service.state()).toBe('granted');
    expect(port.notifyNavigation).not.toHaveBeenCalled();
    expect(contains).toHaveBeenCalledOnce();
    expect(port.activateTab).toHaveBeenCalledOnce();
  });

  it('同 URL 刷新后重连，新文档里的路由切换继续复用连接', async () => {
    contains.mockResolvedValue(true);
    TestBed.inject(InspectedPageAccessService);
    await vi.waitFor(() => expect(port.activateTab).toHaveBeenCalledOnce());

    documentId = 'reloaded-document';
    navigationListener?.('https://example.com/app');
    await vi.waitFor(() => expect(port.activateTab).toHaveBeenCalledTimes(2));
    expect(port.notifyNavigation).toHaveBeenCalledOnce();

    navigationListener?.('https://example.com/next');
    await vi.waitFor(() => expect(executeScript).toHaveBeenCalledTimes(3));
    expect(port.notifyNavigation).toHaveBeenCalledOnce();
    expect(port.activateTab).toHaveBeenCalledTimes(2);
  });

  it('无法读取文档 ID 时重新检查站点权限', async () => {
    contains.mockResolvedValueOnce(true);
    const service = TestBed.inject(InspectedPageAccessService);
    await vi.waitFor(() => expect(service.state()).toBe('granted'));

    executeScript.mockRejectedValueOnce(new Error('Cannot access the inspected document'));
    navigationListener?.('https://example.com/other-page');
    await vi.waitFor(() => expect(service.state()).toBe('required'));

    expect(port.notifyNavigation).toHaveBeenCalledOnce();
    expect(port.activateTab).toHaveBeenCalledOnce();
    expect(contains).toHaveBeenCalledTimes(2);
  });

  it('导航到受限页后丢弃旧文档探测结果', async () => {
    contains.mockResolvedValue(true);
    const service = TestBed.inject(InspectedPageAccessService);
    await vi.waitFor(() => expect(service.state()).toBe('granted'));

    const probe = Promise.withResolvers<{ frameId: number; documentId: string }[]>();
    executeScript.mockReturnValueOnce(probe.promise);
    navigationListener?.('https://example.com/other-page');
    expect(executeScript).toHaveBeenCalledTimes(2);

    navigationListener?.('chrome://settings');
    probe.resolve([{ frameId: 0, documentId: 'stale-document' }]);
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(service.state()).toBe('unsupported');
    expect(port.notifyNavigation).toHaveBeenCalledOnce();
    expect(port.activateTab).toHaveBeenCalledOnce();
    expect(contains).toHaveBeenCalledOnce();
  });

  it('marks restricted pages as unsupported', async () => {
    const service = TestBed.inject(InspectedPageAccessService);
    navigationListener?.('chrome://settings');
    await vi.waitFor(() => expect(service.state()).toBe('unsupported'));

    expect(port.notifyNavigation).toHaveBeenCalledOnce();
    expect(port.activateTab).not.toHaveBeenCalled();
  });

  describe('on hosts without the runtime permissions API (Electron variance)', () => {
    beforeEach(() => {
      // Electron 43+ 没有 chrome.permissions 命名空间：manifest 的静态 host permission
      // 在安装时即生效，不存在运行时授权模型。此处只把 permissions 字段摘掉，其余照旧。
      vi.stubGlobal('chrome', { devtools: chrome.devtools, scripting: { executeScript } });
    });

    it('treats static host permissions as granted and activates without asking', async () => {
      const service = TestBed.inject(InspectedPageAccessService);
      await vi.waitFor(() => expect(port.activateTab).toHaveBeenCalledOnce());

      expect(service.state()).toBe('granted');
      expect(service.error()).toBeNull();
    });

    it('requestAccess() resolves granted without touching a missing API', async () => {
      const service = TestBed.inject(InspectedPageAccessService);
      await vi.waitFor(() => expect(port.activateTab).toHaveBeenCalledOnce());
      port.activateTab.mockClear();

      await expect(service.requestAccess()).resolves.toBe(true);

      expect(service.state()).toBe('granted');
      expect(port.activateTab).toHaveBeenCalledOnce();
    });

    it('re-activates after navigation without ever consulting a missing API', async () => {
      const service = TestBed.inject(InspectedPageAccessService);
      await vi.waitFor(() => expect(port.activateTab).toHaveBeenCalledOnce());
      port.activateTab.mockClear();

      navigationListener?.('https://next.example/path');
      await vi.waitFor(() => expect(port.activateTab).toHaveBeenCalledOnce());

      expect(service.state()).toBe('granted');
      expect(port.notifyNavigation).toHaveBeenCalledOnce();
    });
  });

  // RV-072：requestAccess 对旧 origin 的 chrome.permissions.request 挂起期间，导航或销毁
  // 必须让旧结果作废——不能覆盖当前页面状态，也不能在销毁后仍 activate 当前 tab。
  describe('站点授权必须绑定当前导航与生命周期（RV-072）', () => {
    const createDeferredAccess = () => {
      const grant = (() => {
        let resolve!: (value: boolean) => void;
        let reject!: (reason: unknown) => void;
        const promise = new Promise<boolean>((done, fail) => {
          resolve = done;
          reject = fail;
        });
        return { promise, resolve, reject };
      })();
      const activateTab = vi.fn();
      const navigations = new Set<(url: string) => void>();
      const containsImpl = vi.fn(async () => false);
      vi.stubGlobal('chrome', {
        permissions: {
          contains: containsImpl,
          request: vi.fn(() => grant.promise)
        },
        scripting: { executeScript },
        devtools: {
          inspectedWindow: {
            tabId: 42,
            eval: (_code: string, callback: (result: string) => void) => callback('https://old.example/app')
          },
          network: {
            onNavigated: {
              addListener: (listener: (url: string) => void) => navigations.add(listener),
              removeListener: (listener: (url: string) => void) => navigations.delete(listener)
            }
          }
        }
      } as unknown as typeof chrome);
      TestBed.configureTestingModule({
        providers: [
          InspectedPageAccessService,
          { provide: PortService, useValue: { activateTab, notifyNavigation: vi.fn() } }
        ]
      });
      return { service: TestBed.inject(InspectedPageAccessService), grant, activateTab, navigations, containsImpl };
    };

    afterEach(() => {
      TestBed.resetTestingModule();
      vi.unstubAllGlobals();
    });

    it('对照：未导航的授权结果可激活当前 tab', async () => {
      const { service, grant, activateTab } = createDeferredAccess();
      await vi.waitFor(() => expect(service.state()).toBe('required'));
      const request = service.requestAccess();
      grant.resolve(true);
      await expect(request).resolves.toBe(true);
      expect(service.state()).toBe('granted');
      expect(activateTab).toHaveBeenCalledOnce();
    });

    it('导航到不支持的页面后，旧 origin 授权不能将其改为 granted', async () => {
      const { service, grant, activateTab, navigations } = createDeferredAccess();
      await vi.waitFor(() => expect(service.state()).toBe('required'));
      const request = service.requestAccess();
      navigations.forEach(listener => listener('chrome://settings'));
      expect(service.state()).toBe('unsupported');
      grant.resolve(true);
      await request;
      expect.soft(service.state()).toBe('unsupported');
      expect(activateTab).not.toHaveBeenCalled();
    });

    it('销毁后的旧授权不能重新激活 tab', async () => {
      const { service, grant, activateTab } = createDeferredAccess();
      await vi.waitFor(() => expect(service.state()).toBe('required'));
      const request = service.requestAccess();
      service.ngOnDestroy();
      grant.resolve(true);
      await request;
      expect(activateTab).not.toHaveBeenCalled();
    });

    it('回归：拒绝访问时旧导航同样不能覆盖 unsupported 状态', async () => {
      const { service, grant, activateTab, navigations } = createDeferredAccess();
      await vi.waitFor(() => expect(service.state()).toBe('required'));
      const request = service.requestAccess();
      navigations.forEach(listener => listener('chrome://settings'));
      grant.resolve(false);
      await expect(request).resolves.toBe(false);
      expect.soft(service.state()).toBe('unsupported');
      expect(activateTab).not.toHaveBeenCalled();
    });

    it('回归：导航到同 origin 时 pattern 不变，旧请求的结果仍然生效', async () => {
      const { service, grant, activateTab, navigations } = createDeferredAccess();
      await vi.waitFor(() => expect(service.state()).toBe('required'));
      const request = service.requestAccess();
      // 同源内部跳转（同一 host，不同 path）：permissionPatternForUrl 的结果不变。
      navigations.forEach(listener => listener('https://old.example/other-page'));
      grant.resolve(true);
      await expect(request).resolves.toBe(true);
      expect(service.state()).toBe('granted');
      expect(activateTab).toHaveBeenCalledOnce();
    });

    it('回归：同源导航的权限查询比授权晚回时，授权前的 false 不能把 granted 改回 required', async () => {
      const { service, grant, activateTab, navigations, containsImpl } = createDeferredAccess();
      await vi.waitFor(() => expect(service.state()).toBe('required'));
      let resolveStale!: (granted: boolean) => void;
      containsImpl.mockImplementationOnce(
        () =>
          new Promise<boolean>(resolve => {
            resolveStale = resolve;
          })
      );
      const request = service.requestAccess();
      navigations.forEach(listener => listener('https://old.example/other-page'));
      expect(containsImpl).toHaveBeenCalledTimes(2);
      grant.resolve(true);
      await expect(request).resolves.toBe(true);
      expect(service.state()).toBe('granted');
      resolveStale(false);
      await Promise.resolve();
      await Promise.resolve();
      expect(service.state()).toBe('granted');
      expect(activateTab).toHaveBeenCalledOnce();
    });

    it('回归：request() reject 时不吞错，也不在失效后产生副作用', async () => {
      const { service, grant, activateTab, navigations } = createDeferredAccess();
      await vi.waitFor(() => expect(service.state()).toBe('required'));
      const request = service.requestAccess();
      navigations.forEach(listener => listener('chrome://settings'));
      grant.reject(new Error('user dismissed permission prompt'));
      await expect(request).rejects.toThrow('user dismissed permission prompt');
      expect(activateTab).not.toHaveBeenCalled();
    });

    it('回归：refresh() 的 contains() 慢回时，其间的销毁不会让它事后 activate', async () => {
      const activateTab = vi.fn();
      const navigations = new Set<(url: string) => void>();
      let resolveContains!: (granted: boolean) => void;
      const containsPromise = new Promise<boolean>(resolve => {
        resolveContains = resolve;
      });
      vi.stubGlobal('chrome', {
        permissions: {
          contains: vi.fn(() => containsPromise),
          request: vi.fn(async () => true)
        },
        devtools: {
          inspectedWindow: {
            eval: (_code: string, callback: (result: string) => void) => callback('https://old.example/app')
          },
          network: {
            onNavigated: {
              addListener: (listener: (url: string) => void) => navigations.add(listener),
              removeListener: (listener: (url: string) => void) => navigations.delete(listener)
            }
          }
        }
      } as unknown as typeof chrome);
      TestBed.configureTestingModule({
        providers: [
          InspectedPageAccessService,
          { provide: PortService, useValue: { activateTab, notifyNavigation: vi.fn() } }
        ]
      });
      // 构造期触发的首次 refresh() 正卡在 contains() 上（见上面的 containsPromise）。
      const service = TestBed.inject(InspectedPageAccessService);
      service.ngOnDestroy();
      resolveContains(true);
      await Promise.resolve();
      await Promise.resolve();
      expect(activateTab).not.toHaveBeenCalled();
      expect(service.state()).toBe('checking');
    });
  });

  // 面板只会调 token 上的 reloadInspectedPage()，`{}` 这个 Chrome 形参归本适配器所有。
  it('reloads the inspected page through the devtools API', () => {
    TestBed.inject(InspectedPageAccessService).reloadInspectedPage();

    expect(reload).toHaveBeenCalledWith({});
  });

  it('starts panel scripts in the inspected window and resolves the matching result', async () => {
    scriptStartup = { started: true, requestId: 'download-request' };
    const service = TestBed.inject(InspectedPageAccessService);

    const pending = service.evaluate<string>('serialized-code', 'download-request');
    await vi.waitFor(() => expect(port.subscribe).toHaveBeenCalledOnce());

    // 先投一条别人的结果：requestId 不匹配就不能兑现这次求值。
    port.emitScriptResult({ requestId: 'other-request', success: true, result: 'wrong' });
    port.emitScriptResult({ requestId: 'download-request', success: true, result: 'tar-bytes' });

    await expect(pending).resolves.toBe('tar-bytes');
    expect(port.unsubscribe).toHaveBeenCalledOnce();
  });

  it('rejects when the inspected page refuses to start the script', async () => {
    scriptStartup = undefined;
    const service = TestBed.inject(InspectedPageAccessService);

    await expect(service.evaluate('serialized-code', 'download-request')).rejects.toThrow('页面脚本未成功启动');
    expect(port.unsubscribe).toHaveBeenCalledOnce();
  });
});
