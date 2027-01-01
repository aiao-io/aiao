/**
 * 协作包还在本仓库里时，三端的构建与单测都直接用它的源码。拆成独立仓库后装的是构建产物，没有源码可核对，这个文件不带走
 * （`scripts/standalone/detach.mjs`）。
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, it } from 'node:test';
import { defaultClientConditions, loadConfigFromFile } from 'vite';
import { apps } from './services.mjs';

const product = path.resolve(import.meta.dirname, '../..');
const viteApps = apps.filter(app => app.id !== 'angular');

/** 加载某一端的 Vite 或 Vitest 配置，与 Vite 自己加载的结果相同。 */
async function loadConfig(app, file, env = { command: 'build', mode: 'production' }) {
  const root = path.join(product, 'apps', app.id);
  return (await loadConfigFromFile(env, path.join(root, file), root)).config;
}
/** 协作包每个带源码条件的入口：包名与它的源码文件。 */
async function sourceEntries() {
  const manifest = createRequire(import.meta.url).resolve('@aiao/rx-collaboration/package.json');
  const { name, exports } = JSON.parse(await readFile(manifest, 'utf8'));
  return Object.entries(exports)
    .filter(([, target]) => target['@aiao/source'])
    .map(([entry, target]) => [name + entry.slice(1), path.join(path.dirname(manifest), target['@aiao/source'])]);
}

describe('三端都用协作包的源码', () => {
  it('Angular 的每种构建都用协作包的源码：没写源码条件不报错，只会悄悄改用要先构建的 dist', async () => {
    const { targets } = JSON.parse(await readFile(path.join(product, 'apps/angular/project.json'), 'utf8'));
    const { build, 'build-e2e': e2e } = targets;
    const production = ['@aiao/source', 'module', 'production'];
    assert.deepEqual(build.options.conditions, production);
    assert.deepEqual(e2e.options.conditions, production);
    // 写了 conditions 就不再有 Angular 按优化开关给的默认值，开发配置要自己换成 development
    assert.deepEqual(build.configurations.development.conditions, ['@aiao/source', 'module', 'development']);
  });

  it('React、Vue 的开发服务器、正式构建与用例构建都用协作包的源码', async () => {
    const runs = [
      { command: 'serve', mode: 'development' },
      { command: 'build', mode: 'production' },
      { command: 'build', mode: 'e2e' }
    ];
    for (const app of viteApps)
      for (const run of runs) {
        const { resolve } = await loadConfig(app, 'vite.config.mts', run);
        // 默认的条件照旧要在：写了 conditions 就不再有 Vite 给的默认值
        assert.deepEqual(resolve.conditions, ['@aiao/source', ...defaultClientConditions], `${app.id} ${run.mode}`);
      }
  });

  it('三端的单测都用协作包的源码：每个入口都指到它的源码文件，漏一个就会同时装进源码与 dist 两份', async () => {
    const entries = await sourceEntries();
    assert.ok(entries.some(([specifier]) => specifier === '@aiao/rx-collaboration'));
    for (const app of apps) {
      const { resolve } = await loadConfig(app, 'vitest.config.mts');
      for (const [specifier, source] of entries) {
        const alias = resolve.alias.find(({ find }) =>
          typeof find === 'string' ? specifier === find || specifier.startsWith(`${find}/`) : find.test(specifier)
        );
        assert.equal(alias && specifier.replace(alias.find, alias.replacement), source, `${app.id} ${specifier}`);
        assert.ok(existsSync(source), source);
      }
    }
  });
});
