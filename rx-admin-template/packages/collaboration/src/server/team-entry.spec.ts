import type { TeamSqlPool } from '@aiao/rx-plugin-team/server';
import { SupabaseJwtError } from '@aiao/supabase-jwt';
import { describe, expect, it, vi } from 'vitest';
import { CollaborationError, type Identity } from '../model.js';
import { bodyLimit } from './handler.js';
import type { Identities } from './identity.js';
import { transactionLimits } from './repository.js';
import { teamCommandEntry, teamVerifier } from './team-entry.js';

/**
 * 平台命令入口在 Admin 运行时里的装配（ADMIN-US-290 阶段 E2，D-49）：身份校验、来源、请求体上限、事务时限与 schema 只经部署登记都按 Admin
 * 现行的设置。数据库换成记录语句的替身，真实的 PostgreSQL 与 `admin_collaboration` 角色见 `team-entry.integration.spec.ts`。
 */
const user: Identity = { id: 'user-1', email: 'user@example.test', verified: true };
const origin = 'https://product.example';

/** 记下每条语句的连接池替身：查询一律返回空结果。 */
function recordingPool() {
  const statements: string[] = [];
  const pool: TeamSqlPool = {
    connect: async () => ({
      query: async (text: string) => {
        statements.push(text);
        return { rows: [], rowCount: 0 };
      },
      release: () => undefined
    })
  };
  return { pool, statements };
}

const identitiesOf = (verify: Identities['verify']): Identities => ({ verify: vi.fn(verify) });
const accepting = identitiesOf(async token => {
  if (token !== 'valid') throw new CollaborationError('unauthenticated', '会话已失效，请重新登录');
  return user;
});

const setup = (options: { identities?: Identities; onError?: (error: unknown) => void } = {}) => {
  const database = recordingPool();
  const handler = teamCommandEntry({
    pool: database.pool,
    identities: options.identities ?? accepting,
    origins: [origin],
    basePath: '/admin-collaboration',
    onError: options.onError ?? (() => undefined),
    extension: {},
    app: () => undefined
  });
  return { handler, ...database };
};
const get = (path: string, headers: Record<string, string> = {}) =>
  new Request(`http://edge.test/admin-collaboration/${path}`, {
    headers: { authorization: 'Bearer valid', ...headers }
  });

describe('平台命令入口的身份校验：Admin 的身份校验换成平台要的 { sub }', () => {
  it('通过时交出身份的 id', async () => {
    expect(await teamVerifier(accepting).verify('valid')).toEqual({ sub: 'user-1' });
  });
  it('验签不通过与暂不可用换成平台的验签错误，平台据此回 401 与 503（不是 500）', async () => {
    const invalid = teamVerifier(
      identitiesOf(async () => Promise.reject(new CollaborationError('unauthenticated', 'x')))
    );
    await expect(invalid.verify('t')).rejects.toMatchObject({ name: 'SupabaseJwtError', code: 'invalid' });
    const unavailable = teamVerifier(
      identitiesOf(async () => Promise.reject(new CollaborationError('unavailable', 'x')))
    );
    await expect(unavailable.verify('t')).rejects.toBeInstanceOf(SupabaseJwtError);
    await expect(unavailable.verify('t')).rejects.toMatchObject({ code: 'unavailable' });
  });
  it('别的错误原样抛出：不在这里被吞成「未登录」', async () => {
    const failure = new Error('boom');
    await expect(teamVerifier(identitiesOf(async () => Promise.reject(failure))).verify('t')).rejects.toBe(failure);
    const configuration = new CollaborationError('configuration', 'x');
    await expect(teamVerifier(identitiesOf(async () => Promise.reject(configuration))).verify('t')).rejects.toBe(
      configuration
    );
  });
  it('经平台入口：令牌无效 401、验签暂不可用 503 并带 Retry-After、其余错误 500 并交给记录钩子，都不碰数据库', async () => {
    const onError = vi.fn();
    const failure = new Error('boom');
    const mode = { current: 'unauthenticated' };
    const identities = identitiesOf(async () => {
      if (mode.current === 'boom') throw failure;
      throw new CollaborationError(mode.current === 'unavailable' ? 'unavailable' : 'unauthenticated', 'x');
    });
    const { handler, statements } = setup({ identities, onError });
    expect((await handler(get('teams/t/apps/a/workbench'))).status).toBe(401);
    mode.current = 'unavailable';
    const unavailable = await handler(get('teams/t/apps/a/workbench'));
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get('retry-after')).toBe('1');
    mode.current = 'boom';
    const internal = await handler(get('teams/t/apps/a/workbench'));
    expect(internal.status).toBe(500);
    expect(await internal.json()).toMatchObject({ error: 'internal' });
    expect(onError).toHaveBeenCalledWith(failure, {
      method: 'GET',
      path: '/admin-collaboration/teams/t/apps/a/workbench'
    });
    expect(statements).toEqual([]);
  });
});

describe('平台命令入口的装配', () => {
  it('没有令牌 401', async () => {
    const { handler } = setup();
    const response = await handler(new Request('http://edge.test/admin-collaboration/teams/t/apps/a/workbench'));
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: 'unauthenticated' });
  });
  it('来源：白名单外 403，预检回 204 与 Admin 的允许方法和头，响应带跨源头', async () => {
    const { handler } = setup();
    const foreign = await handler(get('teams/t/apps/a/workbench', { origin: 'https://evil.example' }));
    expect(foreign.status).toBe(403);
    expect(foreign.headers.get('access-control-allow-origin')).toBeNull();
    const preflight = await handler(
      new Request('http://edge.test/admin-collaboration/teams/t/apps/a/commits', {
        method: 'OPTIONS',
        headers: { origin }
      })
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe(origin);
    expect(preflight.headers.get('access-control-allow-headers')).toBe('Authorization, Content-Type');
    expect(preflight.headers.get('access-control-allow-methods')).toBe('GET, POST, OPTIONS');
  });
  it('每个事务按 Admin 的时限设 SET LOCAL（连接池可能是 transaction 模式，不靠会话级设置）', async () => {
    const { handler, statements } = setup();
    await handler(get('teams/t/apps/a/workbench'));
    expect(statements.slice(0, 3)).toEqual([
      'BEGIN',
      `SET LOCAL statement_timeout = ${transactionLimits.statementTimeoutMs}`,
      `SET LOCAL lock_timeout = ${transactionLimits.lockTimeoutMs}`
    ]);
  });
  it('请求体上限与 Admin 的一样（4 MiB）：声明的长度超限时不读请求体、不碰数据库', async () => {
    const { handler, statements } = setup();
    const response = await handler(
      new Request('http://edge.test/admin-collaboration/teams/t/apps/a/commits', {
        method: 'POST',
        headers: {
          authorization: 'Bearer valid',
          'content-type': 'application/json',
          'content-length': String(bodyLimit + 1)
        },
        body: '{}'
      })
    );
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error: 'limit', details: { limit: bodyLimit } });
    expect(statements).toEqual([]);
  });
  it('schema 只经部署登记：成员会话（含管理员）登记 schema 一律 403，不读请求体、不碰数据库', async () => {
    const { handler, statements } = setup();
    const response = await handler(
      new Request('http://edge.test/admin-collaboration/teams/t/apps/a/workbench/schema', {
        method: 'POST',
        headers: { authorization: 'Bearer valid', 'content-type': 'application/json' },
        body: '{}'
      })
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ details: { problem: 'schema_deploy_only' } });
    expect(statements).toEqual([]);
  });
});
