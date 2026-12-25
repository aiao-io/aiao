import { BehaviorSubject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLabels } from './labels.js';
import { assetEntities } from './team-entities.testing.js';
import { visibleWorkbenchEntities } from './workbench-overview.js';
import { workbenchRecordSource } from './workbench-palette.js';
import type { SearchHit, SearchPhase, WorkbenchSearchEngine, WorkbenchSearchHandle } from './workbench-search.js';

beforeEach(() => useLabels({ entity: entity => ({ Asset: '资产' })[entity] ?? entity, field: (_, __, d) => d }));
afterEach(() => useLabels(undefined));

const entities = visibleWorkbenchEntities(
  assetEntities,
  { namespaces: ['assets'], access: {} },
  {
    status: 'known',
    permissions: ['read']
  }
).filter(entity => entity.name !== 'AssetEvent');

/** 搜索来源的替身：setQuery 之后按 `answer` 结算（不给时停在 loading，模拟进行中的查询）。 */
function engine(answer?: { state: SearchPhase; hits?: SearchHit[] }) {
  const handles: { handle: WorkbenchSearchHandle; destroyed: boolean; queries: string[] }[] = [];
  const source: WorkbenchSearchEngine = {
    search: vi.fn((_query, options) => {
      expect(options.debounce).toBe(0);
      const state$ = new BehaviorSubject<SearchPhase>('idle');
      const results$ = new BehaviorSubject<readonly SearchHit[]>([]);
      const record = {
        destroyed: false,
        queries: [] as string[],
        handle: undefined as unknown as WorkbenchSearchHandle
      };
      record.handle = {
        results$,
        state$,
        error$: new BehaviorSubject<Error | undefined>(undefined),
        hasMore$: new BehaviorSubject(false),
        setQuery: query => {
          record.queries.push(query);
          state$.next('loading');
          if (!answer) return;
          results$.next(answer.hits ?? []);
          state$.next(answer.state);
        },
        loadMore: async () => undefined,
        destroy: () => {
          record.destroyed = true;
          state$.complete();
        }
      };
      handles.push(record);
      return record.handle;
    })
  };
  return { source, handles };
}

const hit = (entity: string, id: string, snippet: string): SearchHit => ({
  entity,
  collection: entity.toLowerCase(),
  id,
  matchedField: 'name',
  snippet
});

describe('命令面板的数据记录来源（ADMIN-US-247 AC#4）：工作台里只给当前分支的记录', () => {
  it('来源标识是 records；结果写明实体与命中字段，只列侧栏出现的实体，选中进入该实体在站点根下的页面；句柄用完即销毁', async () => {
    const { source, handles } = engine({
      state: 'success',
      hits: [hit('Asset', 'a1', '办公桌'), hit('AssetEvent', 'e1', '办公室维修')]
    });
    const navigate = vi.fn();
    const records = workbenchRecordSource({
      engine: source,
      entities,
      navigate,
      groupLabelKey: 'palette.group.records'
    });
    expect(records).toMatchObject({ id: 'records', groupLabelKey: 'palette.group.records', minQueryLength: 1 });
    const items = await records.search('办公', new AbortController().signal);
    expect(items.map(item => [item.label, item.sublabel])).toEqual([['办公桌', '资产 · 名称']]);
    expect(items[0].id).toBe('record:asset:a1');
    void items[0].run();
    expect(navigate).toHaveBeenCalledWith('/entities/assets/Asset');
    expect(handles[0].queries).toEqual(['办公']);
    expect(handles[0].destroyed).toBe(true);
  });

  it('AC#5 查询进行中被中止（切换分支、进入本机库子树时注销来源）：句柄销毁，返回空结果，不报错', async () => {
    const { source, handles } = engine();
    const records = workbenchRecordSource({ engine: source, entities, navigate: vi.fn() });
    const controller = new AbortController();
    const pending = records.search('办公', controller.signal);
    controller.abort();
    await expect(pending).resolves.toEqual([]);
    expect(handles[0].destroyed).toBe(true);
  });

  it('已经中止的查询不建句柄；查询失败时抛出（面板写明失败）；没有命中或查询词不可编译时为空', async () => {
    const aborted = new AbortController();
    aborted.abort();
    const idle = engine({ state: 'idle' });
    expect(
      await workbenchRecordSource({ engine: idle.source, entities, navigate: vi.fn() }).search('x', aborted.signal)
    ).toEqual([]);
    expect(idle.handles).toHaveLength(0);
    expect(
      await workbenchRecordSource({ engine: idle.source, entities, navigate: vi.fn() }).search(
        '!',
        new AbortController().signal
      )
    ).toEqual([]);
    const failed = engine({ state: 'error' });
    await expect(
      workbenchRecordSource({ engine: failed.source, entities, navigate: vi.fn() }).search(
        'x',
        new AbortController().signal
      )
    ).rejects.toThrow('记录搜索失败');
    expect(failed.handles[0].destroyed).toBe(true);
  });
});
