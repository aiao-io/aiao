/**
 * 等 PostgREST 读到产品迁移建的只读投影。迁移会通知它重新加载结构缓存，加载完之前开始用例，夹具的第一次 RPC 就会失败。
 *
 * PostgREST 比它暴露的空 schema（shop、p2p）先启动，头几次加载结构缓存会失败，之后按 1、2、4、8……秒退避重试，封顶 32 秒。退避期间
 * 它对所有请求答 503 `PGRST002`，收到重新加载的通知也不会提前醒，所以这个应答只说明还没加载成功。
 */

/** 等待的上限：比一次封顶的退避（32 秒）长。 */
const readyTimeoutMs = 60000;

/**
 * 每隔 `intervalMs` 以公开 anon key 读一次投影，直到 PostgREST 用新的结构缓存作答。
 * @param {string} supabaseUrl 隔离栈的网关地址（调用方已限制为 localhost 的 HTTP URL）
 * @param {string} anonKey 公开的 anon key
 * @param {{ timeoutMs?: number, intervalMs?: number }} [options]
 */
export async function waitForProjections(supabaseUrl, anonKey, { timeoutMs = readyTimeoutMs, intervalMs = 250 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const response = await fetch(new URL('/rest/v1/admin_workspaces?select=team_id&limit=1', supabaseUrl), {
      headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` }
    });
    const body = await response.json();
    // 5xx：结构缓存还没加载成功，或网关连不上 PostgREST；PGRST205、PGRST202：缓存还是迁移之前的
    if (response.status < 500 && body?.code !== 'PGRST205' && body?.code !== 'PGRST202') return;
    if (Date.now() > deadline)
      throw new Error(`PostgREST never exposed the projections: ${response.status} ${JSON.stringify(body)}`);
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
}
