/** 测试页的路由：只用浏览器自己的历史记录，不带任何路由库。 */
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of [...listeners]) listener();
};
window.addEventListener('popstate', notify);

/** 此刻的站内地址（路径 + 查询 + 片段）。 */
export const currentAddress = (): string =>
  `${window.location.pathname}${window.location.search}${window.location.hash}`;

/** 换到一个站内地址；登录页与工作台是两棵不同的界面，之间整页载入。 */
export function go(path: string, replace = false): void {
  if (path.startsWith('/login') || window.location.pathname === '/login') {
    if (replace) window.location.replace(path);
    else window.location.assign(path);
    return;
  }
  if (replace) window.history.replaceState(null, '', path);
  else window.history.pushState(null, '', path);
  notify();
}

/** 订阅地址变化，返回取消订阅。 */
export function onAddress(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
