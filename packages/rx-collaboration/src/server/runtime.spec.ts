import type { ErrorReport } from '@aiao/error-reporting';
import type * as teamServer from '@aiao/rx-plugin-team/server';
import { teamCommitHandler } from '@aiao/rx-plugin-team/server';
import { createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RecordCheck } from '../checks.js';
import { CollaborationError } from '../model.js';
import { bodyLimit } from './handler.js';
import { TokenRejection } from './identity.js';
import { defaultQuota } from './quota.js';
import {
  collaborationRuntime,
  edgeEntry,
  edgeFunctionName,
  nodeEntry,
  type CollaborationRuntime,
  type EntrySettings
} from './runtime.js';
import { adminTeamExtension } from './team-extension.js';

// 常设扩展照常建，另记下装配交给它的选项：选项起不起作用要连库才看得到（`team-entry.spec.ts` 与命令契约测试）
vi.mock(import('./team-extension.js'), async original => {
  const actual = await original();
  return { ...actual, adminTeamExtension: vi.fn(actual.adminTeamExtension) };
});
// 平台的命令入口同样照常建、记下装配交给它的选项；按名字写，写成动态导入会让 Nx 把整个平台包当成懒加载的
vi.mock('@aiao/rx-plugin-team/server', async original => {
  const actual = await original<typeof teamServer>();
  return { ...actual, teamCommitHandler: vi.fn(actual.teamCommitHandler) };
});

/** 公开 anon key 的形状（载荷 role 为 anon），签名与测试无关。 */
const jwt = (role: string) =>
  `${btoa(JSON.stringify({ alg: 'HS256' }))}.${btoa(JSON.stringify({ role })).replaceAll('=', '')}.signature`;
const anonKey = jwt('anon');
const database = (user: string) => {
  const url = new URL('postgres://db.internal:6543/postgres');
  url.username = user;
  url.password = 'not-a-real-password';
  return url.href;
};
const edgeEnvironment = {
  SUPABASE_URL: 'https://project.supabase.test',
  SUPABASE_ANON_KEY: anonKey,
  ADMIN_JWKS_URL: 'https://project.supabase.test/auth/v1/.well-known/jwks.json',
  ADMIN_JWT_ISSUER: 'https://project.supabase.test/auth/v1',
  ADMIN_DATABASE_URL: database('admin_collaboration.projectref'),
  ADMIN_ALLOWED_ORIGINS: 'https://app.example, https://admin.example',
  // 平台注入的变量：函数不读它们
  SUPABASE_SERVICE_ROLE_KEY: jwt('service_role'),
  SUPABASE_DB_URL: database('postgres'),
  SUPABASE_JWT_SECRET: 'platform-injected-legacy-secret'
};
const runtimes: CollaborationRuntime[] = [];
const build = (...args: Parameters<typeof collaborationRuntime>) => {
  const runtime = collaborationRuntime(...args);
  runtimes.push(runtime);
  return runtime;
};
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map(runtime => runtime.pool.end()));
});
const configurationError = (work: () => unknown) => {
  try {
    work();
    return 'none';
  } catch (error) {
    return error instanceof CollaborationError ? `${error.code}: ${error.message}` : String(error);
  }
};

