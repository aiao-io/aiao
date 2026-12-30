import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { it } from 'node:test';
import ts from 'typescript';
import { productRoot } from './lib/paths.mjs';

/**
 * 脚本按包名加载协作包，拿到的是它的构建产物：产物不在时脚本报错，是旧的时照样跑、结果却不对。用到它的 Nx 目标都要先构建协作包。
 */
const { targets } = JSON.parse(readFileSync(path.join(productRoot, 'project.json'), 'utf8'));
/** 引用了 `lib/stack.mjs`，但不走到加载协作包的那几个函数（`installedSql()` 等）的目标。 */
const withoutBuild = ['rollback-local', 'e2e-local'];

/** 一个脚本静态与动态引用的模块名；字符串与注释里的样例不算。 */
const importsOf = file => ts.preProcessFile(readFileSync(file, 'utf8')).importedFiles.map(({ fileName }) => fileName);
/** 脚本自己或它（逐层）引用的脚本加不加载协作包的入口；`package.json` 不是构建产物。 */
function loadsCollaboration(file, seen = new Set()) {
  if (seen.has(file)) return false;
  seen.add(file);
  return importsOf(file).some(specifier => {
    if (/^@aiao\/rx-collaboration\/(?!package\.json$)/.test(specifier)) return true;
    return /^\..*\.mjs$/.test(specifier) && loadsCollaboration(path.resolve(path.dirname(file), specifier), seen);
  });
}

/** 目标的命令运行的脚本。写法有两种：在产品根里运行，或从仓库根写全路径。 */
const scriptsOf = ({ options }) =>
  [...(options?.command ?? '').matchAll(/(?:\brx-admin-template\/)?(\S+\.mjs)/g)].flatMap(([, pattern]) =>
    globSync(pattern, { cwd: productRoot }).map(name => path.join(productRoot, name))
  );

/** 目标自己，或它依赖的本项目目标，先构建协作包。 */
const buildsFirst = ({ dependsOn = [] }) =>
  dependsOn.some(item => {
    if (typeof item === 'string') return targets[item] !== undefined && buildsFirst(targets[item]);
    return item.target === 'build' && item.projects?.includes('rx-collaboration');
  });

it('脚本要加载协作包的目标都先构建它', () => {
  const needed = Object.keys(targets).filter(name =>
    scriptsOf(targets[name]).some(script => loadsCollaboration(script))
  );
  for (const name of [...withoutBuild, 'deploy-local', 'migration-check', 'dev-api'])
    assert.ok(needed.includes(name), `没有认出 ${name}`);
  assert.deepEqual(
    needed.filter(name => !buildsFirst(targets[name])),
    withoutBuild
  );
});
