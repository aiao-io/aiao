import { calculateOrderBy, isEntityMatchWhere, type RuleGroup } from '@aiao/rx';
import { actionsColumn, buildPropertyColumn, parsePropertyColumnValue } from '../entity-table/columns/column-utils.js';
import type { BatchChangeItem, EntityTableRecord } from '../entity-table/interfaces.js';
import { modelText, type ModelI18n } from '../i18n.js';
import type { FieldMetadata } from '../query-builder/models/query-builder-state.js';
import { buildListViewOrderBy, type ListViewState } from './list-view.js';
import type { FilterQuery } from './types.js';

/** 独立实体列表数据源。宿主以新快照发布投影和权限，命令始终由宿主执行。 */
export interface EntityListDataSource {
  /** 实体标题。 */
  readonly displayName: string;
  /** 按默认顺序公开的字段，查询构造器与表格共用。 */
  readonly fields: readonly FieldMetadata[];
  /** 首次加载中，显示表头和加载提示，暂不显示空态。 */
  readonly loading?: boolean;
  /** 完整的本机投影，按默认顺序排列。 */
  readonly records: readonly (EntityTableRecord & { readonly id: string })[];
  /** 仅改变单元格展示，查询和排序仍使用原始值。 */
  readonly formatters?: Readonly<Record<string, (value: unknown) => string>>;
  /** 允许行内编辑的字段。 */
  readonly editable?: readonly string[];
  /** 按行决定能否编辑。 */
  readonly canEdit?: (id: string) => boolean;
  /** 按行决定能否删除。 */
  readonly canDelete?: (id: string) => boolean;
  /** 打开业务详情。 */
  readonly view: (id: string) => void;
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

/**
 * 外部只读（US-542）下的数据源：去掉新增、写入与删除，其余原样保留。
 *
 * @param source 宿主给的数据源
 * @returns 同一份投影与查看入口；表格据此把每一行标成只读、操作列只剩查看、不出新增
 */
export function readOnlyEntityListSource(source: EntityListDataSource): EntityListDataSource {
  return { ...source, create: undefined, update: undefined, remove: undefined };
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
      readonly: !source.update || !source.editable?.includes(field.name)
    });
    const format = source.formatters?.[field.name];
    if (format)
      column.fieldFormat = (record: EntityTableRecord) =>
        record[field.name] == null ? '' : format(record[field.name]);
    return column;
  });
  columns.push(
    actionsColumn(
      modelText('common.actions', undefined, i18n),
      modelText('common.delete', undefined, i18n),
      row => !!source.remove && !!source.canDelete?.(String(row['id'])),
      modelText('common.view', undefined, i18n)
    )
  );
  return columns;
}

/** 在完整投影上分别应用固定条件和用户条件，保留各自的组合逻辑。 */
export function projectEntityList(
  source: EntityListDataSource,
  view: ListViewState,
  query?: FilterQuery,
  fixed?: FilterQuery
): EntityTableRecord[] {
  const filters = [fixed, query].filter(filter => filter?.rules.length);
  const rows = source.records
    .filter(row => filters.every(filter => isEntityMatchWhere(row, filter as RuleGroup<Record<string, unknown>>)))
    .map(row => ({ ...row, _readonly: !writable(source, row.id) }));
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
