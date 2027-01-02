import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { allowedEntries, boundaryProblems, findReferences, referencesIn, scannedFiles } from './check-boundary.mjs';

/** 一个最小的仓库：两个平台包、协作包自己的全栈用例、带一个私有包的模板，和模板集中放路径的模块。 */
const skeleton = {
  'project.json': '{ "name": "@aiao/source" }',
  'packages/rx-collaboration/project.json': '{ "name": "rx-collaboration" }',
  'packages/rx-admin/project.json': '{ "name": "rx-admin" }',
  'apps/rx-collaboration-e2e/project.json': '{ "name": "rx-collaboration-e2e" }',
  'rx-admin-template/project.json': '{ "name": "rx-admin-template" }',
  'rx-admin-template/packages/orders/project.json': '{ "name": "rx-admin-template-orders" }'
};
const paths = `import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
export const workspaceRoot = path.resolve(here, '../../../..');
export const productRoot = path.join(workspaceRoot, 'rx-admin-template');
export const collaborationRoot = path.join(workspaceRoot, 'packages', 'rx-collaboration');
export const productSources = [productRoot, collaborationRoot];
export const teamSqlRoot = path.join(workspaceRoot, 'packages', 'rx-admin');
`;
const entries = new Set(['.', './auth', './testing', './testing/e2e']);

/** 在临时 git 仓库里建好 `files` 并 `git add`，`run` 结束后删除。 */
async function withRepository(files, run) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'admin-boundary-'));
  try {
    for (const [name, content] of Object.entries({ ...skeleton, ...files })) {
      await mkdir(path.dirname(path.join(root, name)), { recursive: true });
      await writeFile(path.join(root, name), content);
    }
    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['add', '.'], { cwd: root });
    return await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/** 模板里只放一个文件时查出的引用，写成「行号 去处」。 */
const found = (file, content, others = {}) =>
  withRepository({ ...others, [`rx-admin-template/${file}`]: content }, root =>
    findReferences({ workspaceRoot: root, entries })
      .filter(reference => reference.file === file)
      .map(({ line, kind }) => `${line} ${kind}`)
  );

