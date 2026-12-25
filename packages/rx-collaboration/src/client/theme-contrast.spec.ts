import daisyThemes from 'daisyui/theme/object';
import { Window } from 'happy-dom';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepFocusDisabled } from './branch-cells.js';
import { button, dangerIconClass } from './elements.js';

/**
 * 链接与删除图标在每个主题、每种状态里的对比度，按主题的真实色值算（WCAG 2.2：正文大小的文字 4.5:1，图标 3:1）。
 *
 * 类名怎么落成颜色照 daisyUI 5 的规则：`link-*` 悬停时掺两成黑；幽灵按钮悬停时底色是 `base-200` 掺 7% 的黑，键盘聚焦时是 `base-200`，
 * 停用时没有底色、文字是两成的正文色；`text-*` 工具类压过这些组件样式。
 */

type Color = readonly [number, number, number];
type Theme = Readonly<Record<string, Color>>;
type State = 'rest' | 'hover' | 'focus' | 'disabled';

const black: Color = [0, 0, 0];
const root = join(import.meta.dirname, '../../../..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

const encode = (value: number) => (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055);
const decode = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const clip = (value: number) => Math.min(1, Math.max(0, value));

/** `#rrggbb` 转 OKLab。 */
function fromHex(hex: string): Color {
  const [r, g, b] = [1, 3, 5].map(at => decode(Number.parseInt(hex.slice(at, at + 2), 16) / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  ];
}

/** 主题里的一个色值（`oklch(…)` 或 `#rrggbb`）转 OKLab；认不出的写法直接失败，不当成黑色。 */
function parseColor(value: string): Color {
  if (/^#[\da-f]{6}$/i.test(value)) return fromHex(value);
  const parts = /^oklch\(([\d.]+)% ([\d.]+) ([\d.]+|none)\)$/.exec(value);
  if (!parts) throw new Error(`认不出的色值：${value}`);
  const hue = parts[3] === 'none' ? 0 : (Number(parts[3]) * Math.PI) / 180;
  return [Number(parts[1]) / 100, Number(parts[2]) * Math.cos(hue), Number(parts[2]) * Math.sin(hue)];
}

/** OKLab 转屏幕上的 sRGB（超出色域的分量截断）。 */
function toScreen([lightness, a, b]: Color): Color {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    encode(clip(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s)),
    encode(clip(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s)),
    encode(clip(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s))
  ];
}

/** 按份额混合：OKLab 里就是 `color-mix(in oklab, …)`，sRGB 里就是半透明叠加。 */
const mix = (over: Color, under: Color, share: number): Color => [
  over[0] * share + under[0] * (1 - share),
  over[1] * share + under[1] * (1 - share),
  over[2] * share + under[2] * (1 - share)
];
const luminance = (color: Color) => 0.2126 * decode(color[0]) + 0.7152 * decode(color[1]) + 0.0722 * decode(color[2]);
function contrast(one: Color, other: Color): number {
  const [dark, light] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
}

/** 一段 CSS 里声明的主题色。 */
const declared = (css: string): Theme =>
  Object.fromEntries(
    [...css.matchAll(/--color-([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, parseColor(value)])
  );

/** 工作台启用的全部主题：daisyUI 的十个（含应用对色值的覆盖）与外壳 `admin.css` 自带的两个。 */
function enabledThemes(): Record<string, Theme> {
  const app = read('rx-admin-template/apps/react/src/styles.css');
  const names = /themes:([^;]+);/
    .exec(app)![1]
    .split(',')
    .map(name => name.trim().split(' ')[0]);
  const overrides = Object.fromEntries(
    [...app.matchAll(/@plugin 'daisyui\/theme' \{\s*name: '([\w-]+)';([^}]+)\}/g)].map(([, name, css]) => [
      name,
      declared(css)
    ])
  );
  const builtin = names.map(name => {
    const css = Object.entries(daisyThemes[name as keyof typeof daisyThemes]).map(
      ([key, value]) => `${key}: ${value};`
    );
    return [name, { ...declared(css.join('\n')), ...overrides[name] }];
  });
  const shell = [...read('packages/rx-admin/admin.css').matchAll(/ {2}\[data-theme='([\w-]+)'\] \{([^}]+)\}/g)].map(
    ([, name, css]) => [name, declared(css)]
  );
  return Object.fromEntries([...builtin, ...shell]);
}
const themes = enabledThemes();

/** 底色：主题色，可掺一份黑（daisyUI 按钮的悬停），可再叠一层半透明的颜色。 */
interface Surface {
  readonly base: string;
  readonly darken?: number;
  readonly tint?: readonly [color: string, share: number];
}
const named = (theme: Theme, name: string): Color => (name.startsWith('#') ? fromHex(name) : theme[name]);
function surfaceColor(theme: Theme, { base, darken = 0, tint }: Surface): Color {
  const under = toScreen(mix(black, theme[base], darken));
  return tint ? mix(toScreen(named(theme, tint[0])), under, tint[1]) : under;
}

/** 一个 `text-*` 工具类写的颜色与不透明度；写的是字号等时没有。 */
function utilityColor(theme: Theme, utility: string): { color: Color; alpha: number } | null {
  const mixed = /^text-\[color-mix\(in_oklab,var\(--color-([\w-]+)\),var\(--color-([\w-]+)\)_(\d+)%\)\]$/.exec(utility);
  if (mixed) return { color: mix(theme[mixed[2]], theme[mixed[1]], Number(mixed[3]) / 100), alpha: 1 };
  const plain = /^text-([a-z-]+?(?:-\d00)?)(?:\/(\d+))?$/.exec(utility);
  if (!plain || !Object.hasOwn(theme, plain[1])) return null;
  return { color: theme[plain[1]], alpha: Number(plain[2] ?? 100) / 100 };
}

/** 类名在一种状态里写出的颜色；没有写颜色（继承外面的）时为 null。 */
function foreground(theme: Theme, classes: string, state: State): { color: Color; alpha: number } | null {
  const tokens = classes.split(/\s+/);
  const hovered =
    state === 'hover' ? tokens.filter(token => token.startsWith('hover:')).map(token => token.slice(6)) : [];
  for (const token of [...hovered, ...tokens]) {
    const found = utilityColor(theme, token);
    if (found) return found;
  }
  const tone = tokens.map(token => /^link-([a-z]+)$/.exec(token)?.[1]).find(name => name && Object.hasOwn(theme, name));
  if (tone) return { color: state === 'hover' ? mix(theme[tone], black, 0.8) : theme[tone], alpha: 1 };
  if (tokens.includes('btn-disabled')) return { color: theme['base-content'], alpha: 0.2 };
  return null;
}

/** 每个主题、每种状态、每种底色里不够的地方：`主题 状态 底色 对比度`。 */
function shortfalls(
  classes: string,
  minimum: number,
  cases: Partial<Record<State, readonly Surface[]>>,
  palette: Record<string, Theme> = themes
): string[] {
  const found: string[] = [];
  for (const [name, theme] of Object.entries(palette))
    for (const [state, surfaces] of Object.entries(cases) as [State, readonly Surface[]][])
      for (const surface of surfaces) {
        const text = foreground(theme, classes, state);
        if (!text) throw new Error(`没有写颜色：${classes}`);
        const under = surfaceColor(theme, surface);
        const ratio = contrast(mix(toScreen(text.color), under, text.alpha), under);
        if (ratio < minimum) found.push(`${name} ${state} ${JSON.stringify(surface)} ${ratio.toFixed(2)}`);
      }
  return found;
}

/** 客户端源码里的字符串常量与每个 `<a>` 的类名（引用的常量已代入，条件的两边都算）。 */
function sources(): { constants: Map<string, string>; anchors: { at: string; classes: string }[] } {
  const files = readdirSync(import.meta.dirname)
    .filter(name => /(?<!\.spec|\.testing)\.ts$/.test(name))
    .map(name => {
      const text = readFileSync(join(import.meta.dirname, name), 'utf8');
      return ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
    });
  const constants = new Map<string, string>();
  for (const file of files)
    for (const statement of file.statements)
      if (ts.isVariableStatement(statement))
        for (const { name, initializer } of statement.declarationList.declarations)
          if (initializer && ts.isStringLiteralLike(initializer)) constants.set(name.getText(), initializer.text);
  /** 一个类名表达式能取到的每一种写法：条件表达式的两边各算一种。 */
  const textsOf = (node: ts.Expression): string[] => {
    if (ts.isStringLiteralLike(node)) return [node.text];
    if (ts.isParenthesizedExpression(node)) return textsOf(node.expression);
    if (ts.isConditionalExpression(node)) return [...textsOf(node.whenTrue), ...textsOf(node.whenFalse)];
    if (ts.isTemplateExpression(node))
      return node.templateSpans.reduce(
        (heads, span) => heads.flatMap(head => textsOf(span.expression).map(text => head + text + span.literal.text)),
        [node.head.text]
      );
    const known = ts.isIdentifier(node) ? constants.get(node.text) : undefined;
    if (known === undefined) throw new Error(`认不出的类名：${node.getText()}`);
    return [known];
  };
  const anchors: { at: string; classes: string }[] = [];
  const visit = (file: ts.SourceFile, node: ts.Node): void => {
    ts.forEachChild(node, child => visit(file, child));
    if (!ts.isCallExpression(node) || !/^(?:element|userElement)$/.test(node.expression.getText())) return;
    const [tag, , classes] = node.arguments;
    if (!classes || !ts.isStringLiteralLike(tag) || tag.text !== 'a') return;
    const line = file.getLineAndCharacterOfPosition(node.getStart()).line + 1;
    for (const text of textsOf(classes)) anchors.push({ at: `${file.fileName}:${line}`, classes: text });
  };
  for (const file of files) visit(file, file);
  return { constants, anchors };
}
const { constants, anchors } = sources();

/** 链接所在的底色：页面、分区表头、当前分支的行、提示条，以及审计里「恢复」一类的行。 */
const pageSurfaces: readonly Surface[] = [
  { base: 'base-100' },
  { base: 'base-200' },
  { base: 'base-100', tint: ['primary', 0.05] },
  { base: 'base-100', tint: ['warning', 0.1] },
  { base: 'base-100', tint: ['#8957e5', 0.1] }
];
/** 胶囊自己的浅底，叠在页面与分区表头上。 */
const pillSurfaces: readonly Surface[] = [
  { base: 'base-100', tint: ['primary', 0.1] },
  { base: 'base-200', tint: ['primary', 0.1] }
];
const textStates = (surfaces: readonly Surface[]) => ({ rest: surfaces, hover: surfaces, focus: surfaces });
const surfacesOf = (classes: string) => (classes.includes('bg-primary/10') ? pillSurfaces : pageSurfaces);

let window: Window;
beforeEach(() => {
  window = new Window();
  for (const name of ['document', 'HTMLElement', 'Node', 'SVGElement', 'CSS'] as const)
    vi.stubGlobal(name, window[name]);
});
afterEach(() => vi.unstubAllGlobals());

describe('每个主题里的对比度', () => {
  it('算的是工作台启用的十二个主题，算法与公认的数值一致', () => {
    expect(Object.keys(themes).sort()).toEqual(
      [
        ...['light', 'dark', 'cupcake', 'emerald', 'corporate', 'retro', 'nord', 'dracula', 'night', 'business'],
        ...['material', 'material-dark']
      ].sort()
    );
    expect(contrast(toScreen(fromHex('#000000')), toScreen(fromHex('#ffffff')))).toBeCloseTo(21, 2);
    expect(contrast(toScreen(fromHex('#767676')), toScreen(fromHex('#ffffff')))).toBeCloseTo(4.54, 2);
  });

  /** 自己写了颜色的链接。70% 的次要文字（审计里没选中的分类）跟着主题的正文色走，下限由 `text-contrast.spec.ts` 管。 */
  const colored = anchors.filter(({ classes }) => foreground(themes['light'], classes, 'rest')?.alpha === 1);

  it('链接的文字在平时、悬停、键盘聚焦时都不低于 4.5:1', () => {
    expect(colored.length).toBeGreaterThanOrEqual(7);
    const problems = colored.flatMap(({ at, classes }) =>
      shortfalls(classes, 4.5, textStates(surfacesOf(classes))).map(problem => `${at} ${problem}`)
    );
    expect(problems.join('\n')).toBe('');
  });

  it('分支名胶囊的文字不低于 4.5:1', () => {
    const pills = ['pillClass', 'branchPillClass'].map(name => constants.get(name)!);
    expect(pills.flatMap(classes => shortfalls(classes, 4.5, textStates(pillSurfaces))).join('\n')).toBe('');
  });

  it('用户在外观设置里自选主色之后，链接与胶囊照样不低于 4.5:1', () => {
    const corners = ['00', 'ff'].flatMap(r => ['00', 'ff'].flatMap(g => ['00', 'ff'].map(b => `#${r}${g}${b}`)));
    const custom = Object.fromEntries(
      Object.entries(themes).flatMap(([name, theme]) =>
        corners.map(hex => [`${name} 主色 ${hex}`, { ...theme, primary: fromHex(hex) }])
      )
    );
    const classes = [...new Set([...colored.map(link => link.classes), constants.get('pillClass')!])];
    expect(classes.flatMap(item => shortfalls(item, 4.5, textStates(surfacesOf(item)), custom)).join('\n')).toBe('');
  });

  it('删除图标在平时、悬停、键盘聚焦、停用时都不低于 3:1', () => {
    const remove = button('删除', () => undefined, false, {
      tone: 'ghost',
      size: 'xs',
      icon: 'trash-2',
      iconOnly: true,
      className: dangerIconClass
    });
    const row: readonly Surface[] = [
      { base: 'base-100' },
      { base: 'base-200' },
      { base: 'base-100', tint: ['primary', 0.05] }
    ];
    const enabled = shortfalls(remove.className, 3, {
      rest: row,
      hover: [{ base: 'base-200', darken: 0.07 }],
      focus: [{ base: 'base-200' }]
    });
    const disabled = shortfalls(keepFocusDisabled(remove, '这是当前所在的分支').className, 3, { disabled: row });
    expect([...enabled, ...disabled].join('\n')).toBe('');
  });
});
