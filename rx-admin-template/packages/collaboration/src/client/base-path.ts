/**
 * 应用所在的子路径：应用不占站点根（例如部署在 `/admin/`）时，由宿主在启动时登记一次。
 *
 * @remarks
 * 协作包里的站内地址都是路由器用的路径（以 `/` 开头、不带子路径），交给 `navigate` 的也是它。只有两处与浏览器的地址打交道：写进链接、
 * 剪贴板的地址经 {@link siteHref} 补上子路径，从 `location.pathname` 读到的经 {@link routerPath} 去掉子路径。
 * 单独成一个模块、不导入别的：首屏入口与协作界面读到的是同一份登记。
 */
let prefix = '';

/**
 * 去掉地址路径末尾的全部斜杠。不用 `replace(/\/+$/, '')`：地址来自浏览器，长串斜杠上这条正则按平方回溯（三万个斜杠要一秒多），
 * CodeQL 把它报成高危的 `js/polynomial-redos`；循环是线性的。
 *
 * @param path - 地址的路径（不带查询与片段）
 * @returns 去掉末尾斜杠后的路径；全是斜杠时为空串
 */
export function trimTrailingSlashes(path: string): string {
  let end = path.length;
  while (end > 0 && path[end - 1] === '/') end -= 1;
  return path.slice(0, end);
}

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
