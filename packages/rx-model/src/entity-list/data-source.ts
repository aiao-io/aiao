import { calculateOrderBy, isEntityMatchWhere, type RuleGroup } from '@aiao/rx';
import { isPromise } from '@aiao/utils';
import { actionsColumn, buildPropertyColumn, parsePropertyColumnValue } from '../entity-table/columns/column-utils.js';
import type { BatchChangeItem, EntityTableRecord } from '../entity-table/interfaces.js';
import { modelText, type ModelI18n } from '../i18n.js';
import type { FieldMetadata } from '../query-builder/models/query-builder-state.js';
import { buildListViewOrderBy, type ListViewState } from './list-view.js';
import type { FilterQuery } from './types.js';

/**
 * 由服务端查询和分页的数据源（US-551）。
 *
 * @remarks
 * 给出时 `records` 是按当前条件已经取到的行，列表原样显示：筛选条件交给 `load`，不在内存里再筛；
 * 也不提供排序与分组，只排已取到的行会让人误以为排的是全部。
 * 数据的固定范围（如只看某个组织）由宿主写进自己的 `load`；同时给列表传非空的 `fixedQuery` 会抛错。
 */
export interface EntityListRemote {
  /** 还有没取到的行。为真时计数写「已加载」、旁边有「加载更多」，触底也继续取；为假时计数是总数。 */
  readonly hasMore: boolean;
  /** 正在取下一页。首次加载与换条件重取用数据源的 `loading`。 */
  readonly loadingMore: boolean;
  /**
   * 按条件从头取。列表显示时以初始条件调用一次，之后条件变化、点刷新或重试时再调用；
   * 条件一时交不出去的（见 `flatFilter`），交得出去时补上这一次。
   * 先后两次的结果可能乱序到达，宿主只采用最后一次的。
   */
  readonly load: (query: FilterQuery) => void;
  /**
   * 触底、点「加载更多」或续取失败后重试时取下一页；`hasMore` 为假、`loading` 或 `loadingMore` 为真时不会调用。
   * `load` 失败后（数据源有 `error`）也不会调用，要等重新 `load` 成功：保留的旧行不一定符合当前条件。
   */
  readonly loadMore: () => void;
}

/**
 * 独立实体列表数据源。宿主以新快照发布投影和权限，命令始终由宿主执行。
 *
 * @remarks
 * 每次发布新快照时，`fields`、`filterFields`、`formatters`、`align`、`editable` 与 `update`、`remove`、`canDelete`、
 * `view` 没变就要沿用同一个引用（对象本身也算，不只是里面的函数）：列表按引用判断它们变没变，
 * 每次新建会让表格每取一页都重建一遍列。
 */
