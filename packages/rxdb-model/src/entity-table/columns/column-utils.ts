import type { FieldFormat, FieldOptions } from '@aiao/rxdb';
import type { ColumnDefine, StylePropertyFunctionArg } from '@visactor/vtable/es/ts-types/index.js';
import { dateFieldDisplay } from '../../entity-date.utils.js';
import type { RelatedEntityItem } from '../../entity-form/interfaces.js';
import { formatEntityFieldValue, parseEntityFieldValue } from '../../entity-value.utils.js';
import { modelText, type ModelI18n } from '../../i18n.js';
import { ColorEditor } from '../editors/color-editor.js';
import { DateEditor } from '../editors/date-editor.js';
import { EnumEditor, type EnumItem } from '../editors/enum-editor.js';
import { KeyValueEditor } from '../editors/key-value-editor.js';
import { MultiSelectEditor } from '../editors/multiselect-editor.js';
import { NumberEditor } from '../editors/number-editor.js';
import { RelationEditor } from '../editors/relation-editor.js';
import { TextFormatEditor } from '../editors/text-format-editor.js';
import { getCSSVariableValue, getDocumentRootStyle } from '../vtable/table-theme.js';
import { COLUMN_READONLY_KEY } from './column-writable.js';

/** 删除图标默认颜色 */
export const DELETE_COLOR = 'var(--entity-table-delete, #ef4444)';