describe('两个入口共用一份装配，只是变量名与连接池不同（ADMIN-US-220）', () => {
  it('Edge Function 只从 ADMIN_ 前缀读身份校验设置：平台注入的 SUPABASE_JWT_SECRET 不会让它报两种密钥都配置了', () => {
    const { rules, pool } = build(edgeEnvironment, edgeEntry);
    expect(rules).toEqual({
      keys: { kind: 'jwks', url: 'https://project.supabase.test/auth/v1/.well-known/jwks.json' },
      issuer: 'https://project.supabase.test/auth/v1'
    });
    expect(pool.options).toMatchObject({ max: 3, connectionTimeoutMillis: 5000, idleTimeoutMillis: 10000 });
    // 超时不经启动参数传递（transaction 模式的连接池不转发它们），改由每个事务的 SET LOCAL 设置
    expect(pool.options).not.toHaveProperty('statement_timeout');
  });
  it('Node 入口沿用 SUPABASE_ 前缀的变量名，ADMIN_ 前缀的设置对它不算数', () => {
    const rest: Record<string, string> = { ...edgeEnvironment };
    for (const name of ['ADMIN_JWKS_URL', 'ADMIN_JWT_ISSUER', 'SUPABASE_JWT_SECRET']) delete rest[name];
    expect(configurationError(() => build({ ...rest, ADMIN_JWT_SECRET: 'x' }, nodeEntry))).toBe(
      'configuration: 身份校验必须且只能配置一种签名密钥'
    );
    const { rules, pool } = build({ ...rest, SUPABASE_JWT_SECRET: 'local-secret' }, nodeEntry);
    expect(rules?.keys).toEqual({ kind: 'secret', secret: 'local-secret' });
    expect(pool.options).toMatchObject({ max: 10, connectionTimeoutMillis: 5000 });
  });
  it('只接受协作专用数据库角色的连接串：直连的角色名或经 Supavisor 的 <角色>.<项目 ref>', () => {
    for (const user of ['admin_collaboration', 'admin_collaboration.abcdefghijklmnopqrst'])
      expect(
        configurationError(() => build({ ...edgeEnvironment, ADMIN_DATABASE_URL: database(user) }, edgeEntry))
      ).toBe('none');
    for (const user of [
      'postgres',
      'postgres.abcdefghijklmnopqrst',
      'service_role',
      'admin_collaboration_x',
      'admin_collaboration.'
    ])
      expect(
        configurationError(() => build({ ...edgeEnvironment, ADMIN_DATABASE_URL: database(user) }, edgeEntry)),
        user
      ).toBe('configuration: 命令入口的数据库连接必须使用协作专用数据库角色');
    expect(configurationError(() => build({ ...edgeEnvironment, ADMIN_DATABASE_URL: 'not a url' }, edgeEntry))).toBe(
      'configuration: 命令入口的数据库连接必须使用协作专用数据库角色'
    );
  });
  it('从不读取平台注入的 service role key 与 postgres 连接串，公开配置也拒绝 service role key', async () => {
    const read = new Set<string>();
    const watched = new Proxy(edgeEnvironment, {
      get(target, name, receiver) {
        if (typeof name === 'string') read.add(name);
        return Reflect.get(target, name, receiver) as unknown;
      }
    });
    const { handler } = build(watched, edgeEntry);
    const config = await handler(new Request('https://edge.test/admin-collaboration/config'));
    // 公开配置另带部署级的配额设置（ADMIN-US-248：用量区按它显示没有覆盖时生效的配额）
    expect(await config.json()).toEqual({
      supabaseUrl: 'https://project.supabase.test',
      supabaseKey: anonKey,
      quota: defaultQuota
    });
    expect([...read].sort()).toEqual(
      [
        'ADMIN_ALLOWED_ORIGINS',
        'ADMIN_DATABASE_URL',
        'ADMIN_ERROR_REPORT_URL',
        'ADMIN_FIRST_LOAD_HINT_VERSIONS',
        'ADMIN_JWKS_URL',
        'ADMIN_JWT_ISSUER',
        'ADMIN_JWT_SECRET',
        'ADMIN_PUBLIC_SUPABASE_URL',
        'ADMIN_QUOTA_MAIN_VERSIONS',
        'ADMIN_QUOTA_MEMBER_SHARE',
        'ADMIN_QUOTA_STORAGE_BYTES',
        'ADMIN_RELEASE',
        'SUPABASE_ANON_KEY',
        'SUPABASE_URL'
      ].sort()
    );
    expect(
      configurationError(() => build({ ...edgeEnvironment, SUPABASE_ANON_KEY: jwt('service_role') }, edgeEntry))
    ).toBe('configuration: SUPABASE_ANON_KEY 必须是公开 anon 或 publishable key');
  });
  it('入口访问 Supabase 的地址与浏览器不同（自托管的内部网络）时，公开配置下发 ADMIN_PUBLIC_SUPABASE_URL', async () => {
    const internal = build({ ...edgeEnvironment, SUPABASE_URL: 'http://kong:8000' }, edgeEntry);
    const split = build(
      { ...edgeEnvironment, SUPABASE_URL: 'http://kong:8000', ADMIN_PUBLIC_SUPABASE_URL: 'https://api.example' },
      edgeEntry
    );
    const config = async (runtime: CollaborationRuntime) =>
      (await (await runtime.handler(new Request('https://edge.test/admin-collaboration/config'))).json()) as unknown;
    expect(await config(internal)).toMatchObject({ supabaseUrl: 'http://kong:8000' });
    expect(await config(split)).toMatchObject({ supabaseUrl: 'https://api.example' });
  });
  it('GET /health 探数据库与 Auth：Auth 经公开 key 访问 GoTrue 健康接口，数据库不可达时 503，报告带入口与发布标识（ADMIN-US-217 AC#7）', async () => {
    const requests: Request[] = [];
    const { handler } = build(
      {
        ...edgeEnvironment,
        SUPABASE_URL: 'http://kong:8000',
        ADMIN_RELEASE: 'r-20261118-7',
        // 不可达的数据库：本机 1 号端口没有服务，连接立即被拒
        ADMIN_DATABASE_URL: database('admin_collaboration').replace('db.internal:6543', '127.0.0.1:1')
      },
      edgeEntry,
      {
        fetch: async (input, init) => {
          requests.push(new Request(input, init));
          return new Response('{}', { status: 200 });
        }
      }
    );
    const response = await handler(new Request('https://edge.test/admin-collaboration/health'));
    expect(response.status).toBe(503);
    const report = (await response.json()) as Record<string, unknown>;
    expect(report).toMatchObject({
      status: 'unavailable',
      entry: 'edge',
      release: 'r-20261118-7',
      checks: { database: { status: 'unavailable', reason: 'error' }, auth: { status: 'ok' } }
    });
    expect(JSON.stringify(report)).not.toContain('not-a-real-password');
    expect(requests.map(request => [request.url, request.headers.get('apikey')])).toEqual([
      ['http://kong:8000/auth/v1/health', anonKey]
    ]);
  });
  it('未处理错误交给注入的上报器：连接池里空闲连接的错误同样上报，报告已脱敏（ADMIN-US-217 AC#7）', async () => {
    const reports: ErrorReport[] = [];
    const { pool } = build({ ...edgeEnvironment, ADMIN_RELEASE: 'r-9' }, edgeEntry, {
      reporter: { report: async report => void reports.push(report) }
    });
    pool.emit('error', new Error('terminating connection for invitee@example.com'));
    await vi.waitFor(() => expect(reports).toHaveLength(1));
    expect(reports[0]).toMatchObject({
      entry: 'edge',
      release: 'r-9',
      source: 'pool',
      request: null,
      error: { message: 'terminating connection for [email]' }
    });
  });
  it('配额设置不合法时启动即失败（ADMIN-US-248 AC#8）：不带着错误取值运行', () => {
    for (const [name, value] of [
      ['ADMIN_QUOTA_MAIN_VERSIONS', '-5'],
      ['ADMIN_QUOTA_MEMBER_SHARE', '150']
    ])
      expect(
        configurationError(() => build({ ...edgeEnvironment, [name]: value }, edgeEntry)),
        name
      ).toMatch(/^configuration: /);
  });
  it('缺少任何一项必需的变量时启动即失败', () => {
    for (const name of ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'ADMIN_DATABASE_URL', 'ADMIN_ALLOWED_ORIGINS']) {
      const rest: Record<string, string> = { ...edgeEnvironment };
      delete rest[name];
      expect(
        configurationError(() => build(rest, edgeEntry)),
        name
      ).toMatch(/^configuration: /);
    }
  });
});

