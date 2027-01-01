import type { AddressInfo } from 'node:net';
import { connect } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { listenPort, shopServer } from './server.js';
import { backendId, environment, healthy, page, postgrest, Upstream } from './upstream.testing.js';

/** Node 入口：真的监听一个端口，经 HTTP 读。处理函数本身的各种情形见 `service.spec.ts`。 */
const running: ReturnType<typeof shopServer>[] = [];
afterEach(async () => {
  for (const server of running.splice(0)) {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

async function start(answers: Record<string, unknown> = healthy) {
  const reports: unknown[] = [];
  const reporter = { report: async (error: unknown) => void reports.push(error) };
  const server = shopServer(environment, { fetch: postgrest(answers).fetch, reporter });
  running.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { port, origin: `http://127.0.0.1:${port}`, reports, server };
}

describe('商城服务的 Node 入口', () => {
  it('两个接口经 HTTP 读到的状态、内容与缓存头', async () => {
    const { origin } = await start();
    const manifest = await fetch(`${origin}/catalog/manifest`, { headers: { origin: 'https://shop.example' } });
    expect(manifest.status).toBe(200);
    expect(manifest.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=30');
    expect(manifest.headers.get('access-control-allow-origin')).toBe('https://shop.example');
    expect(await manifest.json()).toEqual({ backendId, versions: { 'public:PublishedCatalogItem': 42 } });

    const snapshot = await fetch(`${origin}/catalog/snapshot?backend=${backendId}&version=42&limit=1000`);
    expect(snapshot.status).toBe(200);
    expect(snapshot.headers.get('cache-control')).toBe('public, max-age=31536000, s-maxage=3600, immutable');
    expect(await snapshot.json()).toEqual({ backendId, version: 42, page });
  });

  it('上游暂时不可用：503 与 Retry-After 原样到客户端', async () => {
    const { origin } = await start({ ...healthy, rx_backend_id: new Upstream(503) });
    const response = await fetch(`${origin}/catalog/manifest`);
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('1');
  });

  it('带请求体的 POST 回 404，不读请求体，同一个连接还能接着用', async () => {
    const { origin } = await start();
    const response = await fetch(`${origin}/catalog/manifest`, { method: 'POST', body: 'x'.repeat(100_000) });
    expect(response.status).toBe(404);
    await response.text();
    expect((await fetch(`${origin}/catalog/manifest`)).status).toBe(200);
  });

  it.each(['GET // HTTP/1.1', 'TRACE /catalog/manifest HTTP/1.1'])(
    '请求转不成标准的 Request（%s）：409，服务照常，不上报',
    async line => {
      const { port, origin, reports } = await start();
      const reply = await new Promise<string>((resolve, reject) => {
        const socket = connect(port, '127.0.0.1', () =>
          socket.write(`${line}\r\nHost: shop\r\nConnection: close\r\n\r\n`)
        );
        let text = '';
        socket.on('data', chunk => (text += chunk.toString()));
        socket.on('end', () => resolve(text));
        socket.on('error', reject);
      });
      expect(reply).toMatch(/^HTTP\/1\.1 409 /);
      expect(reply).toContain('请求格式错误');
      expect(reports).toEqual([]);
      expect((await fetch(`${origin}/catalog/manifest`)).status).toBe(200);
    }
  );

  it('收紧了慢速连接的时限', async () => {
    const { server } = await start();
    expect([server.headersTimeout, server.requestTimeout]).toEqual([10_000, 30_000]);
  });

  it('监听端口：没设时 8089，设了必须是 1～65535 的整数，否则报错写明变量名', () => {
    expect(listenPort({})).toBe(8089);
    expect(listenPort({ ADMIN_SHOP_PORT: '' })).toBe(8089);
    expect(listenPort({ ADMIN_SHOP_PORT: '9000' })).toBe(9000);
    for (const value of ['0', '65536', '80.5', 'abc', '1e3'])
      expect(() => listenPort({ ADMIN_SHOP_PORT: value }), value).toThrow('ADMIN_SHOP_PORT');
  });
});
