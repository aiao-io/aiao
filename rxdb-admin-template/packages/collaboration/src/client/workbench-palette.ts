/**
 * 命令面板在工作台里的数据记录来源（ADMIN-US-247 AC#4、AC#5）：三端同一个函数，由工作台布局在工作台副本打开之后登记、切换分支后重新登记、
 * 离开工作台（进入本机库子树、卸载）时注销。菜单分组读外壳当前的菜单（工作台侧栏），本来源只给当前分支的记录。
 *
 * @remarks
 * 来源标识是 `records`，与本机库子树里的同名来源互斥（平台 `PaletteController.registerSource()` 对已注册的标识抛错）。注销会中止进行中的
 * 查询：查询的 `signal` 中止即销毁搜索句柄、返回空结果。选中一条记录进入该实体在站点根下的页面（结果行直接打开某条记录不在本轮）。
 */
import { getEntityMetadata, type RxDB } from '@aiao/rxdb';
import { filter, firstValueFrom, type Observable } from 'rxjs';
import { declaredFieldText, entityText } from './labels.js';
import type { SyncWorkbench } from './sync-workbench.js';
import { tx } from './translate.js';
import {
  entityPagePath,
  visibleWorkbenchEntities,
  type WorkbenchEntity,
  type WorkbenchEntityVisibility
} from './workbench-overview.js';
import type { SearchHit, WorkbenchSearchEngine } from './workbench-search.js';

/** 一条记录（平台 `PaletteItem` 的子集）。 */
export interface WorkbenchPaletteItem {
  readonly id: string;
  readonly label: string;
  readonly sublabel: string;
  readonly run: () => void;
}

/** 数据记录来源（平台 `PaletteSource` 的异步源形状）。 */
export interface WorkbenchRecordSource {
  readonly id: 'records';
  readonly groupLabelKey?: string;
  readonly minQueryLength: number;
  readonly search: (query: string, signal: AbortSignal) => Promise<readonly WorkbenchPaletteItem[]>;
}

/** 命令面板里每次最多列出的记录数。 */
const maxRecords = 8;

/**
 * 工作台副本里的搜索来源：装了搜索插件时就是副本本身（插件在它上面挂 `search()`）；没装（搜索的安装失败后不带搜索重开）时为 null。
 *
 * @param rxdb - 工作台副本
 * @returns 搜索来源；不可用时为 null
 */
export function workbenchSearchEngine(rxdb: RxDB): WorkbenchSearchEngine | null {
  return rxdb.getPlugins('search').length ? (rxdb as unknown as WorkbenchSearchEngine) : null;
}

/**
 * 工作台的数据记录来源。
 *
 * @param input - 搜索来源（{@link workbenchSearchEngine}）、出现的实体、导航，以及宿主的分组标题翻译键
 * @returns 交给命令面板登记的来源
 */
export function workbenchRecordSource(input: {
  readonly engine: WorkbenchSearchEngine;
  readonly entities: readonly WorkbenchEntity[];
  readonly navigate: (path: string) => void;
  readonly groupLabelKey?: string;
}): WorkbenchRecordSource {
  const { engine, entities, navigate } = input;
  return {
    id: 'records',
    ...(input.groupLabelKey === undefined ? {} : { groupLabelKey: input.groupLabelKey }),
    minQueryLength: 1,
    search: async (query, signal) => {
      if (signal.aborted) return [];
      const handle = engine.search('', { debounce: 0, pageSize: maxRecords, snippetLength: 48 });
      const abandon = () => handle.destroy();
      signal.addEventListener('abort', abandon, { once: true });
      try {
        // 零防抖下 setQuery 同步开查：可编译的查询停在 loading；不可编译的回到 idle 且不再发射。中止会销毁句柄、完成状态流——
        // 没有终态即中止，返回空结果
        handle.setQuery(query);
        const settled = await firstValueFrom(handle.state$.pipe(filter(state => state !== 'loading')), {
          defaultValue: 'idle' as const
        });
        if (settled === 'error') throw new Error(tx('记录搜索失败'));
        if (settled !== 'success' || signal.aborted) return [];
        const results = await firstValueFrom(handle.results$);
        return results.flatMap(result => recordItem(entities, result, navigate));
      } finally {
        signal.removeEventListener('abort', abandon);
        handle.destroy();
      }
    }
  };
}

/**
 * 随当前库、分支、授权与语言登记命令面板的记录来源（ADMIN-US-247）。授权快照内容没有变化时保留来源与正在执行的查询。
 *
 * @param workbench - 当前布局使用的同步工作台
 * @param visibility - 与侧栏相同的实体范围
 * @param shell - 外壳的命令面板与语言状态
 * @param navigate - 打开实体页
 * @returns 解除订阅并注销记录来源的函数
 */
export function bindWorkbenchRecordSource(
  workbench: Pick<SyncWorkbench, 'access' | 'spaceDatabase' | 'state' | 'subscribe'>,
  visibility: WorkbenchEntityVisibility,
  shell: {
    readonly i18n: { readonly locale: string; readonly changes$: Observable<unknown> };
    readonly palette: { readonly registerSource: (source: WorkbenchRecordSource) => () => void };
  },
  navigate: (path: string) => void
): () => void {
  let active: { database: RxDB; key: string; unregister: () => void } | undefined;
  const update = () => {
    const database = workbench.spaceDatabase;
    const engine = database && workbenchSearchEngine(database);
    if (!database || !engine) {
      active?.unregister();
      active = undefined;
      return;
    }
    const grants = workbench.access;
    const key = JSON.stringify([workbench.state.branch?.id, grants.status, grants.permissions, shell.i18n.locale]);
    if (active?.database === database && active.key === key) return;
    active?.unregister();
    const entities = visibleWorkbenchEntities(database.config.entities, visibility, grants);
    const source = workbenchRecordSource({ engine, entities, navigate, groupLabelKey: 'palette.group.records' });
    active = { database, key, unregister: shell.palette.registerSource(source) };
  };
  const unsubscribe = workbench.subscribe(update);
  const language = shell.i18n.changes$.subscribe(update);
  update();
  return () => {
    language.unsubscribe();
    unsubscribe();
    active?.unregister();
  };
}

/** 一条命中换成面板里的一项：只列出现的实体；写明实体与命中字段，选中进入该实体在站点根下的页面。 */
function recordItem(
  entities: readonly WorkbenchEntity[],
  result: SearchHit,
  navigate: (path: string) => void
): WorkbenchPaletteItem[] {
  const entity = entities.find(candidate => candidate.name === result.entity);
  if (!entity) return [];
  const declared =
    getEntityMetadata(entity.type).propertyMap.get(result.matchedField)?.displayName ?? result.matchedField;
  const field = declaredFieldText(entity.name, result.matchedField, declared);
  return [
    {
      id: `record:${result.collection}:${result.id}`,
      label: result.snippet,
      sublabel: `${tx(entityText(entity.name))} · ${tx(field)}`,
      run: () => navigate(entityPagePath(entity))
    }
  ];
}
