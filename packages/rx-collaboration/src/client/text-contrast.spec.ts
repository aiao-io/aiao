import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/** 语气色：浅色主题里它们在白底上的对比度只有 1.8～2.9，不到 WCAG AA 的 4.5:1，只能给不读出来的装饰图标。 */
const toneText = /(?<![\w:-])text-(?:warning|info|success|error)(?:\/\d+)?(?![\w-])/;
/** 比 70% 更淡的正文色：emerald、retro、nord 主题里不到 4.5:1。 */
const faintText = /(?<![\w:-])text-base-content\/(?:[1-6]\d|\d)(?!\d)/;
/** 语气底色配套的前景色：只在同一种实心底色上够对比，离开它（没有底色，或底色带透明度）在深色主题里看不清。 */
const pairedText = /(?<![\w:-])text-(warning|info|success|error)-content(?![\w-])/;
/** daisyUI 的浅底样式默认拿语气色写字，要一并写上正文色。 */
const softStyle = /(?<![\w-])(?:badge|alert)-soft(?![\w-])/;

/**
 * 主色写字（含悬停时变主色、掺了主色的混色与 daisyUI 的 `link-*`）：cupcake、emerald、retro 等主题的主色在自己的底色上只有 1.2～3.4，
 * 用户还能在外观设置里把主色改成任意颜色。
 */
const primaryText =
  /(?<![\w-])(?:text-primary(?![\w-])|link-(?:primary|secondary|accent|neutral|info|success|warning|error)(?![\w-])|text-\[color-mix\([^\]]*--color-primary)/;

/** daisyUI 菜单的标题行默认是 40% 的正文色（light 主题里 2.5），要一并写上够深的正文色。 */
const menuTitle = /(?<![\w-])menu-title(?![\w-])/;

/** 一段类名写的文字对比度不够的原因；够时没有。 */
function problemOf(classes: string): string | null {
  if (toneText.test(classes)) return '语气色写字';
  if (faintText.test(classes)) return '正文色太淡';
  if (primaryText.test(classes)) return '主色写字';
  const paired = pairedText.exec(classes)?.[1];
  if (paired && !new RegExp(`(?<![\\w-])(?:bg|badge|btn|alert)-${paired}(?![\\w/-])`).test(classes))
    return '前景色没有配套的底色';
  if (menuTitle.test(classes) && !/(?<![\w-])text-base-content(?![\w-])/.test(classes)) return '菜单标题太淡';
  if (softStyle.test(classes) && !/(?<![\w-])text-base-content(?![\w/-])/.test(classes)) return '浅底样式用语气色写字';
  return null;
}

/** 类名交给了谁：跨过条件表达式、模板串与括号，取外面那个调用的函数名；不在调用里（图标表里的一项）时没有。 */
function receiverOf(node: ts.Node): string | null {
  let at = node.parent;
  while (
    ts.isConditionalExpression(at) ||
    ts.isTemplateExpression(at) ||
    ts.isTemplateSpan(at) ||
    ts.isParenthesizedExpression(at)
  )
    at = at.parent;
  if (ts.isVariableDeclaration(at)) return at.name.getText();
  if (!ts.isCallExpression(at)) return null;
  return ts.isPropertyAccessExpression(at.expression) ? at.expression.name.text : at.expression.getText();
}

/** 图标是装饰（`icon()` 一律带 `aria-hidden`），`classList.remove` 是去掉颜色：这两处不算写字。 */
const notText = new Set(['icon', 'remove']);

/** 一个源文件里文字对比度不够的地方：`文件:行 原因`。 */
function problemsIn(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(join(import.meta.dirname, file), 'utf8'),
    ts.ScriptTarget.Latest,
    true
  );
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    ts.forEachChild(node, visit);
    if (!ts.isStringLiteralLike(node) && !ts.isTemplateHead(node) && !ts.isTemplateMiddleOrTemplateTail(node)) return;
    const problem = problemOf(node.text);
    if (!problem) return;
    const receiver = receiverOf(node);
    if (receiver === null || notText.has(receiver)) return;
    found.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${problem}`);
  };
  visit(source);
  return found;
}

describe('文字的对比度：语气与主色只体现在图标、边框与底色上，文字保持正文颜色', () => {
  it('客户端源码里写文字的地方不用语气色、不用主色、不用比 70% 更淡的正文色', () => {
    const files = readdirSync(import.meta.dirname).filter(name => /(?<!\.spec|\.testing)\.ts$/.test(name));
    expect(files.length).toBeGreaterThan(50);
    expect(files.flatMap(problemsIn).join('\n')).toBe('');
  });
});
