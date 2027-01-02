import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { packedManifest } from '../../../packages/rx-collaboration/scripts/package-manifest.mjs';
import { workspaceRoot } from '../../deploy/scripts/lib/paths.mjs';
import { outsideProjects } from '../check-boundary.mjs';
import { detach } from './detach.mjs';
import { hoist, product } from './hoist.mjs';
import { holds } from './links.mjs';
import { runtimeProblems } from './runtime.mjs';

const json = value => JSON.stringify(value, null, 2);
/** 三个应用各有一种写法：命令里的 `--outDir`、`outputPath`，与挂在子路径下的另一份。 */
const tree = () =>
  new Map(
    Object.entries({
      'apps/fullstack-e2e/project.json': json({
        name: 'rx-admin-template-fullstack-e2e',
        targets: {
          e2e: {
            dependsOn: [
              'lint',
              { target: 'build-e2e', projects: ['rx-admin-template-react', 'rx-admin-template-angular'] },
              { target: 'build-e2e-shop', projects: ['rx-admin-template-angular'] }
            ]
          }
        }
      }),
      'apps/fullstack-e2e/e2e-app.mjs': `const build = name => fileURLToPath(new URL(\`../../dist/apps/rx-admin-template-\${name}\`, import.meta.url));
const angular = build('angular-e2e/browser');
export default {
  sites: [
    { port: 0, directory: build('react-e2e') },
    { port: 1, directory: angular, mount: { prefix: '/shop', directory: build('angular-e2e-shop/browser') } }
  ]
};
`,
      'apps/react/project.json': json({
        name: 'rx-admin-template-react',
        targets: {
          'build-e2e': {
            options: {
              cwd: 'apps/react',
              command:
                'node ../../node_modules/vite/bin/vite.js build --outDir ../../dist/apps/rx-admin-template-react-e2e'
            }
          }
        }
      }),
      'apps/angular/project.json': json({
        name: 'rx-admin-template-angular',
        targets: {
          'build-e2e': { options: { outputPath: 'dist/apps/rx-admin-template-angular-e2e' } },
          'build-e2e-shop': { options: { outputPath: 'dist/apps/rx-admin-template-angular-e2e-shop' } }
        }
      }),
      'packages/orders/vitest.integration.config.mts':
        'export default { test: { server: { deps: { inline: [/\\/@aiao\\//, /@ui-sdk/] } } } };\n',
      'packages/orders/src/shop.testing.ts':
        "const shop = new URL('../../shop-server/shop/', import.meta.url);\nconst schema = new URL(`../fixtures/${name}.json`, import.meta.url);\n",
      'packages/orders/fixtures/a.json': '{}',
      'packages/shop-server/shop/fixtures.mjs': ''
    })
  );
const edited = (file, from, to) => {
  const files = tree();
  const text = files.get(file);
  assert.ok(text.includes(from), `${file} 里没有 ${from}`);
  return files.set(file, text.replace(from, to));
};