const violations = [
  [
    '相对路径：静态导入、再导出、动态导入、require、模拟模块与类型导入',
    'apps/react/src/a.ts',
    `import '../../../../packages/rx-collaboration/src/model.ts';
export { x } from '../../../../packages/rx-admin/src/bootstrap.js';
const later = () => import('../../../../docker/a.mjs');
const old = require('../../../../tools/b.cjs');
vi.mock('../../../../packages/rx-collaboration/src/auth.js');
type T = import('../../../../packages/rx-collaboration/scripts/c.mjs').T;`,
    [
      '1 packages/rx-collaboration/src',
      '2 packages/*',
      '3 docker',
      '4 tools',
      '5 packages/rx-collaboration/src',
      '6 packages/rx-collaboration/scripts'
    ]
  ],
  [
    '相对路径少写了几层，照样指出它要去协作包',
    'apps/react/src/app/deep/a.ts',
    "import '../../../packages/rx-collaboration/src/model.ts';",
    ['1 packages/rx-collaboration/src']
  ],
  [
    'JSDoc 里的类型导入',
    'scripts/a.mjs',
    "/** @typedef {import('../../packages/rx-collaboration/scripts/b.mjs').B} B */\nexport const b = 1;",
    ['1 packages/rx-collaboration/scripts']
  ],
  [
    'new URL 与模板字符串',
    'scripts/a.mjs',
    `new URL('../../packages/rx-collaboration/supabase/migrations/1.sql', import.meta.url);
fileURLToPath(new URL(\`../../dist/apps/\${name}\`, import.meta.url));
readFileSync(new URL(\`../../\${file}\`, import.meta.url));
const check = { description: '读协作包', file: new URL('../../docker/a', import.meta.url), title: { description: '../../docker/b' } };`,
    ['1 packages/rx-collaboration/supabase/migrations', '2 dist', '3 仓库根/*', '4 docker', '4 docker']
  ],
  [
    '用 path 拼出来的路径，起点是文件目录、当前目录或另一个常量',
    'scripts/a.mjs',
    `const product = path.resolve(import.meta.dirname, '..');
const root = path.resolve(product, '..');
readFile(path.join(root, 'packages', 'rx-collaboration', 'project.json'));
readFile(path.join(product, '../packages/rx-collaboration/src/model.ts'));
readdir(join(import.meta.dirname, '..', '..', 'requirements/stories'));
const source = name => resolve(import.meta.dirname, '../../packages', name, 'src/index.ts');`,
    [
      '2 仓库根',
      '3 packages/rx-collaboration/project.json',
      '4 packages/rx-collaboration/src',
      '5 requirements',
      '6 packages/*'
    ]
  ],
  [
    '从仓库根常量、参数或 Nx 给的 workspaceRoot 拼出来的路径',
    'scripts/a.mjs',
    `import { workspaceRoot as root } from '../deploy/scripts/lib/paths.mjs';
const sql = path.join(root, 'docker', 'sql');
async function check(workspaceRoot) {
  await readdir(path.join(workspaceRoot, 'requirements/stories'));
  return [\`\${workspaceRoot}/scripts/audit\`, workspaceRoot + '/tools/eslint', \`\${root}/website\`];
}`,
    ['2 docker', '4 requirements', '5 scripts', '5 tools', '5 website'],
    { 'rx-admin-template/deploy/scripts/lib/paths.mjs': paths }
  ],
  [
    '经别的模块的协作包、团队 SQL 与源码目录常量',
    'deploy/scripts/a.mjs',
    `import { collaborationRoot, productSources, teamSqlRoot } from './lib/paths.mjs';
import * as all from './lib/paths.mjs';
await import(pathToFileURL(path.join(collaborationRoot, 'dist', 'server', file)).href);
await readFile(\`\${collaborationRoot}/supabase/migrations.json\`);
await readdir(teamSqlRoot);
await Promise.all(productSources.map(scan));
await readdir(all.collaborationRoot);`,
    [
      '3 packages/rx-collaboration/dist',
      '4 packages/rx-collaboration/supabase/migrations.json',
      '5 packages/*',
      '6 packages/rx-collaboration',
      '7 packages/rx-collaboration'
    ],
    { 'rx-admin-template/deploy/scripts/lib/paths.mjs': paths }
  ],
  [
    '写成字符串、相对仓库根的路径',
    'apps/fullstack-e2e/tests/a.spec.ts',
    `const roots = ['packages/rx-collaboration/src', 'docker/sql', 'apps/rx-collaboration-e2e'];
const built = 'dist/apps/rx-admin-template-angular/browser';
path.join('packages', 'rx-collaboration');
const source = \`packages/\${name}/src\`;
path.join(base, pick('docker/ci'));`,
    [
      '1 packages/rx-collaboration/src',
      '1 docker',
      '1 apps',
      '2 dist',
      '3 packages/rx-collaboration',
      '4 packages/*',
      '5 docker'
    ]
  ],
  [
    '协作包的 Nx 任务：单独写、写在命令里、作为项目名传给 nx',
    'deploy/scripts/a.mjs',
    `await nx(['run', 'rx-collaboration:install'], env);
await nx(['build-server', 'rx-collaboration']);
throw new Error('先运行 pnpm nx run rx-collaboration:build-edge');
execSync('pnpm nx build rx-admin');
await run('pnpm', ['nx', 'build', 'rx-admin']);
const hint = 'pnpm nx run @aiao/source:test-sql';
assert.deepEqual(target.dependsOn, [{ projects: ['rx-collaboration'], target: 'build' }]);`,
    [
      '1 rx-collaboration:install',
      '2 rx-collaboration',
      '3 rx-collaboration:build-edge',
      '4 rx-admin',
      '5 rx-admin',
      '6 @aiao/source:test-sql',
      '7 dependsOn'
    ]
  ],
  [
    '包里没有的入口',
    'apps/vue/src/a.ts',
    `import '@aiao/rx-collaboration/internal';
import type { A } from '@aiao/rx-collaboration/testing/unknown';`,
    ['1 @aiao/rx-collaboration/internal', '2 @aiao/rx-collaboration/testing/unknown']
  ],
  [
    'project.json：资源目录、命令、产物、输入与依赖',
    'apps/react/project.json',
    `{
  "$schema": "../../../node_modules/nx/schemas/project-schema.json",
  "implicitDependencies": ["rx-admin-template", "rx-collaboration"],
  "namedInputs": { "production": ["{projectRoot}/../../../docker/a.yml"] },
  "targets": {
    "build": {
      "outputs": ["{workspaceRoot}/dist/apps/react"],
      "inputs": ["default", "{workspaceRoot}/packages/rx-collaboration/src/**/*", "!{workspaceRoot}/docker/**/*"],
      "dependsOn": ["^build", "rx-admin:build", { "projects": ["rx-collaboration", "rx-admin"], "target": "build" }],
      "options": {
        "command": "node ../../../node_modules/vite/bin/vite.js build --outDir=../../../dist/apps/react",
        "assets": [{ "input": "packages/rx-collaboration/public", "glob": "*" }]
      }
    }
  }
}`,
    [
      '2 node_modules',
      '3 implicitDependencies',
      '4 inputs',
      '7 dist',
      '8 inputs',
      '8 inputs',
      '9 dependsOn',
      '9 dependsOn',
      '9 dependsOn',
      '11 node_modules',
      '11 dist',
      '12 packages/rx-collaboration/public'
    ]
  ],
  [
    'tsconfig 的继承、引用与根目录（允许注释）',
    'apps/react/tsconfig.json',
    `{
  // ../../../docker 只在注释里
  "extends": "../../../tsconfig.base.json",
  "compilerOptions": { "rootDir": "../../.." },
  "references": [{ "path": "../../../packages/rx-admin/tsconfig.lib.json" }]
}`,
    ['3 tsconfig.base.json', '4 仓库根', '5 packages/*']
  ],
  [
    'compose 的挂载',
    'deploy/local/docker-compose.yml',
    `services:
  # - ../../../docker/a:/a
  functions:
    volumes:
      - ../../../packages/rx-collaboration/scripts/edge-runtime/main:/home/deno/main:ro`,
    ['5 packages/rx-collaboration/scripts']
  ],
  [
    '起点是环境变量：compose 的挂载',
    'deploy/local/docker-compose.yml',
    `services:
  functions:
    volumes:
      - \${WORKSPACE_ROOT}/packages/rx-collaboration/src:/a
      - \${WORKSPACE_ROOT:-../../..}/docker/sql:/b
      - $ROOT/packages/rx-admin:/c:ro
      - $ROOT/../dist/apps/react:/d
      - \${SQL_DIR:-../../../docker/sql}:/e
      - \${LOGS:-./logs}:/f`,
    ['4 packages/rx-collaboration/src', '5 docker', '6 packages/*', '7 dist', '8 docker']
  ],
  [
    '起点是参数，前面还有选项、命令或 file://',
    'deploy/scripts/a.mjs',
    `const flags = root => [\`--file=\${root}/docker/docker-compose.ci.yml\`, \`-v\${root}/packages/rx-collaboration/src:/x\`];
const command = root => \`docker compose -f \${root}/docker/compose.yml up\`;
const load = root => import(\`file://\${root}/packages/rx-collaboration/src/model.ts\`);
const shell = 'cp "$ROOT/packages/rx-collaboration/src/a" x';
const up = 'docker compose -f $(git rev-parse --show-toplevel)/docker/compose.yml up';
const served = root => \`/@fs\${root}/packages/rx-admin/src/index.ts\`;`,
    [
      '1 docker',
      '1 packages/rx-collaboration/src',
      '2 docker',
      '3 packages/rx-collaboration/src',
      '4 packages/rx-collaboration/src',
      '5 docker',
      '6 packages/*'
    ]
  ],
  [
    '仓库根常量前面还有选项、命令或 file://，或者后面跟着别的参数',
    'scripts/a.mjs',
    `import { productRoot, workspaceRoot } from '../deploy/scripts/lib/paths.mjs';
run(\`-c\${workspaceRoot}/scripts/audit/a.json\`, 'node ' + workspaceRoot + '/tools/a.mjs');
await import(\`file://\${workspaceRoot}/website/a.mjs\`);
run(\`\${productRoot}/scripts/a.mjs --file=\${workspaceRoot}/docker/a.yml ../../coverage\`);
run({ PATH: \`\${productRoot}/bin:\${workspaceRoot}/docker/bin\` });`,
    ['2 scripts', '2 tools', '3 website', '4 docker', '4 coverage', '5 docker'],
    { 'rx-admin-template/deploy/scripts/lib/paths.mjs': paths }
  ],
  [
    '从仓库根往下拼的部分算不出，三种写法都记',
    'scripts/a.mjs',
    `import { workspaceRoot } from '../deploy/scripts/lib/paths.mjs';
const all = names.map(name => path.join(workspaceRoot, name));
const text = names.map(name => \`\${workspaceRoot}/\${name}\`);
const inputs = names.map(name => \`{workspaceRoot}/\${name}/**/*\`);`,
    ['2 仓库根/*', '3 仓库根/*', '4 仓库根/*'],
    { 'rx-admin-template/deploy/scripts/lib/paths.mjs': paths }
  ],
  [
    'package.json 里的 link:、file: 依赖',
    'apps/react/package.json',
    `{
  "dependencies": {
    "@aiao/rx-admin": "link:../../../packages/rx-admin",
    "@aiao/rx-collaboration": "file:../../../packages/rx-collaboration/a.tgz",
    "@aiao/rx-admin-template-orders": "link:../../packages/orders"
  }
}`,
    ['3 packages/*', '4 packages/rx-collaboration/a.tgz']
  ],
  [
    '三斜线引用',
    'apps/react/src/a.ts',
    `/// <reference types="vitest" />
/// <reference path="../../../../packages/rx-collaboration/src/model.ts" />
/// <reference types="../../../../packages/rx-admin/src/index" />
export const a = 1;`,
    ['2 packages/rx-collaboration/src', '3 packages/*']
  ],
  [
    '样式表',
    'apps/react/src/styles.css',
    "/* ../../../../docker */\n@source '../../../../packages/rx-collaboration/src';\n@import '@aiao/rx-collaboration/internal.css';",
    ['2 packages/rx-collaboration/src', '3 @aiao/rx-collaboration/internal.css']
  ],
  [
    '页面里的命令与链接',
    'scripts/dev/dashboard.html',
    `<!-- packages/rx-collaboration/src -->
<code>pnpm nx run rx-collaboration:test</code>
<a href="{{ EDITOR_ROOT }}packages/rx-collaboration/README.md">协作包</a>
<a href="{{ EDITOR_ROOT }}/docker/README.md">栈</a>`,
    ['2 rx-collaboration:test', '3 packages/rx-collaboration/README.md', '4 docker']
  ],
  [
    'Vue 单文件组件的脚本与模板',
    'apps/vue/src/a.vue',
    `<script setup lang="ts">
// ../../../../docker
import '../../../../packages/rx-admin/src/index.js';
</script>
<template><img src="../../../../docker/a.png" /></template>`,
    ['3 packages/*', '5 docker']
  ]
];

