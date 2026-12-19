import { EventEmitter, once } from 'node:events';
import { createServer as createHttpServer, request as httpRequest, type Server } from 'node:http';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkPorts,
  createDashboardServer,
  escapeHtml,
  latestCode,
  listenLoopback,
  mailboxOf,
  probeHttp,
  probeTcp,
  renderTemplate,
  untilStopped,
  type DashboardHandlers
} from './index.js';

const cleanups: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.restoreAllMocks();
});

/** 在随机端口上占住一个监听。 */
async function occupy(): Promise<number> {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanups.push(() => new Promise(resolve => server.close(resolve)));
  return (server.address() as { port: number }).port;
}
async function freePort(): Promise<number> {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  await new Promise(resolve => server.close(resolve));
  return port;
}

describe('固定端口（AC#4）', () => {
  it('端口都空闲时通过', async () => {
    expect(await checkPorts([{ name: '示例服务', port: await freePort() }])).toEqual([]);
  });
  it('被占用的端口逐个报出服务名与地址，一次报全，不换端口', async () => {
    const first = await occupy();
    const second = await occupy();
    const failures = await checkPorts([
      { name: '服务甲', port: first, host: '127.0.0.1' },
      { name: '服务乙', port: second }
    ]);
    expect(failures).toHaveLength(2);
    expect(failures[0]).toMatch(new RegExp(`服务甲.*127\\.0\\.0\\.1:${first}`));
    expect(failures[1]).toMatch(new RegExp(`服务乙.*127\\.0\\.0\\.1:${second}`));
    for (const message of failures) expect(message).toMatch(/不会切换端口/);
  });
});

describe('常驻脚本的生命周期', () => {
  it('启动者没变时一直运行；启动者消失（进程被系统收养）后停止，且只停一次', async () => {
    let parent = 4321;
    let stops = 0;
    const events = new EventEmitter();
    untilStopped(() => (stops += 1), { events, parent: 4321, currentParent: () => parent, pollMs: 5 });
    await delay(30);
    expect(stops).toBe(0);
    parent = 1;
    await delay(30);
    expect(stops).toBe(1);
    await delay(30);
    expect(stops).toBe(1);
    expect(events.listenerCount('SIGTERM')).toBe(0);
  });
  it('收到 SIGINT 或 SIGTERM 即停止，之后不再响应信号；返回的函数可以主动停止', () => {
    let stops = 0;
    const events = new EventEmitter();
    const stop = untilStopped(() => (stops += 1), { events, parent: 1, currentParent: () => 1, pollMs: 1000 });
    events.emit('SIGTERM');
    events.emit('SIGINT');
    stop();
    expect(stops).toBe(1);
    expect(events.listenerCount('SIGINT')).toBe(0);
    expect(events.listenerCount('SIGTERM')).toBe(0);
  });
});

describe('本地收件服务里的验证码', () => {
  const mailUrl = 'http://127.0.0.1:54324';
  const subject = '登录验证码';
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  function inbox(routes: Record<string, () => Response>) {
    const requested: string[] = [];
    const fetch = (async (url: string) => {
      requested.push(url);
      const route = routes[url.slice(mailUrl.length)];
      return route ? route() : reply({ error: 'not found' }, 404);
    }) as unknown as typeof globalThis.fetch;
    return { fetch, requested };
  }
  it('收件箱名就是邮箱 @ 前的部分（小写）', () => {
    expect(mailboxOf('Reviewer@example.local')).toBe('reviewer');
  });
  it('取最新一封验证码邮件里的 6 位验证码与送达时间，只认给定标题', async () => {
    const { fetch, requested } = inbox({
      '/api/v1/mailbox/reviewer': () =>
        reply([
          { id: 'older', subject, date: '2026-11-18T08:00:00Z' },
          { id: 'newest', subject, date: '2026-11-18T08:05:00Z' },
          { id: 'other', subject: '别的邮件', date: '2026-11-18T08:09:00Z' }
        ]),
      '/api/v1/mailbox/reviewer/newest': () => reply({ body: { html: '<p style="letter-spacing: 4px">482913</p>' } })
    });
    expect(await latestCode('reviewer@example.local', { mailUrl, subject, fetch })).toEqual({
      code: '482913',
      receivedAt: '2026-11-18T08:05:00Z'
    });
    expect(requested).toEqual([`${mailUrl}/api/v1/mailbox/reviewer`, `${mailUrl}/api/v1/mailbox/reviewer/newest`]);
  });
  it('还没有验证码邮件时返回 null；收件服务出错时报错，不当成没有邮件', async () => {
    const { fetch } = inbox({
      '/api/v1/mailbox/viewer': () => reply([]),
      '/api/v1/mailbox/owner': () => reply({ error: 'boom' }, 500)
    });
    expect(await latestCode('viewer@example.local', { mailUrl, subject, fetch })).toBeNull();
    await expect(latestCode('owner@example.local', { mailUrl, subject, fetch })).rejects.toThrow(/收件服务.*500/);
  });
});

