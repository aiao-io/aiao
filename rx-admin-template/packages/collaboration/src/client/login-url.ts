/**
 * 登录页地址：`redirect` 只带登录之后要回到的路径与查询；地址里的片段（邀请链接的 `#join=…`）原样放在登录页自己地址的片段里
 * （`/login?redirect=%2F#join=…`），不编码进查询参数——令牌因此不会出现在登录页的请求行、代理日志与 Referer 里（ADMIN-US-245）。
 * 三端门禁与顶栏账号菜单共用这一条拼法。
 * @param target 登录之后要回到的站内地址（路径 + 查询 + 片段）
 */
export function loginUrl(target: string): string {
  const hash = target.indexOf('#');
  const path = hash < 0 ? target : target.slice(0, hash);
  const fragment = hash < 0 ? '' : target.slice(hash);
  return `/login?redirect=${encodeURIComponent(path)}${fragment}`;
}
