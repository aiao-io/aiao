import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { build, type Bundles } from '../scripts/build.mjs';
import { backendId, environment, healthy, page, postgrest } from './upstream.testing.js';

/**
 * 两个入口的正式产物：Edge Function 的与 Node 进程的。打到临时目录再跑，不读仓库里可能过时的那一份。
 * Edge 的在 Node 里跑，`Deno` 只补它用到的两样；真正的 Edge Runtime 由全栈用例 `e2e/shell/shop-service.spec.ts` 跑。
 */
const packageRoot = fileURLToPath(new URL('../', import.meta.url));
let directory: string;
let bundles: Bundles;
beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'shop-server-'));
  bundles = await build(directory, path.join(directory, 'function'));
}, 60_000);
afterAll(() => rm(directory, { recursive: true, force: true }));
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('商城服务的产物', () => {
  it('每个文件自包含：只引用 node 自带的模块，里面没有本机的路径', async () => {
    for (const file of Object.values(bundles)) {
      const text = await readFile(file, 'utf8');
      const imports = [...text.matchAll(/\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map(([, name]) => name);
      expect(
        imports.filter(name => !name.startsWith('node:')),
        file
      ).toEqual([]);
      expect(text.includes(packageRoot), file).toBe(false);
    }
  });

  it('Edge Function：载入时按环境装配并开始服务，路径带着函数名，两个接口的状态、内容与缓存头', async () => {
    const serve = vi.fn();
    vi.stubGlobal('Deno', { env: { toObject: () => environment }, serve });
    vi.stubGlobal('fetch', postgrest(healthy).fetch);
    await import(pathToFileURL(bundles.edge).href);
    expect(serve).toHaveBeenCalledOnce();
    const handler = serve.mock.calls[0][0] as (request: Request) => Promise<Response>;

    const manifest = await handler(new Request('http://edge.test/admin-shop/catalog/manifest'));
    expect(manifest.status).toBe(200);
    expect(manifest.headers.get('Cache-Control')).toBe('public, max-age=0, s-maxage=30');
    expect(await manifest.json()).toEqual({ backendId, versions: { 'public:PublishedCatalogItem': 42 } });

    const query = `backend=${backendId}&version=42&limit=1000`;
    const snapshot = await handler(new Request(`http://edge.test/admin-shop/catalog/snapshot?${query}`));
    expect(snapshot.status).toBe(200);
    expect(snapshot.headers.get('Cache-Control')).toBe('public, max-age=31536000, s-maxage=3600, immutable');
    expect(await snapshot.json()).toEqual({ backendId, version: 42, page });
  });
});

describe('Node 进程', () => {
  const upstreams: Server[] = [];
  const children: ChildProcess[] = [];
  afterEach(async () => {
    await Promise.all(children.splice(0).map(stop));
    for (const server of upstreams.splice(0)) server.close();
  });
  /** 强制停掉还没退出的子进程：用例中途失败时没人给它发 SIGTERM，它会一直监听下去。 */
  async function stop(child: ChildProcess): Promise<void> {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGKILL');
    await once(child, 'exit');
  }
  /** 监听本机的随机端口，返回端口号。 */
  async function listen(server: Server): Promise<number> {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return (server.address() as AddressInfo).port;
  }
  /** 借一个空闲端口：先占住再放掉。 */
  async function freePort(): Promise<number> {
    const server = createServer();
    const port = await listen(server);
    server.close();
    await once(server, 'close');
    return port;
  }

  it('按环境变量监听并转读 PostgREST，收到 SIGTERM 正常退出', async () => {
    const upstream = createServer((request, response) => {
      const name = new URL(request.url ?? '/', 'http://localhost').pathname.replace('/rest/v1/rpc/', '');
      request.resume();
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(healthy[name]));
    });
    upstreams.push(upstream);
    const supabase = `http://127.0.0.1:${await listen(upstream)}`;
    const port = await freePort();
    const child = spawn(process.execPath, [bundles.main], {
      env: { ...environment, SUPABASE_URL: supabase, ADMIN_SHOP_PORT: String(port), ADMIN_SHOP_HOST: '127.0.0.1' },
      stdio: ['ignore', 'pipe', 'inherit']
    });
    children.push(child);
    const exited = once(child, 'exit');
    const [line] = (await once(child.stdout, 'data')) as [Buffer];
    expect(line.toString()).toContain(`127.0.0.1:${port}`);
    const manifest = await fetch(`http://127.0.0.1:${port}/catalog/manifest`);
    expect(manifest.status).toBe(200);
    expect(await manifest.json()).toEqual({ backendId, versions: { 'public:PublishedCatalogItem': 42 } });
    child.kill('SIGTERM');
    expect((await exited)[0]).toBe(0);
  }, 20_000);
});