describe('每一种越界的写法都查得出来，并指出行号与去处', () => {
  for (const [title, file, content, expected, others] of violations)
    it(title, async () => assert.deepEqual((await found(file, content, others)).sort(), [...expected].sort()));
});

const allowed = [
  [
    '公开入口与五个测试入口',
    'apps/react/src/a.ts',
    `import '@aiao/rx-collaboration';
import '@aiao/rx-collaboration/auth';
import '@aiao/rx-collaboration/testing/e2e';`
  ],
  [
    '模板自己的文件、包、项目与任务',
    'apps/fullstack-e2e/tests/a.spec.ts',
    `import '../../../packages/orders/src/index.js';
const roots = ['packages/orders/src', 'rx-admin-template/packages/orders/src'];
new URL('../../../schema/a.json', import.meta.url);
const command = 'pnpm nx run rx-admin-template:local-up';
path.join(import.meta.dirname, '..', '..', 'react');`
  ],
  [
    '注释里提到',
    'scripts/a.mjs',
    `// ../../packages/rx-collaboration/src、rx-collaboration:install、docker/sql
/** 见 \`packages/rx-collaboration/README.md\`，{@link collaborationRoot} */
export const a = 1;`
  ],
  [
    '网址，以及仓库里没有的目录名',
    'scripts/a.mjs',
    `const url = 'https://example.com/docker/a?next=/packages/rx-admin';
const hosted = [\`https://\${host}/docker/a\`, \`http://127.0.0.1:\${port}/packages/rx-admin\`];
const fixture = path.join(directory, 'packages/shared/config.js');
const globs = ['**/docker/**', '**/packages/*/dist'];`
  ],
  ['需求对照表的证据写法不是 Nx 调用', 'scripts/a.mjs', "const evidence = '`nx:rx-collaboration:test`';"],
  [
    'Playwright 的 projects，不是 Nx 的项目',
    'deploy/scripts/a.spec.mjs',
    "assert.deepEqual(parsed, { projects: ['react', 'rx-admin'], kind: 'e2e' });"
  ],
  [
    '字符串里的 Markdown 链接是夹具正文，相对的是别的文件',
    'scripts/a.spec.mjs',
    "const note = '> 归档。见 [D-01](../../decisions.md#d-01)。';"
  ],
  [
    '算不出的一段之后再往上走，不当成已经离开',
    'apps/react/scripts/a.mjs',
    `const workspace = fileURLToPath(new URL('../', import.meta.url));
const root = resolve(workspace, framework === 'angular' ? angular : vue);
read(resolve(root, '../../../../../../browser-stats.json'));`
  ],
  [
    '目标的说明文字',
    'project.json',
    '{ "targets": { "a": { "metadata": { "description": "rx-admin: scan (packages/rx-collaboration) with nx rx-collaboration:test" } } } }'
  ],
  [
    '仓库根常量只是拿来用、没有往下拼',
    'scripts/a.mjs',
    `import { workspaceRoot } from '../deploy/scripts/lib/paths.mjs';
run('git', ['status', \`--work-tree=\${workspaceRoot}\`], { cwd: workspaceRoot });
path.join(workspaceRoot, 'rx-admin-template', 'apps');`,
    { 'rx-admin-template/deploy/scripts/lib/paths.mjs': paths }
  ],
  [
    '参数与导入的常量同名时，认的是参数',
    'scripts/a.mjs',
    `import { workspaceRoot as root } from '../deploy/scripts/lib/paths.mjs';
function inner(root) {
  return path.join(root, 'server');
}`,
    { 'rx-admin-template/deploy/scripts/lib/paths.mjs': paths }
  ]
];

