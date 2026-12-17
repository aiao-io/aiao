/**
 * AC#4（验证码登录）预演在本地预演栈的 Auth 里建的账号（`otp-<随机>@admin-template.test`）：预演结束后清理
 * （ADMIN-US-217，`e2e-deployed.mjs` 用）。经 GoTrue 管理接口：列账号 `GET /auth/v1/admin/users?page=&per_page=`
 * （页码从 1 开始）、删账号 `DELETE /auth/v1/admin/users/<id>`。
 */

/** AC#4 用例建的账号邮箱：只清理这一种，初始管理员与其他账号一概不碰。 */
export const otpAccountPattern = /^otp-[0-9a-f-]+@admin-template\.test$/;

/** 每次请求的页大小；服务端可能压得更低，所以翻页不假设一页有多少个。 */
const perPage = 1000;

/** 错误的一行说明（只取消息，不带堆栈与请求细节）。 */
const messageOf = error => (error instanceof Error ? error.message : String(error));

/**
 * 列出 Auth 里的全部账号：按页码翻到取出空页为止。不假设「不满一页就是最后一页」（服务端可能压低页大小），
 * 也不信任分页一定在前进：某一页没有带来任何新账号就报错，免得服务端忽略页码时死循环。任何一页失败都抛错，不返回截断的列表。
 * @param {(url: string, init?: object) => Promise<Response>} fetcher
 * @param {string} supabaseUrl 网关地址
 * @param {Record<string, string>} headers 带 service key 的头
 * @returns {Promise<{ id: string, email?: string | null }[]>}
 */
async function listAuthUsers(fetcher, supabaseUrl, headers) {
  const users = new Map();
  for (let page = 1; ; page += 1) {
    const fail = reason => new Error(`读取 Auth 账号列表失败（第 ${page} 页）：${reason}`);
    const response = await fetcher(`${supabaseUrl}/auth/v1/admin/users?page=${page}&per_page=${perPage}`, {
      headers
    }).catch(error => {
      throw fail(messageOf(error));
    });
    if (!response.ok) throw fail(`HTTP ${response.status}`);
    const body = await response.json().catch(() => null);
    if (!Array.isArray(body?.users)) throw fail('响应里没有 users 数组');
    if (body.users.length === 0) return [...users.values()];
    const known = users.size;
    for (const user of body.users) users.set(user.id, user);
    if (users.size === known) throw new Error(`读取 Auth 账号列表失败：第 ${page} 页没有新账号，分页没有前进`);
  }
}

/** 删一个账号；成功返回 null，失败（非 2xx 或网络出错）返回原因，不抛错。 */
async function deleteAuthUser(fetcher, supabaseUrl, headers, id) {
  try {
    const response = await fetcher(`${supabaseUrl}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers });
    return response.ok ? null : `删除账号 ${id} 失败：HTTP ${response.status}`;
  } catch (error) {
    return `删除账号 ${id} 失败：${messageOf(error)}`;
  }
}

/**
 * 删除 AC#4 用例建的账号。先把账号列表取全（翻页），再逐个删除（边列边删会让后面的页前移）；每个 DELETE 都检查响应，
 * 失败的记入 `failures` 并继续删其余的，`removed` 只数确实删掉的。列账号本身失败时不发任何 DELETE，原因写进 `failures`。
 * 不抛错：调用方据 `failures` 决定退出码，并把结果连同其余记录一起写下。报告里只有账号 ID 与状态，不含密钥。
 * @param {(url: string, init?: object) => Promise<Response>} fetcher 带超时的 fetch（单测注入替身）
 * @param {{ supabaseUrl: string, serviceKey: string }} target
 * @returns {Promise<{ removed: number, failures: string[] }>}
 */
export async function removeOtpAccounts(fetcher, { supabaseUrl, serviceKey }) {
  const headers = { apikey: serviceKey, authorization: `Bearer ${serviceKey}` };
  let users;
  try {
    users = await listAuthUsers(fetcher, supabaseUrl, headers);
  } catch (error) {
    return { removed: 0, failures: [messageOf(error)] };
  }
  const failures = [];
  let removed = 0;
  for (const user of users.filter(item => otpAccountPattern.test(item.email ?? ''))) {
    const failure = await deleteAuthUser(fetcher, supabaseUrl, headers, user.id);
    if (failure === null) removed += 1;
    else failures.push(failure);
  }
  return { removed, failures };
}