const teamPath = '/teams/team/apps/app';
const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const claims = (issuer?: string) => ({
  sub: 'user',
  aud: 'authenticated',
  role: 'authenticated',
  exp: Math.floor(Date.now() / 1000) + 3600,
  ...(issuer === undefined ? {} : { iss: issuer })
});
/** 用共享密钥（HS256）签一个会话令牌；`changes` 覆盖默认声明。 */
function sessionToken(secret: string, changes: Record<string, unknown> = {}): string {
  const input = `${base64url({ alg: 'HS256', typ: 'JWT' })}.${base64url({ ...claims(), ...changes })}`;
  return `${input}.${createHmac('sha256', secret).update(input).digest('base64url')}`;
}
/** 两个入口各自的变量名配上同一把共享密钥；数据库不可达：本机 1 号端口没有服务，连接立即被拒。 */
const secret = 'local-secret';
const secretEnvironment: Record<string, string> = {
  SUPABASE_URL: 'https://project.supabase.test',
  SUPABASE_ANON_KEY: anonKey,
  ADMIN_DATABASE_URL: database('admin_collaboration').replace('db.internal:6543', '127.0.0.1:1'),
  ADMIN_ALLOWED_ORIGINS: 'https://app.example'
};
const secretVariable: Record<EntrySettings['name'], string> = {
  node: 'SUPABASE_JWT_SECRET',
  edge: 'ADMIN_JWT_SECRET'
};
/** 以共享密钥验签的入口，连同它的错误报告。 */
function secretRuntime(entry: EntrySettings) {
  const reports: ErrorReport[] = [];
  const runtime = build({ ...secretEnvironment, [secretVariable[entry.name]]: secret }, entry, {
    reporter: { report: async report => void reports.push(report) }
  });
  return { ...runtime, reports };
}
const request = (path: string, token: string | null, init: RequestInit = {}) =>
  new Request(`https://entry.test${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
      ...(init.headers as Record<string, string> | undefined)
    }
  });
const answerOf = async (response: Response) => [response.status, (await response.json()) as Record<string, unknown>];
/** 会话里登记数据模式：平台在验签之后、碰数据库之前拒绝，说明请求真的到了平台、令牌也通过了校验。 */
const schemaRefusal = [403, { error: 'forbidden', details: { problem: 'schema_deploy_only' } }];

describe('平台的命令入口与 Admin 的命令入口共用一份装配（ADMIN-US-290 E2，X1、§3.1）', () => {
  it.each([
    ['Node 入口', nodeEntry, ''],
    ['Node 入口，开发代理带来 /collaboration-api', nodeEntry, '/collaboration-api'],
    ['Edge Function 的函数名', edgeEntry, '/admin-collaboration'],
    ['Edge Function 的函数名加 /collaboration-api', edgeEntry, '/admin-collaboration/collaboration-api']
  ])('%s：/teams 之下交给平台，其余照旧归 Admin，每个响应都带 Server-Timing', async (_name, entry, prefix) => {
    const { handler, reports } = secretRuntime(entry);
    const token = sessionToken(secret);
    const team = await handler(request(`${prefix}${teamPath}/workbench/schema`, token, { method: 'POST', body: '{}' }));
    expect(team.headers.get('server-timing')).toMatch(/^app;dur=/);
    expect(await answerOf(team)).toMatchObject(schemaRefusal);
    const config = await handler(request(`${prefix}/config`, null));
    expect(config.headers.get('server-timing')).toMatch(/^app;dur=/);
    expect(await answerOf(config)).toMatchObject([200, { supabaseKey: anonKey }]);
    const command = await handler(
      request(`${prefix}/workspaces/team/app/commands`, token, { method: 'POST', body: '{"type":"nothing"}' })
    );
    expect(await answerOf(command)).toMatchObject([409, { error: 'invalid' }]);
    expect(reports).toEqual([]);
  });

  it.each([
    ['Node', nodeEntry],
    ['Edge', edgeEntry]
  ])('/teams 上令牌不合格是 401，不是 500，也不上报：%s 入口', async (_name, entry) => {
    const { handler, reports } = secretRuntime(entry);
    const valid = sessionToken(secret);
    const send = async (token: string | null) =>
      answerOf(
        await handler(request(`${entry.basePath}${teamPath}/workbench/schema`, token, { method: 'POST', body: '{}' }))
      );
    expect(await send(valid)).toMatchObject(schemaRefusal);
    for (const [name, token] of [
      ['缺令牌', null],
      ['不是令牌', 'not-a-token'],
      ['别的密钥签的', sessionToken('another-secret')],
      ['已过期', sessionToken(secret, { exp: Math.floor(Date.now() / 1000) - 60 })],
      ['服务端角色', sessionToken(secret, { role: 'service_role' })],
      ['签发者不符', sessionToken(secret, { iss: 'https://evil.example' })]
    ] as const)
      expect(await send(token), name).toMatchObject([401, { error: 'unauthenticated', details: {} }]);
    expect(reports).toEqual([]);
  });

  it('宿主给出自己的令牌校验：两侧都用它，不读也不要求签名密钥；无效、无权与暂不可用分别是 401、403、503，都不上报', async () => {
    const reports: ErrorReport[] = [];
    const seen: string[] = [];
    const { handler, rules } = build(secretEnvironment, nodeEntry, {
      reporter: { report: async report => void reports.push(report) },
      verifier: {
        verify: async token => {
          seen.push(token);
          if (token === 'good') return { sub: 'user', email: 'user@example.test' };
          throw new TokenRejection(token as 'invalid' | 'forbidden' | 'unavailable');
        }
      }
    });
    expect(rules).toBeNull();
    const paths = [`${teamPath}/workbench/schema`, '/workspaces/team/app/commands'];
    const send = async (path: string, token: string) =>
      handler(request(path, token, { method: 'POST', body: '{"type":"nothing"}' }));
    expect(await answerOf(await send(paths[0], 'good'))).toMatchObject(schemaRefusal);
    expect(await answerOf(await send(paths[1], 'good'))).toMatchObject([409, { error: 'invalid' }]);
    for (const path of paths) {
      expect(await answerOf(await send(path, 'invalid')), path).toMatchObject([401, { error: 'unauthenticated' }]);
      expect(await answerOf(await send(path, 'forbidden')), path).toMatchObject([403, { error: 'forbidden' }]);
      const unavailable = await send(path, 'unavailable');
      expect(unavailable.headers.get('retry-after'), path).toBe('1');
      expect(await answerOf(unavailable), path).toMatchObject([503, { error: 'unavailable' }]);
    }
    expect(seen).toHaveLength(8);
    expect(reports).toEqual([]);
  });

  it('宿主的校验抛出别的错误：两侧都是 500 并上报，不当成令牌无效', async () => {
    const reports: ErrorReport[] = [];
    const { handler } = build(secretEnvironment, nodeEntry, {
      reporter: { report: async report => void reports.push(report) },
      verifier: { verify: async () => Promise.reject(new TypeError('bug in the host verifier')) }
    });
    for (const path of [`${teamPath}/workbench/schema`, '/workspaces/team/app/commands'])
      expect((await handler(request(path, 'any', { method: 'POST', body: '{}' }))).status, path).toBe(500);
    expect(reports).toHaveLength(2);
  });

  it.each([
    ['Node 入口', nodeEntry, {}],
    ['Edge 入口', edgeEntry, {}],
    ['还写着停用的 catalog: false', nodeEntry, { catalog: false }]
  ] as const)(
    '商城的目录不归协作服务（ADMIN-US-293 AC#1）：原来的两个地址和不认识的地址答得一模一样，没带令牌 401、带了令牌 409，也不去读目录：%s',
    async (_name, entry, options) => {
      const fetch = vi.fn<typeof globalThis.fetch>();
      const reports: ErrorReport[] = [];
      const { handler } = build({ ...secretEnvironment, [secretVariable[entry.name]]: secret }, entry, {
        ...options,
        fetch,
        reporter: { report: async report => void reports.push(report) }
      });
      const answers = (path: string) =>
        Promise.all(
          [null, sessionToken(secret)].map(async token => {
            const response = await handler(request(`${entry.basePath}${path}`, token));
            const headers = new Headers(response.headers);
            // 耗时每次不同
            headers.delete('server-timing');
            return { headers: Object.fromEntries(headers), answer: await answerOf(response) };
          })
        );
      const unknown = await answers('/no-such-path');
      expect(unknown.map(({ answer }) => answer)).toEqual([
        [401, { error: 'unauthenticated', message: '请登录', details: {} }],
        [409, { error: 'not_found', message: '接口不存在', details: {} }]
      ]);
      const snapshot = '/catalog/snapshot?backend=8b0f4cbe-5d1c-4c35-9a1e-6a9b6e1a0001&version=42&limit=1000';
      for (const path of ['/catalog/manifest', snapshot, '/collaboration-api/catalog/manifest'])
        expect(await answers(path), path).toEqual(unknown);
      expect(fetch).not.toHaveBeenCalled();
      expect(reports).toEqual([]);
    }
  );

  it('平台一侧按同一份规则验签：用注入的 fetch 取 JWKS；取不到时是可重试的 503，不当成令牌无效', async () => {
    const issuer = edgeEnvironment.ADMIN_JWT_ISSUER;
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const input = `${base64url({ alg: 'ES256', kid: 'k1', typ: 'JWT' })}.${base64url(claims(issuer))}`;
    const signature = sign('sha256', Buffer.from(input), { key: privateKey, dsaEncoding: 'ieee-p1363' });
    const token = `${input}.${signature.toString('base64url')}`;
    const keys = { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'ES256', use: 'sig' }] };
    const asked: string[] = [];
    const through = async (answer: () => Response) => {
      const { handler } = build(edgeEnvironment, edgeEntry, {
        fetch: async input => {
          asked.push(new Request(input).url);
          return answer();
        }
      });
      const path = `/admin-collaboration${teamPath}/workbench/schema`;
      return handler(request(path, token, { method: 'POST', body: '{}' }));
    };
    expect(await answerOf(await through(() => Response.json(keys)))).toMatchObject(schemaRefusal);
    const down = await through(() => new Response('bad gateway', { status: 502 }));
    expect(down.headers.get('retry-after')).toBe('1');
    expect(await answerOf(down)).toMatchObject([503, { error: 'unavailable' }]);
    expect(new Set(asked)).toEqual(new Set([edgeEnvironment.ADMIN_JWKS_URL]));
  });

  it('平台一侧用同一份来源白名单与请求体上限', async () => {
    const { handler } = secretRuntime(nodeEntry);
    const token = sessionToken(secret);
    const preflight = (origin: string) =>
      handler(request(`${teamPath}/commits`, null, { method: 'OPTIONS', headers: { origin } }));
    const allowed = await preflight('https://app.example');
    expect([allowed.status, allowed.headers.get('access-control-allow-origin')]).toEqual([204, 'https://app.example']);
    expect(allowed.headers.get('access-control-expose-headers')).toBe('Retry-After, Server-Timing');
    const foreign = await preflight('https://evil.example');
    expect([foreign.status, foreign.headers.get('access-control-allow-origin')]).toEqual([403, null]);
    const large = await handler(
      request(`${teamPath}/commits`, token, {
        method: 'POST',
        headers: { 'content-length': String(bodyLimit + 1) },
        body: '{}'
      })
    );
    expect(await answerOf(large)).toMatchObject([
      413,
      { error: 'limit', details: { problem: 'body_limit', limit: bodyLimit } }
    ]);
  });

  it('平台一侧用 Admin 的事务：数据库连不上时是可重试的 503，带 Admin 的原因，不上报', async () => {
    const { handler, reports } = secretRuntime(nodeEntry);
    const response = await handler(request(`${teamPath}/pulls`, sessionToken(secret)));
    expect(response.headers.get('retry-after')).toBe('1');
    expect(await answerOf(response)).toMatchObject([
      503,
      { error: 'unavailable', details: { reason: 'connection', sqlstate: 'ECONNREFUSED' } }
    ]);
    expect(reports).toEqual([]);
  });

  it('平台一侧的未处理错误按请求上报，借出的连接中途断开按连接池上报，都已脱敏；回应不带细节', async () => {
    const { handler, reports, pool } = secretRuntime(nodeEntry);
    const connect = vi.spyOn(pool, 'connect');
    connect.mockImplementationOnce(() => Promise.reject(new Error('boom for invitee@example.com')));
    const read = () => handler(request(`${teamPath}/pulls`, sessionToken(secret)));
    expect(await answerOf(await read())).toMatchObject([500, { error: 'internal', details: {} }]);
    expect(reports).toMatchObject([
      {
        entry: 'node',
        source: 'request',
        request: { method: 'GET', path: `${teamPath}/pulls` },
        error: { message: 'boom for [email]' }
      }
    ]);
    reports.length = 0;
    const client = Object.assign(new EventEmitter(), {
      query: vi.fn(() => Promise.reject(new Error('Client has encountered a connection error and is not queryable'))),
      release: vi.fn()
    });
    // 断开只报一次：第一条语句执行到一半时，此后这条连接上的语句都直接失败
    client.query.mockImplementationOnce(() => {
      client.emit('error', new Error('connection lost for invitee@example.com'));
      return Promise.reject(new Error('Connection terminated unexpectedly'));
    });
    connect.mockImplementationOnce(() => Promise.resolve(client));
    expect(await answerOf(await read())).toMatchObject([503, { details: { reason: 'connection' } }]);
    expect(reports).toMatchObject([
      { entry: 'node', source: 'pool', request: null, error: { message: 'connection lost for [email]' } }
    ]);
    expect(client.release).toHaveBeenCalledExactlyOnceWith(expect.any(Error));
  });

  it('错误报告里的路径带着入口的前缀：组合入口转交之前去掉的那一段补得回来；两侧的命令都带着操作 ID', async () => {
    const { handler, reports, pool } = secretRuntime(edgeEntry);
    vi.spyOn(pool, 'connect').mockImplementation(() => Promise.reject(new Error('boom')));
    const post = (path: string, command: Record<string, unknown>) =>
      handler(
        request(`/${edgeFunctionName}${path}`, sessionToken(secret), { method: 'POST', body: JSON.stringify(command) })
      );
    const operationId = '0190a0b0-0000-7000-8000-000000000001';
    const task = { type: 'task', id: 'task', name: 'task', expectedHead: 'head', operationId };
    expect(await answerOf(await post('/workspaces/team/app/commands', task))).toMatchObject([
      500,
      { error: 'internal' }
    ]);
    const read = request(`/${edgeFunctionName}${teamPath}/pulls`, sessionToken(secret));
    expect(await answerOf(await handler(read))).toMatchObject([500, { error: 'internal' }]);
    // 重新生成合并预览：评审时有过一次原因不明的 500，当时没有留下错误，也对不上是哪一条命令
    const candidate = await post(`${teamPath}/pulls/pr/candidates`, {
      operationId,
      expectedRevision: 1,
      resolutions: []
    });
    expect(await answerOf(candidate)).toEqual([
      500,
      { error: 'internal', message: '服务暂时不可用，请稍后按原请求重试', details: {} }
    ]);
    expect(reports.map(report => report.request)).toEqual([
      { method: 'POST', path: '/admin-collaboration/workspaces/team/app/commands', operationId },
      { method: 'GET', path: `/admin-collaboration${teamPath}/pulls` },
      { method: 'POST', path: `/admin-collaboration${teamPath}/pulls/pr/candidates`, operationId }
    ]);
  });

  it('常设扩展拿到部署级的配额设置；部署注入的特殊业务检查交给平台一侧的常设扩展，没有时不给', () => {
    const extension = vi.mocked(adminTeamExtension);
    extension.mockClear();
    build({ ...edgeEnvironment, ADMIN_QUOTA_MEMBER_SHARE: '50' }, edgeEntry);
    const quota = { ...defaultQuota, share: 50 };
    expect(extension.mock.calls).toStrictEqual([[{ quota }]]);
    extension.mockClear();
    const checks: RecordCheck = () => [];
    build(edgeEnvironment, edgeEntry, { engine: { checks } });
    expect(extension.mock.calls).toStrictEqual([[{ quota: defaultQuota, checks }]]);
  });

  it('平台一侧打开的选项：数据模式只由部署登记，审核中推送当场重算，失去审核权的审核者的退回修改随之失效（D-55）', () => {
    build(edgeEnvironment, edgeEntry);
    expect(vi.mocked(teamCommitHandler).mock.lastCall?.[0]).toMatchObject({
      deployOnlySchema: true,
      regenerateOnPush: true,
      onlyActiveReviewersBlock: true
    });
  });

  it('身份校验配置不全或矛盾时两个入口都启动即失败，按 Admin 的配置错误报出', () => {
    const jwks = (entry: EntrySettings, changes: Record<string, string>) =>
      configurationError(() =>
        build(
          {
            ...secretEnvironment,
            [entry.variables.jwksUrl]: edgeEnvironment.ADMIN_JWKS_URL,
            [entry.variables.jwtIssuer]: edgeEnvironment.ADMIN_JWT_ISSUER,
            ...changes
          },
          entry
        )
      );
    for (const entry of [nodeEntry, edgeEntry]) {
      const { jwksUrl, jwtIssuer, jwtSecret } = entry.variables;
      expect(jwks(entry, {})).toBe('none');
      expect(jwks(entry, { [jwksUrl]: '' })).toBe('configuration: 身份校验必须且只能配置一种签名密钥');
      expect(jwks(entry, { [jwtSecret]: secret })).toBe('configuration: 身份校验必须且只能配置一种签名密钥');
      expect(jwks(entry, { [jwksUrl]: 'not a url' })).toBe('configuration: 签名密钥地址格式错误');
      expect(jwks(entry, { [jwtIssuer]: '' })).toBe('configuration: 使用 JWKS 校验令牌时必须配置签发者');
    }
  });
});
