/**
 * 源码与文档核对函数在很长的输入上也要按长度线性跑完：应用拿它们核对自己的源码与文档，输入不由协作包控制。
 */
import { describe, expect, it } from 'vitest';
import { documentProblems, missingBypass, permissionScan, themesOf } from './source-checks.testing.js';
import { spaceFeatures } from './space-features.js';

const long = 40_000;
/** 线性的写法在这个长度上只要几毫秒，会回溯的写法要好几秒；上限留得宽，机器忙时也不会误报。 */
const limitMs = 2_000;

/** 跑一次并要求在上限之内，返回结果。 */
function quickly<T>(run: () => T): T {
  const started = performance.now();
  const result = run();
  expect(performance.now() - started).toBeLessThan(limitMs);
  return result;
}

const scan = (text: string) => quickly(() => permissionScan([{ path: 'a.ts', text }]));

describe('读成员列表的扫描', () => {
  it.each([
    'members.find(m => m.id === user.id)',
    'members.find((m) => m.id === this.auth.user?.id)',
    'members\n  .find(\n    member => member.id === props.user!.id\n  )'
  ])('认得 %j', text => {
    expect(scan(text)).toEqual(['a.ts:1 读成员列表判定权限，改为按功能判定（feature）']);
  });

  it.each([
    'members.find(m => m.id === owner.id)',
    'members.find(m => m.id === user.email)',
    'members.find(m => m.id === id)'
  ])('不是找自己那一行的不算：%j', text => expect(scan(text)).toEqual([]));

  it.each([
    ['左括号后很长的空白', `members.find(${' '.repeat(long)}`],
    ['参数名后很长的空白', `members.find(m${' '.repeat(long)}`],
    ['很长的取值', `members.find(m => m.id === ${'user'.repeat(long)}`]
  ])('%s：很快跑完', (_, text) => {
    expect(scan(text)).toEqual([]);
  });
});

describe('绕过界面负例的登记', () => {
  it('很多空行：很快跑完', () => {
    const missing = missingBypass(spaceFeatures, '');
    expect(quickly(() => missingBypass(spaceFeatures, '\n'.repeat(long)))).toEqual(missing);
  });
});

describe('文档里给人读的文字', () => {
  const problems = (text: string) => quickly(() => documentProblems('a.md', text));

  it('注释、标签与链接地址不参与核对，删掉的两侧不会拼成新标签', () => {
    expect(problems('<!-- 工作区 --><a title="工作区">正文</a>[链接](./工作区.md)')).toEqual([]);
    expect(problems('<a <!-- 说明 --> 工作区>')).toHaveLength(1);
  });

  it.each([
    ['没有收尾的注释', '<!--'],
    ['没有收尾的标签', '<a '],
    ['没有收尾的链接地址', '](']
  ])('很多%s：很快跑完，后面的正文照样核对', (_, open) => {
    expect(problems(`${open.repeat(long)}工作区`)).toHaveLength(1);
  });
});

describe('读 Tailwind 入口里的主题', () => {
  const enabled = "@plugin 'daisyui/index.js' {\n  themes: light --default, dark;\n}\n";
  const theme = "@plugin 'daisyui/theme' {";

  it('主题名与色值覆盖都读得出，注释和引用别的色值不影响', () => {
    const css = `${enabled}${theme}\n  name: 'dark';\n  /* 覆盖 --color-primary */\n  --color-primary: oklch(70% 0.1 250);\n  --color-info: var(--color-primary);\n}\n`;
    expect(themesOf(css)).toEqual({
      names: ['light', 'dark'],
      overrides: { dark: { primary: 'oklch(70% 0.1 250)', info: 'var(--color-primary)' } }
    });
  });

  it('没有启用主题：报错；输入很长时也很快', () => {
    expect(() => themesOf('body {}')).toThrow('这份样式没有启用 daisyUI 主题');
    quickly(() => expect(() => themesOf('themes:'.repeat(long))).toThrow('这份样式没有启用 daisyUI 主题'));
  });

  it.each([
    ['没有收尾的主题块', `${theme}name: '-';`.repeat(long)],
    ['没有取值的色名', `${theme}name: 'dark';${'--color-'.repeat(long)};}`],
    ['色名后很长的空白', `${theme}name: 'dark';--color-a:${' '.repeat(long)}}`]
  ])('%s：很快跑完，不当成覆盖', (_, css) => {
    const { overrides } = quickly(() => themesOf(`${enabled}${css}`));
    expect(Object.values(overrides).flatMap(colors => Object.keys(colors))).toEqual([]);
  });
});