export interface EntityListDataSource {
  /** 实体标题。 */
  readonly displayName: string;
  /** 按默认顺序公开的字段；没有 `filterFields` 时查询构造器也用它。 */
  readonly fields: readonly FieldMetadata[];
  /** 查询构造器的字段，用于能查的与显示的不是同一组时（US-551）；空数组表示没有能查的，不出筛选入口（US-552）。 */
  readonly filterFields?: readonly FieldMetadata[];
  /**
   * 筛选条件平铺（US-551）：只用「且」连接、不分组，同一字段的同一操作符只能出现一次；只有一项条件时用「或」也算平铺。
   * 服务端以具名参数接收条件时用，保证 `load` 收到的条件都表达得出来：
   * 初始条件不是平铺的，或用了 `filterFields`（没给时是 `fields`）里没有的字段、字段不允许的操作符时，
   * 列表不取数，在顶部说明原因，用户清除或改好筛选后再取；字段晚到时，到了以后取一次。条件的值不检查。
   */
  readonly flatFilter?: boolean;
  /** 服务端查询与分页；不给时 `records` 是完整的本机投影。 */
  readonly remote?: EntityListRemote;
  /** 重新取一次完整的投影，给出时工具栏有刷新（US-551）；有 `remote` 时列表自己按当前条件重取，不用给。 */
  readonly refresh?: () => void;
  /** 最近一次取数失败的说明，连同「重试」显示在列表顶部（US-551）；成功或重取后由宿主清掉。 */
  readonly error?: string;
  /** 首次加载中，显示表头和加载提示，暂不显示空态。 */
  readonly loading?: boolean;
  /** 完整的本机投影，按默认顺序排列；有 `remote` 时是已经取到的行。 */
  readonly records: readonly (EntityTableRecord & { readonly id: string })[];
  /**
   * 仅改变单元格展示，查询和排序仍使用原始值；第二个参数是整行，显示依赖其他字段时用（US-552），例如金额按币种。
   * 按这个字段分组时，标题用组内各行共同的显示文字；各行不一致（同额不同币种）时用原值。
   */
  readonly formatters?: Readonly<Record<string, (value: unknown, record: EntityTableRecord) => string>>;
  /** 列头与单元格的水平对齐（US-552），缺省居左；金额、数量这类要上下比较的列给 `right`。 */
  readonly align?: Readonly<Record<string, 'left' | 'center' | 'right'>>;
  /** 允许行内编辑的字段。 */
  readonly editable?: readonly string[];
  /** 按行决定能否编辑。 */
  readonly canEdit?: (id: string) => boolean;
  /** 按行决定能否删除。 */
  readonly canDelete?: (id: string) => boolean;
  /**
   * 打开业务详情；不给时行内没有查看入口。
   * 只有返回 Promise 时列表才管焦点：Promise 完成即视为详情已关闭，焦点放回这一行。
   * 打开后就完成的异步函数不要直接返回它的 Promise，否则焦点会从刚打开的详情里被拿走；其他返回值都忽略。
   */
  readonly view?: (id: string) => unknown;
  /** 打开新增表单。 */
  readonly create?: () => void;
  /** 写入一行的字段补丁。 */
  readonly update?: (id: string, changes: Readonly<Record<string, unknown>>) => Promise<void>;
  /** 在标准确认对话框确认之后执行删除。 */
  readonly remove?: (id: string) => Promise<void>;
  /** 这个数据源自己的撤销与重做。 */
  readonly history?: {
    readonly undoCount: number;
    readonly redoCount: number;
    undo(): void;
    redo(): void;
  };
}

const writable = (source: EntityListDataSource, id: string) => !!source.update && !!source.canEdit?.(id);

const fieldOptions = (labels: Readonly<Record<string, string>>) =>
  Object.fromEntries(Object.entries(labels).map(([value, label]) => [value, { label }]));

/**
 * 外部只读（US-542）下的数据源：去掉新增、写入与删除，其余原样保留。
 *
 * @param source 宿主给的数据源
 * @returns 同一份投影与查看入口；表格据此把每一行标成只读、操作列只剩查看、不出新增
 */
export function readOnlyEntityListSource(source: EntityListDataSource): EntityListDataSource {
  return { ...source, create: undefined, update: undefined, remove: undefined };
}

/**
 * 列表实际使用的数据源：核对入参能不能一起用，外部只读时去掉写入口。三端都从它取数据源，先于第一次取数。
 *
 * @param source 宿主给的数据源；没有时交回 `undefined`
 * @param inputs 列表的入参
 * @param inputs.readOnly 外部只读（US-542）
 * @param inputs.fixedQuery 固定查询条件
 * @returns 可以取数与渲染的数据源；不是外部只读时就是宿主给的那一个
 * @throws 数据源带 `remote` 又给了非空的 `fixedQuery`：列表不把固定条件交给服务端，静默忽略会多显示数据
 */
export function resolveEntityListSource(
  source: EntityListDataSource | undefined,
  inputs: { readonly readOnly?: boolean; readonly fixedQuery?: FilterQuery }
): EntityListDataSource | undefined {
  if (source?.remote && inputs.fixedQuery?.rules.length)
    throw new Error(
      'EntityList does not accept fixedQuery together with dataSource.remote: apply the fixed scope in remote.load'
    );
  return source && inputs.readOnly ? readOnlyEntityListSource(source) : source;
}

