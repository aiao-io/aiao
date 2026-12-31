/**
 * 源码与文档核对函数在很长的输入上也要按长度线性跑完：应用拿它们核对自己的源码与文档，输入不由协作包控制。
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import {
  commandCalls,
  contrastProblems,
  documentProblems,
  findBypasses,
  linkProblems,
  missingBypass,
  permissionScan,
  themesOf
} from './source-checks.testing.js';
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

describe('绕过安装清单的入口', () => {
  /** 把一份源码写进临时目录里核对，返回原因。 */
  function reasons(text: string): string[] {
    const root = mkdtempSync(path.join(tmpdir(), 'source-checks-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    writeFileSync(path.join(root, 'a.ts'), text);
    return quickly(() => findBypasses(root, ['.'], new Set())).map(line => line.replace('a.ts：', ''));
  }

  it.each([
    ["import { applyMigrations } from './migrate.js';", '导入 applyMigrations'],
    ["import {\n  readMigrations,\n  applyMigrations as run\n}\nfrom './migrate.js';", '导入 applyMigrations'],
    ['await server.applyMigrations (pool);', '调用 applyMigrations'],
    ['nx run rx-collaboration:migrate', '旧的 migrate 目标'],
    ['node dist/bootstrap.js --migrate', '旧的 bootstrap --migrate'],
    ["['dist/bootstrap.js' , '--migrate']", '旧的 bootstrap --migrate'],
    ["exec('docker/init-db.sh')", '平台的整套初始化脚本 init-db.sh'],
    ["read('03-business-tables.sql')", '平台的测试夹具 03-business-tables.sql']
  ])('认得 %j', (text, reason) => expect(reasons(text)).toEqual([reason]));

  it.each([
    "import { readMigrations } from './migrate.js';\nconst applyMigrations = 1;",
    'export { applyMigrations };',
    'node dist/bootstrap.js --archive-audit'
  ])('不算绕过：%j', text => expect(reasons(text)).toEqual([]));

  it.each([
    ['很多没有收尾的导入', 'import{applyMigrations '.repeat(long / 20)],
    ['导入的花括号后很长的空白', `import{applyMigrations}${' '.repeat(long)}`],
    ['命令名后很长的空白', `bootstrap.js${' '.repeat(long)}`]
  ])('%s：很快跑完', (_, text) => expect(reasons(text)).toEqual([]));
});

describe('文字的对比度', () => {
  const problems = (classes: string) => contrastProblems('a.ts', `element('p', '', '${classes}');`);

  it.each([
    ['text-sm text-warning', '语气色写字'],
    ['text-base-content/40', '正文色太淡'],
    ['hover:text-primary', '主色写字'],
    ['link link-primary', '主色写字'],
    ['text-[color-mix(in_oklab,var(--color-primary),black_20%)]', '主色写字'],
    ['bg-warning/10 text-warning-content', '前景色没有配套的底色'],
    ['menu-title', '菜单标题太淡'],
    ['badge badge-soft', '浅底样式用语气色写字']
  ])('%s：%s', (classes, reason) => expect(problems(classes)).toEqual([`a.ts:1 ${reason}`]));

  it.each([
    'text-base-content/70',
    'bg-warning text-warning-content',
    'menu-title text-base-content',
    'badge badge-soft text-base-content',
    'text-[color-mix(in_oklab,var(--color-info),black_20%)] bg-primary'
  ])('够对比的不算：%s', classes => expect(problems(classes)).toEqual([]));

  it('图标与去掉颜色的不算写字', () => {
    expect(contrastProblems('a.ts', "icon('x', 'text-warning');\nrow.classList.remove('text-error');")).toEqual([]);
  });

  it('很多没有收尾的混色：很快跑完', () => {
    expect(quickly(() => problems('text-[color-mix('.repeat(long / 10)))).toEqual([]);
  });
});

describe('站内链接与命令的去向', () => {
  it('没有经 siteHref、routerPath 的报出文件、行与原文；逐条列出的例外不算', () => {
    const source = [
      "link.href = '/orders';",
      "link.href = siteHref('/orders');",
      "link.setAttribute('href', '/orders');",
      'const here = location.pathname;',
      'const at = routerPath(location.pathname);',
      '  link.href = url;'
    ].join('\n');
    expect(linkProblems('a.ts', source, ['link.href = url;'])).toEqual([
      "a.ts:1 link.href = '/orders';",
      "a.ts:3 link.setAttribute('href', '/orders');",
      'a.ts:4 const here = location.pathname;'
    ]);
  });

  it('认得三种绕过 CommandRoute 的写法', () => {
    expect(commandCalls.send.test('await this.api.command(body)')).toBe(true);
    expect(commandCalls.receipt.test('reads.receipt(workspace, id)')).toBe(true);
    expect(commandCalls.address.test('fetch(`${base}/commands`)')).toBe(true);
    expect(commandCalls.send.test('controller.run(command)')).toBe(false);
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
