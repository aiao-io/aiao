import { checkMessage, valueRule } from '../checks.js';
import { CollaborationError, demand, type Resolution, type Value } from '../model.js';
import { decodeDate, type EntityModel, type RecordField } from '../schema.js';
import { datePart, isDateOnly } from './labels.js';

/**
 * 一处冲突在面板上的控件状态（ADMIN-US-255）：处理方式；手动填写时另有控件原文与是否选了「清空」。切到别的处理方式时原文仍留着，
 * 切回手动填写时所填的值不丢。
 */
export interface ControlState {
  /** 用我的（用分支的）是 `source`，用主干的是 `target`，手动填写是 `custom`。 */
  readonly choice: Resolution['choice'];
  /** 手动填写控件里的原文。 */
  readonly raw?: string;
  /** 手动填写选了「清空」（只给可为空的字段）。 */
  readonly cleared?: boolean;
}

/** 手动填写一处字段冲突要用到的：字段、所属实体与三方取值（布尔按它们的形态写回）。整条记录的冲突没有手动填写。 */
export interface CustomTarget {
  readonly field: RecordField;
  readonly entity: EntityModel;
  readonly sides: readonly (Value | undefined)[];
}

/** 手动填写的控件：文本框、数字框、是与否、日期选择、日期时间选择、枚举下拉、按标题检索的记录选择。 */
export type CustomControl = 'text' | 'number' | 'boolean' | 'date' | 'datetime' | 'enum' | 'record';

/**
 * 按字段描述选手动填写的控件（ADMIN-US-255 AC#3）：单值关联用记录选择；`number`、`integer` 用数字框；`boolean` 用是与否；
 * `date` 按只记日期与否用日期或日期时间选择；`enum` 用下拉；其余（`string`、`uuid`）用文本框。
 */
export function controlOf(field: RecordField): CustomControl {
  if (field.target !== undefined) return 'record';
  switch (field.descriptor.valueType) {
    case 'number':
    case 'integer':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'date':
      return isDateOnly(field) ? 'date' : 'datetime';
    case 'enum':
      return 'enum';
    default:
      return 'text';
  }
}

const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
/** 日期时间选择的本地时间文本（`YYYY-MM-DDTHH:mm`）：同一时刻按浏览器所在时区写。 */
function localMinute(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/**
 * 落库形态的取值换成手动填写控件的原文：null 是「清空」；只记日期的取日期部分（不经时区换算）；日期时间换成本地时间；布尔写
 * `true` / `false`（0 与 1 同样解读）；其余写成文本。
 */
export function rawOf(field: RecordField, value: Value): { raw: string; cleared: boolean } {
  if (value === null) return { raw: '', cleared: true };
  const control = controlOf(field);
  if (control === 'date' && typeof value === 'string') return { raw: datePart(value), cleared: false };
  const date = control === 'datetime' ? decodeDate(value) : null;
  if (date) return { raw: localMinute(date), cleared: false };
  if (control === 'boolean' && (value === 0 || value === 1)) return { raw: String(value === 1), cleared: false };
  return { raw: String(value), cleared: false };
}

/**
 * 手动填写写进 `Resolution.value` 的落库形态（ADMIN-US-255 技术笔记）：清空与「不关联」写 null；只记日期写 UTC 零点的 ISO 时刻文本，
 * 日期时间写同一时刻的 ISO 文本；数字写数字；布尔沿用这个字段在三方取值里的形态（有一方是数字就写 0 与 1，否则写 JSON 布尔）；
 * 其余原样。解读不了的原文原样交回，由 {@link customError} 按取值规则写明原因。
 *
 * @param sides - 这处冲突三方的取值
 */
export function customValue(
  field: RecordField,
  raw: string,
  cleared: boolean,
  sides: readonly (Value | undefined)[]
): Value {
  if (cleared) return null;
  const control = controlOf(field);
  if (control === 'record') return raw === '' ? null : raw;
  if (control === 'date' && dateOnly.test(raw)) return `${raw}T00:00:00.000Z`;
  if (control === 'datetime') {
    const time = new Date(raw).getTime();
    return Number.isFinite(time) ? new Date(time).toISOString() : raw;
  }
  if (control === 'number') return raw.trim() !== '' && Number.isFinite(Number(raw)) ? Number(raw) : raw;
  if (control !== 'boolean' || !['true', 'false'].includes(raw)) return raw;
  const flag = raw === 'true';
  if (sides.some(value => typeof value === 'number')) return flag ? 1 : 0;
  return flag;
}

/** 这个字段能不能是空：可为空且不是必填。 */
const emptiable = (field: RecordField) => field.descriptor.nullable === true && field.descriptor.required !== true;

/** 没填写（原文为空）或清空时的原因；可以为空时为 null。 */
function emptyError(field: RecordField, entity: EntityModel, cleared: boolean): string | null {
  if (field.target !== undefined) return emptiable(field) ? null : '请选择一条记录';
  if (field.descriptor.required === true || (cleared && !emptiable(field)))
    return checkMessage('required', field, entity, null);
  return cleared ? null : '请填写取值';
}

/**
 * 手动填写的即时校验（ADMIN-US-255 AC#3）：与合并预览的取值检查同一套规则（`checks.ts` 的 `valueRule()`，原因取 `checkMessage()`），
 * 面板放行的值服务端的取值检查也放行；唯一与关联是否存在这类跨记录规则仍由合并预览的检查裁决。没填写时必填字段写必填，其余要求
 * 填写或清空；不可为空的关联要求选一条记录。
 *
 * @returns 原因（中文词条）；通过时为 null
 */
export function customError(
  field: RecordField,
  entity: EntityModel,
  state: { readonly raw: string; readonly cleared: boolean },
  sides: readonly (Value | undefined)[]
): string | null {
  if (state.cleared || state.raw.trim() === '') return emptyError(field, entity, state.cleared);
  if (field.target !== undefined) return null;
  const value = customValue(field, state.raw, false, sides);
  const rule = valueRule(field, value);
  return rule === null ? null : checkMessage(rule, field, entity, value);
}

/**
 * 从控件状态生成一处冲突的选择（ADMIN-US-255，取代旧版的 JSON 解析）：没有选择时为 null；用我的、用主干的只产出选择本身；
 * 手动填写产出落库形态的取值，不通过校验时抛出带原因的 {@link CollaborationError}（面板在确认之前已经拦下，这里是最后一道）。
 *
 * @param target - 字段冲突的字段、实体与三方取值；整条记录的冲突为 null（没有手动填写）
 */
export function readResolution(
  key: string,
  state: ControlState | undefined,
  target: CustomTarget | null
): Resolution | null {
  if (!state) return null;
  if (state.choice !== 'custom') return { key, choice: state.choice };
  demand(target, 'invalid', '请求字段不合法');
  const input = { raw: state.raw ?? '', cleared: state.cleared === true };
  const error = customError(target.field, target.entity, input, target.sides);
  if (error !== null) throw new CollaborationError('invalid', error);
  return { key, choice: 'custom', value: customValue(target.field, input.raw, input.cleared, target.sides) };
}
