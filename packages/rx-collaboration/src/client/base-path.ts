/**
 * 应用所在的子路径：应用不占站点根（例如部署在 `/admin/`）时，由宿主在启动时登记一次。
 *
 * @remarks
 * 协作包里的站内地址都是路由器用的路径（以 `/` 开头、不带子路径），交给 `navigate` 的也是它。只有三处与浏览器的地址打交道：写进链接、
 * 剪贴板的地址经 {@link siteHref} 补上子路径，从 `location.pathname` 读到的经 {@link routerPath} 去掉子路径，{@link isCurrentAddress} 比较
 * 要去的地址与浏览器现在的地址。
 * 单独成一个模块、只导入去斜杠的函数：首屏入口与协作界面读到的是同一份登记。
 */
import { trimTrailingSlashes } from '../trailing-slashes.js';

export { trimTrailingSlashes };

let prefix = '';

/**
 * 登记应用所在的子路径；要在挂载登录页、顶栏与协作界面之前调用。
 *
 * @param path - 以 `/` 开头的路径，结尾有没有斜杠都行；`/` 表示应用占着站点根（默认）
 * @throws TypeError 不是本站的绝对路径，或带有查询、片段
 */
export function setBasePath(path: string): void {
  if (!/^\/(?![/\\])[^?#]*$/.test(path)) throw new TypeError(`Invalid base path: ${JSON.stringify(path)}`);
  prefix = trimTrailingSlashes(path);
}

/**
 * 路由路径换成浏览器地址：写进 `href`、复制出去的链接用它。
 *
 * @param path - 以 `/` 开头的路由路径，可带查询与片段
 * @returns 补上子路径的地址
 */
export function siteHref(path: string): string {
  return prefix + path;
}

/**
 * 浏览器地址的路径换成路由路径。
 *
 * @param pathname - `location.pathname`
 * @returns 去掉子路径的路由路径；不在子路径之下时原样返回
 */
export function routerPath(pathname: string): string {
  if (pathname === prefix) return '/';
  return pathname.startsWith(`${prefix}/`) ? pathname.slice(prefix.length) : pathname;
}

/**
 * 浏览器现在是不是就在这个站内地址上：路径、查询与片段都相同，没编码的字符按浏览器写进地址栏的样子比。
 *
 * @param path - 以 `/` 开头的路由路径，可带查询与片段
 * @returns 是否同一个地址；去同一个地址时应替换当前这一条历史，不新增
 */
export function isCurrentAddress(path: string): boolean {
  return new URL(siteHref(path), location.href).href === location.href;
}
