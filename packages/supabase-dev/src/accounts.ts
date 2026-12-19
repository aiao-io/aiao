/**
 * 测试账号：在本地 Auth（GoTrue）里备好邮箱已验证的账号。service role key 只在本机脚本里用，不进任何页面。
 */

/** Auth 管理接口的地址与密钥。 */
export interface AuthAdminTarget {
  /** Supabase 网关地址（`<url>/auth/v1/admin/...`）。 */
  supabaseUrl: string;
  /** service role key。 */
  serviceKey: string;
  /** 调接口用的 fetch。 */
  fetch?: typeof globalThis.fetch;
}

async function authAdmin<T>(target: AuthAdminTarget, method: string, path: string, body?: unknown): Promise<T> {
  const fetch = target.fetch ?? globalThis.fetch;
  const response = await fetch(`${target.supabaseUrl}${path}`, {
    method,
    headers: {
      apikey: target.serviceKey,
      authorization: `Bearer ${target.serviceKey}`,
      'content-type': 'application/json'
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) throw new Error(`Auth 管理接口 ${method} ${path} 返回 ${response.status}`);
  return (await response.json()) as T;
}

/**
 * 确认每个邮箱在 Auth 里都有账号且邮箱已验证：已有的保留账号 ID 与数据，只重新确认邮箱；缺的新建。重复执行结果一致。
 *
 * @param emails - 测试账号的邮箱
 * @param target - Auth 管理接口
 * @returns 邮箱 → 账号 ID
 */
export async function ensureAuthUsers(
  emails: readonly string[],
  target: AuthAdminTarget
): Promise<Map<string, string>> {
  const { users } = await authAdmin<{ users: { id: string; email: string }[] }>(
    target,
    'GET',
    '/auth/v1/admin/users?per_page=1000'
  );
  const ids = new Map<string, string>();
  for (const email of emails) {
    const existing = users.find(user => user.email === email);
    const user =
      existing ?
        await authAdmin<{ id: string }>(target, 'PUT', `/auth/v1/admin/users/${existing.id}`, { email_confirm: true })
      : await authAdmin<{ id: string }>(target, 'POST', '/auth/v1/admin/users', { email, email_confirm: true });
    ids.set(email, user.id);
  }
  return ids;
}
