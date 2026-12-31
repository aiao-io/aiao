import { orderEnglish } from '@aiao/rx-admin-template-orders/messages';
import { collaborationEnglish } from '@aiao/rx-collaboration/testing/e2e';
import { modelEnMessages, modelMessages } from '@aiao/rx-model/headless';
import { test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * 三端全栈用例的双语运行（各故事 AC 里的「界面语言中文与英文各一遍」）：中文项目（`react`、`angular`、`vue`）跑全部用例，
 * 英文项目（`react-en`、`angular-en`、`vue-en`，浏览器语言 en-US）只跑带 `@bilingual` 标签的用例。用例里按界面文案定位或断言时
 * 写中文原文并经 {@link t} 取当前项目语言的文案：协作界面的词条取协作包的英文目录，订单页的取订单包的，外壳、页面与实体的显示名取应用的中英文
 * 目录（三端目录内容相同，取 React 的），列表与表单的固定文案取 rx-model 的目录。testid 与用户录入的内容不经翻译。
 *
 * 应用的目录在运行时按路径读源文件解析，不静态导入应用的源码。目录都是「键: '文案'」的对象字面量，解析不到某条时 {@link t} 直接报错，不会静默落空。
 * rx-model 的取自它的 `./headless` 入口：包根引入表格库，Playwright 所在的 Node 加载不了。
 */

/** 用例在英文项目里也跑一遍（三端比对按语言分组，见 `rx-admin-template/scripts/framework-parity.mjs`）。 */
export const bilingual = { tag: '@bilingual' } as const;

/** 当前 Playwright 项目的界面语言。 */
export function uiLanguage(): 'zh' | 'en' {
  return (test.info().project.use.locale ?? 'zh-CN').startsWith('en') ? 'en' : 'zh';
}

/** React 应用里的词条源文件（本文件往上：support → e2e → fullstack-e2e → apps）。 */
const source = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../../../react/src/app/i18n/${name}`, import.meta.url)), 'utf8');

/**
 * 从源文件里取一个导出的对象字面量：`export const <name>…= {` 到行首的 `}`（`};`、`} as const;`、`} satisfies …;`），解析成
 * 「键 → 文案」。
 * 键可以带引号也可以不带，文案是单引号字符串（可以换行到下一行）。
 */
function catalog(text: string, name: string): Map<string, string> {
  const start = text.indexOf(`export const ${name}`);
  if (start === -1) throw new Error(`目录里没有 ${name}`);
  const open = text.indexOf('{', start);
  const close = open + text.slice(open).search(/\n\}/);
  const body = text.slice(open + 1, close);
  const entries = new Map<string, string>();
  for (const match of body.matchAll(/^\s*(?:'((?:[^'\\]|\\.)+)'|([\w$.]+)):\s*'((?:[^'\\]|\\.)*)'/gm))
    entries.set(match[1] ?? match[2], match[3].replace(/\\'/g, "'"));
  return entries;
}

/** 中文目录与英文目录按键配对：中文文案 → 英文文案。 */
const pairs = (zh: ReadonlyMap<string, string>, en: ReadonlyMap<string, string>): [string, string][] =>
  [...zh].flatMap(([key, value]) => (en.has(key) ? [[value, en.get(key)!]] : []));

/** rx-model 的中文目录：随包登记的唯一一份，英文目录另外导出。 */
function modelZhMessages(): Readonly<Record<string, string>> {
  const found = modelMessages.find(({ locale }) => locale === 'zh-Hans');
  if (!found) throw new Error('rx-model 没有中文目录');
  return found.messages;
}

let appEnglish: ReadonlyMap<string, string> | undefined;
/** 应用目录（外壳、页面与实体显示名）与 rx-model 目录的中文文案 → 英文，第一次用到时读应用的源文件。 */
function appCatalog(): ReadonlyMap<string, string> {
  if (appEnglish) return appEnglish;
  const domain = source('domain-messages.ts');
  const page = source('page-messages.ts');
  appEnglish = new Map([
    ...pairs(new Map(Object.entries(modelZhMessages())), new Map(Object.entries(modelEnMessages))),
    ...pairs(catalog(page, 'pageZhMessages'), catalog(page, 'pageEnMessages')),
    ...pairs(catalog(domain, 'domainModelZhMessages'), catalog(domain, 'domainModelEnMessages')),
    ...pairs(catalog(domain, 'domainZhMessages'), catalog(domain, 'domainEnMessages'))
  ]);
  return appEnglish;
}

let entityEnglish: ReadonlyMap<string, string> | undefined;
/** 实体显示名（只取 `*.displayName` 词条）的中文 → 英文，第一次用到时读源文件。 */
function entityNames(): ReadonlyMap<string, string> {
  if (entityEnglish) return entityEnglish;
  const domain = source('domain-messages.ts');
  const english = catalog(domain, 'domainModelEnMessages');
  entityEnglish = new Map(
    [...catalog(domain, 'domainModelZhMessages')].flatMap(([key, value]) =>
      key.endsWith('.displayName') && english.has(key) ? [[value, english.get(key)!] as const] : []
    )
  );
  return entityEnglish;
}

/**
 * 实体显示名在当前项目语言下的写法（侧栏菜单项名）：只查实体的 `displayName` 词条。{@link t} 按中文文案合并目录，
 * 同一个中文词在别处另有英文（「资产」既是资产实体的「Assets」，也是维护记录里关联字段的「Asset」；「项目」「里程碑」同理），
 * 后者会盖掉前者，按 {@link t} 取到的单数名去匹配菜单会落到别的实体上（「Asset」以 `^Asset(\s|$)` 匹配到「Asset categories」）。
 *
 * @param zh - 实体显示名的中文原文
 * @returns 当前语言下的实体显示名；没有这个实体时抛错
 */
export function entityName(zh: string): string {
  if (uiLanguage() === 'zh') return zh;
  const name = entityNames().get(zh);
  if (name === undefined) throw new Error(`没有实体显示名：${zh}`);
  return name;
}

/**
 * 界面文案在当前项目语言下的写法：中文项目原样返回（填好占位符），英文项目先查协作包的英文目录，再查应用与 rx-model 的目录；
 * 都没有时抛错，免得用例在英文一遍里拿中文原文去找而静默落空。
 *
 * @param zh - 中文原文（协作词条的键，或应用、rx-model 目录里的中文文案），占位符写成 `{v0}`、`{v1}`
 * @param values - 占位符的取值
 * @returns 当前语言的文案
 */
export function t(zh: string, values: Record<string, string | number> = {}): string {
  const template = uiLanguage() === 'zh' ? zh : (collaborationEnglish[zh] ?? orderEnglish[zh] ?? appCatalog().get(zh));
  if (template === undefined) throw new Error(`没有英文词条：${zh}`);
  return template.replace(/\{(v\d+)\}/g, (match, key: string) =>
    Object.hasOwn(values, key) ? String(values[key]) : match
  );
}

/**
 * 界面文案在当前项目语言下的正则（文案同 {@link t}）：`wildcards` 里的占位符换成给定的正则片段，其余占位符按 `values` 填好，
 * 其余字符按字面匹配，整句锚定开头与结尾。用于文案里夹着动态部分（版本标识、修订号）或只核对开头的定位与断言。
 *
 * @param zh - 中文原文，规则同 {@link t}
 * @param wildcards - 占位符 → 正则片段（例如 `{ v1: '\\d+' }`）
 * @param values - 其余占位符的取值
 * @returns 锚定首尾的正则
 */
export function tPattern(
  zh: string,
  wildcards: Record<string, string>,
  values: Record<string, string | number> = {}
): RegExp {
  const escaped = t(zh, values).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(
    `^${escaped.replace(/\\\{(v\d+)\\\}/g, (match, key: string) => (Object.hasOwn(wildcards, key) ? wildcards[key] : match))}$`
  );
}
