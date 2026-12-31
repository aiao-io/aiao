import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  emailConfirmation,
  fixtureService,
  teamAfterDeployed
  // @ts-expect-error 纯 JS 的 Node 脚本，没有类型声明
} from '../scripts/e2e-fixtures.mjs';
import { rolePresets } from '../src/roles.js';

/**
 * 全栈用例的夹具服务（`scripts/e2e-fixtures.mjs`）里与「部署的那一个工作台」有关的部分（ADMIN-US-282、ADMIN-US-286 的用例依赖它）：
 * - `?deployed=1` 让一个测试工作台成为栈上部署的那一个（商品只发布它的、用户下的订单落进它）。只有本机隔离栈给出接管用的连接；
 *   已部署目标不给，夹具拒绝，不接管真实部署的工作台。一个栈上同时只有一轮用例能接管（会话级咨询锁）。
 * - 应用的扩展：接管之后、清理的前后各叫它一次，都在夹具服务开好的事务里；它的路由与夹具服务自己的走同一个入口。商城的那一份
 *   见 `shop-fixtures.spec.ts`。
 * - 已部署目标新建的团队标识排在部署的工作台之后；邮箱验证的夹具经迁移所有者改认证服务的用户表。
 * - 成员与邀请（ADMIN-US-290 阶段 M）：夹具经 PostgREST 以账号本人的令牌调平台的 `rx_team_*` RPC，交给用例的令牌是服务端返回的那一个。
 */

interface Query {
  sql: string;
  values?: unknown[];
}
/** 假的连接：按 SQL 的开头给出结果，记下每一条查询。 */
function fakeClient(answers: { locked?: boolean; first?: string | null } = {}) {
  const queries: Query[] = [];
  const client = {
    queries,
    released: 0,
    query: vi.fn(async (sql: string, values?: unknown[]) => {
      queries.push({ sql, values });
      if (sql.includes('pg_try_advisory_lock')) return { rows: [{ locked: answers.locked ?? true }] };
      if (sql.includes('FROM admin_private.workspaces'))
        return { rows: answers.first === null ? [] : [{ team_id: answers.first ?? 'admin-template-local' }] };
      return { rows: [], rowCount: 0 };
    }),
    on: vi.fn(),
    release: vi.fn(() => {
      client.released++;
    })
  };
  return client;
}
type FakeClient = ReturnType<typeof fakeClient>;
const poolOf = (client: FakeClient) => ({ connect: vi.fn(async () => client), query: client.query });

function fakeAuth() {
  return {
    auth: {
      admin: {
        createUser: vi.fn(async () => ({ data: { user: { id: randomUUID() } }, error: null })),
        generateLink: vi.fn(async () => ({ data: { properties: { email_otp: '123456' } }, error: null })),
        deleteUser: vi.fn(async () => ({ error: null }))
      }
    }
  };
}
function service(extra: Record<string, unknown> = {}) {
  const auth = fakeAuth();
  const repository = { initialize: vi.fn(async () => undefined) };
  const fixtures = fixtureService({
    auth,
    repository,
    schema: { schemaVersion: 1, entities: [] },
    supabaseUrl: 'http://127.0.0.1:2',
    supabaseKey: 'anon',
    accessToken: async (account: { id: string }) => `token-${account.id}`,
    ...extra
  });
  return { fixtures, auth, repository };
}
const index = (client: FakeClient, needle: string) => client.queries.findIndex(query => query.sql.includes(needle));

/** 一次 RPC 调用：函数名、请求头与参数。 */
interface RpcCall {
  fn: string;
  headers: Record<string, string>;
  args: Record<string, unknown>;
}
/** 平台 RPC 的替身：邀请返回一个服务端令牌（每次不同，依次记进 `tokens`），其余返回空对象；记下每一次调用。 */
function fakeRpc(failing?: { fn: string; status: number; body: string }) {
  const calls: RpcCall[] = [];
  const tokens: string[] = [];
  const fetch = vi.fn(async (input: string, init: { headers: Record<string, string>; body: string }) => {
    const fn = new URL(input).pathname.replace('/rest/v1/rpc/', '');
    calls.push({ fn, headers: init.headers, args: JSON.parse(init.body) as Record<string, unknown> });
    if (failing?.fn === fn) return new Response(failing.body, { status: failing.status });
    if (fn !== 'rx_team_invite') return new Response('{}', { status: 200 });
    tokens.push(randomUUID().replaceAll('-', ''));
    return new Response(JSON.stringify({ invitationId: 'x', version: 1, token: tokens.at(-1) }), { status: 200 });
  });
  return { calls, tokens, fetch };
}

