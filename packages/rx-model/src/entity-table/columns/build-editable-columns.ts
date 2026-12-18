import type {
  AiaoRxGrantSnapshot,
  EntityMetadata,
  EntityPropertyMetadata,
  EntityRelationMetadata,
  FieldFormat,
  FieldOptions
} from '@aiao/rx';
import { PropertyType, RelationKind } from '@aiao/rx';
import type { ColumnDefine } from '@visactor/vtable/es/ts-types/index.js';
import { deriveRowCapabilities } from '../../entity-capabilities.js';
import type { RelatedEntityItem } from '../../entity-form/interfaces.js';
import { modelText, type ModelI18n } from '../../i18n.js';
import { localizeEntityMetadata } from '../../localized-metadata.js';
import { actionsColumn, buildPropertyColumn, formatDateValue, type KVSchemaEntry } from './column-utils.js';
import { COLUMN_HOST_READONLY_KEY, COLUMN_READONLY_KEY } from './column-writable.js';

/** 仅展示（不可编辑）的系统字段 */
export const DISPLAY_ONLY_FIELDS = new Set(['createdBy', 'updatedBy']);

/** 系统列（id / createdAt / updatedAt）的列级只读标记 */
const SYSTEM_COLUMN_READONLY = { [COLUMN_READONLY_KEY]: true } as const;

/** 只因宿主外部只读才不可编辑的列另带的标记（US-542） */
const HOST_READONLY_MARK = { [COLUMN_HOST_READONLY_KEY]: true } as const;

/** 跳过（不显示为独立列）的系统字段 */
export const SKIP_FIELDS = new Set(['id', 'createdAt', 'updatedAt']);

/** 关联实体候选 provider 工厂：根据外键字段和关联实体名返回 provider 函数 */
export type RelatedItemsProviderFactory = (
  fkField: string,
  relatedEntityName: string
) => (() => RelatedEntityItem[]) | undefined;

/** 构建可编辑列的选项 */
export interface BuildEditableColumnsOptions {
  /** 组件翻译与格式化运行时。 */
  i18n?: ModelI18n;
  /** 关联实体候选 provider 工厂（按外键字段与关联实体名返回 provider） */
  relatedItemsProviderFactory?: RelatedItemsProviderFactory;
  /** 操作列标题（默认「操作」） */
  actionsTitle?: string;
  /** 操作列最大宽度；初始宽度根据实际按钮内容自动计算。 */
  actionsMaxWidth?: ColumnDefine['maxWidth'];
  /** 删除按钮文案（默认「删除」） */
  deleteLabel?: string;
  /** 查看按钮文案（默认「查看」） */
  viewLabel?: string;
  /** 创建时间列标题（默认「创建时间」） */
  createdAtTitle?: string;
  /** 更新时间列标题（默认「更新时间」） */
  updatedAtTitle?: string;
  /** 实体所在的实例是只读的（`rx.readOnly`）：所有列都不可编辑，操作列只剩查看 */
  readOnly?: boolean;
  /** 宿主页面传入的外部只读（US-542）：与 {@link readOnly} 同样所有列不可编辑、操作列只剩查看 */
  hostReadOnly?: boolean;
  /**
   * 授权快照（`rx.grants.snapshot`，US-029）：规则形式的删除按行判定，见 {@link deriveRowCapabilities}
   *
   * @remarks
   * 没传时规则形式的行一律不出删除。快照变了要重新构建列，操作列才会按新快照出图标。
   */
  grants?: AiaoRxGrantSnapshot;
  /**
   * 本库所属的作用域键（`rx.grants.databaseScope`，US-039）：取库级作用域的实体的删除按它判，
   * 口径见 `EntityCapabilityContext.databaseScope`
   */
  databaseScope?: string;
}

function buildKeyValueSchema(prop: EntityPropertyMetadata): Record<string, KVSchemaEntry> {
  const schema: Record<string, KVSchemaEntry> = {};
  const properties = (
    prop as EntityPropertyMetadata & {
      properties?: ReadonlyArray<{
        name: string;
        displayName?: string;
        type: EntityPropertyMetadata['type'];
        required?: boolean;
        nullable?: boolean;
      }>;
    }
  ).properties;
  if (!properties) return schema;
  for (const p of properties) {
    schema[p.name] = {
      label: p.displayName,
      type: normalizeKVSchemaEntryType(p.type),
      required: p.required,
      nullable: p.nullable
    };
  }
  return schema;
}

/**
 * 将实体属性类型归一化为 keyValue Schema 值类型
 *
 * 仅 string / enum / uuid / number / integer / boolean / date 可直接映射，
 * 其余类型返回 undefined。
 *
 * @param type 实体属性类型（PropertyType 枚举值）
 * @returns 对应的 KVSchemaEntry 值类型；无法映射时返回 undefined
 */
export function normalizeKVSchemaEntryType(type: EntityPropertyMetadata['type']): KVSchemaEntry['type'] | undefined {
  switch (typeof type === 'string' ? type : String(type)) {
    case PropertyType.string:
    case PropertyType.enum:
    case PropertyType.uuid:
      return 'string';
    case PropertyType.number:
      return 'number';
    case PropertyType.integer:
      return 'integer';
    case PropertyType.boolean:
      return 'boolean';
    case PropertyType.date:
      return 'date';
    default:
      return undefined;
  }
}

