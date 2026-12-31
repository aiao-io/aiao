import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import semver from 'semver';

const manifestOf = name =>
  JSON.parse(readFileSync(new URL(`../../packages/${name}/package.json`, import.meta.url), 'utf8'));

const rxManifest = manifestOf('rx');
const modelManifest = manifestOf('rx-model');
const angularManifest = manifestOf('rx-model-angular');

const bindingManifest = manifestOf('rx-angular');

/**
 * US-602 A2 之后 `@aiao/*` peer 统一为 `workspace:^`，发布时改写成 `^<该包工作区版本>`。
 * 语义断言按改写后的范围算，而不是拿 semver 直接解析 `workspace:^`。
 */
const peerRange = (manifest, name) => {
  const range = manifest.peerDependencies[name];
  return range === 'workspace:^' ? `^${manifestOf(name.replace('@aiao/', '')).version}` : range;
};

test('Angular model 的 APF 入口由 ng-packagr 生成，不能保留不存在的 dist/index.js 条件', () => {
  assert.equal(angularManifest.exports['.'], undefined);
  assert.equal(angularManifest.exports['./package.json'], undefined);
});

test('Angular model 的 headless secondary entry 使用包根 ng-package 配置', () => {
  const headlessEntry = angularManifest.exports['./headless'];
  assert.deepEqual(headlessEntry?.['@aiao/source'], './src/headless/public-api.ts');
  const config = JSON.parse(
    readFileSync(new URL('../../packages/rx-model-angular/headless/ng-package.json', import.meta.url), 'utf8')
  );
  assert.equal(config.lib.entryFile, '../src/headless/public-api.ts');
  assert.equal(
    existsSync(new URL('../../packages/rx-model-angular/src/headless/ng-package.json', import.meta.url)),
    false
  );
  assert.equal(
    existsSync(new URL('../../packages/rx-model-angular/src/headless/package.json', import.meta.url)),
    false
  );
});

test('Angular model 的 Tailwind 扫描入口保留为独立资源导出', () => {
  assert.equal(angularManifest.exports['./tailwind.css'], './tailwind.css');
  assert.ok(readFileSync(new URL('../../packages/rx-model-angular/tailwind.css', import.meta.url), 'utf8').trim());
});

test('三端的 Tailwind 扫描入口都覆盖产物的子目录：产物每个源模块一个文件，只扫一层会漏掉组件的工具类', () => {
  const globs = { angular: './fesm2022/**/*.mjs', react: './dist/**/*.js', vue: './dist/**/*.js' };
  for (const [framework, glob] of Object.entries(globs)) {
    const css = readFileSync(new URL(`../../packages/rx-model-${framework}/tailwind.css`, import.meta.url), 'utf8');
    assert.ok(css.includes(`@source '${glob}';`), `rx-model-${framework}/tailwind.css 没有扫描 ${glob}`);
  }
});

test('React / Vue model 的编译样式 bundle 都以 ./index.css 导出（Angular 组件样式随 APF 编进组件）', () => {
  // vite lib 模式把组件样式（React 的 css import、Vue SFC 的 scoped <style>）抽成 dist/index.css，
  // JS 产物不引用它；不在 exports 里，消费方就无从引入，对话框定位 / resize 把手 / 表格尺寸全丢
  for (const framework of ['react', 'vue']) {
    const manifest = JSON.parse(
      readFileSync(new URL(`../../packages/rx-model-${framework}/package.json`, import.meta.url), 'utf8')
    );
    assert.equal(manifest.exports['./index.css'], './dist/index.css', `rx-model-${framework}`);
    assert.ok(manifest.files.includes('dist'), `rx-model-${framework} 的 files 必须带上 dist`);
  }
});

test('框架无关的 model 公开运行时入口保持为构建产物', () => {
  assert.equal(modelManifest.exports['.'].import, './dist/index.js');
  assert.equal(modelManifest.exports['.'].default, './dist/index.js');
  assert.equal(modelManifest.exports['.'].types, './dist/index.d.ts');
});

test('Angular model 排除旧 binding 与旧 model，明确支持本次发布组合', () => {
  assert.ok(semver.satisfies(bindingManifest.version, peerRange(angularManifest, '@aiao/rx-angular')));
  assert.equal(semver.satisfies('0.0.26', peerRange(angularManifest, '@aiao/rx-angular')), false);
  assert.ok(semver.satisfies(modelManifest.version, peerRange(angularManifest, '@aiao/rx-model')));
  assert.equal(semver.satisfies('0.0.19', peerRange(angularManifest, '@aiao/rx-model')), false);
  assert.ok(semver.satisfies(rxManifest.version, peerRange(angularManifest, '@aiao/rx')));
  assert.equal(semver.satisfies('0.0.25', peerRange(angularManifest, '@aiao/rx')), false);
});

test('新 binding 排除旧 AiaoRX，并与 Angular model 使用同一 Angular 版本', () => {
  assert.ok(semver.satisfies(rxManifest.version, peerRange(bindingManifest, '@aiao/rx')));
  assert.equal(semver.satisfies('0.0.25', peerRange(bindingManifest, '@aiao/rx')), false);
  assert.equal(bindingManifest.peerDependencies['@angular/core'], angularManifest.peerDependencies['@angular/core']);
  assert.equal(
    bindingManifest.peerDependencies['@angular/platform-browser'],
    angularManifest.peerDependencies['@angular/platform-browser']
  );
});
