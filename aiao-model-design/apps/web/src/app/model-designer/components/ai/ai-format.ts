/** 把翻译文案里的 `{name}` 占位换成取值；没给值的占位原样保留。 */
export function fillTemplate(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));
}
