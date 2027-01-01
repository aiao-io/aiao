import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forward, serviceUrl, startService } from '../scripts/e2e-services.mjs';

/** 全栈用例里应用自己的服务（`scripts/e2e-services.mjs`）：起停与转发。真正的函数容器由全栈用例起，这里只换成桩。 */
const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(stops.splice(0).map(stop => stop()));
});
const env = { SUPABASE_URL: 'http://gateway.test', SUPABASE_ANON_KEY: 'public', ADMIN_ALLOWED_ORIGINS: 'http://a' };
/** 回答请求的方法、地址与内容的服务。 */
const echo = (received: Record<string, string>): Server =>
  createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const { method, url, headers } = request;
      response.writeHead(203, {
        'content-type': 'application/json',
        'cache-control': 'public, s-maxage=30',
        vary: 'Origin',
        'x-entry': 'echo'
      });
      response.end(
        JSON.stringify({ method, url, token: headers.authorization, body: `${Buffer.concat(chunks)}`, received })
      );
    });
  });
const service = (server: (env: Record<string, string>) => Server) => ({
  name: 'admin-shop',
  prefix: '/shop-api',
  server,
  functions: '/app/functions'
});

describe('应用自己的服务', () => {
  it('Node 模式：按环境建出服务器，监听随机端口；停下之后端口不再应答', async () => {
    const startFunction = vi.fn();
    const running = await startService(service(echo), { mode: 'node', env, startFunction });
    expect(running.base).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(await (await fetch(`${running.base}/x`)).json()).toMatchObject({ url: '/x', received: env });
    expect(startFunction).not.toHaveBeenCalled();
    await running.stop();
    await expect(fetch(`${running.base}/x`)).rejects.toThrow();
  });

  it('Edge 模式：单独起一个函数容器，只给公开的配置；停下即停容器', async () => {
    const edge = {
      container: 'c',
      origin: 'http://127.0.0.1:9',
      logs: async () => '',
      stop: vi.fn(async () => undefined)
    };
    const startFunction = vi.fn(async () => edge);
    const server = vi.fn();
    const running = await startService(service(server), { mode: 'edge', env, network: 'stack', startFunction });
    expect(startFunction).toHaveBeenCalledExactlyOnceWith({ functions: '/app/functions', network: 'stack', env });
    expect(server).not.toHaveBeenCalled();
    expect(running.base).toBe('http://127.0.0.1:9/admin-shop');
    await running.stop();
    expect(edge.stop).toHaveBeenCalledOnce();
  });

  it('地址只按整段前缀归到服务，前缀去掉，查询串留着', () => {
    const services = [
      { prefix: '/shop-api', base: 'http://up:1', printLog: async () => undefined, stop: async () => undefined }
    ];
    expect(serviceUrl(services, '/shop-api/catalog/manifest?x=1')).toBe('http://up:1/catalog/manifest?x=1');
    for (const url of ['/shop-api', '/shop-apis/x', '/shop/', '/', '/collaboration-api/shop-api/x'])
      expect(serviceUrl(services, url), url).toBeUndefined();
  });

  it('转发：方法、请求头与内容传过去，状态、内容与缓存头原样带回', async () => {
    const running = await startService(service(echo), { mode: 'node', env, startFunction: vi.fn() });
    stops.push(running.stop);
    const proxy = createServer((request, response) => void forward(request, response, `${running.base}${request.url}`));
    stops.push(async () => void proxy.close());
    proxy.listen(0, '127.0.0.1');
    await once(proxy, 'listening');
    const response = await fetch(`http://127.0.0.1:${(proxy.address() as AddressInfo).port}/a?b=1`, {
      method: 'POST',
      headers: { authorization: 'Bearer t', connection: 'close' },
      body: 'hello'
    });
    expect(response.status).toBe(203);
    expect(response.headers.get('cache-control')).toBe('public, s-maxage=30');
    expect(response.headers.get('vary')).toBe('Origin');
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(await response.json()).toMatchObject({ method: 'POST', url: '/a?b=1', token: 'Bearer t', body: 'hello' });
  });
});
