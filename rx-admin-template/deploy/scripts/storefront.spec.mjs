import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { frameworks, nginxConf, ports, productRoot, shopFunction, storefrontPath } from './lib/paths.mjs';
import { checkStorefront, storefrontBuildCommand, storefrontServiceWorker } from './lib/stack.mjs';

const supabaseUrl = 'http://127.0.0.1:4500';
const anonKey = 'anon-key';
const origin = 'http://127.0.0.1:4513';
const shell = base =>
  `<!doctype html><html><head><base href="${base}" /></head><body><script src="main-ABC.js" type="module"></script></body></html>`;
const adminShell = '<!doctype html><html><head><base href="/" /></head><body>admin</body></html>';

/** 一个发布目录：`web/storefront/index.html` 是给定 base href 的用户端首页。 */
async function releaseFixture(t, base = storefrontPath) {
  const release = await mkdtemp(path.join(tmpdir(), 'admin-storefront-release-'));
  t.after(() => rm(release, { recursive: true, force: true }));
  await mkdir(path.join(release, 'web', 'storefront'), { recursive: true });
  await writeFile(path.join(release, 'web', 'storefront', 'index.html'), shell(base));
  return release;
}

const html = body => new Response(body, { headers: { 'content-type': 'text/html' } });
const script = () => new Response('export {};', { headers: { 'content-type': 'application/javascript' } });
const shared = { 'cache-control': 'public, max-age=0, s-maxage=30' };
const catalog = { backendId: '8b0f4cbe-5d1c-4c35-9a1e-6a9b6e1a0001', versions: { 'public:PublishedCatalogItem': 0 } };

/**
 * 静态站点的替身：子路径下的首页、脚本、离线外壳的 Service Worker，同源的公开配置与公开目录的版本清单；子路径下没有对应文件的地址回到 `route` 给的页面，
 * 子路径之外是管理端的外壳。
 */
const site =
  ({
    index = shell(storefrontPath),
    route = shell(storefrontPath),
    worker = script,
    config = { supabaseUrl, supabaseKey: anonKey },
    manifest = () => Response.json(catalog, { headers: shared })
  } = {}) =>
  async input => {
    const url = new URL(input);
    if (url.origin !== origin) throw new Error(`不该请求别的源：${url.href}`);
    if (url.pathname === storefrontPath) return html(index);
    if (url.pathname === `${storefrontPath}main-ABC.js`) return script();
    if (url.pathname === `${storefrontPath}${storefrontServiceWorker}`) return worker();
    if (url.pathname === '/collaboration-api/config') return Response.json(config);
    if (url.pathname === '/shop-api/catalog/manifest') return manifest();
    if (url.pathname.startsWith(storefrontPath)) return html(route);
    return html(adminShell);
  };

describe('用户端在静态站点子路径下的核对（第 7 步对预览、第 8 步对当前版本）', () => {
  it('首页是本次发布的、按子路径构建、子路径下的地址回到用户端、脚本与离线外壳按 JavaScript 下发、同源的公开配置与公开目录正确', async t => {
    const release = await releaseFixture(t);
    const requested = [];
    const fetcher = site();
    const result = await checkStorefront({ origin, release, supabaseUrl, anonKey }, input => {
      requested.push(new URL(input).pathname);
      return fetcher(input);
    });
    assert.deepEqual(result, {
      site: `${origin}${storefrontPath}`,
      index: 'ok',
      base: 'ok',
      route: 'ok',
      script: 'main-ABC.js',
      serviceWorker: 'ok',
      config: 'ok',
      catalog: 'ok'
    });
    assert.ok(requested.includes('/collaboration-api/config'), '公开配置要经同一个源的改写取');
    assert.ok(requested.includes('/shop-api/catalog/manifest'), '公开目录要经同一个源的改写取');
    assert.ok(requested.includes(`${storefrontPath}${storefrontServiceWorker}`));
  });

  it('站点送出的不是本次发布的首页（旧发布或管理端的页面）：失败', async t => {
    const release = await releaseFixture(t);
    await assert.rejects(
      checkStorefront({ origin, release, supabaseUrl, anonKey }, site({ index: adminShell })),
      /用户端.*首页不是本次发布的/
    );
  });

  it('产物没按子路径构建（base href 还是 /）：失败并说明，不等到脚本 404 才发现', async t => {
    const release = await releaseFixture(t, '/');
    await assert.rejects(
      checkStorefront({ origin, release, supabaseUrl, anonKey }, site({ index: shell('/'), route: shell('/') })),
      /base href 是 \/，应是 \/shop\//
    );
  });

  it('子路径下没有对应文件的地址落到了管理端的外壳：失败', async t => {
    const release = await releaseFixture(t);
    await assert.rejects(
      checkStorefront({ origin, release, supabaseUrl, anonKey }, site({ route: adminShell })),
      /子路径下的地址没有回到用户端的首页/
    );
  });

  it('离线外壳的 Service Worker 不在（站点按回退送出 HTML）：失败', async t => {
    const release = await releaseFixture(t);
    await assert.rejects(
      checkStorefront({ origin, release, supabaseUrl, anonKey }, site({ worker: () => html(shell(storefrontPath)) })),
      /Service Worker.*不可用/
    );
  });

  it('同源公开配置指向别的 Supabase 或给的不是 anon key：失败', async t => {
    const release = await releaseFixture(t);
    for (const config of [
      { supabaseUrl: 'http://127.0.0.1:54331', supabaseKey: anonKey },
      { supabaseUrl, supabaseKey: 'service-role-key' }
    ])
      await assert.rejects(
        checkStorefront({ origin, release, supabaseUrl, anonKey }, site({ config })),
        /用户端经 .* 取到的公开配置不对/
      );
  });

  it('公开目录的版本清单读不到、落到了页面的回退、内容不对，或丢了共享缓存的头：失败并写明地址', async t => {
    const release = await releaseFixture(t);
    const broken = [
      () => Response.json({ code: 'BOOT_ERROR' }, { status: 503 }),
      () => html(adminShell),
      () => new Response('<html>', { headers: shared }),
      () => Response.json({ ...catalog, versions: {} }, { headers: shared }),
      () => Response.json({ ...catalog, backendId: '' }, { headers: shared }),
      () => Response.json(catalog)
    ];
    for (const manifest of broken)
      await assert.rejects(
        checkStorefront({ origin, release, supabaseUrl, anonKey }, site({ manifest })),
        /用户端经 .*\/shop-api\/catalog\/manifest 取不到公开目录的版本清单/
      );
    // 站点没有这条改写时答的是页面：200，看内容类型才认得出
    await assert.rejects(
      checkStorefront({ origin, release, supabaseUrl, anonKey }, site({ manifest: () => html(adminShell) })),
      /版本清单：200 text\/html$/
    );
  });
});