const DELETE_FALLBACK_COLOR = '#ef4444';
const DELETE_LABEL_FONT = { fontSize: 12, fontFamily: 'sans-serif' };
const SAFE_COLOR = /^[#\w(),.\-\s/%]+$/;

// ── PropertyType 列构建器 ──────────────────────────────────────────────────────

/**
 * 实体属性类型字符串字面量
 * 与 `@aiao/rxdb` 的 `PropertyType` 枚举值一一对应，另扩展关系类型与计算属性
 */
export type PropertyTypeString =
  | 'uuid'
  | 'string'
  | 'enum'
  | 'number'
  | 'integer'
  | 'bigint'
  | 'boolean'
  | 'date'
  | 'binary'
  | 'stringArray'
  | 'numberArray'
  | 'keyValue'
  | 'json'
  // ── 关系类型 ──────────────────────────────────────────────
  /** 一对一关系：存外键 ID，显示关联实体 displayName，可搜索下拉编辑 */
  | 'oneToOne'
  /** 多对一关系：存外键 ID，显示关联实体 displayName，可搜索下拉编辑 */
  | 'manyToOne'
  // ── 计算属性 ──────────────────────────────────────────────
  /** 计算属性：只读显示，无编辑器 */
  | 'computed';

/**
 * 构建属性列所需的配置
 */
export interface PropertyColumnConfig {
  /** 组件翻译与格式化运行时。 */
  i18n?: ModelI18n;
  /** 字段名（record 中的键） */
  field: string;
  /** 列标题（默认用 field） */
  title?: string;
  /** 属性类型 */
  type: PropertyTypeString | string;
  /** 属性级只读：整列不挂编辑器（布尔列禁用开关），键盘切换、剪贴板粘贴、Delete 清空同样拒写 */
  readonly?: boolean;
  /** 枚举值列表（type=enum 时使用，不含图标/i18n 时的简短形式） */
  enumValues?: readonly string[];
  /** 枚举项完整定义（type=enum 时使用，支持 text 国际化、icon 图标；优先级高于 enumValues） */
  enumItems?: readonly EnumItem[];
  /** 是否允许 null（type=enum 时使用） */
  nullable?: boolean;
  /** 列宽（默认 'auto'，uuid 类型默认 320） */
  width?: number | 'auto';
  /** 是否启用排序 */
  sort?: boolean;
  /** keyValue 属性 Schema—定义允许的键以及对应的值类型 */
  keyValueSchema?: Record<string, KVSchemaEntry>;
  /**
   * 字段语义标注（决定展示形态与编辑器选择，不改变运行时值类型）
   */
  format?: FieldFormat;
  /**
   * 枚举/多选值的展示元数据（label / color / disabled），键是 `enum` 的子集
   */
  options?: FieldOptions;
  /**
   * 关联实体候选列表（oneToOne / manyToOne 类型使用）
   *
   * 每项包含 `id`（外键值）和 `displayName`（单元格显示文本）。
   * 列更新时重新传入新列表即可刷新编辑器选项。
   */
  relatedItems?: RelatedEntityItem[];
  /**
   * 关联实体候选动态 provider（优先级高于 relatedItems）
   *
   * 每次单元格渲染或编辑器打开时调用，可返回最新的候选列表。
   * 适合业务层需要运行时动态查询关联实体的场景。
   */
  relatedItemsProvider?: () => RelatedEntityItem[];
}

/** keyValue 模式中单个键的属性描述 */
export interface KVSchemaEntry {
  /** 显示标签（默认用键名） */
  label?: string;
  /** 值类型（用于输入验证） */
  type?: 'string' | 'number' | 'integer' | 'boolean' | 'date';
  /** 是否必填 */
  required?: boolean;
  /** 是否可以为 null */
  nullable?: boolean;
}

/**
 * 数字列是否按语言格式化显示。
 *
 * @remarks
 * `number` 这一种 format 只带取值边界（`min` / `max` / `step`），没有显示语义：带上它是为了让编辑器与校验
 * 知道边界，不该让表格从本地化的「1,234」退成原值「1234」。其余数字类 format（货币、百分比、评分、时长）
 * 各有自己的显示规则，仍交给 {@link formatEntityFieldValue}。
 */
const localizesNumber = (format: FieldFormat | undefined): boolean => !format || format.kind === 'number';

/**
 * 格式化日期值为本地字符串
 *
 * @param v 待格式化的日期值
 * @param i18n 显式配置的格式化运行时；省略时保留原日期格式
 * @returns 包含时分秒的本地化日期字符串
 */
export function formatDateValue(v: unknown, i18n?: ModelI18n): string {
  if (!i18n?.formatDate) return formatEntityFieldValue('date', v);
  if (v == null || v === '') return '';
  const date = v instanceof Date ? v : new Date(typeof v === 'number' ? v : String(v));
  if (Number.isNaN(date.getTime())) return '';
  return i18n.formatDate(date, {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric'
  });
}

/**
 * 构建编辑器函数：非只读行使用指定编辑器名称，只读行返回 undefined
 *
 * 用于 ColumnDefine.editor，以便在行级别区分只读/可编辑状态。
 *
 * @param editorName 非只读行使用的编辑器名称
 * @returns 可挂载到 ColumnDefine.editor 的编辑器回调
 */
export function makeEditorForReadonly(editorName: string): ColumnDefine['editor'] {
  return ((args: StylePropertyFunctionArg) => {
    const record = getCellRecord(args);
    return isReadonly(record) ? undefined : editorName;
  }) as ColumnDefine['editor'];
}

function formatArray(v: unknown): string {
  return formatEntityFieldValue('stringArray', v);
}

function formatJson(v: unknown): string {
  return formatEntityFieldValue('json', v);
}

/** 数字类 format 的值域约束（min / max / step） */
interface NumericBounds {
  min?: number;
  max?: number;
  step?: number;
}

/** 从数字类 format 提取值域约束；非数字类 format 返回 null */
function numericBoundsOf(format: FieldFormat | undefined): NumericBounds | null {
  if (!format) return null;
  switch (format.kind) {
    case 'number':
    case 'currency':
    case 'percentage':
    case 'duration':
    case 'rating':
      return {
        ...(format.min === undefined ? {} : { min: format.min }),
        ...(format.max === undefined ? {} : { max: format.max }),
        ...(format.step === undefined ? {} : { step: format.step })
      };
    default:
      return null;
  }
}

/** 值域约束是否声明了任何一维 */
const hasNumericBounds = (bounds: NumericBounds): boolean =>
  bounds.min !== undefined || bounds.max !== undefined || bounds.step !== undefined;

function stringField(r: Record<string, unknown>, field: string): string {
  const v = r[field];
  return v == null ? '' : String(v);
}

/** 各属性类型的默认列宽及最小/最大宽度 */
export const DEFAULT_COLUMN_SIZES: Record<string, { width: number; minWidth?: number; maxWidth?: number }> = {
  boolean: { width: 80, minWidth: 60, maxWidth: 120 },
  enum: { width: 120, minWidth: 80 },
  date: { width: 180, minWidth: 140 },
  stringArray: { width: 160, minWidth: 100 },
  numberArray: { width: 160, minWidth: 100 },
  keyValue: { width: 200, minWidth: 120 },
  json: { width: 200, minWidth: 120 },
  uuid: { width: 320, minWidth: 200, maxWidth: 400 },
  number: { width: 100, minWidth: 70 },
  integer: { width: 80, minWidth: 60 },
  bigint: { width: 120, minWidth: 80 },
  binary: { width: 160, minWidth: 100 },
  oneToOne: { width: 160, minWidth: 100 },
  manyToOne: { width: 160, minWidth: 100 },
  computed: { width: 0, minWidth: 80 },
  string: { width: 0, minWidth: 80 }
};

function applyDefaultSizes(
  col: ColumnDefine & Record<string, unknown>,
  type: string,
  configWidth?: number | 'auto'
): void {
  const sizes = DEFAULT_COLUMN_SIZES[type];
  if (!sizes) return;
  if (configWidth == null && sizes.width > 0) col['width'] = sizes.width;
  if (sizes.minWidth) col['minWidth'] = sizes.minWidth;
  if (sizes.maxWidth) col['maxWidth'] = sizes.maxWidth;
}

/**
 * 根据属性类型配置构建 VTable ColumnDefine
 *
 * 处理全部 11 种 PropertyType：
 * - uuid / string / number / integer → 文本显示 + input-editor（非只读时）
 * - enum → 文本显示 + list-editor 下拉框（非只读时）
 * - boolean → switch cellType
 * - date → 本地时间格式化 + date-editor 日期时间选择器（非只读时）
 * - stringArray → 逗号分隔显示 + tags-editor 标签输入（非只读时）
 * - numberArray → 逗号分隔显示 + number-tags-editor 数字标签输入（非只读时）
 * - keyValue → JSON 字符串显示 + key-value-editor 键值对编辑器（非只读时）
 * - json → JSON 字符串显示 + json-editor 文本区域（非只读时）
 *
 * @param config 属性列配置
 * @returns 构建好的 VTable ColumnDefine
 */
export function buildPropertyColumn(config: PropertyColumnConfig): ColumnDefine {
  const {
    i18n,
    field,
    title,
    type,
    readonly: propReadonly,
    enumValues,
    enumItems,
    nullable,
    keyValueSchema,
    format,
    options,
    sort = true
  } = config;

  const col: ColumnDefine & Record<string, unknown> = {
    field,
    title: title ?? field,
    width: config.width ?? 'auto',
    sort
  };

  col['_propertyType'] = type;

  // 列级只读一处判定：同一结论既决定下面各类型挂不挂编辑器、开关禁不禁用（鼠标编辑由 VTable 据此拦截），
  // 也落成列定义标记，供键盘切换、剪贴板粘贴、Delete 清空这些不经编辑器的入口读取（见 isColumnWritable）
  const columnReadonly = propReadonly === true || type === 'computed';
  if (columnReadonly) col[COLUMN_READONLY_KEY] = true;

  switch (type) {
    case 'boolean': {
      const b = col as unknown as Record<string, unknown>;
      b['cellType'] = 'switch';
      applyDefaultSizes(col, type, config.width);
      if (columnReadonly) {
        b['disable'] = true;
      } else {
        b['disable'] = switchDisabledForReadonly;
      }
      break;
    }

    case 'enum': {
      // 有 enumItems 用 enumItems；否则从 enumValues + options 派生（label / color / disabled）
      const resolvedItems: EnumItem[] =
        enumItems ?
          [...enumItems]
        : (enumValues ?? []).map(v => {
            const option = options?.[v];
            return {
              value: v,
              ...(option?.label === undefined ? {} : { text: option.label }),
              ...(option?.color === undefined ? {} : { color: option.color }),
              ...(option?.disabled === undefined ? {} : { disabled: option.disabled })
            };
          });
      const textMap = new Map(resolvedItems.map(i => [i.value, i.text ?? i.value]));
      col['fieldFormat'] = (r: Record<string, unknown>) => {
        const v = stringField(r, field);
        return textMap.get(v) ?? v;
      };
      applyDefaultSizes(col, type, config.width);
      if (!columnReadonly) {
        const allItems: EnumItem[] =
          nullable ?
            [
              { value: '', text: modelText('text.98057319c7', undefined, i18n), textKey: 'text.98057319c7' },
              ...resolvedItems
            ]
          : resolvedItems;
        const enumInst = new EnumEditor(allItems);
        col['editor'] = ((args: StylePropertyFunctionArg) =>
          isReadonly(getCellRecord(args)) ? undefined : enumInst) as ColumnDefine['editor'];
        if (nullable) col['nullable'] = true;
      }
      break;
    }

    case 'date':
      col['fieldFormat'] = (r: Record<string, unknown>) =>
        format ? formatEntityFieldValue('date', r[field], format) : formatDateValue(r[field], i18n);
      applyDefaultSizes(col, type, config.width);
      if (!columnReadonly) {
        // 纯日期 / 纯时间列各用一个对应显示方式的编辑器；日期时间列用全局注册的 date-editor
        const display = dateFieldDisplay({ format });
        if (display === 'datetime') {
          col['editor'] = makeEditorForReadonly('date-editor');
        } else {
          const dateInst = new DateEditor(display);
          col['editor'] = ((args: StylePropertyFunctionArg) =>
            isReadonly(getCellRecord(args)) ? undefined : dateInst) as ColumnDefine['editor'];
        }
      }
      break;

    case 'stringArray': {
      const textMap = new Map((enumValues ?? []).map(v => [v, options?.[v]?.label ?? v]));
      col['fieldFormat'] = (r: Record<string, unknown>) => {
        const v = r[field];
        const items =
          Array.isArray(v) ? v
          : v == null || v === '' ? []
          : String(v).split(',');
        return items.map(item => textMap.get(String(item).trim()) ?? String(item).trim()).join(', ');
      };
      applyDefaultSizes(col, type, config.width);
      if (!columnReadonly) {
        if (enumValues && enumValues.length > 0) {
          const optionList = enumValues.map(v => {
            const option = options?.[v];
            return {
              id: v,
              name: option?.label ?? v,
              ...(option?.color === undefined ? {} : { color: option.color }),
              ...(option?.disabled === undefined ? {} : { disabled: option.disabled })
            };
          });
          const multiInst = new MultiSelectEditor(optionList);
          col['editor'] = ((args: StylePropertyFunctionArg) =>
            isReadonly(getCellRecord(args)) ? undefined : multiInst) as ColumnDefine['editor'];
        } else {
          col['editor'] = makeEditorForReadonly('tags-editor');
        }
      }
      break;
    }

    case 'numberArray':
      col['fieldFormat'] = (r: Record<string, unknown>) => formatArray(r[field]);
      applyDefaultSizes(col, type, config.width);
      if (!columnReadonly) col['editor'] = makeEditorForReadonly('number-tags-editor');
      break;

    case 'keyValue':
      col['fieldFormat'] = (r: Record<string, unknown>) => formatJson(r[field]);
      applyDefaultSizes(col, type, config.width);
      if (!columnReadonly) {
        if (keyValueSchema) {
          const kvInst = new KeyValueEditor(keyValueSchema);
          col['editor'] = ((args: StylePropertyFunctionArg) =>
            isReadonly(getCellRecord(args)) ? undefined : kvInst) as ColumnDefine['editor'];
        } else {
          col['editor'] = makeEditorForReadonly('key-value-editor');
        }
      }
      break;

    case 'json':
      col['fieldFormat'] = (r: Record<string, unknown>) => formatJson(r[field]);
      applyDefaultSizes(col, type, config.width);
      if (!columnReadonly) col['editor'] = makeEditorForReadonly('json-editor');
      break;

    // uuid / string / number / integer / 未知类型
    case 'uuid':
      col['fieldFormat'] = (r: Record<string, unknown>) => stringField(r, field);
      applyDefaultSizes(col, type, config.width);
      if (!columnReadonly) col['editor'] = makeEditorForReadonly('uuid-editor');
      break;

    case 'number':
      col['fieldFormat'] = (r: Record<string, unknown>) =>
        i18n?.formatNumber && localizesNumber(format) && typeof r[field] === 'number' ?
          i18n.formatNumber(r[field] as number)
        : formatEntityFieldValue('number', r[field], format);
      applyDefaultSizes(col, type, config.width);
      if (!columnReadonly) {
        const bounds = numericBoundsOf(format);
        if (bounds && hasNumericBounds(bounds)) {
          const inst = new NumberEditor(false, bounds);
          col['editor'] = ((args: StylePropertyFunctionArg) =>
            isReadonly(getCellRecord(args)) ? undefined : inst) as ColumnDefine['editor'];
        } else {
          col['editor'] = makeEditorForReadonly('number-editor');
        }
      }
      break;

    case 'integer':
      col['fieldFormat'] = (r: Record<string, unknown>) =>
        i18n?.formatNumber && localizesNumber(format) && typeof r[field] === 'number' ?
          i18n.formatNumber(r[field] as number)
        : formatEntityFieldValue('integer', r[field], format);
      applyDefaultSizes(col, type, config.width);
      if (!columnReadonly) {
        const bounds = numericBoundsOf(format);
        if (bounds && hasNumericBounds(bounds)) {
          const inst = new NumberEditor(true, bounds);
          col['editor'] = ((args: StylePropertyFunctionArg) =>
            isReadonly(getCellRecord(args)) ? undefined : inst) as ColumnDefine['editor'];
        } else {
          col['editor'] = makeEditorForReadonly('integer-editor');
        }
      }
      break;

    case 'bigint':
      col['fieldFormat'] = (r: Record<string, unknown>) => stringField(r, field);
      applyDefaultSizes(col, type, config.width);
      if (!columnReadonly) col['editor'] = makeEditorForReadonly('bigint-editor');
      break;

    case 'binary':
      col['fieldFormat'] = (r: Record<string, unknown>) => formatEntityFieldValue('binary', r[field]);
      applyDefaultSizes(col, type, config.width);
      // 表格内不挂字节级编辑器（表单里用 hex 编辑）；非只读属性仍接受剪贴板的十六进制粘贴与 Delete 清空
      break;

    // ── 关系类型 ─────────────────────────────────────────────────────────
    case 'oneToOne':
    case 'manyToOne': {
      // provider 优先，其次是静态 relatedItems；单元格渲染时实时调用以反映最新数据
      const provider = config.relatedItemsProvider;
      const staticItems = config.relatedItems ?? [];
      col['fieldFormat'] = (r: Record<string, unknown>) => {
        const v = r[field];
        if (v == null || v === '') return '';
        const id = String(v);
        const items = provider ? provider() : staticItems;
        return items.find(i => i.id === id)?.displayName ?? id;
      };
      applyDefaultSizes(col, type, config.width);
      if (!columnReadonly) {
        // 将 provider 或静态 items 传入 RelationEditor，打开时动态格取
        const relEditor = new RelationEditor(provider ?? staticItems, nullable ?? false);
        col['editor'] = ((args: StylePropertyFunctionArg) =>
          isReadonly(getCellRecord(args)) ? undefined : relEditor) as ColumnDefine['editor'];
      }
      break;
    }

    // ── 计算属性 ─────────────────────────────────────────────────────────
    case 'computed':
      col['fieldFormat'] = (r: Record<string, unknown>) => stringField(r, field);
      applyDefaultSizes(col, type, config.width);
      // 无编辑器，始终只读（列级只读标记已在上面按类型打上）
      break;

    // string / 未知类型
    default:
      col['fieldFormat'] = (r: Record<string, unknown>) => stringField(r, field);
      applyDefaultSizes(col, 'string', config.width);
      if (!columnReadonly) {
        switch (format?.kind) {
          case 'color': {
            const colorInst = new ColorEditor();
            col['editor'] = ((args: StylePropertyFunctionArg) =>
              isReadonly(getCellRecord(args)) ? undefined : colorInst) as ColumnDefine['editor'];
            break;
          }
          case 'url': {
            const urlInst = new TextFormatEditor('url', format.schemes);
            col['editor'] = ((args: StylePropertyFunctionArg) =>
              isReadonly(getCellRecord(args)) ? undefined : urlInst) as ColumnDefine['editor'];
            break;
          }
          case 'email': {
            const emailInst = new TextFormatEditor('email');
            col['editor'] = ((args: StylePropertyFunctionArg) =>
              isReadonly(getCellRecord(args)) ? undefined : emailInst) as ColumnDefine['editor'];
            break;
          }
          case 'phone': {
            const phoneInst = new TextFormatEditor('phone');
            col['editor'] = ((args: StylePropertyFunctionArg) =>
              isReadonly(getCellRecord(args)) ? undefined : phoneInst) as ColumnDefine['editor'];
            break;
          }
          case 'multilineText':
          case 'richText':
          case 'code':
            col['editor'] = makeEditorForReadonly('vtable-textarea-editor');
            break;
          default:
            col['editor'] = disabledEditorForReadonly;
        }
      }
      break;
  }

  return col as ColumnDefine;
}

/**
 * 将 input-editor 输入的字符串值解析回属性原始类型
 *
 * 在 cellChanged 事件处理器中调用此函数，将用户输入转成正确的 JS 类型后再保存。
 *
 * @param type 属性类型
 * @param raw 编辑器输入的原始值
 * @returns 解析后的属性值
 */
export function parsePropertyColumnValue(type: PropertyTypeString | string, raw: unknown): unknown {
  return parseEntityFieldValue(type, raw);
}

const resolveDeleteColor = (): string => {
  const style = getDocumentRootStyle();
  const errorColor = getCSSVariableValue('--color-error', DELETE_FALLBACK_COLOR, style);
  const color = getCSSVariableValue('--entity-table-delete', errorColor, style);
  return SAFE_COLOR.test(color) ? color : DELETE_FALLBACK_COLOR;
};

const createDeleteSvg = (color: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>`;

const VIEW_COLOR = '#3b82f6';
const VIEW_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="${VIEW_COLOR}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;

/** VTable 回调参数中实际携带 table 实例 */
type CellCallbackArgs = StylePropertyFunctionArg & {
  table: { getRecordByCell: (col: number, row: number) => unknown };
};

type ColumnRecord = Record<string, unknown> & {
  vtableMerge?: boolean;
  _readonly?: boolean;
  _isAddRow?: boolean;
};

/**
 * 通过 VTable 回调参数安全获取当前行记录
 *
 * @param args VTable 回调参数
 * @returns 当前行记录；无法获取时返回 undefined
 */
export const getCellRecord = (args: StylePropertyFunctionArg): ColumnRecord | undefined => {
  const casted = args as CellCallbackArgs;
  return casted.table?.getRecordByCell(casted.col, casted.row) as ColumnRecord | undefined;
};

/**
 * switch 禁用状态判断回调
 *
 * @param args VTable 回调参数（用于获取当前行记录）
 * @returns true 表示禁用 switch
 */
export type SwitchDisableCallback = (args: StylePropertyFunctionArg) => boolean;

/**
 * 检查记录是否为只读行
 *
 * @param record 待检查的行记录
 * @returns 是否为只读行
 */
export const isReadonly = (record: unknown): boolean => {
  const row = record as ColumnRecord | undefined;
  return row?._readonly === true || row?.vtableMerge === true;
};

/**
 * 检查记录是否为只读行或新增模板行
 *
 * @param record 待检查的行记录
 * @returns 是否为只读行或新增模板行
 */
export const isReadonlyOrAddRow = (record: unknown): boolean => {
  const r = record as ColumnRecord | undefined;
  return isReadonly(r) || r?._isAddRow === true;
};

/**
 * 生成查看按钮的图标选项（仅 SVG，避免 text 撑满剩余宽度）
 *
 * @returns 图标选项数组
 */
export function makeViewIcons(): unknown[] {
  return [
    {
      type: 'svg',
      svg: VIEW_SVG,
      name: 'view-action',
      positionType: 'contentLeft',
      width: 16,
      height: 16,
      marginRight: 10,
      cursor: 'pointer',
      hover: { width: 20, height: 20, bgColor: 'rgba(59,130,246,0.12)' }
    }
  ];
}

/**
 * 生成删除按钮的图标选项（SVG 图标 + 文字标签）
 *
 * @param label 删除按钮文字
 * @param labelWidth 文字实测宽度，供自动列宽计算使用
 * @returns 图标选项数组
 */
export function makeDeleteIcons(label: string, labelWidth?: number): unknown[] {
  const deleteColor = resolveDeleteColor();

  return [
    {
      type: 'svg',
      svg: createDeleteSvg(deleteColor),
      name: 'delete-action',
      positionType: 'contentLeft',
      width: 14,
      height: 14,
      marginRight: 4,
      cursor: 'pointer',
      hover: { width: 20, height: 20, bgColor: 'rgba(239,68,68,0.12)' }
    },
    {
      type: 'text',
      content: label,
      width: labelWidth,
      name: 'delete-action',
      positionType: 'contentLeft',
      cursor: 'pointer',
      style: { fill: deleteColor, ...DELETE_LABEL_FONT },
      hover: { bgColor: 'rgba(239,68,68,0.12)' }
    }
  ];
}

/** 不可编辑的行：禁用 editor */
export const disabledEditorForReadonly = ((args: StylePropertyFunctionArg) => {
  const record = getCellRecord(args);
  return isReadonly(record) ? undefined : 'input-editor';
}) as ColumnDefine['editor'];

/** 禁用 switch：只读行不可操作 */
export const switchDisabledForReadonly: SwitchDisableCallback = (args: StylePropertyFunctionArg) => {
  const record = getCellRecord(args);
  return isReadonly(record);
};

/**
 * 判定某一行能否删除；`actionsColumn` 逐行调用
 */
export type RecordDeletePredicate = (record: Readonly<Record<string, unknown>>) => boolean;

/** 行内操作：查看（打开详情）与删除，名字与画布图标 `view-action` / `delete-action` 一一对应。 */
export type EntityRowAction = 'view' | 'delete';

/** 操作列上登记的行内操作判定（键盘入口读它，与画布图标同一份判定）。 */
interface RowActionsSpec {
  readonly view: boolean;
  readonly canDelete: RecordDeletePredicate;
}

/** 操作列定义上存放 {@link RowActionsSpec} 的键。 */
const ROW_ACTIONS_KEY = '__rowActions';

/**
 * 某一行可用的行内操作：与操作列给这一行画出的图标同一判定。
 *
 * @param columns 表格列定义
 * @param record 行记录
 * @returns 按画布图标顺序排列的行内操作；表格没有操作列时为空
 */
export function getRowActions(
  columns: readonly Record<string, unknown>[],
  record: Readonly<Record<string, unknown>>
): EntityRowAction[] {
  const spec = columns.find(column => ROW_ACTIONS_KEY in column)?.[ROW_ACTIONS_KEY] as RowActionsSpec | undefined;
  if (!spec) return [];
  const actions: EntityRowAction[] = spec.view ? ['view'] : [];
  return spec.canDelete(record) ? [...actions, 'delete'] : actions;
}

/**
 * 操作列：可选包含查看（view）和删除按钮
 *
 * @param title 列标题
 * @param deleteLabel 删除按钮文案
 * @param canDelete 逐行判定是否出删除按钮；与行是否只读无关（`update: 'system'` 的实体行只读仍可删）
 * @param viewLabel 查看按钮文案（可选，不传则只显示删除按钮，不可删的行因此无图标）
 * @param options 操作列宽度选项，仅允许配置最大宽度
 * @returns 操作列定义（不承载实体数据，带列级只读标记，粘贴 / 清空不写入）
 */
export function actionsColumn(
  title: string,
  deleteLabel: string,
  canDelete: RecordDeletePredicate,
  viewLabel?: string,
  options: Pick<ColumnDefine, 'maxWidth'> = {}
): ColumnDefine {
  const col: ColumnDefine & Record<string, unknown> = {
    field: 'actions',
    title,
    width: 'auto',
    maxWidth: options.maxWidth,
    disableSelect: true,
    disableHeaderSelect: true,
    icon: ((args: StylePropertyFunctionArg) => {
      const record = getCellRecord(args);
      const viewIcons = viewLabel ? makeViewIcons() : [];
      return record && canDelete(record) ?
          [...viewIcons, ...makeDeleteIcons(deleteLabel, args.table.measureText(deleteLabel, DELETE_LABEL_FONT).width)]
        : viewIcons;
    }) as ColumnDefine['icon']
  };
  col[COLUMN_READONLY_KEY] = true;
  col[ROW_ACTIONS_KEY] = { view: Boolean(viewLabel), canDelete } satisfies RowActionsSpec;
  return col;
}
