import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { detach } from './detach.mjs';
import { outside, packages, product } from './fixture.testing.mjs';
import { addedText, hoist } from './hoist.mjs';

const files = detach(hoist(product()), { outside, packages });
const text = file => files.get(file);
const read = file => JSON.parse(files.get(file));

describe('断开平台源码（T32）', () => {
  it('去掉指向平台包的 tsconfig 引用，模板自己的留着；一条不剩就不写 references', () => {
    assert.deepEqual(read('apps/angular/tsconfig.app.json').references, [
      { path: '../../packages/orders/tsconfig.lib.json' }
    ]);
    assert.equal(read('packages/orders/tsconfig.lib.json').references, undefined);
  });

  it('Nx 配置里不再有平台的项目与路径，也没有源码条件', () => {
    const angular = read('apps/angular/project.json');
    assert.deepEqual(angular.targets.serve.dependsOn, ['build']);
    assert.deepEqual(angular.targets.build.options.conditions, ['module', 'production']);
    assert.deepEqual(angular.targets.build.configurations.development.conditions, ['module', 'development']);
    assert.equal(
      angular.targets.build.options.assets[0].input,
      'node_modules/@subframe7536/sqlite-wasm/dist',
      '资源从安装好的依赖里取'
    );
    const e2e = read('apps/fullstack-e2e/project.json');
    assert.deepEqual(e2e.implicitDependencies, ['rx-admin-template-angular']);
    assert.deepEqual(e2e.targets.e2e.inputs, ['default']);
    assert.deepEqual(e2e.targets.lint.dependsOn, [], '本来就写成空的是有意盖掉默认值，留着');
    const { targets } = read('project.json');
    assert.deepEqual(targets['deploy-test'].dependsOn, [], '整项去掉的话会落回 targetDefaults 的 ^build');
    assert.deepEqual(targets['secrets-check'].dependsOn, [{ projects: ['rx-admin-template-react'], target: 'build' }]);
    assert.deepEqual(targets.test.inputs, ['default', '{workspaceRoot}/apps/**/*']);
  });

  it('只在本仓库有用的检查、清单与改写脚本不带走，目标与依赖一起去掉', () => {
    assert.deepEqual(
      [...files.keys()].filter(file => /standalone|build-prerequisites|collaboration-source/.test(file)),
      []
    );
    const { targets, namedInputs } = read('project.json');
    assert.ok(!JSON.stringify(targets).includes('standalone'));
    assert.ok(!JSON.stringify(namedInputs).includes('standalone'));
  });

  it('越界检查换成只查「离开仓库」的那一版：扫描的代码带走，两份清单不带；目标还接在 test 上，仍然不算产品代码', () => {
    assert.deepEqual([...files.keys()].filter(file => file.includes('boundary')).sort(), [
      'scripts/boundary/references.mjs',
      'scripts/check-boundary.mjs',
      'scripts/check-boundary.spec.mjs'
    ]);
    assert.equal(text('scripts/boundary/references.mjs'), product().get('scripts/boundary/references.mjs'));
    for (const file of ['scripts/check-boundary.mjs', 'scripts/check-boundary.spec.mjs'])
      assert.equal(text(file), addedText(file), file);
    const { targets, namedInputs } = read('project.json');
    assert.deepEqual(Object.keys(targets), ['boundary-check', 'boundary-test', 'deploy-test', 'secrets-check', 'test']);
    assert.deepEqual(targets.test.dependsOn, ['boundary-check', 'boundary-test', 'deploy-test']);
    assert.doesNotMatch(targets['boundary-check'].metadata.description, /scripts\/boundary\//);
    for (const file of ['boundary/**/*', 'check-boundary*.mjs'])
      assert.ok(namedInputs.production.includes(`!{projectRoot}/scripts/${file}`), file);
  });

  it('依赖里的 workspace:* 换成平台包的确切版本，模板自己的包除外', () => {
    assert.deepEqual(read('package.json').devDependencies, { '@aiao/rx': '0.0.33', pg: '^8.23.1' });
    assert.deepEqual(read('packages/orders/package.json').dependencies, {
      '@aiao/rx-collaboration': '0.0.33-unreleased.h0'
    });
    assert.deepEqual(read('apps/angular/package.json').dependencies, {
      '@aiao/rx-admin': '0.0.33',
      '@aiao/rx-admin-template-orders': 'workspace:*'
    });
  });

  it('React 与 Vue 的入口引入组件包自己的样式：包的构建产物不引用它，源码里是组件自己带进来的', () => {
    for (const [file, name] of [
      ['apps/react/src/main.tsx', '@aiao/rx-model-react'],
      ['apps/vue/src/main.ts', '@aiao/rx-model-vue']
    ])
      assert.match(text(file), new RegExp(`^import '${name}/index\\.css';\nimport '\\./styles\\.css';$`, 'm'), file);
  });

  it('单测不再指到源码，改由 Vite 处理平台包；构建配置按包名取启动脚本', () => {
    for (const app of ['packages/orders', 'apps/angular', 'apps/storefront']) {
      const config = text(`${app}/vitest.config.mts`);
      assert.doesNotMatch(config, /sourceAlias|angularPackages|\bsource\(|alias|协作包取源码|ng-packagr/, app);
      assert.equal(config.match(/inline: \[/g).length, 1, app);
      assert.ok(config.includes(String.raw`inline: [/\/@aiao\//, /@ui-sdk/]`), app);
    }
    for (const app of ['react', 'vue']) {
      const config = text(`apps/${app}/vite.config.mts`);
      assert.match(config, /import \{ createBootstrapScript \} from '@aiao\/rx-admin';/);
      assert.match(config, /const sourceConditions = \[\.\.\.defaultClientConditions\];/);
    }
  });

  it('写着平台目录与协作包命令的脚本、用例和开发导航跟着改', () => {
    assert.ok(
      text('apps/react/scripts/profile-dashboard-activity.mjs').includes("'node_modules/@subframe7536/a.wasm'")
    );
    const isolation = text('apps/storefront/scripts/check-admin-isolation.spec.mjs');
    assert.ok(isolation.includes("node('node_modules/@aiao/rx-collaboration')"));
    assert.ok(isolation.includes("node('node_modules/@aiao/rx')"));
    const page = text('scripts/dev/dashboard.html');
    assert.doesNotMatch(page, /协作单测|rx-collaboration:test/);
    assert.equal(page.match(/node_modules\/@aiao\/rx-collaboration\/README\.md/g).length, 2);
    assert.match(page, /产品门禁/);
    assert.match(text('scripts/dev/services.spec.mjs'), /dependsOn, \['dev-ports'\]\);/);
  });
});