describe('没有离开模板的写法不误报', () => {
  for (const [title, file, content, others] of allowed)
    it(title, async () => assert.deepEqual(await found(file, content, others), []));

  it('本文件的常量在定义处记过，原样拿来用不重复记', async () => {
    const source = `const scripts = '../../packages/rx-collaboration/scripts';
run(process.execPath, { cwd: scripts });
const migrations = new URL('../../docker/sql/', import.meta.url);
readdir(fileURLToPath(migrations));`;
    assert.deepEqual(await found('scripts/a.mjs', source), ['1 packages/rx-collaboration/scripts', '3 docker']);
  });
});

/** 文件里查出的引用具体指向哪里，写成「行号 目标」。 */
const targets = (file, content, others = {}) =>
  withRepository({ ...others, [`rx-admin-template/${file}`]: content }, root =>
    findReferences({ workspaceRoot: root, entries })
      .filter(reference => reference.file === file)
      .map(({ line, target }) => `${line} ${target}`)
  );

describe('从常量与路径函数往下拼的，每一处都记', () => {
  it('本文件的常量：定义处一次，往下拼的每一处各一次', async () => {
    const source = `const scripts = '../../packages/rx-collaboration/scripts';
run(\`node \${scripts}/browser-server.mjs\`);
run(\`node \${scripts}/deployed-fixtures.mjs\`);
const sql = new URL('../../packages/rx-admin/sql/', import.meta.url);
read(new URL('99.sql', sql), new URL('../../rx/src/index.ts', sql));
const root = path.resolve(import.meta.dirname, '../../packages/rx-collaboration/src');
read(path.join(root, '..', 'public'));
names.map(name => readFile(new URL(name, sql)));`;
    assert.deepEqual(await targets('scripts/a.mjs', source), [
      '1 packages/rx-collaboration/scripts',
      '2 packages/rx-collaboration/scripts/browser-server.mjs',
      '3 packages/rx-collaboration/scripts/deployed-fixtures.mjs',
      '4 packages/rx-admin/sql',
      '5 packages/rx-admin/sql/99.sql',
      '5 packages/rx/src/index.ts',
      '6 packages/rx-collaboration/src',
      '7 packages/rx-collaboration/public',
      '8 packages/rx-admin/sql/*'
    ]);
  });

  it('拿参数往下拼的函数：定义处一次，每次调用各一次；参数算得出时指出具体文件', async () => {
    const source = `import { collaborationRoot } from '../deploy/scripts/lib/paths.mjs';
const dist = file => import(pathToFileURL(path.join(collaborationRoot, 'dist', 'server', file)).href);
await dist('reader.js');
await dist(name);
await Promise.all(names.map(dist));
async function sql(name) {
  const text = await readFile(new URL(\`../../docker/sql/\${name}\`, import.meta.url), 'utf8');
  return text.trim();
}
const both = name => [sql(name), 1];
both('01.sql');
const read = (name, encoding) => readFile(path.join(collaborationRoot, name), encoding);
read('README.md', 'utf8');
const loaders = [dist];
const task = name => nx(['run', \`rx-collaboration:\${name}\`]);
task('install');
const area = name => readFile(path.join(collaborationRoot, pick(), name));
area('a.ts');`;
    assert.deepEqual(
      await targets('scripts/a.mjs', source, { 'rx-admin-template/deploy/scripts/lib/paths.mjs': paths }),
      [
        '2 packages/rx-collaboration/dist/server/*',
        '3 packages/rx-collaboration/dist/server/reader.js',
        '4 packages/rx-collaboration/dist/server/*',
        '5 packages/rx-collaboration/dist/server/*',
        '7 docker/sql/*',
        '10 docker/sql/*',
        '11 docker/sql/01.sql',
        '12 packages/rx-collaboration/*',
        '13 packages/rx-collaboration/*',
        '14 packages/rx-collaboration/dist/server/*',
        '15 rx-collaboration:*',
        '16 rx-collaboration:*',
        '17 packages/rx-collaboration/*/*',
        '18 packages/rx-collaboration/*/*'
      ]
    );
  });

  it('别的模块导出的路径函数，与由路径函数得到的常量，一样算', async () => {
    const library = `${paths}export function pkg(name) {
  return path.join(workspaceRoot, 'packages', name);
}
`;
    const source = `import { pkg } from './lib/paths.mjs';
import * as all from './lib/paths.mjs';
const collaboration = pkg('rx-collaboration');
read(collaboration, path.join(collaboration, 'src/a.ts'), path.join(collaboration, 'src/b.ts'));
all.pkg('rx-admin');`;
    const others = { 'rx-admin-template/deploy/scripts/lib/paths.mjs': library };
    assert.deepEqual(await targets('deploy/scripts/a.mjs', source, others), [
      '3 packages/rx-collaboration',
      '4 packages/rx-collaboration/src/a.ts',
      '4 packages/rx-collaboration/src/b.ts',
      '5 packages/rx-admin'
    ]);
  });

  it('调用时给的是模板里的路径，不算；给的路径自己已经记过，不重复', async () => {
    const source = `const source = file => readFile(new URL(\`../../\${file}\`, import.meta.url));
source('rx-admin-template/apps/react/a.ts');
source('packages/rx-admin/src/index.ts');
const walk = directory => readdir(directory).map(name => walk(path.join(directory, name)));
walk('apps');`;
    assert.deepEqual(await targets('scripts/a.mjs', source), ['1 仓库根/*', '3 packages/rx-admin/src/index.ts']);
  });

  it('路径里算不出的部分与参数无关时，调用多少次都是同一处引用', async () => {
    const source = `const list = name => entries.map(entry => readFile(new URL(\`../../docker/\${entry.name}\`, import.meta.url)));
list('a');
const check = workspaceRoot => names.map(name => readdir(path.join(workspaceRoot, name)));
check(root);
const cache = load();
function load() {
  return cache;
}`;
    assert.deepEqual(await targets('scripts/a.mjs', source), ['1 docker/*', '3 仓库根/*']);
  });
});

