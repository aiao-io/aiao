/**
 * 组合入口（ADMIN-US-290 阶段 E2，构建计划 X1、§3.1）：同一个入口、同一个前缀，`/teams` 之下交给平台的命令入口，其余交给 Admin 的命令入口。
 * 前半用记录请求的替身核对交过去的请求，后半接上两个真的处理函数。
 */
import { teamCommitHandler } from '@aiao/rx-plugin-team/server';
import { MemoryTeamDatabase } from '@aiao/rx-plugin-team/testing';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { CollaborationError } from '../model.js';
import { compositeHandler } from './composite-handler.js';
import { commandHandler } from './handler.js';
import { closeServer, nodeServer } from './http.js';

const origin = 'https://product.example';
const host = 'http://edge.test';
const timing = /^app;dur=\d+(?:\.\d)?$/;
const pathOf = (request: Request) => {
  const url = new URL(request.url);
  return url.pathname + url.search;
};
/** 两个替身：各自记下拿到的请求，回自己的名字。 */
function recording(basePath: string) {
  const seen: { name: string; request: Request }[] = [];
  const answer = (name: string) => async (request: Request) => {
    seen.push({ name, request });
    return new Response(JSON.stringify({ name }), { status: 200 });
  };
  return { handle: compositeHandler({ admin: answer('admin'), team: answer('team'), basePath }), seen };
}
/** 逐个路径经组合入口，交回每个请求落到谁、拿到什么路径。 */
async function routed(basePath: string, paths: readonly string[]) {
  const { handle, seen } = recording(basePath);
  for (const path of paths) await handle(new Request(`${host}${path}`));
  return seen.map(({ name, request }) => `${name} ${pathOf(request)}`);
}
type StreamingInit = RequestInit & { duplex: 'half' };
const streaming = (url: string, body: ReadableStream<Uint8Array>, init: RequestInit = {}) =>
  new Request(url, { method: 'POST', ...init, body, duplex: 'half' } as StreamingInit);

