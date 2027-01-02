import { expect, test } from '@playwright/test';
import { edge } from '../support/index.js';

/** 商城服务在站点上的地址前缀（用户端 `app.config.json` 的 `catalogPath`）。 */
const catalog = '/shop-api/catalog';

/**
 * ADMIN-US-293 AC#1：商城服务（`packages/shop-server`）经站点的同一个源读得到，不要求令牌。三端的站点转发到同一个服务，这里只发请求、不开页面；
 * 带 `@edge`：PR 的 CI 由此在 Edge Runtime 里跑它的函数产物，用户端自己的用例在 CI 里只跑 Node 模式。
 */
test(
  '公开目录经站点的 /shop-api 读到：版本清单与这个版本的共享快照不带令牌就能取，缓存头原样带回，别的地址是 404（ADMIN-US-293 AC#1）',
  edge,
  async ({ request }) => {
    const manifest = await request.get(`${catalog}/manifest`);
    expect(manifest.status()).toBe(200);
    expect(manifest.headers()['cache-control']).toBe('public, max-age=0, s-maxage=30');
    const { backendId, versions } = (await manifest.json()) as { backendId: string; versions: Record<string, number> };
    expect(Object.keys(versions)).toEqual(['public:PublishedCatalogItem']);
    const version = versions['public:PublishedCatalogItem']!;

    const snapshot = await request.get(`${catalog}/snapshot?backend=${backendId}&version=${version}&limit=1000`);
    expect(snapshot.status()).toBe(200);
    const body = (await snapshot.json()) as { backendId: string; version: number; page: { kind: string } };
    expect(body).toMatchObject({ backendId, page: { kind: 'snapshot' } });
    // 两次读之间别的用例可能又发布过：交回更新的快照，它不进旧版本地址的缓存
    expect(body.version).toBeGreaterThanOrEqual(version);
    expect(snapshot.headers()['cache-control']).toBe(
      body.version === version ? 'public, max-age=31536000, s-maxage=3600, immutable' : 'no-store'
    );

    const missing = await request.get('/shop-api/config');
    expect(missing.status()).toBe(404);
    expect(await missing.json()).toMatchObject({ error: 'not_found' });
  }
);