describe('跑起来才用到的路径与配置', () => {
  it('都落在副本里时没有问题', () => assert.deepEqual(runtimeProblems(tree()), []));

  it('按自己的位置找文件，落到副本外面或者没有带走的文件', () => {
    const file = 'packages/orders/src/shop.testing.ts';
    const climbed = runtimeProblems(edited(file, '../../shop-server/shop/', '../../../../docker/sql/'));
    assert.equal(climbed.length, 1);
    assert.match(climbed[0], /shop\.testing\.ts.*\.\.\/\.\.\/\.\.\/\.\.\/docker\/sql\//);
    assert.match(runtimeProblems(edited(file, 'shop-server/shop/', 'shop-server/gone/'))[0], /gone/);
    assert.match(runtimeProblems(edited(file, '../fixtures/${name}', '../gone/${name}'))[0], /gone/);
  });

  it('构建与生成出来的文件装之前本来就没有，不算', () => {
    const files = tree().set('apps/angular/prepare-html.ts', "new URL('./.generated/index.html', import.meta.url);");
    assert.deepEqual(runtimeProblems(files), []);
  });

  it('冒烟托管的目录没有哪个前置构建写到：少一项前置，或者输出目录少爬一层没有改到', () => {
    const project = 'apps/fullstack-e2e/project.json';
    const [lost] = runtimeProblems(edited(project, '"build-e2e-shop"', '"build"'));
    assert.match(lost, /dist\/apps\/rx-admin-template-angular-e2e-shop\/browser/);
    const [moved] = runtimeProblems(edited('apps/react/project.json', '--outDir ../../dist', '--outDir ../../../dist'));
    assert.match(moved, /dist\/apps\/rx-admin-template-react-e2e/);
  });

  it('改了托管目录的写法、一处都认不出来时停下，不当成没有问题', () => {
    const files = edited('apps/fullstack-e2e/e2e-app.mjs', 'const build = name =>', 'const built = name =>');
    assert.throws(() => runtimeProblems(files), /e2e-app\.mjs/);
  });

  it('漏改一份测试配置：平台包就由 Node 直接加载，只有用到它的那一组用例会红', () => {
    const files = edited('packages/orders/vitest.integration.config.mts', 'inline: [/\\/@aiao\\//, ', 'inline: [');
    assert.match(runtimeProblems(files)[0], /vitest\.integration\.config\.mts/);
  });
});

/** 工作区里的模板做完路径改写的样子。平台包的版本号不影响这里核对的东西。 */
const productDirectory = path.join(workspaceRoot, product);
const sources = new Map(
  execFileSync('git', ['ls-files', '-z'], { cwd: productDirectory, encoding: 'utf8' })
    .split('\0')
    .filter(file => file && existsSync(path.join(productDirectory, file)))
    .map(file => [file, readFileSync(path.join(productDirectory, file), 'utf8')])
);
const template = detach(hoist(sources), {
  outside: outsideProjects(workspaceRoot),
  packages: new Map([['@aiao/rx', { version: '1.0.0', spec: 'file:../platform/aiao-rx-1.0.0.tgz' }]])
});
const projects = new Map(
  [...template]
    .filter(([file]) => file.endsWith('project.json'))
    .map(([, text]) => [JSON.parse(text).name, JSON.parse(text)])
);

describe('现在的模板改写之后，要 Docker 的用例找得到自己要的', () => {
  it('按位置找的文件、托管的目录与测试配置都落在副本里', () => assert.deepEqual(runtimeProblems(template), []));

  it('集成用例的配置带走了，不再取协作包的源码', () => {
    const found = [...projects.values()].filter(({ targets }) => targets['test-integration']);
    assert.deepEqual(found.map(({ name }) => name).toSorted(), [
      'rx-admin-template-orders',
      'rx-admin-template-shop-server'
    ]);
    for (const { name, targets } of found) {
      const { cwd, command } = targets['test-integration'].options;
      const config = template.get(path.posix.join(cwd, command.split('--config ')[1]));
      assert.ok(config, `${name} 的配置没有带走`);
      assert.doesNotMatch(config, /sourceAlias|packages\/rx-/, name);
    }
  });

  it('两种命令入口的前置构建都还在，没有一项指着平台的项目', () => {
    const shop = 'rx-admin-template-shop-server:build';
    const react = 'rx-admin-template-react:build-e2e';
    const expected = {
      e2e: [
        shop,
        react,
        'rx-admin-template-angular:build-e2e',
        'rx-admin-template-vue:build-e2e',
        'rx-admin-template-storefront:build-e2e',
        'rx-admin-template-storefront:build-e2e-shop'
      ],
      'e2e-edge': [shop, react]
    };
    for (const [target, tasks] of Object.entries(expected)) {
      const { dependsOn, inputs } = projects.get('rx-admin-template-fullstack-e2e').targets[target];
      const found = dependsOn.flatMap(item => item.projects.map(project => `${project}:${item.target}`));
      assert.deepEqual(found, tasks, target);
      for (const [project, name] of found.map(task => task.split(':')))
        assert.ok(projects.get(project).targets[name], `${project} 没有 ${name}`);
      assert.doesNotMatch(JSON.stringify(inputs), /docker|rx-collaboration/, target);
    }
  });

  it('起栈的命令由装好的协作包带着，用例的项目装了它', () => {
    const manifest = JSON.parse(
      readFileSync(path.join(workspaceRoot, 'packages/rx-collaboration/package.json'), 'utf8')
    );
    const { bin } = packedManifest(manifest, { version: '1.0.0', platformVersion: '1.0.0' });
    const { targets } = projects.get('rx-admin-template-fullstack-e2e');
    for (const target of ['e2e', 'e2e-edge']) {
      const [command, task] = targets[target].options.command.split(' ');
      assert.ok(bin[command], `协作包里没有 ${command}`);
      assert.equal(task, 'run');
    }
    const { devDependencies } = JSON.parse(template.get('apps/fullstack-e2e/package.json'));
    assert.ok(devDependencies['@aiao/rx-collaboration']);
  });

  it('集中放路径的模块算出来的位置：产品根就是副本的根，协作包在 node_modules 里，商城的文件在副本里', async () => {
    const copy = await realpath(await mkdtemp(path.join(os.tmpdir(), 'standalone-runtime-')));
    try {
      const file = path.join(copy, 'deploy/scripts/lib/paths.mjs');
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, template.get('deploy/scripts/lib/paths.mjs'));
      const paths = await import(pathToFileURL(file).href);
      const inCopy = target => path.relative(copy, target);
      assert.equal(paths.workspaceRoot, copy);
      assert.equal(paths.productRoot, copy);
      assert.equal(inCopy(paths.collaborationRoot), 'node_modules/@aiao/rx-collaboration');
      for (const target of [
        paths.shopRoot,
        paths.shopFunction,
        paths.schemaFile,
        path.join(paths.shopRoot, 'fixtures.mjs')
      ])
        assert.ok(holds(template, inCopy(target)), target);
    } finally {
      await rm(copy, { recursive: true, force: true });
    }
  });
});
