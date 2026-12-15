import { afterEach, describe, expect, it } from 'vitest';
import {
  forgetRecordLists,
  recordFilterParamLimit,
  recordIdsFilter,
  recordListOf,
  recordListSearch,
  showAllSearch
} from './record-filter.js';

/** 生成 count 个记录标识。 */
function ids(count: number, prefix = 'record'): string[] {
  return Array.from({ length: count }, (_, index) => `${prefix}-${index}`);
}

describe('按记录标识清单跳到实体页（ADMIN-US-238 AC#5、AC#10）', () => {
  afterEach(() => forgetRecordLists());

  it('筛选条件按记录标识只看这些记录，与实体列表的筛选同一种形状', () => {
    expect(recordIdsFilter(['a', 'b'])).toEqual({
      combinator: 'and',
      rules: [{ field: 'id', operator: 'in', value: ['a', 'b'] }]
    });
  });

  it('编码后不超过阈值时放进地址的 filter 参数，原样解码回筛选条件；实体页读不到暂存清单', () => {
    const search = recordListSearch(['a', 'b']);
    const params = new URLSearchParams(search);
    expect(search.startsWith('?filter=')).toBe(true);
    expect(JSON.parse(params.get('filter') ?? '')).toEqual(recordIdsFilter(['a', 'b']));
    expect(recordListOf(search)).toEqual({ kind: 'none' });
  });

  it('超过阈值时暂存清单、地址只带一个键；实体页读出同一份清单，「显示全部」去掉这个键并保留其余参数', () => {
    const many = ids(400);
    expect(encodeURIComponent(JSON.stringify(recordIdsFilter(many))).length).toBeGreaterThan(recordFilterParamLimit);
    const search = recordListSearch(many, () => 'key-1');
    expect(search).toBe('?records=key-1');
    expect(recordListOf(`${search}&tab=1`)).toEqual({ kind: 'list', ids: many, filter: recordIdsFilter(many) });
    expect(showAllSearch(`${search}&tab=1`)).toBe('?tab=1');
    expect(showAllSearch(search)).toBe('');
    // 按名取参数的对象（URLSearchParams、Angular 的 ParamMap）同样可读
    expect(recordListOf(new URLSearchParams(search))).toMatchObject({ kind: 'list', ids: many });
  });

  it('阈值是编码后的字符数：恰好等于阈值仍放进地址，多一个字符就暂存', () => {
    const base = encodeURIComponent(JSON.stringify(recordIdsFilter(['']))).length;
    const fits = recordFilterParamLimit - base;
    expect(recordListSearch(['x'.repeat(fits)]).startsWith('?filter=')).toBe(true);
    expect(recordListSearch(['x'.repeat(fits + 1)], () => 'key-2')).toBe('?records=key-2');
  });

  it('刷新后（本页内存里已没有这份清单）读出已失效，不报错', () => {
    recordListSearch(ids(400), () => 'key-3');
    forgetRecordLists();
    expect(recordListOf('?records=key-3')).toEqual({ kind: 'expired' });
  });

  it('同一份清单可以反复读取（重复渲染不会丢）；暂存只留最近 20 份，更早的读出已失效', () => {
    for (let index = 0; index < 21; index++) recordListSearch(ids(400, `r${index}`), () => `key-${index}`);
    expect(recordListOf('?records=key-20')).toMatchObject({ kind: 'list' });
    expect(recordListOf('?records=key-20')).toMatchObject({ kind: 'list' });
    expect(recordListOf('?records=key-1')).toMatchObject({ kind: 'list' });
    expect(recordListOf('?records=key-0')).toEqual({ kind: 'expired' });
  });

  it('默认的键每次不同', () => {
    const first = recordListSearch(ids(400));
    const second = recordListSearch(ids(400));
    expect(first).not.toBe(second);
  });
});
