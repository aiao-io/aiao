import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 模板的取值：字符串替换 `{{名称}}`，布尔值控制 `-- {{#名称}}` / `-- {{^名称}}` 块。
 */
export type TemplateValues = Readonly<Record<string, string | boolean>>;

/** 本包附带的六套模板（外加审计归档的 pg_cron 调度脚本）。 */
export type TemplateName =
  'caller-grants' | 'members' | 'audit-archive' | 'audit-archive-cron' | 'invitations' | 'quota' | 'entity-tables';

/** 模板渲染失败：占位符没有取值、块没有闭合、取值类型不对，或参数不合规。 */
export class SqlTemplateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SqlTemplateError';
  }
}

const blockLine = /^\s*-- \{\{([#^/])([a-z][a-z0-9_]*)\}\}\s*$/;
const placeholder = /\{\{([a-z][a-z0-9_]*)\}\}/g;

interface Block {
  name: string;
  keep: boolean;
}

/** 块标记行：开块（`#` 真时保留、`^` 假时保留）入栈，闭块出栈并核对名称。 */
function applyBlock(stack: Block[], mark: string, name: string, values: TemplateValues, line: number): void {
  if (mark === '/') {
    const open = stack.pop();
    if (open?.name !== name) throw new SqlTemplateError(`line ${line}: {{/${name}}} does not close an open block`);
    return;
  }
  const flag = values[name];
  if (typeof flag !== 'boolean') throw new SqlTemplateError(`line ${line}: block {{${mark}${name}}} needs a boolean`);
  stack.push({ name, keep: mark === '#' ? flag : !flag });
}

/** 一行里的 `{{名称}}` 换成字符串取值；没有取值或取值不是字符串时报错，不留原样的占位符。 */
function substitute(text: string, values: TemplateValues, line: number): string {
  return text.replace(placeholder, (_match, name: string) => {
    const value = values[name];
    if (typeof value !== 'string') throw new SqlTemplateError(`line ${line}: {{${name}}} needs a string value`);
    return value;
  });
}

/**
 * 渲染一段 SQL 模板。
 *
 * 占位符约定（见包 README）：
 * - `{{名称}}`：换成同名的字符串取值；取值由各模板的渲染函数从参数算出（标识符已校验、字面量已转义），模板本身不拼接用户输入；
 * - 独占一行的 `-- {{#名称}}` … `-- {{/名称}}`：名称为 `true` 时保留块内各行；`-- {{^名称}}` … `-- {{/名称}}` 为 `false` 时保留；
 *   块可以嵌套，标记行本身不进输出。
 *
 * 没有取值的占位符、类型不对的取值与没闭合的块一律报错，输出里不会留下 `{{`。
 *
 * @param source - 模板正文
 * @param values - 取值
 * @returns 渲染后的 SQL
 * @throws SqlTemplateError 占位符或块不合规
 */
export function renderTemplate(source: string, values: TemplateValues): string {
  const stack: Block[] = [];
  const out: string[] = [];
  for (const [index, text] of source.split('\n').entries()) {
    const mark = blockLine.exec(text);
    if (mark) {
      applyBlock(stack, mark[1], mark[2], values, index + 1);
      continue;
    }
    if (stack.every(block => block.keep)) out.push(substitute(text, values, index + 1));
  }
  const open = stack.at(-1);
  if (open) throw new SqlTemplateError(`block {{${open.name}}} is never closed`);
  return out.join('\n');
}

/** 包内 `templates/` 目录：源码（`src/`）与构建产物（`dist/`）都在它的上一级。 */
const templatesDirectory = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates');

/**
 * 读取包内附带的一份模板正文（`templates/<名称>.sql`）。
 *
 * @param name - 模板名称
 * @returns 模板正文（未渲染）
 */
export function readTemplate(name: TemplateName): string {
  return readFileSync(path.join(templatesDirectory, `${name}.sql`), 'utf8');
}

const identifier = /^[a-z_][a-z0-9_]*$/;

/**
 * 校验一个不加引号的 SQL 标识符（小写字母、数字与下划线，不以数字开头）。
 *
 * @param value - 标识符
 * @param label - 报错时指出是哪个参数
 * @returns 原样的标识符
 * @throws SqlTemplateError 不合规
 */
export function sqlIdentifier(value: string, label: string): string {
  if (!identifier.test(value)) throw new SqlTemplateError(`${label} must be a lowercase SQL identifier: ${value}`);
  return value;
}

/**
 * 校验一个带 schema 的名称（`schema.name`，两段都是不加引号的标识符）。
 *
 * @param value - 名称
 * @param label - 报错时指出是哪个参数
 * @returns `{ qualified, schema, name }`
 * @throws SqlTemplateError 不合规
 */
export function qualifiedName(value: string, label: string): { qualified: string; schema: string; name: string } {
  const parts = value.split('.');
  if (parts.length !== 2) throw new SqlTemplateError(`${label} must be schema-qualified (schema.name): ${value}`);
  const [schema, name] = parts.map(part => sqlIdentifier(part, label));
  return { qualified: `${schema}.${name}`, schema, name };
}

/**
 * 校验一个角色名：`PUBLIC` 或不加引号的标识符。
 *
 * @param value - 角色名
 * @returns 原样的角色名
 * @throws SqlTemplateError 不合规
 */
export function roleName(value: string): string {
  return value === 'PUBLIC' ? value : sqlIdentifier(value, 'role');
}

/**
 * SQL 字符串字面量（标准字符串，单引号成对写）。
 *
 * @param value - 文本
 * @returns `'…'`
 */
export function sqlLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

/**
 * 文本数组字面量：`ARRAY['read', 'edit']::text[]`。
 *
 * @param values - 元素
 * @returns 数组字面量
 */
export function textArray(values: readonly string[]): string {
  return `ARRAY[${values.map(sqlLiteral).join(', ')}]::text[]`;
}

/**
 * 生成文件开头的注释：每行前加 `-- `；空数组得到空字符串（模板里放 `{{header}}` 的那一行随之为空行）。
 *
 * @param lines - 注释正文
 * @returns 注释块
 */
export function commentHeader(lines: readonly string[] = []): string {
  return lines.map(line => (line ? `-- ${line}` : '--')).join('\n');
}

/**
 * 作用域键的写法：`'team:{team_id}:app:{app_id}'` 这样的模式，花括号里是分区列名，其余是原样的文本。
 *
 * @param pattern - 作用域键模式
 * @param columns - 允许出现的分区列
 * @param label - 报错时指出是哪个参数
 * @returns 依次的文本段与列段
 * @throws SqlTemplateError 模式里引用了分区列之外的名称、没有引用任何列，或文本段含花括号
 */
export function parseScopePattern(
  pattern: string,
  columns: readonly string[],
  label: string
): readonly { text?: string; column?: string }[] {
  const parts: { text?: string; column?: string }[] = [];
  let rest = pattern;
  for (let open = rest.indexOf('{'); open >= 0; open = rest.indexOf('{')) {
    const close = rest.indexOf('}', open);
    if (close < 0) throw new SqlTemplateError(`${label}: unclosed { in ${pattern}`);
    const column = rest.slice(open + 1, close);
    if (!columns.includes(column))
      throw new SqlTemplateError(`${label}: {${column}} is not one of ${columns.join(', ')}`);
    if (open > 0) parts.push({ text: rest.slice(0, open) });
    parts.push({ column });
    rest = rest.slice(close + 1);
  }
  if (rest) parts.push({ text: rest });
  if (!parts.some(part => part.column)) throw new SqlTemplateError(`${label}: ${pattern} uses no partition column`);
  if (parts.some(part => part.text?.includes('}'))) throw new SqlTemplateError(`${label}: stray } in ${pattern}`);
  return parts;
}

/**
 * 按作用域键模式拼出 SQL 表达式：文本段是字面量，列段是 `别名.列`，用 `||` 连接。
 *
 * @param parts - {@link parseScopePattern} 的结果
 * @param alias - 列的表别名
 * @returns 例如 `'team:' || m.team_id || ':app:' || m.app_id`
 */
export function scopeExpression(parts: readonly { text?: string; column?: string }[], alias: string): string {
  return parts.map(part => (part.column ? `${alias}.${part.column}` : sqlLiteral(part.text ?? ''))).join(' || ');
}

/**
 * 按作用域键模式拼出以函数入参表示的 SQL 表达式：列段换成同名入参 `p_<列>`，用于函数里按入参判定调用者的授权。
 *
 * @param parts - {@link parseScopePattern} 的结果
 * @returns 例如 `'team:' || p_team_id`
 */
export function scopeParamsExpression(parts: readonly { text?: string; column?: string }[]): string {
  return parts.map(part => (part.column ? `p_${part.column}` : sqlLiteral(part.text ?? ''))).join(' || ');
}

/**
 * 分区列名转成命令结果里的驼峰键：`team_id` → `teamId`。
 *
 * @param column - 分区列
 * @returns 驼峰键
 */
export function camelKey(column: string): string {
  return column.replace(/_([a-z0-9])/g, (_match, letter: string) => letter.toUpperCase());
}