it('只看 git 跟踪、工作区里还在的文件，不看需求、Markdown、部署证据、商城旧版文件的来源，也不看检查自己的清单与反例、改写脚本', async () => {
  const outside = "import '../../../../docker/a.js';";
  const files = {
    'rx-admin-template/apps/react/a.ts': outside,
    'rx-admin-template/apps/react/gone.ts': outside,
    'rx-admin-template/README.md': '[a](../docker/README.md)',
    'rx-admin-template/requirements/a.json': '{ "a": "../../docker/a" }',
    'rx-admin-template/deploy/evidence/2026/a.json': '{ "a": "../../../docker/a" }',
    'rx-admin-template/packages/shop-server/tests/fixtures/shop-releases/build.mjs':
      "const files = ['docker/sql/a.sql'];",
    'rx-admin-template/packages/shop-server/tests/fixtures/other.mjs': outside,
    'rx-admin-template/scripts/check-boundary.spec.mjs': outside,
    'rx-admin-template/scripts/boundary/allowlist.json': '[{ "kind": "docker/sql" }]',
    'rx-admin-template/scripts/standalone/a.mjs': outside
  };
  await withRepository(files, async root => {
    await rm(path.join(root, 'rx-admin-template/apps/react/gone.ts'));
    await writeFile(path.join(root, 'rx-admin-template/apps/react/untracked.ts'), outside);
    assert.deepEqual(scannedFiles(root), [
      'apps/react/a.ts',
      'packages/orders/project.json',
      'packages/shop-server/tests/fixtures/other.mjs',
      'project.json'
    ]);
  });
});

