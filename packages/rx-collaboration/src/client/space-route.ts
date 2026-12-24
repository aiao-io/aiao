/**
 * 地址与协作界面之间的桥（ADMIN-US-237）：三端工作台布局把路由的当前地址写进来，协作界面读它、订阅它，并经它导航。
 * 与框架无关，三端同一份；同一个地址不重复通知。工作台不进地址（D-25），位置只有分区与选中的变更请求；查询不算位置，但读查询的页面
 * （历史页的位置与要定位的版本，ADMIN-US-258；审计页的筛选条件，ADMIN-US-259）要按新地址重绘，所以只换了查询也通知，查询随位置交出
 * （`search`）。片段不算。
 */
import type { CollaborationRoute, SpaceRouteState } from './mount.js';
import { spaceRouteOf, type WorkbenchPageEntry } from './space-directory.js';

/** 站内地址里路由桥关心的两部分：路径与查询（带 `?`，没有参数时为空串，与 `location.search` 相同）；片段不算。 */
function partsOf(address: string): { readonly pathname: string; readonly search: string } {
  const [beforeHash = ''] = address.split('#', 1);
  const index = beforeHash.indexOf('?');
  if (index < 0) return { pathname: beforeHash, search: '' };
  const query = beforeHash.slice(index + 1);
  return { pathname: beforeHash.slice(0, index), search: query ? `?${query}` : '' };
}

/** 一个工作台布局的路由桥。 */
export class SpaceRouteBridge implements CollaborationRoute {
  #state: SpaceRouteState;
  readonly #listeners = new Set<() => void>();

  /**
   * @param address - 挂载时的站内地址（可带查询与片段）
   * @param go - 应用的路由导航（`replace` 为替换当前地址）
   * @param pages - 登记进工作台的自定义页面（ADMIN-US-242 AC#6）：它们的段不被替换成第一段
   */
  constructor(
    address: string,
    private readonly go: (path: string, replace: boolean) => void,
    private readonly pages: readonly WorkbenchPageEntry[] = []
  ) {
    const { pathname, search } = partsOf(address);
    this.#state = { ...spaceRouteOf(pathname, pages, search).location, search };
  }

  readonly current = (): SpaceRouteState => this.#state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  readonly navigate = (path: string): void => this.go(path, false);

  /**
   * 路由的地址变了：段不在路由清单里时替换成第一段，否则更新位置并通知协作界面。分区与选中的变更请求都没变、只换了查询时也通知
   * （历史页按查询里的位置重绘，ADMIN-US-258；审计页按查询里的筛选条件重读，ADMIN-US-259）；只换了片段不通知。
   *
   * @param address - 新的站内地址（可带查询与片段）
   */
  follow(address: string): void {
    const { pathname, search } = partsOf(address);
    const { location, redirect } = spaceRouteOf(pathname, this.pages, search);
    if (redirect) {
      this.go(redirect, true);
      return;
    }
    const now = this.#state;
    if (now.section === location.section && now.changeId === location.changeId && now.search === search) return;
    this.#state = { ...location, search };
    for (const listener of [...this.#listeners]) listener();
  }
}
