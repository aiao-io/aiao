import { getEntityMetadata, type AiaoRx, type EntityType } from '@aiao/rx';
import { LifecycleScope } from '@aiao/utils';
import { describe, expect, it, vi } from 'vitest';
import { StorageFileMeta } from '../file-meta.entity.js';
import { AiaoRxPluginStorage, aiaoRxPluginStorage } from '../plugin.js';
import type { AiaoRxFileStorage } from '../storage.service.js';

interface StoragePluginAiaoRxStub {
  config: {
    dbName: string;
    entities: EntityType[];
    sync: { local?: { adapter: string } };
  };
  connect: ReturnType<typeof vi.fn>;
  storage?: AiaoRxFileStorage;
}

const createAiaoRxStub = (localAdapter: string | null = 'sqlite'): StoragePluginAiaoRxStub => ({
  config: {
    dbName: 'storage-plugin-test',
    entities: [],
    sync: localAdapter ? { local: { adapter: localAdapter } } : {}
  },
  connect: vi.fn().mockResolvedValue(undefined)
});

const asAiaoRx = (rx: StoragePluginAiaoRxStub): AiaoRx => rx as unknown as AiaoRx;

/** 建插件并把它装进一个独立作用域，返回作用域以便用例自己决定何时释放。 */
const install = (rx: StoragePluginAiaoRxStub): { plugin: AiaoRxPluginStorage; scope: LifecycleScope } => {
  const plugin = new AiaoRxPluginStorage(asAiaoRx(rx));
  const scope = new LifecycleScope('storage-plugin-test');
  plugin.install(scope);
  return { plugin, scope };
};

describe('AiaoRxPluginStorage', () => {
  it('should attach storage service to rx instance', () => {
    const rx = createAiaoRxStub();
    const { plugin } = install(rx);

    expect(plugin.name).toBe('storage');
    expect(plugin.storage).toBeDefined();
    expect(rx.storage).toBe(plugin.storage);
  });

  it('should register StorageFileMeta entity once per rx instance', () => {
    const rx = createAiaoRxStub();
    install(rx);
    install(rx);

    expect(rx.config.entities.filter(entity => entity === StorageFileMeta)).toHaveLength(1);
  });

  it('should not attach storage twice on the same rx instance', () => {
    const rx = createAiaoRxStub();
    const { plugin: owner } = install(rx);
    const { plugin: duplicate } = install(rx);

    expect(rx.storage).toBe(owner.storage);
    // 重复实例什么都没装，因此也没有自己的服务可暴露
    expect(duplicate.storage).toBeUndefined();
  });

  it('should not destroy shared storage from a duplicate plugin instance', async () => {
    const rx = createAiaoRxStub();
    const { plugin: owner, scope: ownerScope } = install(rx);
    const { scope: duplicateScope } = install(rx);
    if (!owner.storage) throw new Error('owner storage missing');
    const destroySpy = vi.spyOn(owner.storage, 'destroy');

    await duplicateScope.dispose();
    expect(destroySpy).not.toHaveBeenCalled();
    expect(rx.storage).toBeDefined();

    await ownerScope.dispose();
    expect(destroySpy).toHaveBeenCalledOnce();
  });

  it('should be no-op install when no local adapter', () => {
    const rx = createAiaoRxStub(null);
    install(rx);

    expect(rx.config.entities).toContain(StorageFileMeta);
  });

  it('should release service, property and entity on scope dispose', async () => {
    const rx = createAiaoRxStub();
    const { plugin, scope } = install(rx);
    if (!plugin.storage) throw new Error('storage missing');
    const destroySpy = vi.spyOn(plugin.storage, 'destroy');

    await scope.dispose();

    expect(destroySpy).toHaveBeenCalledOnce();
    expect(plugin.storage).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(rx, 'storage')).toBe(false);
    expect(rx.config.entities).not.toContain(StorageFileMeta);
  });

  it('should leave a pre-registered StorageFileMeta in place on dispose', async () => {
    const rx = createAiaoRxStub();
    rx.config.entities.push(StorageFileMeta);
    const { scope } = install(rx);

    await scope.dispose();

    // 不是我们放进去的，就不该由我们摘走
    expect(rx.config.entities).toContain(StorageFileMeta);
  });

  it('should not mutate shared entity metadata across rx instances', () => {
    const metadata = getEntityMetadata(StorageFileMeta);
    const syncBeforeInstall = metadata.sync;

    install(createAiaoRxStub('sqlite'));
    install(createAiaoRxStub('pglite'));

    expect(getEntityMetadata(StorageFileMeta).sync).toBe(syncBeforeInstall);
  });

  it('should detach owned storage so the rx instance can install a fresh service', async () => {
    const rx = createAiaoRxStub();
    const { plugin: owner, scope } = install(rx);
    const firstStorage = owner.storage;

    await scope.dispose();
    const { plugin: replacement } = install(rx);

    expect(replacement.storage).toBeDefined();
    expect(replacement.storage).not.toBe(firstStorage);
    expect(rx.storage).toBe(replacement.storage);
  });

  it('should work as a plugin factory function', () => {
    const rx = createAiaoRxStub();
    const plugin = aiaoRxPluginStorage(asAiaoRx(rx));

    expect(plugin).toBeInstanceOf(AiaoRxPluginStorage);
    expect(plugin.name).toBe('storage');
  });
});
