import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

/** 仓库里被 git 跟踪的全部 project.json（相对仓库根的路径）。 */
const trackedProjectFiles = () => {
  const result = spawnSync('git', ['ls-files', '-z', '--', '*project.json'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.split('\0').filter(file => file !== '' && basename(file) === 'project.json');
};

/**
 * 声明了 `spec-typecheck` 却不声明上游依赖的项目。
 *
 * `tsc --project <tsconfig.spec.json>` 经 project references 读的是上游项目 `dist/` 里的声明文件。
 * 不写 `dependsOn`，Nx 就把它排在第一波，和上游 `build` / `typecheck` 对同一批 `dist/` 的（重）写并行：
 * 读到写了一半的 d.ts，基类解析不出来，报「类型 AiaoRxAdapterWaSqlite 缺少 connect、disconnect…」这类假错。
 * `ci / lint + typecheck` 在 aiao-bom 上真红过一次，同一提交上一轮却是绿的。
 */
const missingUpstreamDependencies = () =>
  trackedProjectFiles().filter(file => {
    const project = JSON.parse(readFileSync(`${root}${file}`, 'utf8'));
    const target = project.targets?.['spec-typecheck'];
    if (!target) return false;
    const dependsOn = target.dependsOn ?? [];
    return !dependsOn.includes('^build') || !dependsOn.includes('^typecheck');
  });

test('声明了 spec-typecheck 的项目都要等上游 build 与 typecheck 产物写完再跑', () => {
  assert.deepEqual(
    missingUpstreamDependencies(),
    [],
    'spec-typecheck 缺 dependsOn: ["^build", "^typecheck"]，会和上游对 dist/ 的写入并行，读到写了一半的声明文件'
  );
});

/**
 * 自己写了 `typecheck` 的 `dependsOn`、等了上游 `build` 却没等上游 `typecheck` 的项目。
 *
 * 库的 `typecheck` 是 `tsc --build --emitDeclarationOnly`，会把声明文件再写一遍 `dist/`。只等 `build` 的项目和它并行，
 * 读到写了一半的 `dist/index.d.ts`，报「`@aiao/rx` 没有导出 getCurrentBranch」这类假错；模板自己也用 `tsc --build` 时，
 * 两边还会同时写同一批文件。没写 `dependsOn` 的由 Nx 插件补成 `^typecheck`，不在这里查。
 */
const typecheckWithoutUpstreamTypecheck = () =>
  trackedProjectFiles().filter(file => {
    const dependsOn = JSON.parse(readFileSync(`${root}${file}`, 'utf8')).targets?.typecheck?.dependsOn ?? [];
    const waitsFor = (target, name) =>
      dependsOn.some(item => item.target === target && (item.projects ?? []).includes(name));
    const named = dependsOn.filter(item => item.target === 'build').flatMap(item => item.projects ?? []);
    return (
      (dependsOn.includes('^build') && !dependsOn.includes('^typecheck')) ||
      named.some(name => !waitsFor('typecheck', name))
    );
  });

test('typecheck 等了上游 build 的，也要等上游 typecheck 把声明文件写完', () => {
  assert.deepEqual(
    typecheckWithoutUpstreamTypecheck(),
    [],
    'typecheck 缺 "^typecheck"（点名等某个项目 build 的，要同样点名等它的 typecheck），会读到写了一半的声明文件'
  );
});