describe('组合入口的分发（ADMIN-US-290 E2，X1）', () => {
  it.each([
    ['Node 入口，没有前缀', '', ''],
    ['Node 入口，开发代理带来 /collaboration-api', '', '/collaboration-api'],
    ['Edge Function 的函数名', '/admin-collaboration', '/admin-collaboration'],
    ['Edge Function 的函数名加 /collaboration-api', '/admin-collaboration', '/admin-collaboration/collaboration-api'],
    ['Edge Function 上没有带函数名', '/admin-collaboration', '']
  ])('%s：前缀去掉之后分发，查询串照样带着', async (_name, basePath, prefix) => {
    expect(
      await routed(basePath, [
        `${prefix}/teams/acme/apps/admin/commits`,
        `${prefix}/teams/acme/apps/admin/pull-page?limit=20&state=open`,
        `${prefix}/teams`,
        `${prefix}/workspaces/acme/admin/commands`,
        `${prefix}/config`,
        `${prefix}/catalog/snapshot?backend=b&version=1`
      ])
    ).toEqual([
      'team /teams/acme/apps/admin/commits',
      'team /teams/acme/apps/admin/pull-page?limit=20&state=open',
      'team /teams',
      'admin /workspaces/acme/admin/commands',
      'admin /config',
      'admin /catalog/snapshot?backend=b&version=1'
    ]);
  });

  it('只按整段匹配：形似前缀与形似 teams 的路径都不会被当成平台的接口', async () => {
    expect(
      await routed('/admin-collaboration', [
        '/admin-collaborationx/teams/acme',
        '/admin-collaboration/collaboration-apix/teams/acme',
        '/admin-collaboration/teamsx/acme',
        '/admin-collaboration',
        '/admin-collaboration/collaboration-api'
      ])
    ).toEqual([
      'admin /admin-collaborationx/teams/acme',
      'admin /collaboration-apix/teams/acme',
      'admin /teamsx/acme',
      'admin /',
      'admin /'
    ]);
  });

  it('路径保持编码原样交过去，由各自的处理函数解码一次；去掉前缀后以 // 开头的不会变成另一个主机', async () => {
    expect(
      await routed('', [
        '/collaboration-api/teams/a%2Fb/apps/%E8%B5%84%E4%BA%A7/pulls/p%2520',
        '/collaboration-api/teams/%zz/apps/admin/pulls',
        '/collaboration-api//config'
      ])
    ).toEqual([
      'team /teams/a%2Fb/apps/%E8%B5%84%E4%BA%A7/pulls/p%2520',
      'team /teams/%zz/apps/admin/pulls',
      'admin //config'
    ]);
    const { handle, seen } = recording('');
    await handle(new Request(`${host}/collaboration-api//config`));
    expect(new URL(seen[0].request.url).host).toBe('edge.test');
  });

  it('方法、请求头与请求体照样带着；GET 与 HEAD 没有请求体', async () => {
    const { handle, seen } = recording('');
    await handle(
      new Request(`${host}/teams/acme/apps/admin/commits`, {
        method: 'POST',
        headers: { authorization: 'Bearer t', 'content-type': 'application/json', origin },
        body: '{"a":"改价"}'
      })
    );
    await handle(new Request(`${host}/teams/acme/apps/admin/inbox`, { method: 'HEAD' }));
    const [post, head] = seen.map(({ request }) => request);
    expect(post.method).toBe('POST');
    expect(Object.fromEntries(post.headers)).toMatchObject({
      authorization: 'Bearer t',
      'content-type': 'application/json',
      origin
    });
    expect(await post.text()).toBe('{"a":"改价"}');
    expect([head.method, head.body]).toEqual(['HEAD', null]);
  });

  it('流式请求体不先读完：处理函数读到第一块即可回应，请求中断传到处理函数', async () => {
    const seen: Request[] = [];
    const handle = compositeHandler({
      admin: () => Promise.reject(new Error('not the admin handler')),
      team: async request => {
        seen.push(request);
        const first = await request.body!.getReader().read();
        return new Response(first.value as Uint8Array<ArrayBuffer>);
      },
      basePath: ''
    });
    const endless = new ReadableStream<Uint8Array>({
      start: controller => controller.enqueue(new TextEncoder().encode('first'))
    });
    const abort = new AbortController();
    const response = await handle(
      streaming(`${host}/teams/acme/apps/admin/commits`, endless, { signal: abort.signal })
    );
    expect(await response.text()).toBe('first');
    expect(seen[0].signal.aborted).toBe(false);
    abort.abort();
    expect(seen[0].signal.aborted).toBe(true);
  });
});

