import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';

import { getPackageNames, repoRoot, steps } from './build-website.mjs';

const require = createRequire(import.meta.url);
const { createOverrides } = require('nx/src/utils/command-line-utils');
const { getOutputsForTargetAndConfiguration } = require('nx/src/tasks-runner/utils');

test('importing the module does not run the build', () => {
  // 能执行到这一行本身就是断言：没有主入口守卫时，import 会同步跑完整个 run-many，
  // 后面的用例根本轮不到。
  assert.ok(Array.isArray(steps));
  assert.ok(steps.length > 0);
});

test('repoRoot points at the workspace root regardless of process.cwd()', () => {
  // 本测试由 `nx test website` 以 cwd=website 启动，正是会踩到 process.cwd() 的场景。
  assert.ok(existsSync(join(repoRoot, 'nx.json')));
  assert.ok(existsSync(join(repoRoot, 'packages')));
});

test('getPackageNames returns sorted nx projects under packages/', () => {
  const names = getPackageNames();

  assert.ok(names.length > 0);
  assert.deepEqual(names, [...names].sort());
  assert.ok(names.includes('rx'));
  for (const name of names) {
    assert.ok(existsSync(join(repoRoot, 'packages', name, 'project.json')), `${name} is not an nx project`);
  }
});

test('builds workspace packages before demo applications', () => {
  const packagesIndex = steps.findIndex(step => step.name === '构建核心库');

  assert.notEqual(packagesIndex, -1);
  for (const demo of ['React', 'Vue', 'Angular']) {
    const demoIndex = steps.findIndex(step => step.name === `构建 ${demo} 演示`);

    assert.notEqual(demoIndex, -1);
    assert.ok(packagesIndex < demoIndex, `workspace packages must be built before the ${demo} demo`);
  }
});

test('every step carries a name and a pnpm argument list', () => {
  for (const step of steps) {
    assert.equal(typeof step.name, 'string');
    assert.ok(step.name.length > 0);
    assert.ok(Array.isArray(step.args));
    assert.ok(step.args.length > 0);
    // 参数直接交给 pnpm、不经 shell 拆分：把几个参数写进同一项，会被当成一个带空格的参数。
    for (const argument of step.args) assert.match(argument, /^\S+$/, `${step.name}: "${argument}"`);
  }
});

test('Angular demo build writes to a dedicated output path, not the e2e dist', () => {
  const step = steps.find(item => item.name === '构建 Angular 演示');

  assert.ok(step, 'missing Angular demo step');
  // baseHref 与 outputPath 必须成对出现：只改 baseHref 会把 /demo/angular/ 写进
  // e2e 的 webServer 根，localhost:8200 上整套 e2e 全红。
  assert.ok(step.args.includes('--baseHref=/demo/angular/'));
  assert.ok(step.args.includes('--outputPath=dist/apps/dev-rx-angular-website'));

  const source = String(step.postBuild);
  assert.match(source, /dev-rx-angular-website\/browser/);
  assert.doesNotMatch(source, /dev-rx-angular\/browser/);
});

test('website:build is not parallelizable, because every step shells out to its own nx', () => {
  // 每个 step 都再起一个 nx 进程去构建同一批项目。外层 `nx affected` 若同时
  // 在跑这些项目，两个 nx 会同时往同一个 dist 目录里写；ng-packagr 写之前先删 dest，
  // 于是外层给 `angular:build:production` 落缓存时可能一个产物都 glob 不到，把「产物为空」
  // 记进 Nx 的任务库。之后每次命中缓存都「成功」且什么都不还原，dist/modules/angular
  // 永远不出现，读它的 angular-todo:build 稳定报 TS2307——一次竞态污染，之后是必然失败。
  // dev-rx-electron:build 的 `//dependsOn` 注释记的是同一个坑。
  const projectJson = JSON.parse(readFileSync(join(repoRoot, 'website/project.json'), 'utf8'));

  assert.equal(projectJson.targets.build.parallelism, false);
  assert.ok(steps.every(step => ['nx', 'exec'].includes(step.args[0])));
});

test('every --configuration referenced by a step exists in the target project.json', () => {
  // Nx 的 resolveConfiguration 对不存在的 configuration **静默**回退到 defaultConfiguration，
  // 构建照样报成功、产物却少了这份 configuration 的所有选项。逗号串联（`production,website`）
  // 正是这样一个不存在的 key。这里把「配置名必须真实存在」变成断言，而不是留给部署去发现。
  const flag = '--configuration=';

  for (const step of steps) {
    const [tool, target, project, ...options] = step.args;
    if (tool !== 'nx') continue;
    for (const option of options.filter(argument => argument.startsWith(flag))) {
      const configuration = option.slice(flag.length);
      const projectJson = join(repoRoot, 'apps', project, 'project.json');

      assert.ok(existsSync(projectJson), `${project} has no apps/${project}/project.json`);
      const configurations = JSON.parse(readFileSync(projectJson, 'utf8')).targets?.[target]?.configurations ?? {};

      assert.ok(
        Object.hasOwn(configurations, configuration),
        `${project}:${target} has no configuration "${configuration}" — nx would silently fall back to the default`
      );
    }
  }
});

test('Angular demo cache restores the website output directory', () => {
  const step = steps.find(item => item.name === '构建 Angular 演示');
  const project = JSON.parse(readFileSync(join(repoRoot, 'apps/dev-rx-angular/project.json'), 'utf8'));
  const overrides = createOverrides(step.args.filter(argument => argument.startsWith('--')));
  const outputs = getOutputsForTargetAndConfiguration(
    { project: 'dev-rx-angular', target: 'build', configuration: 'production' },
    overrides,
    { name: 'dev-rx-angular', data: project }
  );

  assert.deepEqual(outputs, ['dist/apps/dev-rx-angular-website']);
});