it('产品还在平台仓库里时，经 node_modules 指到协作包没有公开的文件，照样报出来', () => {
  const outside = new Map([['rx-collaboration', 'packages/rx-collaboration']]);
  const shop = '@aiao/rx-collaboration/shop/migrations';
  for (const written of [`node_modules/${shop}`, `../../node_modules/${shop}`]) {
    const found = referencesIn(new Map([['scripts/a.mjs', `read('${written}');`]]), { entries, outside });
    assert.ok(
      found.some(({ kind }) => kind === shop),
      written
    );
  }
});

describe('产品根提到仓库根之后', () => {
  const outside = new Map([
    ['rx-admin', 'packages/rx-admin'],
    ['rx-collaboration', 'packages/rx-collaboration']
  ]);
  const kinds = (file, content) =>
    referencesIn(new Map([[file, content]]), { entries, outside, hoisted: true }).map(({ kind }) => kind);

  it('仓库根的产物与配置就在产品里，`{workspaceRoot}` 就是产品根', () => {
    const project = `{
  "inputs": ["{workspaceRoot}/apps/**/*", "{workspaceRoot}/packages/orders/**/*"],
  "outputPath": "dist/apps/react",
  "command": "node ../../node_modules/vite/bin/vite.js --outDir ../../dist/apps/react"
}`;
    assert.deepEqual(kinds('apps/react/project.json', project), []);
    assert.deepEqual(kinds('apps/react/eslint.config.mjs', "import base from '../../eslint.config.mjs';"), []);
  });

  it('留着旧的层数、平台源码与平台项目，照样认得出', () => {
    assert.deepEqual(kinds('apps/react/a.mjs', "import base from '../../../eslint.config.mjs';"), [
      'eslint.config.mjs'
    ]);
    assert.deepEqual(kinds('apps/react/a.mjs', "import '../../../packages/rx-admin/src/a.ts';"), ['packages/*']);
    assert.deepEqual(kinds('apps/react/project.json', '{ "inputs": ["{workspaceRoot}/docker/**/*"] }'), ['inputs']);
    assert.deepEqual(kinds('project.json', '{ "dependsOn": ["rx-collaboration:build"] }'), ['dependsOn']);
  });

  it('往装好的平台包里拼路径，与直接指向它的源码一样算；只给出包的目录、或给人看的 README 不算', () => {
    const source = `import path from 'node:path';
const collaborationRoot = path.resolve(import.meta.dirname, '../node_modules/@aiao/rx-collaboration');
const shopRoot = path.join(collaborationRoot, 'shop');
const functions = path.join(collaborationRoot, 'supabase', 'functions');`;
    assert.deepEqual(kinds('scripts/a.mjs', source), [
      'packages/rx-collaboration/shop',
      'packages/rx-collaboration/supabase/functions'
    ]);
    assert.deepEqual(kinds('scripts/a.html', '<a href="{{ ROOT }}node_modules/@aiao/rx-collaboration/README.md">'), []);
  });
});

