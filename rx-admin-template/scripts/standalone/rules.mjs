/**
 * 改写规则：每条写明原因、改哪些文件、怎么改。规则没有命中就报错，所以模板改了写法而规则没跟上时，会在这里停下，不会悄悄漏改。
 */

/** @typedef {Map<string, string | Buffer>} Files 路径 → 内容；二进制文件是 Buffer，不参与改写 */
/**
 * @typedef {object} Rule
 * @property {string} reason 为什么要改
 * @property {string[] | { test(file: string): boolean, toString(): string }} files 写明的文件每个都要改到；按样式（正则）选的至少改到一个
 * @property {(text: string, file: string) => string | undefined} edit 返回 `undefined` 就是删掉这个文件
 */

/** 改一个文件，返回有没有变化。 */
function editFile(files, file, edit) {
  const text = files.get(file);
  if (typeof text !== 'string') return false;
  const edited = edit(text, file);
  if (edited === undefined) files.delete(file);
  else files.set(file, edited);
  return edited !== text;
}

/** 执行一条规则，返回没有命中的文件或样式。 */
function applyRule(files, rule) {
  const named = Array.isArray(rule.files);
  const candidates = named ? rule.files : [...files.keys()].filter(file => rule.files.test(file));
  const unchanged = candidates.filter(file => !editFile(files, file, rule.edit));
  if (named) return unchanged;
  return unchanged.length === candidates.length ? [String(rule.files)] : [];
}

/**
 * 依次执行规则，返回改好的一份；传进来的不动。
 *
 * @param {Files} files
 * @param {Rule[]} rules
 * @returns {Files}
 * @throws 有规则没有命中
 */
export function applyRules(files, rules) {
  const result = new Map(files);
  const idle = rules.flatMap(rule => applyRule(result, rule).map(name => `${rule.reason}：${name} 没有可改的内容`));
  if (idle.length) throw new Error(`改写规则过时，照现在的写法改规则：\n${idle.join('\n')}`);
  return result;
}

/**
 * 逐处替换，每一处都要找得到。
 *
 * @param {[string | RegExp, string][]} replacements
 * @returns {(text: string) => string}
 */
export const replaceEach = replacements => text =>
  replacements.reduce((current, [from, to]) => {
    const replaced = current.replaceAll(from instanceof RegExp ? new RegExp(from, withGlobal(from)) : from, to);
    if (replaced === current) throw new Error(`没有找到要替换的 ${from}`);
    return replaced;
  }, text);

const withGlobal = ({ flags }) => (flags.includes('g') ? flags : `${flags}g`);

/**
 * 按值改 JSON；值没有变时原样返回，不重排。
 *
 * @param {(value: any, file: string) => unknown} edit 返回改好的值，不改传进来的
 * @returns {(text: string, file: string) => string}
 */
export const editJson = edit => (text, file) => {
  const value = JSON.parse(text);
  const edited = JSON.stringify(edit(value, file), null, 2);
  return edited === JSON.stringify(value, null, 2) ? text : `${edited}\n`;
};
