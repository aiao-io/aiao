import { describe, expect, it, vi } from 'vitest';
import { loadPublicConfig, PublicConfigError, type PublicConfigSource } from './public-config';

const config = { supabaseUrl: 'http://127.0.0.1:4500', supabaseKey: 'anon-key' };
const key = 'aiao.storefront.public-config';

function source(overrides: Partial<PublicConfigSource> = {}) {
  const storage = new Map<string, string>();
  const value: PublicConfigSource = {
    path: '/collaboration-api/config',
    cacheKey: key,
    fetch: vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ...config, quota: {} }) })),
    storage: {
      getItem: name => storage.get(name) ?? null,
      setItem: (name, item) => void storage.set(name, item),
      removeItem: name => void storage.delete(name)
    },
    online: () => true,
    ...overrides
  };
  return { value, storage };
}

describe('公开配置（ADMIN-US-283 技术笔记）', () => {
  it('在线时从服务读，只取地址与公开密钥并缓存', async () => {
    const { value, storage } = source();
    expect(await loadPublicConfig(value)).toEqual(config);
    expect(value.fetch).toHaveBeenCalledWith('/collaboration-api/config');
    expect(JSON.parse(storage.get(key) ?? '')).toEqual(config);
  });

  it('离线时用上次读到的那份，不发请求', async () => {
    const { value, storage } = source({ online: () => false });
    storage.set(key, JSON.stringify(config));
    expect(await loadPublicConfig(value)).toEqual(config);
    expect(value.fetch).not.toHaveBeenCalled();
  });

  it('从没读到过又离线：首次打开需要联网', async () => {
    const { value } = source({ online: () => false });
    await expect(loadPublicConfig(value)).rejects.toMatchObject({ reason: 'first-open-offline' });
  });

  it.each(['bad url', 'file:///private'])('缓存地址不可用时清掉，不能据此打开本机库：%s', async supabaseUrl => {
    const { value, storage } = source({ online: () => false });
    storage.set(key, JSON.stringify({ ...config, supabaseUrl }));
    await expect(loadPublicConfig(value)).rejects.toMatchObject({ reason: 'first-open-offline' });
    expect(storage.has(key)).toBe(false);
  });

  it('刷新失败时仍用已打开库的配置，不能换成其他标签页写入的项目', async () => {
    const { value, storage } = source({ fetch: async () => ({ ok: false, status: 502, json: async () => ({}) }) });
    storage.set(key, JSON.stringify({ ...config, supabaseUrl: 'https://other.example.test' }));
    expect(await loadPublicConfig(value, config)).toEqual(config);
  });

  it('服务提供新的有效项目地址时更新配置缓存', async () => {
    const previous = { ...config, supabaseUrl: 'http://localhost:4500' };
    const { value, storage } = source();
    storage.set(key, JSON.stringify(previous));
    expect(await loadPublicConfig(value, previous)).toEqual(config);
    expect(storage.get(key)).toBe(JSON.stringify(config));
  });

  it('在线却连不上服务（请求失败或 5xx）：用缓存；没有缓存时同样是首次打开需要联网', async () => {
    const failing = source({ fetch: vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))) });
    failing.storage.set(key, JSON.stringify(config));
    expect(await loadPublicConfig(failing.value)).toEqual(config);
    const gateway = source({ fetch: vi.fn(async () => ({ ok: false, status: 502, json: async () => ({}) })) });
    await expect(loadPublicConfig(gateway.value)).rejects.toMatchObject({ reason: 'first-open-offline' });
  });

  it('服务答复了但不是公开配置：部署没配好，不拿缓存掩盖', async () => {
    const { value, storage } = source({
      fetch: vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }))
    });
    storage.set(key, JSON.stringify(config));
    const error = await loadPublicConfig(value).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PublicConfigError);
    expect(error).toMatchObject({ reason: 'misconfigured' });
  });

  it('损坏的缓存清掉、按没有缓存处理', async () => {
    const { value, storage } = source({ online: () => false });
    storage.set(key, '{not json');
    await expect(loadPublicConfig(value)).rejects.toMatchObject({ reason: 'first-open-offline' });
    expect(storage.has(key)).toBe(false);
  });
});
