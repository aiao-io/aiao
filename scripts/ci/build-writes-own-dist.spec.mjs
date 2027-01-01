import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../../', import.meta.url));

/** 真实的项目图：没写 `build` 的项目由 Nx 插件推断出 `tsc --build`，只看 project.json 看不到。 */
function projects() {
  const directory = mkdtempSync(join(tmpdir(), 'aiao-graph-'));
  try {
    const file = join(directory, 'graph.json');
    execFileSync('pnpm', ['nx', 'graph', `--file=${file}`], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
    return Object.values(JSON.parse(readFileSync(file, 'utf8')).graph.nodes);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** `build` 里的 `tsc --build` 用到的 tsconfig；不写名字就是 tsconfig.json。 */
function builtConfigs({ options = {} }) {
  const commands = [options.command, ...(options.commands ?? [])].map(item => item?.command ?? item ?? '');
  return commands
    .flatMap(command => [...command.matchAll(/\b(?:vue-)?tsc (?:--build|-b)\b([^&|;]*)/g)])
    .flatMap(([, rest]) => rest.match(/\S+\.json/g) ?? ['tsconfig.json']);
}

const references = file => ts.readConfigFile(join(root, file), ts.sys.readFile).config.references ?? [];

test('build 只写自己的 dist：不用会连带重写上游声明文件的 tsc --build', () => {
  const offenders = projects()
    .filter(({ data }) => data.targets.build)
    .flatMap(({ name, data }) => builtConfigs(data.targets.build).map(config => [name, `${data.root}/${config}`]))
    .filter(([, config]) => references(config).length > 0)
    .map(([name]) => name);
  assert.deepEqual(
    offenders,
    [],
    'tsc --build 会顺着 references 重写上游的 dist。上游的其他使用方同时在构建，会读到写了一半的声明文件，报「没有导出某成员」这类假错。改成 tsc -p'
  );
});
