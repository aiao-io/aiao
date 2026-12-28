import { afterEach, describe, expect, it } from 'vitest';
import { appLocalData, registerAppLocalData, unpushedAppData } from './app-local-data.js';
import { recordStock, registerStock } from './app-local-data.testing.js';
import { registerMessages, tx, useTranslation } from './translate.js';

/** 内存里的 `localStorage`。 */
function memory(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    key: index => [...items.keys()][index] ?? null,
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: key => void items.delete(key),
    clear: () => items.clear()
  };
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  useTranslation(undefined);
});

describe('应用自己的本机数据（ADMIN-US-284 AC#11、AC#12）', () => {
  it('没有登记时什么都没有；登记之后按账号与工作台汇总未推送的操作，没有未推送的不列', () => {
    const storage = memory();
    recordStock(storage, { userId: 'alice', teamId: 'team', appId: 'app' }, 2);
    recordStock(storage, { userId: 'alice', teamId: 'team', appId: 'other' }, 5);
    recordStock(storage, { userId: 'bob', teamId: 'team', appId: 'app' }, 7);
    recordStock(storage, { userId: 'carol', teamId: 'team', appId: 'app' }, 0);
    expect(unpushedAppData(storage, 'alice')).toEqual([]);
    cleanups.push(registerStock());
    expect(unpushedAppData(storage, 'alice').map(item => [item.data.key, item.unpushed])).toEqual([['stock', 7]]);
    expect(unpushedAppData(storage, 'alice', { teamId: 'team', appId: 'app' })[0].unpushed).toBe(2);
    expect(unpushedAppData(storage, 'carol')).toEqual([]);
  });

  it('同一个标识再次登记时换成新的，先前那份的取消登记不动它；标识不合格时报错', () => {
    const first = registerStock();
    cleanups.push(registerStock());
    first();
    expect(appLocalData().map(data => data.key)).toEqual(['stock']);
    expect(() => registerAppLocalData({ ...appLocalData()[0], key: 'Stock 1' })).toThrow('app local data "Stock 1"');
  });

  it('应用的词条登记之后 tx() 才交给应用翻译；没有登记的原样显示', () => {
    useTranslation((key, values) => `${key}/${values['v0'] ?? ''}`);
    expect(tx('库存：{v0} 条未推送的盘点', { v0: 3 })).toBe('库存：3 条未推送的盘点');
    registerMessages({ '库存：{v0} 条未推送的盘点': 'Stock: {v0} unpushed counts' });
    expect(tx('库存：{v0} 条未推送的盘点', { v0: 3 })).toBe('collaboration.库存：{v0} 条未推送的盘点/3');
  });
});