describe('与两份清单对账', () => {
  const reference = (file, line, kind = 'docker') => ({ file, line, kind, target: `${kind}/x` });
  const entry = (file, count, extra = {}) => ({ file, kind: 'docker', count, task: 'T06', ...extra });
  const problems = (references, allowlist, atSwitch = []) =>
    boundaryProblems(references, { files: ['a.ts', 'b.ts'], allowlist, atSwitch });

  it('与登记的一致就通过，两份清单各管各的', () => {
    const references = [reference('a.ts', 1), reference('a.ts', 9), reference('b.ts', 3, 'dist')];
    assert.deepEqual(problems(references, [entry('a.ts', 2)], [entry('b.ts', 1, { kind: 'dist', task: 'T31' })]), []);
  });

  it('没登记的文件：指出文件、行号与去处', () => {
    const [problem, ...rest] = problems([reference('a.ts', 7)], []);
    assert.deepEqual(rest, []);
    assert.match(problem, /a\.ts:7 .*docker\/x/);
    assert.match(problem, /没有登记/);
  });

  it('比登记的多：列出这个文件里指向同一处的每一行', () => {
    const [problem] = problems([reference('a.ts', 7), reference('a.ts', 9)], [entry('a.ts', 1)]);
    assert.match(problem, /登记 1 处，现在 2 处/);
    assert.match(problem, /a\.ts:7 /);
    assert.match(problem, /a\.ts:9 /);
  });

  it('清单过时：比登记的少、已经没有、文件不在了，都要改清单', () => {
    assert.match(problems([reference('a.ts', 7)], [entry('a.ts', 2)])[0], /a\.ts .*登记 2 处，现在 1 处.*改成 1/);
    assert.match(problems([], [entry('a.ts', 2)])[0], /a\.ts .*已经没有.*删掉这一条/);
    assert.match(problems([], [entry('gone.ts', 2)])[0], /gone\.ts .*文件已经不在.*删掉这一条/);
  });

  it('同一个文件的同一个去处只能登记一次，也不能两份清单都登记', () => {
    const references = [reference('a.ts', 1)];
    assert.match(problems(references, [entry('a.ts', 1), entry('a.ts', 1)])[0], /重复/);
    assert.match(problems(references, [entry('a.ts', 1)], [entry('a.ts', 1, { task: 'T32' })])[0], /重复/);
  });

  it('每一条都写明由哪个任务消掉：切换时改的归 T31、T32，其余的归要求清单清空的 T26 之前的任务', () => {
    const references = [reference('a.ts', 1)];
    assert.match(problems(references, [entry('a.ts', 1, { task: undefined })])[0], /任务/);
    for (const task of ['T26', 'T32', 'T39'])
      assert.match(problems(references, [entry('a.ts', 1, { task })])[0], new RegExp(`${task}.*T26 之前`));
    assert.deepEqual(problems(references, [entry('a.ts', 1, { task: 'T25' })]), []);
    assert.match(problems(references, [], [entry('a.ts', 1, { task: 'T06' })])[0], /T06.*T31、T32/);
    assert.match(problems(references, [entry('a.ts', 0)])[0], /count/);
  });
});

