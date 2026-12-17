/**
 * @fileoverview 未装树插件时的注册期护栏（US-025 AC E2）。
 *
 * @remarks
 * 树搬出核心后，`@TreeEntity` 声明的 `repository: 'TreeRepository'` 在只装核心的
 * `AiaoRx` 上查不到。护栏必须在 `init()` 同步抛错、且错误消息要能把人引到解法上——
 * 只说「没找到」，调用方分不清是名字拼错了还是漏了一句 `rx.use(...)`。
 *
 * 这份用例住在插件包而不是核心：核心已经不认识 `TreeEntity`，写不出「声明了树实体」
 * 这个前置条件。反过来插件包两边都拿得到——它依赖核心，且能选择**不**把自己装上。
 */
import { AiaoRx, SyncType, type EntityType, type IAiaoRxAdapter } from '@aiao/rx';
import { describe, expect, it, vi } from 'vitest';
import { TreeEntity } from '../../entity/tree-entity.decorator.js';
import { aiaoRxPluginTree } from '../../plugin.js';

const createMockAdapter = (): IAiaoRxAdapter =>
  ({
    name: 'mock-adapter',
    connect: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn().mockResolvedValue(undefined),
    version: vi.fn().mockResolvedValue('1.0.0'),
    isTableExisted: vi.fn().mockResolvedValue(false),
    createTables: vi.fn().mockResolvedValue(undefined),
    transaction: vi.fn()
  }) as unknown as IAiaoRxAdapter;

@TreeEntity({ name: 'UninstalledTreeNode' })
class UninstalledTreeNode {}

const createAiaoRx = () => {
  const rx = new AiaoRx({
    dbName: 'tree-plugin-missing',
    entities: [UninstalledTreeNode] as unknown as EntityType[],
    sync: { local: { adapter: 'mock' }, type: SyncType.None }
  });
  rx.adapter('mock', createMockAdapter);
  return rx;
};

describe('未装 @aiao/rx-plugin-tree 时声明 @TreeEntity', () => {
  it('init() 抛错，且消息列出当前已注册的仓储名', () => {
    const rx = createAiaoRx();

    // 三段都要在：缺了哪个名字、现在有哪些名字、下一步该做什么。
    expect(() => rx.init()).toThrow("Repository 'TreeRepository' not found for entity 'UninstalledTreeNode'");
    expect(() => createAiaoRx().init()).toThrow(/Registered repositories: [^.]*Repository/);
    expect(() => createAiaoRx().init()).toThrow('请确认已调用 rx.use(...) 装上对应插件');
  });

  it('错误消息不点名任何插件包——核心不认识插件', () => {
    const rx = createAiaoRx();

    // 写死 `@aiao/rx-plugin-tree` 等于把刚拆出去的耦合焊回核心。
    expect(() => rx.init()).not.toThrow(/@aiao\/rx-plugin-tree/);
  });

  it('装上插件后同一份实体注册通过', () => {
    const rx = createAiaoRx();
    rx.use(aiaoRxPluginTree);

    expect(() => rx.init()).not.toThrow();
    expect(rx.getRepositoryNames()).toContain('TreeRepository');
  });
});