describe('导航模板', () => {
  it('取值一律按 HTML 转义，{ html } 原样放入；引用未知占位符时报错', () => {
    expect(renderTemplate('<p>{{ name }}</p>{{rows}}', { name: '<b>&"\'', rows: { html: '<tr></tr>' } })).toBe(
      '<p>&lt;b&gt;&amp;&quot;&#39;</p><tr></tr>'
    );
    expect(escapeHtml(42)).toBe('42');
    expect(() => renderTemplate('{{ missing }}', {})).toThrow(/missing/);
  });
});

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}
/** 带任意 Host / Origin 头的请求（fetch 不允许改 Host）。 */
function request(
  port: number,
  path: string,
  options: { method?: string; host?: string; origin?: string } = {}
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { host: options.host ?? `127.0.0.1:${port}` };
    if (options.origin) headers['origin'] = options.origin;
    const outgoing = httpRequest(
      { host: '127.0.0.1', port, path, method: options.method ?? 'GET', headers },
      incoming => {
        let body = '';
        incoming.on('data', chunk => (body += chunk));
        incoming.on('end', () => resolve({ status: incoming.statusCode ?? 0, headers: incoming.headers, body }));
      }
    );
    outgoing.on('error', reject);
    outgoing.end();
  });
}
async function listen(server: Server): Promise<number> {
  const port = await listenLoopback(server, 0);
  cleanups.push(
    () =>
      new Promise(resolve => {
        server.closeAllConnections();
        server.close(resolve);
      })
  );
  return port;
}