describe('接线', () => {
  const productRoot = path.resolve(import.meta.dirname, '..');
  const script = fileURLToPath(new URL('./check-boundary.mjs', import.meta.url));

  it('允许的入口取自协作包打包之后的清单，五个测试入口也在内', async () => {
    const manifest = await readFile(path.join(productRoot, '../packages/rx-collaboration/package.json'), 'utf8');
    const available = allowedEntries(JSON.parse(manifest));
    for (const entry of [
      '.',
      './auth',
      './server',
      './testing',
      './testing/e2e',
      './testing/server',
      './testing/fixtures',
      './testing/source'
    ])
      assert.ok(available.has(entry), entry);
    assert.ok(!available.has('./internal'));
  });

  it('当前的模板与两份清单一致，并打印各自的总数', () => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [script], { cwd: productRoot, encoding: 'utf8' });
    assert.equal(status, 0, stderr);
    assert.match(stdout, /允许清单 \d+ 处，切换时改 \d+ 处/);
  });

  it('产品根的 test 带上检查与它的用例，改任何一个被扫描的文件或协作包的入口都会重跑', async () => {
    const { targets } = JSON.parse(await readFile(path.join(productRoot, 'project.json'), 'utf8'));
    assert.equal(targets['boundary-check'].options.command, 'node scripts/check-boundary.mjs');
    assert.equal(targets['boundary-test'].options.command, 'node --test scripts/check-boundary.spec.mjs');
    for (const name of ['boundary-check', 'boundary-test']) {
      assert.equal(targets[name].cache, false, name);
      assert.ok(targets.test.dependsOn.includes(name), name);
    }
    // 产品根的 default 只含不属于下级项目的文件，apps 与 packages 要另外列出
    for (const input of [
      'default',
      '{workspaceRoot}/rx-admin-template/apps/**/*',
      '{workspaceRoot}/rx-admin-template/packages/**/*',
      '{workspaceRoot}/packages/rx-collaboration/**/*'
    ])
      assert.ok(targets.test.inputs.includes(input), input);
  });
});
