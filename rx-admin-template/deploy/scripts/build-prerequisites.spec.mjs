import assert from 'node:assert/strict';
import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { it } from 'node:test';
import ts from 'typescript';
import { productRoot } from './lib/paths.mjs';

/**
 * 脚本用的是构建好的东西：按包名加载的是协作包与商城服务的编译产物，部署的是打好的两个函数。产物不在时脚本报错，是旧的时照样跑、结果却不对。
 * 用到它们的 Nx 目标都要先构建；当子进程跑的脚本也算，演练就是这样跑发布流水线的。
 */
const { targets } = JSON.parse(readFileSync(path.join(productRoot, 'project.json'), 'utf8'));
/**
 * 脚本里有加载协作包的代码，这几个目标却走不到那里。`standalone-check` 与 `standalone-test` 不同：它们只在改写规则和样例里写到包名，
 * 协作包从打好的 tgz 安装。
 */
const withoutBuild = ['local-down', 'local-status', 'e2e-local', 'standalone-check', 'standalone-test'];

/** 语法树里的全部标识符、直接调用的函数名与字符串（含模板字符串的每一段）；注释里的不算。 */
function wordsOf(node, found = { names: new Set(), calls: new Set(), strings: new Set() }) {
  if (ts.isIdentifier(node)) found.names.add(node.text);
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) found.calls.add(node.expression.text);
  if (ts.isLiteralExpression(node) || ts.isTemplateMiddleOrTemplateTail(node)) found.strings.add(node.text);
  ts.forEachChild(node, child => void wordsOf(child, found));
  return found;
}
/** 产品的脚本：文件名 → 完整路径。 */
const productScripts = new Map(
  globSync('{deploy/scripts,scripts}/**/*.mjs', { cwd: productRoot }).map(name => [
    path.basename(name),
    path.join(productRoot, name)
  ])
);

/** 一个脚本加载的模块、用到的名字，以及它引用的和当子进程跑的脚本。 */
function scriptOf(file) {
  const text = readFileSync(file, 'utf8');
  const words = wordsOf(ts.createSourceFile(file, text, ts.ScriptTarget.Latest));
  const modules = ts.preProcessFile(text).importedFiles.map(({ fileName }) => fileName);
  // 用例里的字符串是样例，只看它引入的模块
  const strings = file.endsWith('.spec.mjs') ? modules : [...words.strings];
  const imported = modules.filter(name => /^\..*\.mjs$/.test(name)).map(name => path.resolve(path.dirname(file), name));
  // 脚本名单独一个字符串，或者写在 `node <脚本>` 这样的整条命令里；说明文字里提到的不算
  const spawned = strings
    .map(string => productScripts.get(path.basename(/^node (\S+)/.exec(string)?.[1] ?? string)))
    .filter(Boolean);
  return { ...words, file, strings, scripts: [...imported, ...spawned] };
}
/** 从一个脚本出发，走不走得到满足条件的脚本。 */
function reaches(file, matches, seen = new Set()) {
  if (seen.has(file)) return false;
  seen.add(file);
  const script = scriptOf(file);
  return matches(script) || script.scripts.some(next => reaches(next, matches, seen));
}
/**
 * 按包名加载协作包，写成 import、`require()` 或生成的代码里的一行都算，`package.json` 不是构建产物；或者用 `lib/process.mjs` 的
 * `collaboration()` 跑它的命令。
 */
const loadsCollaboration = ({ calls, strings }) =>
  calls.has('collaboration') || strings.some(string => /@aiao\/rx-collaboration(?![\w-]|\/package\.json)/.test(string));
/** 用协作包 `deploymentFiles()` 给的函数目录。 */
const deploysFunction = ({ names, strings }) => names.has('edgeFunction') || strings.includes('edgeFunction');
/** 按包名加载商城服务，或用它的函数目录（`lib/paths.mjs` 的 `shopFunction`，定义它的那个文件自己不算）。 */
const usesShopServer = ({ file, names, strings }) =>
  strings.includes('@aiao/rx-admin-template-shop-server') ||
  (names.has('shopFunction') && path.basename(file) !== 'paths.mjs');

/** 目标的命令运行的脚本。写法有两种：在产品根里运行，或从仓库根写全路径。 */
const scriptsOf = ({ options }) =>
  [...(options?.command ?? '').matchAll(/(?:\brx-admin-template\/)?(\S+\.mjs)/g)].flatMap(([, pattern]) =>
    globSync(pattern, { cwd: productRoot }).map(name => path.join(productRoot, name))
  );
const targetsThat = matches =>
  Object.keys(targets).filter(name => scriptsOf(targets[name]).some(script => reaches(script, matches)));

/** 目标自己，或它依赖的本项目目标，先跑另一个项目的这个任务。 */
const runsFirst = (task, project, { dependsOn = [] }) =>
  dependsOn.some(item => {
    if (typeof item === 'string') return targets[item] !== undefined && runsFirst(task, project, targets[item]);
    return item.target === task && item.projects?.includes(project);
  });
const withoutTask = (task, names, project = 'rx-collaboration') =>
  names.filter(name => !runsFirst(task, project, targets[name]));

it('脚本要加载协作包的目标都先构建它', () => {
  const needed = targetsThat(loadsCollaboration);
  const known = ['local-up', 'deploy-local', 'rollback-local', 'migration-check', 'dev-api', 'schema-manifest'];
  for (const name of [...withoutBuild, ...known]) assert.ok(needed.includes(name), `没有认出 ${name}`);
  assert.deepEqual(withoutTask('build', needed).sort(), withoutBuild.toSorted());
});

it('会部署协作函数的目标都先打好函数：部署只复制，漏了就会部署旧的', () => {
  const needed = targetsThat(deploysFunction);
  assert.deepEqual(needed.sort(), ['deploy-local', 'failure-drill', 'rollback-drill']);
  assert.deepEqual(withoutTask('build-edge', needed), []);
});

it('会部署或启动商城服务的目标都先构建它', () => {
  // 这两个不读里面的产物：`deploy-test` 用函数目录的名字核对 nginx，`standalone-test` 核对改写之后它落在哪里
  const needed = targetsThat(usesShopServer).filter(name => !['deploy-test', 'standalone-test'].includes(name));
  assert.deepEqual(needed.sort(), ['deploy-local', 'dev-shop', 'dev-test', 'failure-drill', 'rollback-drill']);
  assert.deepEqual(withoutTask('build', needed, 'rx-admin-template-shop-server'), []);
});

it('引用的写法换一种也认得出：跑协作包的命令、require、生成的代码、插值与整条命令里的脚本名', t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'build-prerequisites-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'script.mjs');
  const found = (text, matches) => {
    writeFileSync(file, text);
    return reaches(file, matches);
  };
  const loading = [
    "import { collaboration } from './lib.mjs';\nawait collaboration(['--install']);",
    "const { permissions } = require('@aiao/rx-collaboration/server');",
    'const code = "export * from \'@aiao/rx-collaboration/schema\';";',
    'spawn(process.execPath, [`${directory}/deploy-local.mjs`]);',
    "exec('node deploy/scripts/deploy-local.mjs --keep');"
  ];
  for (const text of loading) assert.ok(found(text, loadsCollaboration), text);
  assert.ok(found("cp(files['edgeFunction'], target);", deploysFunction));
  const others = [
    "const manifest = require('@aiao/rx-collaboration/package.json');",
    "import { startStack } from '@aiao/rx-collaboration-e2e';",
    '// @aiao/rx-collaboration/server\nexport function collaboration() {}'
  ];
  for (const text of others) assert.ok(!found(text, loadsCollaboration), text);
});