beforeEach(() => {
  vi.stubGlobal('fetch', fakeRpc().fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('`?deployed=1`：接管栈上部署的那一个工作台', () => {
  it('没有给出接管用的连接（已部署目标）：拒绝，不建账号也不建工作台', async () => {
    const { fixtures, auth, repository } = service();
    await expect(fixtures.roles('/__roles?deployed=1')).rejects.toThrow(/not available on this stack/);
    expect(auth.auth.admin.createUser).not.toHaveBeenCalled();
    expect(repository.initialize).not.toHaveBeenCalled();
  });

  it('本机隔离栈：先取得整个栈的接管锁，工作台排在最前，建好之后在持有这把锁的连接上开事务交给应用', async () => {
    const client = fakeClient();
    const { fixtures, repository } = service({
      deployedTakeover: poolOf(client),
      extension: () => ({ afterTakeover: (lock: FakeClient) => lock.query('SELECT application takeover') })
    });
    const result = await fixtures.roles('/__roles?deployed=1&protection=none');
    expect(result.workbench.teamId).toMatch(/^0000-deployed-\d{13}$/);
    expect(repository.initialize).toHaveBeenCalledWith(expect.objectContaining({ teamId: result.workbench.teamId }));
    expect(client.queries.map(({ sql }) => sql)).toEqual([
      expect.stringContaining('pg_try_advisory_lock'),
      'BEGIN',
      'SELECT application takeover',
      'COMMIT'
    ]);
    // 这条连接一直持有，到清理时才释放
    expect(client.released).toBe(0);
    await fixtures.roles('/__roles');
    expect(client.queries, '没有接管的工作台不叫应用').toHaveLength(4);
  });

  it('应用的那一步失败：回滚，接管锁照旧持有', async () => {
    const client = fakeClient();
    const { fixtures } = service({
      deployedTakeover: poolOf(client),
      extension: () => ({ afterTakeover: async () => Promise.reject(new Error('application failed')) })
    });
    await expect(fixtures.roles('/__roles?deployed=1')).rejects.toThrow('application failed');
    expect(client.queries.at(-1)?.sql).toBe('ROLLBACK');
    expect(client.released).toBe(0);
  });

  it('同一个栈上另一轮用例已持有接管锁：拒绝，不建账号', async () => {
    const client = fakeClient({ locked: false });
    const { fixtures, auth } = service({ deployedTakeover: poolOf(client) });
    await expect(fixtures.roles('/__roles?deployed=1')).rejects.toThrow(/Another e2e run/);
    expect(auth.auth.admin.createUser).not.toHaveBeenCalled();
    expect(client.released).toBe(1);
  });
});

describe('清理（removeRows）', () => {
  it('同一个事务里删本轮团队的行，应用的清理在它前后，都拿到本轮的团队；随后释放接管锁', async () => {
    const lock = fakeClient();
    const { fixtures } = service({
      deployedTakeover: poolOf(lock),
      extension: () => ({
        beforeRemoval: (client: FakeClient, teams: string[]) => client.query('SELECT application before', teams),
        afterRemoval: (client: FakeClient, teams: string[]) => client.query('SELECT application after', teams)
      })
    });
    const { workbench } = await fixtures.roles('/__roles?deployed=1');
    const cleanup = fakeClient();
    await fixtures.removeRows(poolOf(cleanup));
    const order = [
      'BEGIN',
      'application before',
      'DELETE FROM admin_private.workspaces',
      'application after',
      'COMMIT'
    ];
    const at = order.map(needle => index(cleanup, needle));
    expect(at.every(position => position >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    for (const hook of [at[1], at[3]]) expect(cleanup.queries[hook].values).toEqual([workbench.teamId]);
    // 团队私有频道 rx:team:<团队> 上的广播（ADMIN-US-290 阶段 E1 起含 Admin 的失效通知）随团队一起删
    const teamTopics = cleanup.queries.find(
      query => query.sql.startsWith('DELETE FROM realtime.messages') && query.sql.includes("'rx:team:'")
    );
    expect(teamTopics?.values).toEqual([[workbench.teamId]]);
    expect(lock.queries.at(-1)?.sql).toContain('pg_advisory_unlock');
    expect(lock.released).toBe(1);
  });

  it('没有扩展、也没有接管过（协作包自己的用例）：只删团队的行，没有接管锁要释放', async () => {
    const { fixtures } = service();
    await fixtures.roles('/__roles');
    const cleanup = fakeClient();
    await fixtures.removeRows(poolOf(cleanup));
    expect(cleanup.queries[0].sql).toBe('BEGIN');
    expect(cleanup.queries.at(-1)?.sql).toBe('COMMIT');
    expect(cleanup.queries.slice(1, -1).every(({ sql }) => sql.startsWith('DELETE FROM '))).toBe(true);
  });

  it('清理失败：写一行、回滚，接管锁照样释放', async () => {
    const lock = fakeClient();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { fixtures } = service({
      deployedTakeover: poolOf(lock),
      extension: () => ({ beforeRemoval: async () => Promise.reject(new Error('application cleanup failed')) })
    });
    await fixtures.roles('/__roles?deployed=1');
    const cleanup = fakeClient();
    await fixtures.removeRows(poolOf(cleanup));
    expect(cleanup.queries.map(({ sql }) => sql)).toEqual(['BEGIN', 'ROLLBACK']);
    expect(logged).toHaveBeenCalledExactlyOnceWith('Fixture cleanup failed: application cleanup failed');
    expect(lock.released).toBe(1);
  });
});

/** 向夹具服务发一个请求，取回状态码与正文。 */
const answerOf = (fixtures: { handle: (request: object, response: object) => void }, url: string) =>
  new Promise<{ status: number; body: string }>(resolve => {
    let status = 200;
    const response = {
      setHeader: () => response,
      writeHead: (code: number) => {
        status = code;
        return response;
      },
      end: (body = '') => resolve({ status, body })
    };
    fixtures.handle({ url }, response);
  });

describe('应用的路由', () => {
  it('按路径进到应用的处理函数，查询串已经解析好；给它的工具只认本轮建的团队与账号，已部署目标没有连接', async () => {
    const owner = poolOf(fakeClient());
    const seen: Record<string, unknown>[] = [];
    const extension = (tools: Record<string, (value: string) => unknown>) => ({
      routes: {
        '/__application': async (query: URLSearchParams) => {
          const [team, user] = [String(query.get('team')), String(query.get('user'))];
          seen.push({ owner: tools['owner'], team: tools['ownsTeam'](team), user: tools['ownsUser'](user) });
          tools['adoptUser']('adopted');
          return { otp: await tools['newOtp']('someone@example.test') };
        }
      }
    });
    const { fixtures, auth } = service({ deployedTakeover: owner, extension });
    const { workbench, accounts } = await fixtures.roles('/__roles');
    const known = `/__application?team=${workbench.teamId}&user=${accounts.admin.id}`;
    expect(await answerOf(fixtures, known)).toEqual({ status: 200, body: '{"otp":"123456"}' });
    expect(await answerOf(fixtures, '/__application')).toEqual({ status: 200, body: '{"otp":"123456"}' });
    expect(seen).toEqual([
      { owner, team: true, user: true },
      { owner, team: false, user: false }
    ]);
    // 认领过两次的账号只删一次
    await fixtures.removeUsers();
    expect(auth.auth.admin.deleteUser.mock.calls.filter(([id]: unknown[]) => id === 'adopted')).toHaveLength(1);

    const deployed = service({ extension });
    await answerOf(deployed.fixtures, '/__application');
    expect(seen.at(-1)).toMatchObject({ owner: undefined });
  });

  it('没有这条路由：404；处理函数报错：500，正文是原因', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { fixtures } = service({
      extension: () => ({
        routes: {
          '/__broken': () => {
            throw new Error('not this one');
          }
        }
      })
    });
    expect((await answerOf(fixtures, '/__application?x=1')).status).toBe(404);
    expect((await answerOf(fixtures, '/__legacy-merge?teamId=x')).status).toBe(404);
    expect(await answerOf(fixtures, '/__broken')).toEqual({ status: 500, body: 'not this one' });
  });

  it('与夹具服务自己的路由重名：启动时就报错，写明是哪几条', () => {
    const redefine = (path: string) => () => service({ extension: () => ({ routes: { [path]: async () => null } }) });
    for (const path of ['/__roles', '/__ready']) expect(redefine(path)).toThrow(`redefine built-in routes: ${path}`);
  });
});

describe('成员与邀请经平台 RPC（ADMIN-US-290 阶段 M）', () => {
  it('旧夹具：管理员以自己的令牌经 PostgREST 调 rx_team_invite 邀请审核者（审核者预设、新邀请、七天之内过期），交给用例的令牌是服务端返回的那一个', async () => {
    const rpc = fakeRpc();
    vi.stubGlobal('fetch', rpc.fetch);
    const { fixtures } = service();
    const started = Date.now();
    const result = await fixtures.fixture('/__fixture');
    expect(rpc.calls.map(call => call.fn)).toEqual(['rx_team_invite']);
    const [invite] = rpc.calls;
    expect(rpc.fetch.mock.calls[0][0]).toBe('http://127.0.0.1:2/rest/v1/rpc/rx_team_invite');
    expect(invite.headers).toEqual({
      apikey: 'anon',
      authorization: `Bearer token-${result.admin.id}`,
      'content-type': 'application/json'
    });
    expect(invite.args).toEqual({
      p_team_id: result.teamId,
      p_invitation_id: result.invitation,
      p_email: result.reviewer.email,
      p_permissions: [...rolePresets.reviewer],
      p_expires_at: expect.any(Number),
      p_expected_version: 0
    });
    expect(invite.args['p_expires_at']).toBeGreaterThan(started);
    expect(invite.args['p_expires_at']).toBeLessThanOrEqual(Date.now() + 7 * 86_400_000);
    expect(result.token).toBe(rpc.tokens[0]);
  });

  it('角色夹具：四个非管理员角色逐个由管理员邀请（角色预设）、本人以自己的令牌带服务端令牌接受', async () => {
    const rpc = fakeRpc();
    vi.stubGlobal('fetch', rpc.fetch);
    const { fixtures } = service();
    const result = await fixtures.roles('/__roles');
    const roles = Object.keys(rolePresets).filter(role => role !== 'admin') as (keyof typeof rolePresets)[];
    expect(rpc.calls.map(call => call.fn)).toEqual(
      roles.flatMap(() => ['rx_team_invite', 'rx_team_invitation_accept'])
    );
    for (const [index, role] of roles.entries()) {
      const invite = rpc.calls[2 * index];
      const accept = rpc.calls[2 * index + 1];
      const token = rpc.tokens[index];
      expect(invite.headers['authorization']).toBe(`Bearer token-${result.accounts.admin.id}`);
      expect(invite.args).toMatchObject({
        p_team_id: result.workbench.teamId,
        p_email: result.accounts[role].email,
        p_permissions: [...rolePresets[role]],
        p_expected_version: 0
      });
      expect(accept.headers['authorization']).toBe(`Bearer token-${result.accounts[role].id}`);
      expect(accept.args).toEqual({
        p_team_id: result.workbench.teamId,
        p_invitation_id: invite.args['p_invitation_id'],
        p_token: token
      });
    }
  });

  it('RPC 失败：带上函数名、状态与正文报错，不再往下走', async () => {
    const rpc = fakeRpc({
      fn: 'rx_team_invitation_accept',
      status: 403,
      body: '{"code":"42501","message":"forbidden"}'
    });
    vi.stubGlobal('fetch', rpc.fetch);
    const { fixtures } = service();
    await expect(fixtures.roles('/__roles')).rejects.toThrow(
      'Fixture rx_team_invitation_accept failed: 403 {"code":"42501","message":"forbidden"}'
    );
    expect(rpc.calls.map(call => call.fn)).toEqual(['rx_team_invite', 'rx_team_invitation_accept']);
  });

  it('请求失败：500 的正文就是报错（上游的状态码、正文与网关的 request_id），用例的报错里看得到是哪一层', async () => {
    const body =
      '{\n  "message":"An invalid response was received from the upstream server",\n  "request_id":"ea1f"\n}';
    vi.stubGlobal('fetch', fakeRpc({ fn: 'rx_team_invite', status: 502, body }).fetch);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { fixtures } = service();
    const answer = await new Promise<{ status: number; headers: unknown; body: string }>(resolve => {
      let head: { status: number; headers: unknown };
      const response = {
        writeHead: (status: number, headers: unknown) => {
          head = { status, headers };
          return response;
        },
        end: (text: string) => resolve({ ...head, body: text })
      };
      fixtures.handle({ url: '/__roles' }, response);
    });
    const reason =
      'Fixture rx_team_invite failed: 502 {  "message":"An invalid response was received from the upstream server",  "request_id":"ea1f"}';
    expect(answer).toEqual({ status: 500, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: reason });
    expect(logged).toHaveBeenCalledExactlyOnceWith(reason);
  });

  it('邀请的响应里没有令牌：报错，不拿用例自己编的令牌顶替', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"invitationId":"x","version":1}', { status: 200 }))
    );
    const { fixtures } = service();
    await expect(fixtures.fixture('/__fixture')).rejects.toThrow('Fixture rx_team_invite returned no token');
  });
});

describe('已部署目标', () => {
  it('新团队的标识取自 teamId：角色夹具与旧夹具的主工作区都用它', async () => {
    const teamId = vi.fn(async () => `admin-template-local-e2e-${randomUUID()}`);
    const { fixtures, repository } = service({ teamId });
    const roles = await fixtures.roles('/__roles');
    const old = await fixtures.fixture('/__fixture');
    expect(roles.workbench.teamId).toMatch(/^admin-template-local-e2e-/);
    expect(old.teamId).toMatch(/^admin-template-local-e2e-/);
    expect(teamId).toHaveBeenCalledTimes(2);
    expect(repository.initialize).toHaveBeenCalledWith(expect.objectContaining({ teamId: roles.workbench.teamId }));
  });

  it('teamAfterDeployed：标识以部署的工作台的团队标识开头，按码点排在它之后；库里还没有工作区时是随机 UUID', async () => {
    const first = 'admin-template-local';
    const after = await teamAfterDeployed(poolOf(fakeClient({ first })));
    expect(after.startsWith(`${first}-e2e-`)).toBe(true);
    expect(Buffer.compare(Buffer.from(after), Buffer.from(first))).toBe(1);
    expect(await teamAfterDeployed(poolOf(fakeClient({ first: null })))).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    );
  });

  // ADMIN-US-290 阶段 A 复核：工作区建出时镜像到 rx_team.teams，团队标识受平台约束 teams_topic_safe（字母、数字、下划线与连字符，
  // 至多 64 个字符）。部署的团队标识再长（合法的上限是 64 个字符），派生的标识也要合法、按码点排在它之后，每次不同
  it('teamAfterDeployed：部署的团队标识很长（直到 64 个字符、末尾是码点最大的 z）时，派生的标识仍合法、排在它之后、每次不同', async () => {
    const valid = /^[A-Za-z0-9_-]{1,64}$/;
    const firsts = [
      'a'.repeat(23),
      'a'.repeat(24),
      'b'.repeat(43),
      'c'.repeat(44),
      'Team_ID-'.repeat(8),
      `${'x'.repeat(42)}${'z'.repeat(22)}`,
      `${'0'.repeat(40)}z${'-'.repeat(23)}`
    ];
    for (const first of firsts) {
      expect(first, first).toMatch(valid);
      const [one, two] = await Promise.all([
        teamAfterDeployed(poolOf(fakeClient({ first }))),
        teamAfterDeployed(poolOf(fakeClient({ first })))
      ]);
      expect(one, first).toMatch(valid);
      expect(Buffer.compare(Buffer.from(one), Buffer.from(first)), first).toBe(1);
      expect(one, first).not.toBe(two);
    }
  });

  it('emailConfirmation：经迁移所有者改认证服务的用户表（GoTrue 的管理接口不能撤销确认）', async () => {
    const client = fakeClient();
    const id = randomUUID();
    await emailConfirmation(poolOf(client))(id, false);
    expect(client.queries).toEqual([
      {
        sql: 'UPDATE auth.users SET email_confirmed_at = CASE WHEN $2 THEN now() END WHERE id = $1',
        values: [id, false]
      }
    ]);
  });
});