/**
 * 根据 EntityMetadata 构建可编辑的 VTable 列定义
 *
 * 按照以下顺序排列列：
 * 1. ID 列
 * 2. 普通属性列（跳过 SKIP_FIELDS 和 DISPLAY_ONLY_FIELDS）
 * 3. 计算属性列
 * 4. 外键关系列
 * 5. createdAt / updatedAt 系统时间列
 * 6. 操作列（查看 + 删除；删除按行派生，见 {@link deriveRowCapabilities}：简写看实体的 `permissions.delete`，
 *    规则形式看这一行的作用域与 `grants`）
 *
 * @param source 实体元数据
 * @param options 可选构建选项
 * @returns 可编辑的列定义数组
 */
export function buildEditableColumns(
  source: EntityMetadata,
  options: BuildEditableColumnsOptions = {}
): ColumnDefine[] {
  const {
    relatedItemsProviderFactory,
    i18n,
    actionsMaxWidth,
    actionsTitle = modelText('common.actions', undefined, i18n),
    deleteLabel = modelText('common.delete', undefined, i18n),
    viewLabel = modelText('common.view', undefined, i18n),
    createdAtTitle = modelText('common.createdAt', undefined, i18n),
    updatedAtTitle = modelText('common.updatedAt', undefined, i18n),
    readOnly: instanceReadOnly = false,
    hostReadOnly = false,
    grants,
    databaseScope
  } = options;
  const readOnly = instanceReadOnly || hostReadOnly;
  /** 只因宿主的外部只读才不可编辑的列另带标记：双击只读行时照旧提示「仅可查看」 */
  const markHost = (column: ColumnDefine, ownReadonly: boolean): ColumnDefine =>
    hostReadOnly && !instanceReadOnly && !ownReadonly ? Object.assign(column, HOST_READONLY_MARK) : column;

  const metadata = localizeEntityMetadata(source, i18n);
  // 删除按行派生：简写与行无关、结论同实体级；规则形式看这一行的作用域（US-029）
  const canDeleteRecord = (record: Readonly<Record<string, unknown>>) =>
    deriveRowCapabilities(source, record, { readOnly: instanceReadOnly, hostReadOnly, grants, databaseScope })
      .canDelete;
  // id 与时间戳列由系统维护：不挂编辑器，并打上列级只读标记，键盘 / 剪贴板 / 清空入口同样不写
  const columns: ColumnDefine[] = [{ field: 'id', title: 'ID', width: 260, sort: true, ...SYSTEM_COLUMN_READONLY }];

  for (const [key, prop] of metadata.propertyMap) {
    if (DISPLAY_ONLY_FIELDS.has(key) || SKIP_FIELDS.has(key)) continue;
    const raw = prop as Record<string, unknown>;
    columns.push(
      markHost(
        buildPropertyColumn({
          i18n,
          field: key,
          title: prop.displayName ?? key,
          type: prop.type,
          readonly: readOnly || raw['readonly'] === true,
          enumValues: raw['enum'] as string[] | undefined,
          keyValueSchema: prop.type === PropertyType.keyValue ? buildKeyValueSchema(prop) : undefined,
          format: raw['format'] as FieldFormat | undefined,
          options: raw['options'] as FieldOptions | undefined
        }),
        raw['readonly'] === true
      )
    );
  }

  for (const [key, prop] of metadata.computedPropertyMap) {
    columns.push(
      buildPropertyColumn({
        i18n,
        field: key,
        title: prop.displayName ?? key,
        type: 'computed',
        readonly: true
      })
    );
  }

  for (const [fkField, relation] of metadata.foreignKeyRelationMap as Map<string, EntityRelationMetadata>) {
    const type = relation.kind === RelationKind.ONE_TO_ONE ? 'oneToOne' : 'manyToOne';
    columns.push(
      markHost(
        buildPropertyColumn({
          i18n,
          field: fkField,
          title: relation.displayName ?? fkField,
          type,
          readonly: readOnly,
          nullable: (relation as Record<string, unknown>)['nullable'] === true,
          relatedItemsProvider: relatedItemsProviderFactory?.(fkField, relation.mappedEntity)
        }),
        false
      )
    );
  }

  columns.push(
    {
      field: 'createdAt',
      title: createdAtTitle,
      width: 160,
      fieldFormat: (r: Record<string, unknown>) => formatDateValue(r['createdAt'], i18n),
      ...SYSTEM_COLUMN_READONLY
    },
    {
      field: 'updatedAt',
      title: updatedAtTitle,
      width: 160,
      fieldFormat: (r: Record<string, unknown>) => formatDateValue(r['updatedAt'], i18n),
      ...SYSTEM_COLUMN_READONLY
    },
    actionsColumn(actionsTitle, deleteLabel, canDeleteRecord, viewLabel, { maxWidth: actionsMaxWidth })
  );

  return columns;
}
