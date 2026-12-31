import { describe, expect, it } from 'vitest';
import { declaredCases } from './source-checks.testing.js';

const title = '被核对的用例';
const casesIn = (source: string, file = 'a.spec.ts') => declaredCases(file, source);
const runs = { cases: [title], excluded: [] };
const excluded = { cases: [], excluded: [title] };

describe('一份用例源码里声明了哪些具名用例', () => {
  it.each([
    ['顶层的用例', `test('${title}', async () => {});`],
    [
      '嵌套的分组',
      `test.describe('组', () => {\n  describe('内层', () => {\n    it('${title}', () => {});\n  });\n});`
    ],
    ['skip: false', `test('${title}', { skip: false }, async () => {});`],
    ['别的选项', `test('${title}', { timeout: 5_000, tag: '@bilingual' }, async () => {});`],
    // 用例体里按环境决定要不要跳过，静态判定不了，照会运行的算
    ['用例体里的条件跳过', `test('${title}', async () => {\n  test.skip(!process.env['DB'], '没有数据库');\n});`],
    [
      '注释与字符串里的 describe.skip',
      `// describe.skip('组', () => {\nconst note = 'describe.skip(';\ntest('${title}');`
    ],
    ['包在函数里', `function register() {\n  test('${title}', () => {});\n}\nregister();`]
  ])('%s：会运行', (_how, source) => {
    expect(casesIn(source)).toEqual(runs);
  });

  it('别的分组被跳过，不影响这一条', () => {
    const source = `describe.skip('别的组', () => {\n  test('别的用例', () => {});\n});\ntest('${title}', () => {});`;
    expect(casesIn(source)).toEqual({ cases: [title], excluded: ['别的用例'] });
  });

  it.each([
    "describe.skip('组', () => {\n  test('T', async () => {});\n});",
    "describe('外层', () => {\n  describe.skip('内层', () => {\n    it('T', () => {});\n  });\n});",
    "test.describe.skip('组', () => {\n  test('T', async () => {});\n});",
    "test.describe.fixme('组', () => {\n  test('T', async () => {});\n});",
    "describe.fixme('组', () => {\n  test('T', () => {});\n});",
    "describe.todo('组', () => {\n  test('T', () => {});\n});",
    "describe.skipIf(process.platform === 'win32')('组', () => {\n  test('T', () => {});\n});",
    "describe.runIf(process.env['DB'])('组', () => {\n  test('T', () => {});\n});",
    "describe('组', { skip: true }, () => {\n  test('T', () => {});\n});"
  ])('所在的分组被跳过：%j', source => {
    expect(casesIn(source.replaceAll("'T'", `'${title}'`))).toEqual(excluded);
  });

  it.each([
    "test('T', { skip: true }, async () => {});",
    "test('T', { skip: '没有数据库' }, async () => {});",
    "test('T', { retry: 2, skip }, async () => {});",
    "test('T', async () => {}, { skip: true });",
    "it('T', { todo: true }, () => {});",
    "test.skipIf(process.platform === 'win32')('T', async () => {});",
    "it.skipIf(false)('T', () => {});",
    "test.runIf(process.env['DB'])('T', async () => {});",
    "test.fixme('T', async () => {});",
    "test.todo('T');",
    "it.skip('T', () => {});"
  ])('自己被跳过：%j', source => {
    expect(casesIn(source.replaceAll("'T'", `'${title}'`))).toEqual(excluded);
  });

  it.each([
    "test.only('T', async () => {});",
    "describe.only('组', () => {\n  test('T', () => {});\n});",
    "test('T', { only: true }, () => {});"
  ])('独占：%j', source => {
    expect(casesIn(source.replaceAll("'T'", `'${title}'`))).toEqual(excluded);
  });

  it('文件里有独占的写法时，其余用例也都不会运行', () => {
    const source = `test.only('另一条', async () => {});\ntest('${title}', async () => {});`;
    expect(casesIn(source)).toEqual({ cases: [], excluded: ['另一条', title] });
  });

  it.each([
    ['行注释', `// test('${title}', async () => {});`],
    ['块注释', `/* test('${title}', () => {}); */`],
    ['字符串', `const note = "test('${title}'";`],
    ['别的函数', `page.getByRole('button', { name: '${title}' });`],
    ['不是在声明具名用例的函数', `test.step('${title}', () => {});\ntest.each([1])('${title}', () => {});`],
    ['分组的标题', `describe('${title}', () => {});`],
    ['拿变量当标题', 'test(title, () => {});']
  ])('%s：不算用例', (_how, source) => {
    expect(casesIn(source)).toEqual({ cases: [], excluded: [] });
  });

  it('标题带转义时，源码里的写法与转义之后的取值都列出；带插值的只有源码里的写法', () => {
    expect(casesIn(String.raw`test('it\'s', () => {});`).cases).toEqual([String.raw`it\'s`, "it's"]);
    expect(casesIn('test(`共 ${count} 条`, () => {});').cases).toEqual(['共 ${count} 条']);
  });

  it('node:test 的 .mjs 用例按同样的规则判', () => {
    const header = "import { describe, it } from 'node:test';\n";
    expect(casesIn(`${header}it('${title}', () => {});`, 'a.spec.mjs')).toEqual(runs);
    const group = `describe('组', { skip: true }, () => {\n  it('${title}', () => {});\n});`;
    expect(casesIn(header + group, 'a.spec.mjs')).toEqual(excluded);
  });
});
