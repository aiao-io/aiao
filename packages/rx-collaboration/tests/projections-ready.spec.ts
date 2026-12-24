import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error 纯 JS 的 Node 脚本，没有类型声明
import { waitForProjections } from '../scripts/projections-ready.mjs';

/**
 * 全栈用例的测试服务（`scripts/browser-server.mjs`）装完产品迁移之后，等 PostgREST 读到新的只读投影才报就绪。
 *
 * PostgREST 先于暴露的空 schema 启动，头几次加载结构缓存会失败，按 1、2、4、8……秒退避重试，封顶 32 秒；退避期间对所有请求答
 * 503 `PGRST002`，收到重新加载的通知也不会提前醒。这个应答不能算就绪：算了，第一个用例的 `rx_team_invite` 就会拿到同一个 503。
 */
const wait = waitForProjections as (
  supabaseUrl: string,
  anonKey: string,
  options?: { timeoutMs?: number; intervalMs?: number }
) => Promise<void>;

const missing = { status: 404, body: { code: 'PGRST205', message: 'Could not find the table' } };
const loading = {
  status: 503,
  body: { code: 'PGRST002', message: 'Could not query the database for the schema cache' }
};
const badGateway = { status: 502, body: { message: 'An invalid response was received from the upstream server' } };
const denied = { status: 401, body: { code: '42501', message: 'permission denied for view admin_workspaces' } };
const empty = { status: 200, body: [] };

/** PostgREST 的替身：依次给出 `answers`，最后一个一直重复；交回收到的请求。 */
function gateway(...answers: { status: number; body: unknown }[]) {
  const fetch = vi.fn<(url: URL, init: { headers: Record<string, string> }) => Promise<Response>>(async () => {
    const answer = answers[Math.min(fetch.mock.calls.length, answers.length) - 1];
    return new Response(JSON.stringify(answer.body), { status: answer.status });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
afterEach(() => vi.unstubAllGlobals());

describe('等 PostgREST 读到产品的只读投影', () => {
  it.each([
    ['还没有这个投影（PGRST205）', missing],
    ['结构缓存还没加载成功、正在退避重试（503 PGRST002）', loading],
    ['网关答 502', badGateway]
  ])('%s：不算就绪，接着等', async (_name, answer) => {
    const fetch = gateway(answer, answer, empty);
    await wait('http://localhost:1', 'anon', { intervalMs: 1 });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['读到空的投影', empty],
    ['投影在缓存里、匿名身份没有权限（42501）', denied]
  ])('%s：就绪', async (_name, answer) => {
    const fetch = gateway(answer);
    await wait('http://localhost:1', 'anon', { intervalMs: 1 });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(url.href).toBe('http://localhost:1/rest/v1/admin_workspaces?select=team_id&limit=1');
    expect(init.headers).toEqual({ apikey: 'anon', Authorization: 'Bearer anon' });
  });

  it('到时限仍没加载成功：报错，带上最后一次的状态码与正文', async () => {
    gateway(loading);
    await expect(wait('http://localhost:1', 'anon', { timeoutMs: 5, intervalMs: 1 })).rejects.toThrow(/503 .*PGRST002/);
  });
});