describe('组合入口接上两个真的处理函数（ADMIN-US-290 E2，X1）', () => {
  const partition = '/teams/acme/apps/admin';
  const headers = { authorization: 'Bearer valid', 'content-type': 'application/json' };
  function entry(bodyLimit = 1024) {
    const database = new MemoryTeamDatabase().member('acme', 'user', ['read', 'edit']);
    const operation = vi.fn(async () => ({ head: 'h' }));
    const handle = compositeHandler({
      admin: commandHandler({
        repository: { operation },
        identities: {
          verify: async token => {
            if (token !== 'valid') throw new CollaborationError('unauthenticated', '会话已失效，请重新登录');
            return { id: 'user', email: 'user@example.test', verified: true };
          }
        },
        origins: [origin],
        publicConfig: {
          supabaseUrl: 'https://project.supabase.test',
          supabaseKey: 'public-key',
          quota: { versions: 1, storage: 1, share: 1, historyHint: 1 }
        }
      }),
      team: teamCommitHandler({
        database,
        verifier: { verify: async () => ({ sub: 'user' }) },
        origins: [origin],
        bodyLimit
      }),
      basePath: '/admin-collaboration'
    });
    return { handle, operation, database };
  }

  it('每个响应都带 Server-Timing；跨源时两边都露出 Retry-After 与 Server-Timing，浏览器才读得到重试等待与服务端耗时', async () => {
    const { handle } = entry();
    for (const path of ['/config', '/nowhere', `${partition}/pulls`, `${partition}/nowhere`]) {
      const same = await handle(new Request(`${host}/admin-collaboration${path}`, { headers }));
      expect(same.headers.get('server-timing'), path).toMatch(timing);
      expect(same.headers.get('access-control-expose-headers'), path).toBeNull();
      const cross = await handle(
        new Request(`${host}/admin-collaboration${path}`, { headers: { ...headers, origin } })
      );
      expect(cross.headers.get('server-timing'), path).toMatch(timing);
      expect(cross.headers.get('access-control-allow-origin'), path).toBe(origin);
      expect(cross.headers.get('access-control-expose-headers'), path).toBe('Retry-After, Server-Timing');
    }
  });

  it('预检：两边回同样的 204、允许的方法与头；白名单外的来源两边都是 403，没有任何跨源许可', async () => {
    const { handle } = entry();
    const preflight = (path: string, from: string) =>
      handle(new Request(`${host}${path}`, { method: 'OPTIONS', headers: { origin: from } }));
    for (const path of ['/workspaces/acme/admin/commands', `${partition}/commits`]) {
      const allowed = await preflight(path, origin);
      expect(allowed.status, path).toBe(204);
      expect(allowed.headers.get('access-control-allow-headers'), path).toBe('Authorization, Content-Type');
      expect(allowed.headers.get('access-control-allow-methods'), path).toBe('GET, POST, OPTIONS');
      const foreign = await preflight(path, 'https://evil.example');
      expect(foreign.status, path).toBe(403);
      expect(foreign.headers.get('access-control-allow-origin'), path).toBeNull();
      expect(foreign.headers.get('access-control-expose-headers'), path).toBeNull();
    }
  });

  it('Admin 的命令与读取和现在一样：命令进仓储，状态按 Admin 的错误码', async () => {
    const { handle, operation } = entry();
    const task = { type: 'task', operationId: 'op', id: 'task', name: 'Task', expectedHead: 'root' };
    const post = (path: string) =>
      handle(new Request(`${host}${path}`, { method: 'POST', headers, body: JSON.stringify(task) }));
    const done = await post('/admin-collaboration/collaboration-api/workspaces/a%20b/assets/commands');
    expect([done.status, await done.json()]).toEqual([200, { head: 'h' }]);
    expect(operation).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user' }),
      'a b',
      'assets',
      expect.objectContaining({ type: 'task' })
    );
    const missing = await post('/admin-collaboration/workspaces/team/assets');
    expect([missing.status, await missing.json()]).toMatchObject([409, { error: 'not_found' }]);
  });

  it('残缺的百分号编码：平台按平台的状态拒绝，Admin 按 Admin 的', async () => {
    const { handle } = entry();
    const team = await handle(new Request(`${host}/collaboration-api/teams/%zz/apps/admin/pulls`, { headers }));
    expect([team.status, await team.json()]).toMatchObject([400, { error: 'invalid' }]);
    const admin = await handle(new Request(`${host}/collaboration-api/workspaces/%zz/assets/commands`, { headers }));
    expect([admin.status, await admin.json()]).toMatchObject([409, { error: 'invalid', message: '请求格式错误' }]);
  });

  it('平台的请求体上限照样生效：声明超限不读，没有声明的边读边数、超过即停', async () => {
    const { handle, database } = entry();
    const url = `${host}/collaboration-api${partition}/commits`;
    let pulled = 0;
    const flood = () =>
      new ReadableStream<Uint8Array>({
        pull: controller => {
          pulled++;
          if (pulled > 100) controller.close();
          else controller.enqueue(new Uint8Array(512).fill(32));
        }
      });
    const declared = await handle(streaming(url, flood(), { headers: { ...headers, 'content-length': '4096' } }));
    expect([declared.status, await declared.json()]).toMatchObject([413, { error: 'limit', details: { limit: 1024 } }]);
    expect(pulled).toBeLessThan(5);
    pulled = 0;
    const undeclared = await handle(streaming(url, flood(), { headers }));
    expect([undeclared.status, await undeclared.json()]).toMatchObject([413, { error: 'limit' }]);
    expect(pulled).toBeLessThan(10);
    expect(database.transactions).toBe(0);
  });

  it('经 node:http（Node 入口）：请求体流进平台的处理函数，回应带着计时头', async () => {
    const { handle } = entry();
    const server = nodeServer(handle);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${port}/collaboration-api${partition}/commits`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ operationId: 'op', ref: 'tasks/t', expectedHead: null, commits: [] })
      });
      expect([response.status, await response.json()]).toMatchObject([400, { error: 'invalid' }]);
      expect(response.headers.get('server-timing')).toMatch(timing);
    } finally {
      await closeServer(server);
    }
  });
});
