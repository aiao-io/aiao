/**
 * 三个最小示例共用的文章数据源与字段（US-403 AC#18）。
 *
 * 只从公开入口取：`@aiao/rx` 的规则匹配与排序，`@aiao/rx-model/headless` 的控制器类型。
 * 数据放在内存数组里，筛选与排序用 `isEntityMatchWhere` / `calculateOrderBy`，与 SQL 适配器同一套查询语义；
 * 换成真实仓库时只改 `load` 与三个写入回调。
 */
import { calculateOrderBy, isEntityMatchWhere, type OrderBy, type RuleGroup } from '@aiao/rx';
import type {
  EntityInstance,
  EntityListControllerOptions,
  FieldMetadata,
  FormFieldConfig
} from '@aiao/rx-model/headless';

/** 列表里的一篇文章。 */
export interface Article extends EntityInstance {
  title: string;
  views: number;
}

interface ArticleRow {
  id: string;
  title: string;
  views: number;
}

const rows: ArticleRow[] = [
  { id: 'a1', title: 'Alpha', views: 10 },
  { id: 'a2', title: 'Bravo', views: 20 },
  { id: 'a3', title: 'Charlie', views: 30 }
];
let sequence = rows.length;

const removeRow = (id: string): void => {
  const index = rows.findIndex(row => row.id === id);
  if (index !== -1) rows.splice(index, 1);
};

const toArticle = (row: ArticleRow): Article => ({
  ...row,
  save: async () => undefined,
  remove: async () => removeRow(row.id)
});

/** 表单与详情的字段。 */
export const articleFields: FormFieldConfig[] = [
  { field: 'title', displayName: '标题', type: 'string', required: true },
  { field: 'views', displayName: '浏览量', type: 'integer' }
];

/** 新建表单的基线。 */
export const blankArticle = { title: '', views: 0 };

/** 查询构建器的字段。 */
export const queryFields: FieldMetadata[] = [
  { name: 'title', displayName: '标题', type: 'string' },
  { name: 'views', displayName: '浏览量', type: 'number' }
];

/** 示例只放三个常用操作符；完整列表可从 `getDefaultOperatorRegistry().getForField(field)` 取。 */
export const queryOperators = ['=', 'contains', '>='] as const;

/** 规则值：数值字段把能解析的文本转成数字，其余原样交给校验。 */
export function toQueryValue(fieldName: string, text: string): unknown {
  const numeric = queryFields.find(field => field.name === fieldName)?.type === 'number';
  return numeric && text.trim() !== '' && !Number.isNaN(Number(text)) ? Number(text) : text;
}

/** 列表数据源：未按列排序时按标题升序。 */
export const articleSource: EntityListControllerOptions<Article> = {
  pageSize: 20,
  load({ query, sorts }) {
    const where = (query as RuleGroup | undefined) ?? { combinator: 'and', rules: [] };
    const orderBy: OrderBy[] = sorts.length > 0 ? [...sorts] : [{ field: 'title', sort: 'asc' }];
    const matched = calculateOrderBy(
      rows.filter(row => isEntityMatchWhere(row, where)),
      orderBy
    );
    return { records: matched.map(toArticle), total: matched.length };
  },
  onCreate(data) {
    const row: ArticleRow = { id: `a${++sequence}`, title: String(data['title']), views: Number(data['views'] ?? 0) };
    rows.push(row);
    return toArticle(row);
  },
  onUpdate(record, changes) {
    const row = rows.find(item => item.id === record.id);
    if (!row) throw new Error(`Unknown article: ${record.id}`);
    Object.assign(row, changes);
    return toArticle(row);
  },
  onDelete(record) {
    removeRow(record.id);
  }
};
