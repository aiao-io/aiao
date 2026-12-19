import { createSupabaseJwtVerifier } from '@aiao/supabase-jwt';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { teamCommitHandler } from '../server/commit-handler.js';
import {
  teamCommitNodeListener,
  teamCommitNodeServerOptions,
  type TeamCommitNodeRequest
} from '../server/node-listener.js';
import { alice, chainOf, rootCommit, uploadBody } from './commit-fixtures.js';
import { hs256Token } from './hs256.js';
import { MemoryCommitDatabase } from './memory-commit-database.js';

const secret = 'listener-secret-with-at-least-32-characters!';

/** 桩请求：按块交出请求体，记下迭代是否被提前结束。 */
function nodeRequest(
  init: { method?: string; url?: string; headers: TeamCommitNodeRequest['headers'] },
  chunks: readonly (Uint8Array | string)[]
) {
  const state = { returned: false, served: 0 };
  const request: TeamCommitNodeRequest = {
    ...init,
    [Symbol.asyncIterator]: () => ({
      next: async () => {
        const value = chunks[state.served];
        state.served++;
        return state.served > chunks.length ? { done: true as const, value: undefined } : { done: false, value };
      },
      return: async () => {
        state.returned = true;
        return { done: true as const, value: undefined };
      }
    })
  };
  return { request, state };
}

/** 桩响应：记下状态、头与响应体。 */
function nodeResponse() {
  const written = { status: 0, headers: {} as Record<string, string>, body: '' };
  return {
    written,
    response: {
      writeHead: (status: number, headers: Record<string, string>) => {
        written.status = status;
        written.headers = headers;
      },
      end: (body?: Uint8Array) => {
        written.body = new TextDecoder().decode(body);
      }
    }
  };
}

const handler = (bodyLimit?: number) =>
  teamCommitHandler({
    database: new MemoryCommitDatabase().allow('acme', alice),
    verifier: createSupabaseJwtVerifier({ rules: { keys: { kind: 'secret', secret }, issuer: undefined } }),
    origins: [],
    bodyLimit
  });

describe('teamCommitNodeListener：node:http 与处理函数之间的转换', () => {
  it('请求体分块交给处理函数，响应的状态、头与体原样写回', async () => {
    const body = JSON.stringify(uploadBody('main', null, [rootCommit(), ...chainOf('root', alice, 1, 'c')]));
    const { request } = nodeRequest(
      {
        method: 'POST',
        url: '/teams/acme/apps/notes/commits',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${await hs256Token(secret, alice)}`,
          'x-forwarded-for': ['10.0.0.1', '10.0.0.2']
        }
      },
      [new TextEncoder().encode(body.slice(0, 40)), body.slice(40)]
    );
    const { response, written } = nodeResponse();
    await teamCommitNodeListener(handler())(request, response);
    expect(written.status).toBe(200);
    expect(written.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(JSON.parse(written.body)).toEqual({ ref: 'main', head: 'c1', revision: 1, created: 2 });
  });

  it('请求体超过上限：处理函数停止读取，迭代随之结束', async () => {
    const { request, state } = nodeRequest(
      {
        method: 'POST',
        url: '/teams/acme/apps/notes/commits',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${await hs256Token(secret, alice)}` }
      },
      ['x'.repeat(40), 'x'.repeat(40), 'x'.repeat(40)]
    );
    const { response, written } = nodeResponse();
    await teamCommitNodeListener(handler(50))(request, response);
    expect(written.status).toBe(413);
    expect(state.returned).toBe(true);
    expect(state.served).toBe(2);
  });

  it('GET 不带请求体；请求目标构不成 URL 时 400', async () => {
    const get = nodeResponse();
    await teamCommitNodeListener(handler())(nodeRequest({ url: '/teams', headers: {} }, []).request, get.response);
    expect(get.written.status).toBe(404);
    const broken = nodeResponse();
    await teamCommitNodeListener(handler())(
      nodeRequest({ method: 'POST', url: '//', headers: {} }, []).request,
      broken.response
    );
    expect(broken.written.status).toBe(400);
    expect(JSON.parse(broken.written.body)).toMatchObject({ error: 'invalid', details: { problem: 'invalid_path' } });
  });
});

describe('teamCommitNodeServerOptions：命令入口的 node:http 服务器参数', () => {
  it('空闲长连接留 65 秒（长于代理常见的 60 秒空闲期与客户端的复用窗口），收齐请求头的期限不短于它', () => {
    expect(teamCommitNodeServerOptions).toEqual({ keepAliveTimeout: 65_000, headersTimeout: 66_000 });
    expect(Object.isFrozen(teamCommitNodeServerOptions)).toBe(true);
  });

  it('交给 createServer：服务器照此设定，响应以 Keep-Alive 头告诉客户端空闲期 65 秒', async () => {
    const server = createServer(teamCommitNodeServerOptions, teamCommitNodeListener(handler()));
    expect([server.keepAliveTimeout, server.headersTimeout]).toEqual([65_000, 66_000]);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${port}/teams/acme/apps/notes/commits`, { method: 'OPTIONS' });
      expect(response.status).toBe(204);
      expect(response.headers.get('keep-alive')).toBe('timeout=65');
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  });
});
