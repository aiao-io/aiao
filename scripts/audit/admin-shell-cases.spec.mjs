/**
 * `@aiao/rx-admin` 三端绑定的真实浏览器用例必须是同一组标题（US-605 AC#2）。
 *
 * 用例本体在 `modules/admin-shell-cases`，各端的 `*.browser.spec.*` 只调用 `describeAdminShell` 提供挂载方式。
 * 每一端各跑各的都能绿，少一端、只在一端加用例都没人发现，所以在这里把三端登记的标题放在一起比；
 * 登记了却跳过也是绿的，所以同时不许出现 `skip`、`only` 这类写法。
 */
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';
import { ADMIN_SHELL_CASES } from '../../modules/admin-shell-cases/src/titles.ts';

const root = path.resolve(import.meta.dirname, '../..');
const PACKAGES = ['rx-admin-angular', 'rx-admin-react', 'rx-admin-vue'];
const BROWSER_SPECS = 'src/**/*.browser.{spec,test}.{ts,tsx}';
const read = file => readFileSync(path.join(root, file), 'utf8');

const parse = (file, text) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);

/** 链式写法最前面的函数名：`it.skip(…)`、`it.each(…)(…)` 都是 `it`。 */
const calleeOf = expression => {
  let current = expression;
  while (!ts.isIdentifier(current) && current.expression) current = current.expression;
  return current.text;
};
const isTable = expression => ts.isPropertyAccessExpression(expression) && /^(each|for)$/.test(expression.name.text);

/**
 * 一个用例文件登记的标题：调用 `describeAdminShell` 得到共用的整组，自己写的 `it` / `test` 逐条算进来。
 * 标题不是字面量时取源码文本，同样会让三端对不上。
 */
const titlesIn = (file, text) => {
  const source = parse(file, text);
  const titles = [];
  const visit = node => {
    ts.forEachChild(node, visit);
    if (!ts.isCallExpression(node)) return;
    const callee = calleeOf(node.expression);
    if (callee === 'describeAdminShell') titles.push(...ADMIN_SHELL_CASES);
    if (!/^(it|test)$/.test(callee) || isTable(node.expression)) return;
    const [title] = node.arguments;
    titles.push(ts.isStringLiteralLike(title) ? title.text : title.getText(source));
  };
  visit(source);
  return titles;
};

const packageTitles = name =>
  globSync(`packages/${name}/${BROWSER_SPECS}`, { cwd: root }).flatMap(file => titlesIn(file, read(file)));

/**
 * 让用例不跑、只跑一部分、或失败也算通过的写法，返回所在行。
 * 按名字认：`it.skipIf(…)`、选项 `{ skip: true }` 与上下文里的 `skip()` 是同一个意思，不分别处理。
 */
const silencersIn = (file, text) => {
  const source = parse(file, text);
  const lines = text.split('\n');
  const found = [];
  const visit = node => {
    ts.forEachChild(node, visit);
    if (!ts.isIdentifier(node) || !/^(skip|skipIf|runIf|todo|only|fails)$/.test(node.text)) return;
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    found.push(`${file}:${line + 1} ${lines[line].trim()}`);
  };
  visit(source);
  return found;
};

test('用例标题不重复', () => {
  assert.equal(new Set(ADMIN_SHELL_CASES).size, ADMIN_SHELL_CASES.length);
});

for (const name of PACKAGES) {
  test(`${name} 在真实浏览器里跑的用例与共用的标题清单相同`, () => {
    assert.deepEqual(packageTitles(name).sort(), [...ADMIN_SHELL_CASES].sort());
  });
}

test('共用的用例与三端的挂载文件里都没有跳过或改判的写法', () => {
  const files = globSync(
    ['modules/admin-shell-cases/src/**/*.ts', ...PACKAGES.map(name => `packages/${name}/${BROWSER_SPECS}`)],
    { cwd: root }
  );
  assert.deepEqual(
    files.flatMap(file => silencersIn(file, read(file))),
    []
  );
});

test('三端都有 test-browser 目标，CI 的 test (browser) 任务按它选项目；除包目录外写法相同', () => {
  const targets = PACKAGES.map(name => {
    const target = JSON.parse(read(`packages/${name}/project.json`)).targets['test-browser'];
    assert.ok(target, `${name} 没有 test-browser`);
    return JSON.parse(JSON.stringify(target).replaceAll(name, '<包>'));
  });
  for (const target of targets) assert.deepEqual(target, targets[0]);
});

test('只在一端加的用例会被数出来，链式与表格写法也算', () => {
  const text = [
    "describeAdminShell<Icon>('Vue', mount);",
    "it.concurrent('只有 Vue 并行', () => {});",
    "test.each([1, 2])('只有 Vue 的表格 %i', () => {});",
    'it(titleOf(1), () => {});'
  ].join('\n');
  assert.deepEqual(titlesIn('case.browser.spec.ts', text).slice(ADMIN_SHELL_CASES.length), [
    '只有 Vue 并行',
    '只有 Vue 的表格 %i',
    'titleOf(1)'
  ]);
  assert.deepEqual(titlesIn('empty.browser.spec.ts', ''), []);
});

test('跳过一整端、跳过共用循环里的几条，都会被找出来', () => {
  const found = [
    "describe.skip('x', () => describeAdminShell('Vue', mount));",
    "it.skipIf(framework === 'Vue' && title.startsWith('拖动'))(title, () => {});",
    "it(title, { skip: framework === 'Vue' }, () => {});",
    "it(title, ({ skip }) => skip(framework === 'Vue'));",
    "it(title, context => context.skip(framework === 'Vue'));",
    ...['runIf(true)', 'todo', 'only', 'fails'].map(name => `test.${name}(title, () => {});`)
  ].map(text => silencersIn('case.browser.spec.ts', text).length > 0);
  assert.deepEqual(found, Array(9).fill(true));
  assert.deepEqual(silencersIn('case.browser.spec.ts', "// it.skip\nit('skip 与 only 写在标题里', () => {});"), []);
});