describe('开发导航服务（AC#3）', () => {
  const status = async () => ({ app: { state: 'up' } });
  const codes = async () => ({ 'owner@example.local': { code: '123456', receivedAt: 'now' } });
  const handlers: DashboardHandlers = {
    render: async () => '<p>导航</p>',
    status,
    codes,
    reset: async () => undefined
  };

  it('只在 127.0.0.1 上监听', async () => {
    const server = createDashboardServer(handlers);
    await listen(server);
    expect((server.address() as { address: string }).address).toBe('127.0.0.1');
  });
  it('返回页面、服务状态与验证码，不缓存、不带来源、限制脚本与嵌入', async () => {
    const port = await listen(createDashboardServer(handlers));
    const home = await request(port, '/');
    expect(home.status).toBe(200);
    expect(home.body).toBe('<p>导航</p>');
    expect(home.headers['content-type']).toMatch(/^text\/html; charset=utf-8/);
    expect(home.headers['cache-control']).toBe('no-store');
    expect(home.headers['referrer-policy']).toBe('no-referrer');
    expect(home.headers['x-content-type-options']).toBe('nosniff');
    expect(home.headers['content-security-policy']).toMatch(/default-src 'none'.*frame-ancestors 'none'/);
    expect(JSON.parse((await request(port, '/status.json')).body)).toEqual(await status());
    expect(JSON.parse((await request(port, '/codes.json')).body)).toEqual(await codes());
  });
  it('拒绝非本地 Host 头（防 DNS 重绑定）；只接受 GET 与 HEAD，未知路径 404', async () => {
    const port = await listen(createDashboardServer(handlers));
    for (const host of ['evil.example', `evil.example:${port}`, `127.0.0.1.nip.io:${port}`, `127.0.0.1:${port + 1}`])
      expect((await request(port, '/', { host })).status).toBe(403);
    for (const host of [`localhost:${port}`, `[::1]:${port}`])
      expect((await request(port, '/', { host })).status).toBe(200);
    expect((await request(port, '/', { method: 'HEAD' })).status).toBe(200);
    const post = await request(port, '/', { method: 'POST' });
    expect(post.status).toBe(405);
    expect(post.headers['allow']).toBe('GET, HEAD');
    expect((await request(port, '/README.md')).status).toBe(404);
  });
  it('每次请求重新渲染，渲染出错时返回 500 并写明原因；收件服务不可用时验证码接口返回 502', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let calls = 0;
    const render = async () => {
      calls += 1;
      if (calls === 2) throw new Error('缺少 .env.local');
      return `<p>第 ${calls} 次</p>`;
    };
    const failing = async () => {
      throw new Error('收件服务返回 500');
    };
    const port = await listen(createDashboardServer({ ...handlers, render, codes: failing }));
    expect((await request(port, '/')).body).toBe('<p>第 1 次</p>');
    const failed = await request(port, '/');
    expect(failed.status).toBe(500);
    expect(failed.body).toMatch(/缺少 \.env\.local/);
    expect((await request(port, '/')).body).toBe('<p>第 3 次</p>');
    const codesReply = await request(port, '/codes.json');
    expect(codesReply.status).toBe(502);
    expect(JSON.parse(codesReply.body)).toEqual({ error: '收件服务返回 500' });
  });
  it('重置只接受同源 POST，被拒绝时不执行；并发重置拒绝；失败时只在终端记录原因', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let resets = 0;
    let release: () => void = () => undefined;
    const reset = () => {
      resets += 1;
      if (resets === 2) return Promise.reject(new Error('数据库启动失败'));
      return new Promise<void>(resolve => (release = resolve));
    };
    const port = await listen(createDashboardServer({ ...handlers, reset }));
    const origin = `http://127.0.0.1:${port}`;
    for (const method of ['GET', 'HEAD', 'OPTIONS'])
      expect((await request(port, '/reset-data', { method, origin })).status).toBe(405);
    for (const bad of [undefined, 'null', `http://localhost:${port}`, 'http://127.0.0.1:4206'])
      expect((await request(port, '/reset-data', { method: 'POST', origin: bad })).status).toBe(403);
    expect(resets).toBe(0);
    const pending = request(port, '/reset-data', { method: 'POST', origin });
    await vi.waitFor(() => expect(resets).toBe(1));
    expect((await request(port, '/reset-data', { method: 'POST', origin })).status).toBe(409);
    release();
    expect(JSON.parse((await pending).body)).toEqual({ ok: true });
    const failed = await request(port, '/reset-data', { method: 'POST', origin });
    expect(failed.status).toBe(500);
    expect(failed.body).not.toMatch(/数据库启动失败/);
    expect(String(log.mock.calls[0]?.[0])).toMatch(/数据库启动失败/);
  });
  it('不给重置处理函数时没有重置入口', async () => {
    const port = await listen(createDashboardServer({ ...handlers, reset: undefined }));
    expect((await request(port, '/reset-data', { method: 'POST', origin: `http://127.0.0.1:${port}` })).status).toBe(
      405
    );
  });
});

describe('服务状态探测', () => {
  it('HTTP：有应答即运行中，5xx 算异常，JSON 带回响应体；连不上或超时算未响应；重定向不跟随', async () => {
    const reply = (status: number, body?: unknown) =>
      createHttpServer((_, response) => {
        if (body === undefined) response.writeHead(status, { location: '/x' }).end();
        else response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      });
    const ok = await listen(reply(200, { status: 'ok' }));
    const failing = await listen(reply(503));
    const redirect = await listen(reply(307));
    const slow = await listen(createHttpServer(() => undefined));
    expect(await probeHttp(`http://127.0.0.1:${ok}/health`)).toEqual({
      state: 'up',
      status: 200,
      body: { status: 'ok' }
    });
    expect(await probeHttp(`http://127.0.0.1:${failing}/`)).toEqual({ state: 'degraded', status: 503 });
    expect(await probeHttp(`http://127.0.0.1:${redirect}/`)).toEqual({ state: 'up', status: 307 });
    expect(await probeHttp(`http://127.0.0.1:${await freePort()}/`)).toEqual({ state: 'down' });
    expect(await probeHttp(`http://127.0.0.1:${slow}/`, { timeout: 200 })).toEqual({ state: 'down' });
  });
  it('TCP：能连上即运行中，连不上算未响应', async () => {
    expect(await probeTcp(await occupy())).toEqual({ state: 'up' });
    expect(await probeTcp(await freePort())).toEqual({ state: 'down' });
  });
});
