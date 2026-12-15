import { AiaoRx, type AiaoRxIdentity, type Plugin } from '@aiao/rx';
import { AiaoRxPluginSearch, aiaoRxPluginSearch } from '@aiao/rx-plugin-search';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  openTeamDatabase,
  teamSearchIndexing,
  type TeamDatabase,
  type TeamDatabaseOpenOptions,
  type TeamScope
} from './team-database.js';
import { assetEntities } from './team-entities.testing.js';
import { grantsSession, pgliteTeamFactory, teamIdentity } from './team-fixture.testing.js';
import { testPointsKey } from './test-points.js';

/**
 * 工作台副本装上全文搜索（ADMIN-US-247 AC#6）：工厂默认装搜索插件，搜索的安装与存量回填在连接之内完成；安装失败时不带搜索重开，
 * 实体页与推拉照常，副本写明搜索暂不可用的原因。
 */

const scope: TeamScope = { userId: crypto.randomUUID(), teamId: 'team', appId: 'assets' };
const identity = teamIdentity(scope);
const opened: TeamDatabase[] = [];
afterEach(async () => {
  for (const database of opened.splice(0)) await database.close();
});

vi.setConfig({ testTimeout: 90000 });

/** 安装一定失败的搜索插件（同名 `search`）：模拟存量回填失败。 */
class FailingSearch extends AiaoRxPluginSearch {
  override install(): Promise<void> {
    return Promise.reject(new Error('backfill failed'));
  }
}
const failingSearch: Plugin<never> = db => new FailingSearch(db);

/** 在 PGlite 工厂上按打开选项装（或不装）搜索插件，记下每次调用收到的选项。 */
function searchFactory(plugin: Plugin<never> | typeof aiaoRxPluginSearch | null) {
  const base = pgliteTeamFactory(assetEntities);
  const calls: (TeamDatabaseOpenOptions | undefined)[] = [];
  const create = (given: TeamScope, bound: AiaoRxIdentity, options?: TeamDatabaseOpenOptions): AiaoRx => {
    calls.push(options);
    const database = base(given, bound);
    if (plugin && options?.search !== false) database.use(plugin as Plugin<never>);
    return database;
  };
  return { create, calls };
}

async function open(create: ReturnType<typeof searchFactory>['create']): Promise<TeamDatabase> {
  const database = await openTeamDatabase(create, scope, identity, grantsSession(scope).session);
  opened.push(database);
  return database;
}

describe('工作台副本装上全文搜索（ADMIN-US-247）', () => {
  it('工厂装了搜索插件：打开之后搜索可用，第一次打开不带「不装搜索」的选项', async () => {
    const { create, calls } = searchFactory(aiaoRxPluginSearch);
    const database = await open(create);
    expect(database.search).toEqual({ state: 'ready' });
    expect(calls).toEqual([{}]);
    expect(database.rx.getPlugins('search')).toHaveLength(1);
  });

  it('AC#6 搜索的安装失败：不带搜索重开，副本照常可用（分支、工作树），写明搜索暂不可用与原因', async () => {
    const { create, calls } = searchFactory(failingSearch);
    const database = await open(create);
    expect(calls).toEqual([{}, { search: false }]);
    expect(database.search).toEqual({ state: 'unavailable', reason: 'backfill failed' });
    expect(database.rx.getPlugins('search')).toHaveLength(0);
    expect(await database.currentBranch()).toBe('main');
    expect(await database.tree.status()).toMatchObject({ branchId: 'main', entryCount: 0 });
  });

  it('AC#6 浏览器用例的注入点 search-install 抛错：按索引建立失败处理，不带搜索重开并写明原因；重开那次不经过注入点', async () => {
    const hook = vi.fn(() => {
      throw new Error('注入的索引建立失败');
    });
    Reflect.set(globalThis, testPointsKey, { 'search-install': hook });
    try {
      const { create, calls } = searchFactory(aiaoRxPluginSearch);
      const database = await open(create);
      expect(hook).toHaveBeenCalledOnce();
      expect(calls).toEqual([{}, { search: false }]);
      expect(database.search).toEqual({ state: 'unavailable', reason: '注入的索引建立失败' });
    } finally {
      Reflect.deleteProperty(globalThis, testPointsKey);
    }
  });

  it('不带搜索重开也失败：抛出原来的错误，不吞掉', async () => {
    const { create, calls } = searchFactory(failingSearch);
    // 第一次（带搜索）走真实的连接，失败在搜索的安装；第二次（不带搜索）让连接本身失败
    const real = AiaoRx.prototype.connect;
    const spy = vi.spyOn(AiaoRx.prototype, 'connect').mockImplementation(function (this: AiaoRx, ...args) {
      if (this.getPlugins('search').length === 0) return Promise.reject(new Error('disk full'));
      return real.apply(this, args);
    });
    try {
      await expect(openTeamDatabase(create, scope, identity, grantsSession(scope).session)).rejects.toThrow(
        'backfill failed'
      );
      expect(calls).toEqual([{}, { search: false }]);
    } finally {
      spy.mockRestore();
    }
  });

  it('工厂没装搜索插件：不重开，写明搜索暂不可用（没有装上搜索）', async () => {
    const { create, calls } = searchFactory(null);
    const database = await open(create);
    expect(calls).toEqual([{}]);
    expect(database.search).toEqual({ state: 'unavailable', reason: null });
  });

  it('AC#6 建立索引期间：带搜索打开的连接进行中时为「正在为搜索建立索引」，连接结束（成功或失败）后复位，并通知订阅者', async () => {
    const seen: boolean[] = [];
    const unsubscribe = teamSearchIndexing.subscribe(() => seen.push(teamSearchIndexing.value));
    try {
      expect(teamSearchIndexing.value).toBe(false);
      await open(searchFactory(aiaoRxPluginSearch).create);
      expect(teamSearchIndexing.value).toBe(false);
      await open(searchFactory(failingSearch).create);
      expect(teamSearchIndexing.value).toBe(false);
      expect(seen).toEqual([true, false, true, false]);
    } finally {
      unsubscribe();
    }
  });
});
