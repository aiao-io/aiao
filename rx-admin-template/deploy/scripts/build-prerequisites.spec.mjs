import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { it } from 'node:test';
import ts from 'typescript';
import { productRoot } from './lib/paths.mjs';

/**
 * 脚本用的是协作包构建好的东西：按包名加载的是它的编译产物，部署的是打好的协作函数。产物不在时脚本报错，是旧的时照样跑、结果却不对。
 * 用到它们的 Nx 目标都要先构建；当子进程跑的脚本也算，演练就是这样跑发布流水线的。
 */
const { targets } = JSON.parse(readFileSync(path.join(productRoot, 'project.json'), 'utf8'));
/** 脚本里有加载协作包的代码，这几个目标却走不到那里。 */
const withoutBuild = ['local-down', 'local-status', 'e2e-local'];

/** 语法树里的全部标识符与字符串；注释里的不算。 */
function wordsOf(node, found = { names: new Set(), strings: new Set() }) {
  if (ts.isIdentifier(node)) found.names.add(node.text);
  if (ts.isStringLiteralLike(node)) found.strings.add(node.text);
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
  const { names, strings } = wordsOf(ts.createSourceFile(file, text, ts.ScriptTarget.Latest));
  const modules = ts.preProcessFile(text).importedFiles.map(({ fileName }) => fileName);
  const imported = modules.filter(name => /^\..*\.mjs$/.test(name)).map(name => path.resolve(path.dirname(file), name));
  const spawned = [...strings].map(name => productScripts.get(path.basename(name))).filter(Boolean);
  return { names, modules, scripts: [...imported, ...spawned] };
}
/** 从一个脚本出发，走不走得到满足条件的脚本。 */
function reaches(file, matches, seen = new Set()) {
  if (seen.has(file)) return false;
  seen.add(file);
  const script = scriptOf(file);
  return matches(script) || script.scripts.some(next => reaches(next, matches, seen));
}
/** 按包名加载协作包；`package.json` 不是构建产物。 */
const loadsCollaboration = ({ modules }) =>
  modules.some(name => /^@aiao\/rx-collaboration\/(?!package\.json$)/.test(name));
/** 用协作包 `deploymentFiles()` 给的函数目录。 */
const deploysFunction = ({ names }) => names.has('edgeFunction');

/** 目标的命令运行的脚本。写法有两种：在产品根里运行，或从仓库根写全路径。 */
const scriptsOf = ({ options }) =>
  [...(options?.command ?? '').matchAll(/(?:\brx-admin-template\/)?(\S+\.mjs)/g)].flatMap(([, pattern]) =>
    globSync(pattern, { cwd: productRoot }).map(name => path.join(productRoot, name))
  );
const targetsThat = matches =>
  Object.keys(targets).filter(name => scriptsOf(targets[name]).some(script => reaches(script, matches)));

/** 目标自己，或它依赖的本项目目标，先跑协作包的这个任务。 */
const runsFirst = (task, { dependsOn = [] }) =>
  dependsOn.some(item => {
    if (typeof item === 'string') return targets[item] !== undefined && runsFirst(task, targets[item]);
    return item.target === task && item.projects?.includes('rx-collaboration');
  });
const withoutTask = (task, names) => names.filter(name => !runsFirst(task, targets[name]));

it('脚本要加载协作包的目标都先构建它', () => {
  const needed = targetsThat(loadsCollaboration);
  for (const name of [...withoutBuild, 'local-up', 'deploy-local', 'rollback-local', 'migration-check', 'dev-api'])
    assert.ok(needed.includes(name), `没有认出 ${name}`);
  assert.deepEqual(withoutTask('build', needed).sort(), withoutBuild.toSorted());
});

it('会部署协作函数的目标都先打好函数：部署只复制，漏了就会部署旧的', () => {
  const needed = targetsThat(deploysFunction);
  assert.deepEqual(needed.sort(), ['deploy-local', 'failure-drill', 'rollback-drill']);
  assert.deepEqual(withoutTask('build-edge', needed), []);
});
