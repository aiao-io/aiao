import { collaborationEnglish } from '../messages.js';
/** 应用提供的翻译函数：入参是 `collaboration.<中文原文>` 形式的消息键与占位符取值（`v0`、`v1`…），返回译文。 */
export type Translate = (key: string, values: Record<string, string>) => string;
let translate: Translate | undefined;
/** 应用补进来的词条（{@link registerMessages}）。 */
const appMessages = new Set<string>();
/** 安装当前使用的翻译函数；传入 undefined 则直接显示中文原文。`mountCollaboration` 在挂载时调用。 */
export function useTranslation(value: Translate | undefined): void {
  translate = value;
}
/**
 * 登记应用自己的词条：应用页面、登记的本机数据与应用触发器的拒绝，用 {@link tx} 显示的文案不在协作包的词条表里，登记之后才交给应用翻译。
 * 应用另要把同一份词条的中英文都以 `collaboration.<中文原文>` 为键放进自己的翻译运行时，做法同 `collaborationZhMessages` 与
 * `collaborationEnMessages`；只登记、不放词条，界面显示的就是这个键。
 *
 * @param messages - 中文原文到英文译文的词条，这里只用它的键
 */
export function registerMessages(messages: Readonly<Record<string, string>>): void {
  for (const text of Object.keys(messages)) appMessages.add(text);
}
/** 固定产品文案交给应用翻译运行时；用户记录值不作为词条查找。 */
export function tx(text: string, values: Record<string, unknown> = {}): string {
  const args = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(value)]));
  if (translate && (Object.hasOwn(collaborationEnglish, text) || appMessages.has(text)))
    return translate(`collaboration.${text}`, args);
  return text.replace(/\{(v\d+)\}/g, (_match, key: string) => args[key] ?? `{${key}}`);
}
