import { describe, expect, it, vi } from 'vitest';
import { gatewayAttempts, memberCall, retryingGateway, serverToken, withServerToken } from '../e2e/support/members.js';

/**
 * 全栈用例的成员支持层（`e2e/support/members.ts`，ADMIN-US-290 阶段 M 评审）：成员与邀请 RPC 经 Kong 与 PostgREST，网关偶尔回 502、503、
 * 504（成员动作多的用例里一百多次请求撞上一次就失败）。支持层对网关自己给的这几种（没到 PostgREST、也不是用例注入的）至多再发几次；
 * PostgREST 的应答（带 `code`）、用例经 `failNextCommands` 注入的 503 与 500（命令入口的形状，带 `error`）、没有收到响应都原样交回，
 * 注入与丢回执的语义不变。六个 RPC 由版本、代次的比较交换或状态守着，重发不会重复生效。
 */
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const kong502 = () => json(502, { message: 'An invalid response was received from the upstream server' });
const ok = () => json(200, { invitationId: 'i', version: 1, token: 't' });

function scripted(...responses: (() => Response | Promise<Response>)[]) {
  const fetcher = vi.fn<typeof fetch>(async () => {
    const next = responses.shift();
    if (!next) throw new Error('no more scripted responses');
    return next();
  });
  const waits: number[] = [];
  const wrapped = retryingGateway(fetcher, async ms => {
    waits.push(ms);
  });
  return { fetcher, wrapped, waits };
}

describe('成员 RPC 的网关错误重发（e2e 支持层）', () => {
  it('Kong 的 502、503（没有可用的上游）与 504（上游超时）重发同一个请求，之后成功即交回成功', async () => {
    const { fetcher, wrapped, waits } = scripted(
      kong502,
      () => json(503, { message: 'failure to get a peer from the ring-balancer' }),
      () => new Response('<html>504 Gateway Time-out</html>', { status: 504 }),
      ok
    );
    const response = await wrapped('http://stack/rest/v1/rpc/rx_team_invite', { method: 'POST', body: '{"a":1}' });
    expect(response.status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(new Set(fetcher.mock.calls.map(call => JSON.stringify(call)))).toHaveProperty('size', 1);
    expect(waits).toEqual([250, 500, 1000]);
  });

  it('次数有上限：一直是网关错误时交回最后一次的应答', async () => {
    const { fetcher, wrapped } = scripted(...Array.from({ length: gatewayAttempts }, () => kong502));
    expect((await wrapped('http://stack/rest/v1/rpc/rx_team_leave', { method: 'POST' })).status).toBe(502);
    expect(fetcher).toHaveBeenCalledTimes(gatewayAttempts);
  });

  it('PostgREST 正在重载结构缓存（503 PGRST002，请求没有执行）同样重发', async () => {
    const { fetcher, wrapped } = scripted(
      () => json(503, { code: 'PGRST002', message: 'Could not query the database for the schema cache' }),
      ok
    );
    expect((await wrapped('http://stack/rest/v1/rpc/rx_team_leave', { method: 'POST' })).status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      '用例注入的 503（failNextCommands，命令入口的形状）',
      () =>
        json(
          503,
          { error: 'unavailable', message: '服务暂时不可用，请稍后按原请求重试', details: {} },
          { 'Retry-After': '1' }
        )
    ],
    [
      '用例注入的 500',
      () => json(500, { error: 'internal', message: '服务暂时不可用，请稍后按原请求重试', details: {} })
    ],
    [
      'PostgREST 的拒绝（400 conflict）',
      () => json(400, { code: 'P0001', message: 'conflict', details: 'the member changed since it was read' })
    ],
    [
      'PostgREST 的 503（连接数用尽之类，带 SQLSTATE）',
      () => json(503, { code: '53300', message: 'too many connections' })
    ],
    [
      '语句超时（500 57014）',
      () => json(500, { code: '57014', message: 'canceling statement due to statement timeout' })
    ],
    ['成功', ok]
  ])('%s：只发一次，原样交回', async (_case, response) => {
    const { fetcher, wrapped, waits } = scripted(response);
    const result = await wrapped('http://stack/rest/v1/rpc/rx_team_set_permissions', { method: 'POST' });
    expect(result.status).toBe(response().status);
    expect(await result.text()).toBe(await response().text());
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(waits).toEqual([]);
  });

  it('没有收到响应（loseReceipts 丢掉回执、连接被重置）：照样抛出，不重发', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(
      retryingGateway(fetcher, async () => undefined)('http://stack/rest/v1/rpc/rx_team_leave')
    ).rejects.toThrow('Failed to fetch');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

/**
 * 阶段 M 起邀请的令牌由服务端生成，用例给的 `tokenHash` 只是一个名字（`issuedTokens` 的键）。用例与支持层按这个名字拼出的邀请链接
 * （`invitationLink()`、拼好之后交给 `login()` 的回跳目标）要换成服务端令牌，否则落地卡片读出「链接无效」。
 */
describe('按令牌名拼出的邀请链接（e2e 支持层）', () => {
  const stack = { supabaseUrl: 'http://stack', supabaseKey: 'anon' };
  const ticket = (token: string) =>
    encodeURIComponent(JSON.stringify({ teamId: 'team-1', appId: 'app-1', id: 'invite-1', token }));
  async function issue(name: string, token: string) {
    const issued = await memberCall(
      async () => json(200, { invitationId: 'invite-1', version: 1, token }),
      stack,
      'team-1',
      {
        type: 'invite',
        id: 'invite-1',
        email: 'guest@example.test',
        permissions: ['read'],
        expiresAt: Date.now() + 60_000,
        expectedVersion: 0,
        tokenHash: name
      }
    );
    expect(issued.status).toBe(200);
  }

  it('经支持层发出的邀请记下令牌名：旧地址与站点根的链接里换成服务端令牌，路径、其余字段与转义写法不变', async () => {
    await issue('link-name', 'server-secret');
    expect(serverToken('link-name')).toBe('server-secret');
    expect(withServerToken(`/collaboration#join=${ticket('link-name')}`)).toBe(
      `/collaboration#join=${ticket('server-secret')}`
    );
    expect(withServerToken(`http://127.0.0.1:4200/#join=${ticket('link-name')}`)).toBe(
      `http://127.0.0.1:4200/#join=${ticket('server-secret')}`
    );
  });

  it('同一个名字再邀请一次：换成最近一次的服务端令牌', async () => {
    await issue('reused-name', 'first-secret');
    await issue('reused-name', 'second-secret');
    expect(withServerToken(`/#join=${ticket('reused-name')}`)).toBe(`/#join=${ticket('second-secret')}`);
  });

  it.each([
    ['没有片段', '/pulls'],
    ['片段不是邀请', '/collaboration#layout-content'],
    ['令牌本来就是服务端的（夹具交来的）', `/#join=${ticket('fixture-server-token')}`],
    ['故意改坏的令牌', `/#join=${ticket('server-secretx')}`],
    ['片段解析不出来', '/#join=%7Bnot-json'],
    ['片段里不是对象', `/#join=${encodeURIComponent('"text"')}`]
  ])('%s：原样交回', async (_case, target) => {
    await issue('kept-name', 'server-secret');
    expect(withServerToken(target)).toBe(target);
  });
});
