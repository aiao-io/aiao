/** 独立数据源的取数命令与取数状态：三端共用同一套判断，端内只接线（US-551）。 */
import { modelText, type ModelI18n } from '../i18n.js';
import { createValidationService, type ValidationGroupInput } from '../query-builder/services/validation.service.js';
import type { EntityListDataSource } from './data-source.js';
import type { FilterQuery } from './types.js';

/** 说明字段或操作符不被接受的校验规则；其余规则管的是值填没填对，不影响条件能不能交出去。 */
const SCHEMA_RULES: ReadonlySet<string> = new Set(['fieldExists', 'operatorTypeMatch']);

/**
 * 平铺的服务端数据源表达不了当前条件的原因：不是平铺的，或有它不认识的字段、字段不允许的操作符；表达得了时没有。
 *
 * @remarks 查询构造器给不出这样的条件，它只来自宿主传入的初始条件。完整投影在内存里筛，任何条件都能算。
 */
function unsupportedFilter(source: EntityListDataSource, query: FilterQuery, i18n?: ModelI18n): string | undefined {
  if (!source.remote || !source.flatFilter) return undefined;
  const fields = new Map((source.filterFields ?? source.fields).map(field => [field.name, field]));
  const group = query as ValidationGroupInput;
  const validation = createValidationService({ i18n });
  const [flat] = validation.validateFlat(group, fields).errors ?? [];
  const schema = validation.validateGroup(group, fields).errors?.find(error => SCHEMA_RULES.has(error.rule));
  return (flat ?? schema)?.message;
}

/** 独立数据源的取数命令，由 {@link createEntityListSourceFetcher} 创建。每个动作都传入此刻的数据源快照与已应用的条件。 */
export interface EntityListSourceFetcher {
  /** 从头取：服务端数据源按条件重新 `load`，完整投影由宿主 `refresh`。 */
  load(source: EntityListDataSource, query: FilterQuery): void;
  /** 取下一页；没有下一页、正在取首页或下一页、最近一次从头取失败时不发出。 */
  loadMore(source: EntityListDataSource, query: FilterQuery): void;
  /** 失败后重试：重发最近一次发出的那种请求；已经没有下一页时从头取。 */
  retry(source: EntityListDataSource, query: FilterQuery): void;
}

/**
 * 创建一个列表的取数命令：它记住最近一次发出的是 `load` 还是 `loadMore`。
 *
 * @remarks 数据源标了 `flatFilter` 而条件不是平铺的，或用了它没有的字段、操作符，三个动作都不发出，
 * 原因见 {@link deriveEntityListSourceState} 的 `error`。
 * @returns 与列表同寿命的取数命令
 */
export function createEntityListSourceFetcher(): EntityListSourceFetcher {
  let paging = false;
  const load = (source: EntityListDataSource, query: FilterQuery): void => {
    if (unsupportedFilter(source, query)) return;
    paging = false;
    if (source.remote) source.remote.load(query);
    else source.refresh?.();
  };
  const loadMore = (source: EntityListDataSource, query: FilterQuery): void => {
    const { remote } = source;
    if (!remote?.hasMore || remote.loadingMore || source.loading || unsupportedFilter(source, query)) return;
    // 从头取失败时留下的是上一次条件的行，续取会在后面接上不属于当前条件的行
    if (source.error && !paging) return;
    paging = true;
    remote.loadMore();
  };
  return {
    load,
    loadMore,
    retry: (source, query) => (paging && source.remote?.hasMore ? loadMore(source, query) : load(source, query))
  };
}

/** 独立数据源此刻的取数状态，由 {@link deriveEntityListSourceState} 派生。 */
export interface EntityListSourceState {
  /** 显示在列表顶部的原因：条件交不出去，或宿主给的取数失败说明。 */
  readonly error?: string;
  /** 正在从头取。 */
  readonly loading: boolean;
  /**
   * 当前条件能不能交给服务端；不是服务端数据源时为假。
   * 列表在条件变化，或它从假变真（条件用到的字段晚到）时从头取一次。
   */
  readonly canLoad: boolean;
  /** 能不能重新取：为真时工具栏有刷新，出错时有重试。 */
  readonly canRefresh: boolean;
  /** 服务端数据源的计数文案；完整投影，或还不知道有多少行时为空字符串。 */
  readonly countText: string;
  /** 「加载更多」按钮：没有下一页或出错时隐藏，正在取数时停用。 */
  readonly loadMore: 'hidden' | 'ready' | 'busy';
  /** 「加载更多」隐藏时，原来停在它上面的焦点交给谁：有「重试」就给它，否则给表格的当前行。 */
  readonly loadMoreFallback: 'retry' | 'row';
  /** 一行都没有时能不能断定是没有数据：出错或还有下一页时不能。 */
  readonly knownEmpty: boolean;
}

/**
 * 派生独立数据源的取数状态，供工具栏、错误说明与空态使用。
 *
 * @param source 列表实际使用的数据源；不用独立数据源时为 `undefined`
 * @param query 已应用的筛选条件
 * @param rowCount 已经取到的行数
 * @param i18n 翻译运行时；缺省用内置中文目录
 * @returns 界面直接使用的状态
 */
export function deriveEntityListSourceState(
  source: EntityListDataSource | undefined,
  query: FilterQuery,
  rowCount: number,
  i18n?: ModelI18n
): EntityListSourceState {
  const remote = source?.remote;
  const reason = source && unsupportedFilter(source, query, i18n);
  const error = reason ? modelText('list.remote.unsupported', { reason }, i18n) : source?.error;
  const loading = !reason && !!source?.loading;
  const counted = !!remote && !loading && !(error && rowCount === 0);
  const paging = !!remote?.hasMore && !error;
  const canLoad = !!remote && !reason;
  const canRefresh = canLoad || (!reason && !!source?.refresh);
  return {
    error,
    loading,
    canLoad,
    canRefresh,
    countText:
      counted ? modelText(remote.hasMore ? 'list.remote.loaded' : 'list.remote.total', { count: rowCount }, i18n) : '',
    loadMore:
      !paging ? 'hidden'
      : loading || remote.loadingMore ? 'busy'
      : 'ready',
    loadMoreFallback: error && canRefresh ? 'retry' : 'row',
    knownEmpty: !error && !remote?.hasMore
  };
}
