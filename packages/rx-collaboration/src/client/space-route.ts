/**
 * 地址与协作界面之间的桥（ADMIN-US-237）：三端工作台布局把路由的当前地址写进来，协作界面读它、订阅它，并经它导航。
 * 与框架无关，三端同一份；同一个地址不重复通知。工作台不进地址（D-25），位置只有分区与选中的变更请求；查询不算位置，但读查询的页面
 * （历史页的位置与要定位的版本，ADMIN-US-258；审计页的筛选条件，ADMIN-US-259）要按新地址重绘，所以只换了查询也通知，查询随位置交出
 * （`search`）。片段不算。
 */
import { isCurrentAddress } from './base-path.js';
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
   * @param go - 应用的路由导航（`replace` 为替换当前地址，不新增历史）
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

  /**
   * 导航到站内地址。浏览器已经在这个地址上时替换当前这一条历史，不新增：界面换了页签、应用的路由到了新地址却还没调用 {@link follow}
   * 时，界面再重绘一次就会又请求一次同一个地址，React Router 照样新增一条，用户要后退两次。仍然交给应用，不在这里跳过：还没完成的
   * 另一次导航照常被这一次取代。
   *
   * @param path - 以 `/` 开头的路由路径，可带查询与片段
   */
  readonly navigate = (path: string): void => this.go(path, isCurrentAddress(path));

  /**
   * 替换导航：用站内地址换掉当前这一条历史，不新增。离开邀请（ADMIN-US-245）用它：旧地址带着令牌，不能留在历史里。
   *
   * @param path - 以 `/` 开头的路由路径，可带查询与片段
   */
  readonly replace = (path: string): void => this.go(path, true);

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
