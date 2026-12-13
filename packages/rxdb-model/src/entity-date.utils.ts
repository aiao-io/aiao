/**
 * @fileoverview 日期字段的值约定：在存储的 ISO 时刻与日期控件的两段值（日历日、时刻）之间转换。
 *
 * 三种显示方式的约定：
 *
 * | 显示方式   | 写入                                                  | 读取                                                     |
 * | ---------- | ----------------------------------------------------- | -------------------------------------------------------- |
 * | `date`     | 所选日历日的 UTC 零点（`YYYY-MM-DDT00:00:00.000Z`）    | 恰为 UTC 零点时按 UTC 取日，否则按本地取日               |
 * | `time`     | 原值的本地日期（没有原值时 1970-01-01）加所选本地时刻 | 本地 `HH:mm`                                             |
 * | `datetime` | 本地日期加本地时刻                                    | 本地日期与时刻                                           |
 *
 * 纯日期存 UTC 零点，所以同一个日历日在任何时区读回都一样；旧版表格编辑器按本地时刻写过纯日期，
 * 这类值不是 UTC 零点，按本地取日才是当时选的那一天。
 *
 * @module entity-date
 */
import type { FieldFormat } from '@aiao/rxdb';

/** 日期字段的显示方式：只显示日历日、只显示时刻，或日期加时刻。 */
export type DateFieldDisplay = 'date' | 'time' | 'datetime';

/**
 * 日期控件的两段值。
 *
 * - `date`：ISO 日历日 `YYYY-MM-DD`，与 ui-sdk DatePicker 的值同形；
 * - `time`：本地 24 小时制时刻 `HH:mm`，与 ui-sdk TimeInput 的值同形。
 *
 * 不适用于当前显示方式的一段为 `null`（如纯日期的 `time`）。
 */
export interface DateFieldParts {
  /** ISO 日历日 `YYYY-MM-DD`；没有时为 `null`。 */
  date: string | null;
  /** 本地时刻 `HH:mm`；没有时为 `null`。 */
  time: string | null;
}

const EMPTY_PARTS: DateFieldParts = { date: null, time: null };
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_TIME = /^(\d{2}):(\d{2})$/;

const pad = (n: number): string => String(n).padStart(2, '0');

/**
 * 取日期字段的显示方式。
 *
 * @param field 带 `format` 的字段配置（表单字段或列配置均可）
 * @returns `format` 是 `dateTime` 时取其 `display`，否则为 `datetime`
 */
export function dateFieldDisplay(field: { format?: FieldFormat }): DateFieldDisplay {
  const format = field.format;
  if (format?.kind !== 'dateTime') return 'datetime';
  return format.display ?? 'datetime';
}

/**
 * 把存储的日期值拆成日期控件的两段值。
 *
 * @param value 存储的值：ISO 字符串、`Date` 或时间戳
 * @param display 字段的显示方式
 * @returns 两段值；空值或无法解析的值两段都为 `null`
 */
export function readDateFieldParts(value: unknown, display: DateFieldDisplay): DateFieldParts {
  const instant = toInstant(value);
  if (!instant) return EMPTY_PARTS;
  if (display === 'date') return { date: calendarDateOf(instant), time: null };
  const time = `${pad(instant.getHours())}:${pad(instant.getMinutes())}`;
  if (display === 'time') return { date: null, time };
  return { date: localDateOf(instant), time };
}

/**
 * 把日期控件的两段值合成要存储的 ISO 时刻。
 *
 * @param parts 两段值
 * @param display 字段的显示方式
 * @param previous 纯时间写入时的原值，用来保留它的本地日期
 * @returns ISO 时刻字符串；当前显示方式必需的一段为空时为 `null`
 * @throws RangeError 日历日不是存在的 `YYYY-MM-DD`，或时刻不是合法的 `HH:mm`
 */
export function writeDateFieldParts(
  parts: DateFieldParts,
  display: DateFieldDisplay,
  previous?: unknown
): string | null {
  if (display === 'date') {
    if (parts.date === null) return null;
    const [year, month, day] = parseIsoDate(parts.date);
    return new Date(Date.UTC(year, month - 1, day)).toISOString();
  }
  if (display === 'time') {
    if (parts.time === null) return null;
    const [hours, minutes] = parseIsoTime(parts.time);
    const base = toInstant(previous) ?? new Date(1970, 0, 1);
    return new Date(base.getFullYear(), base.getMonth(), base.getDate(), hours, minutes).toISOString();
  }
  if (parts.date === null) return null;
  const [year, month, day] = parseIsoDate(parts.date);
  const [hours, minutes] = parts.time === null ? [0, 0] : parseIsoTime(parts.time);
  return new Date(year, month - 1, day, hours, minutes).toISOString();
}

/**
 * 纯日期值的日历日：恰为 UTC 零点时按 UTC 取日，否则按本地取日。
 *
 * @param instant 有效的时刻
 * @returns ISO 日历日 `YYYY-MM-DD`
 */
export function calendarDateOf(instant: Date): string {
  const utcMidnight =
    instant.getUTCHours() === 0 &&
    instant.getUTCMinutes() === 0 &&
    instant.getUTCSeconds() === 0 &&
    instant.getUTCMilliseconds() === 0;
  if (!utcMidnight) return localDateOf(instant);
  return `${instant.getUTCFullYear()}-${pad(instant.getUTCMonth() + 1)}-${pad(instant.getUTCDate())}`;
}

function localDateOf(instant: Date): string {
  return `${instant.getFullYear()}-${pad(instant.getMonth() + 1)}-${pad(instant.getDate())}`;
}

function toInstant(value: unknown): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const instant = value instanceof Date ? new Date(value.getTime()) : new Date(value as string | number);
  return Number.isNaN(instant.getTime()) ? null : instant;
}

function parseIsoDate(text: string): [number, number, number] {
  const match = ISO_DATE.exec(text);
  if (!match) throw new RangeError(`Invalid calendar date "${text}", expected YYYY-MM-DD`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  const exists = probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day;
  if (!exists) throw new RangeError(`Calendar date "${text}" does not exist`);
  return [year, month, day];
}

function parseIsoTime(text: string): [number, number] {
  const match = ISO_TIME.exec(text);
  const hours = Number(match?.[1]);
  const minutes = Number(match?.[2]);
  if (!match || hours > 23 || minutes > 59) throw new RangeError(`Invalid time "${text}", expected HH:mm`);
  return [hours, minutes];
}