/** 按公开字段生成表格列，复用标准编辑器、剪贴板守卫与键盘操作。 */
export function sourceListColumns(source: EntityListDataSource, i18n?: ModelI18n) {
  const columns = source.fields.map(field => {
    const column = buildPropertyColumn({
      field: field.name,
      title: field.displayName,
      type: field.type,
      enumValues: field.enum?.map(String),
      nullable: field.nullable,
      options: field.enumLabels && fieldOptions(field.enumLabels),
      readonly: !source.update || !source.editable?.includes(field.name),
      sort: !source.remote
    });
    const format = source.formatters?.[field.name];
    // 分组行不是数据：只剩一列时 VTable 会把分组标题写进这一列的字段，只看有没有值拦不住
    if (format)
      column.fieldFormat = (record: EntityTableRecord) =>
        record['vtableMerge'] || record[field.name] == null ? '' : format(record[field.name], record);
    const textAlign = source.align?.[field.name];
    if (textAlign) Object.assign(column, { style: { textAlign }, headerStyle: { textAlign } });
    return column;
  });
  if (!source.view && !source.remove) return columns;
  columns.push(
    actionsColumn(
      modelText('common.actions', undefined, i18n),
      modelText('common.delete', undefined, i18n),
      row => !!source.remove && !!source.canDelete?.(String(row['id'])),
      source.view && modelText('common.view', undefined, i18n)
    )
  );
  return columns;
}

/** 列定义用到的数据源成员；其余的（行、加载状态、筛选）变化时列不变。 */
const COLUMN_KEYS = ['fields', 'formatters', 'align', 'editable', 'update', 'remove', 'canDelete', 'view'] as const;

/**
 * 两份快照生成的表格列是否相同。
 *
 * @remarks 每取一页宿主都会发布新快照；列没变就沿用原来的列定义，表格不用重建列，手动调过的列宽和滚动位置都保留。
 */
export function sameSourceColumns(
  previous: EntityListDataSource | undefined,
  next: EntityListDataSource | undefined
): boolean {
  if (!previous || !next) return previous === next;
  return !previous.remote === !next.remote && COLUMN_KEYS.every(key => previous[key] === next[key]);
}

/** 在完整投影上分别应用固定条件和用户条件，保留各自的组合逻辑；服务端查询的行原样返回。 */
export function projectEntityList(
  source: EntityListDataSource,
  view: ListViewState,
  query?: FilterQuery,
  fixed?: FilterQuery
): EntityTableRecord[] {
  const project = (row: EntityListDataSource['records'][number]) => ({ ...row, _readonly: !writable(source, row.id) });
  if (source.remote) return source.records.map(project);
  const filters = [fixed, query].filter(filter => filter?.rules.length);
  const rows = source.records
    .filter(row => filters.every(filter => isEntityMatchWhere(row, filter as RuleGroup<Record<string, unknown>>)))
    .map(project);
  return view.groupBy || view.sorts.length ? calculateOrderBy(rows, buildListViewOrderBy(view, undefined)) : rows;
}

/** 单元格与粘贴共用的命令入口，忽略未授权行和模型没有开放的字段。 */
export async function updateSourceRows(
  source: EntityListDataSource,
  mutations: readonly BatchChangeItem[]
): Promise<void> {
  if (!source.update) return;
  const allowed = source.fields.filter(field => source.editable?.includes(field.name));
  const ids = new Set(source.records.map(row => row.id));
  for (const { recordId, changes } of mutations) {
    if (!ids.has(recordId) || !writable(source, recordId)) continue;
    const patch = Object.fromEntries(
      allowed
        .filter(field => Object.hasOwn(changes, field.name))
        .map(field => [field.name, parsePropertyColumnValue(field.type, changes[field.name])])
    );
    if (Object.keys(patch).length) await source.update(recordId, patch);
  }
}

/**
 * 打开一行的业务详情。
 *
 * @param source 列表实际使用的数据源
 * @param id 行的主键
 * @returns `view` 返回 Promise 时等它完成，交回 `true`，这时该把焦点放回原行；否则交回 `false`
 */
export async function viewSourceRow(source: EntityListDataSource, id: string): Promise<boolean> {
  const closed = source.view?.(id);
  if (!isPromise(closed)) return false;
  await closed;
  return true;
}