describe('子路径、构建、站点配置与用户端源码一致', () => {
  it('第 5 步按子路径构建用户端（Angular 的 baseHref），用默认的生产配置', () => {
    assert.deepEqual(storefrontBuildCommand, [
      'run',
      'rx-admin-template-storefront:build:production',
      `--baseHref=${storefrontPath}`
    ]);
  });

  it('nginx 在三端的每个端口上把子路径交给同一状态（current / staged）的 web/storefront', async () => {
    const conf = await readFile(nginxConf, 'utf8');
    const state = conf.match(/map \$server_port \$release_state \{([^}]*)\}/)?.[1];
    assert.ok(state, '缺少端口到发布状态的映射');
    for (const framework of frameworks) {
      assert.match(state, new RegExp(`\\b${ports.current[framework]} current;`));
      assert.match(state, new RegExp(`\\b${ports.staged[framework]} staged;`));
    }
    const prefix = storefrontPath.slice(0, -1);
    assert.match(conf, new RegExp(`location = ${prefix} \\{\\s*return 301 ${storefrontPath};`));
    assert.match(
      conf,
      new RegExp(`location ${storefrontPath} \\{\\s*rewrite \\^${storefrontPath}\\(\\.\\*\\)\\$ /storefront/\\$1 last;`)
    );
    const internal = conf.match(/location \/storefront\/ \{([^}]*)\}/)?.[1];
    assert.ok(internal, '缺少用户端产物的内部 location');
    assert.match(internal, /\binternal;/);
    assert.match(internal, /root \/srv\/state\/\$release_state\/web;/);
    assert.match(internal, /try_files \$uri \$uri\/ \/storefront\/index\.html;/);
  });

  it('nginx 把 /collaboration-api/ 与 /shop-api/ 改写到各自的函数，去掉站点的前缀', async () => {
    const conf = await readFile(nginxConf, 'utf8');
    for (const [prefix, name] of [
      ['/collaboration-api/', 'admin-collaboration'],
      ['/shop-api/', path.basename(shopFunction)]
    ]) {
      const location = conf.match(new RegExp(`location ${prefix} \\{([^}]*)\\}`))?.[1];
      assert.ok(location, `缺少 ${prefix} 的 location`);
      assert.ok(location.includes(`rewrite ^${prefix}(.*)$ /functions/v1/${name}/$1 break;`), prefix);
      assert.match(location, /proxy_pass \$gateway;/);
    }
  });

  it('用户端注册的离线外壳脚本与核对的是同一个文件，公开配置与公开目录是同源的绝对路径', async () => {
    const storefront = path.join(productRoot, 'apps', 'storefront');
    const shellSource = await readFile(path.join(storefront, 'src', 'app', 'data', 'offline-shell.ts'), 'utf8');
    assert.ok(shellSource.includes(`'${storefrontServiceWorker}'`));
    await readFile(path.join(storefront, 'public', storefrontServiceWorker));
    const config = JSON.parse(await readFile(path.join(storefront, 'app.config.json'), 'utf8'));
    assert.match(config.configPath, /^\/collaboration-api\//);
    assert.match(config.catalogPath, /^\/shop-api\//);
  });
});
