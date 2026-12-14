import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ADMIN_APPS, isolationFailures, rootConfigFiles, STOREFRONT } from './check-admin-isolation.mjs';

const [angular, react, vue] = ADMIN_APPS;
const collaboration = 'admin-collaboration';

/** 一张最小的依赖图：三端依赖协作包，用户端与全栈用例项目各有自己的依赖。 */
function graph(extra = {}) {
  const node = (root, data = {}) => ({ data: { root, targets: { build: { options: {} } }, ...data } });
  return {
    nodes: {
      [angular]: node('rxdb-admin-template/apps/angular'),
      [react]: node('rxdb-admin-template/apps/react'),
      [vue]: node('rxdb-admin-template/apps/vue'),
      [STOREFRONT]: node('rxdb-admin-template/apps/storefront'),
      [collaboration]: node('rxdb-admin-template/packages/collaboration'),
      rxdb: node('packages/rxdb'),
      'rxdb-admin-template-fullstack-e2e': node('rxdb-admin-template/apps/fullstack-e2e'),
      ...extra.nodes
    },
    dependencies: {
      [angular]: [{ target: collaboration }, { target: 'npm:@angular/core' }],
      [react]: [{ target: collaboration }],
      [vue]: [{ target: collaboration }],
      [collaboration]: [{ target: 'rxdb' }],
      [STOREFRONT]: [{ target: 'rxdb' }],
      'rxdb-admin-template-fullstack-e2e': [{ target: STOREFRONT }, { target: angular }],
      rxdb: [],
      ...extra.dependencies
    }
  };
}

const noConfig = () => [];

test('三端只依赖协作包与平台：通过；全栈用例项目依赖用户端不算', () => {
  assert.deepEqual(isolationFailures(graph(), noConfig), []);
});

test('任一端经别的项目间接依赖用户端：写出整条依赖链', () => {
  const failures = isolationFailures(
    graph({ dependencies: { [collaboration]: [{ target: 'rxdb' }, { target: STOREFRONT }] } }),
    noConfig
  );
  assert.deepEqual(failures, [
    `${angular} 依赖用户端：${angular} → ${collaboration} → ${STOREFRONT}`,
    `${react} 依赖用户端：${react} → ${collaboration} → ${STOREFRONT}`,
    `${vue} 依赖用户端：${vue} → ${collaboration} → ${STOREFRONT}`
  ]);
});

test('依赖了全栈用例项目（它依赖用户端）也算依赖用户端', () => {
  const failures = isolationFailures(
    graph({ dependencies: { [vue]: [{ target: collaboration }, { target: 'rxdb-admin-template-fullstack-e2e' }] } }),
    noConfig
  );
  assert.deepEqual(failures, [`${vue} 依赖用户端：${vue} → rxdb-admin-template-fullstack-e2e → ${STOREFRONT}`]);
});

test('构建配置把用户端的目录当作资源、或隐式依赖用户端：依赖图看不到，按目标配置查出来', () => {
  const failures = isolationFailures(
    graph({
      nodes: {
        [angular]: {
          data: {
            root: 'rxdb-admin-template/apps/angular',
            targets: {
              build: { options: { assets: [{ glob: '**/*', input: 'rxdb-admin-template/apps/storefront/public' }] } }
            }
          }
        },
        [react]: {
          data: { root: 'rxdb-admin-template/apps/react', targets: {}, implicitDependencies: [STOREFRONT] }
        }
      }
    }),
    noConfig
  );
  assert.deepEqual(failures, [
    `${angular} 的目标配置指向用户端（rxdb-admin-template/apps/angular）`,
    `${react} 的目标配置指向用户端（rxdb-admin-template/apps/react）`
  ]);
});

test('项目根目录下的配置文件写了用户端的路径或包名（例如打包别名）：列出该文件', () => {
  const files = {
    'rxdb-admin-template/apps/vue': [
      { path: 'apps/vue/vite.config.mts', text: "alias: { shop: resolve(__dirname, '../storefront/src') }" },
      {
        path: 'apps/vue/package.json',
        text: '{"dependencies":{"@aiao/rxdb-admin-template-storefront":"workspace:*"}}'
      },
      { path: 'apps/vue/tsconfig.json', text: '{"references":[]}' }
    ]
  };
  const failures = isolationFailures(graph(), root => files[root] ?? []);
  assert.deepEqual(failures, [
    `${vue} 的配置文件指向用户端：apps/vue/vite.config.mts`,
    `${vue} 的配置文件指向用户端：apps/vue/package.json`
  ]);
});

test('「storefront」作为普通词出现（例如订单来源的文案）不算指向用户端', () => {
  const files = {
    'rxdb-admin-template/apps/react': [{ path: 'apps/react/app.config.json', text: '"source":"storefront"' }]
  };
  assert.deepEqual(
    isolationFailures(graph(), root => files[root] ?? []),
    []
  );
});

test('依赖图里缺了用户端或任一端（项目改了名）：报错，不当作通过', () => {
  const incomplete = graph();
  delete incomplete.nodes[STOREFRONT];
  delete incomplete.nodes[react];
  assert.deepEqual(isolationFailures(incomplete, noConfig), [
    `依赖图里没有项目 ${STOREFRONT}：项目改名了就同步改本检查`,
    `依赖图里没有项目 ${react}：项目改名了就同步改本检查`
  ]);
});

test('项目根目录下的配置文件：只取根目录这一层的配置，不进源码目录', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'admin-isolation-'));
  await mkdir(path.join(dir, 'src'));
  for (const name of ['project.json', 'vite.config.mts', 'index.html', 'README.md', 'src/main.ts'])
    await writeFile(path.join(dir, name), '');
  assert.deepEqual(
    rootConfigFiles(dir)
      .map(file => path.relative(dir, file))
      .sort(),
    ['index.html', 'project.json', 'vite.config.mts']
  );
});

test('当前工作区：管理端三端都不依赖、不打包用户端（ADMIN-US-283 AC#11）', () => {
  const script = fileURLToPath(new URL('./check-admin-isolation.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, new RegExp(`都不依赖、不打包 ${STOREFRONT}`));
});
