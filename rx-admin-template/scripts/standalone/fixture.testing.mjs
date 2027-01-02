/** 一个最小的模板：每条改写规则都有得可改。路径相对产品根，内容照真实文件的写法。 */
import { createHash } from 'node:crypto';

const alias = `import { sourceAlias } from '../../../packages/rx-collaboration/scripts/source-alias.mjs';\n`;
const references = (...paths) => paths.map(path => ({ path }));
const json = value => `${JSON.stringify(value, null, 2)}\n`;
const viteConfig = `import { defaultClientConditions, defineConfig } from 'vite';
import { createBootstrapScript } from '../../../packages/rx-admin/src/bootstrap.ts';
const sourceConditions = ['@aiao/source', ...defaultClientConditions];
export default defineConfig({
  cacheDir: '../../../node_modules/.vite/apps/rx-admin-template-react',
  resolve: { conditions: sourceConditions },
  plugins: [createBootstrapScript]
});
`;
const vitestConfig = `import { defineConfig } from 'vitest/config';
${alias}
export default defineConfig({
  // 协作包取源码：package.json 的默认入口是构建产物，改了协作包要先构建才测得到
  resolve: { alias: sourceAlias },
  test: {
    environment: 'node',
    server: { deps: { inline: [/@ui-sdk/] } },
    coverage: { reportsDirectory: '../../../coverage/rx-admin-template/packages/orders' }
  }
});
`;

/** 平台那一侧的 Nx 项目：名称 → 目录。 */
export const outside = new Map([
  ['rx', 'packages/rx'],
  ['rx-admin', 'packages/rx-admin'],
  ['rx-admin-angular', 'packages/rx-admin-angular'],
  ['rx-adapter-sqlite-wasm', 'packages/rx-adapter-sqlite-wasm'],
  ['rx-collaboration', 'packages/rx-collaboration'],
  ['supabase-dev', 'packages/supabase-dev']
]);

/** 平台包装的来源：包名 → 版本与 tgz。 */
export const packages = new Map([
  ['@aiao/rx', { version: '0.0.33', spec: 'file:../platform/aiao-rx-0.0.33.tgz' }],
  ['@aiao/rx-admin', { version: '0.0.33', spec: 'file:../platform/aiao-rx-admin-0.0.33.tgz' }],
  [
    '@aiao/rx-collaboration',
    { version: '0.0.33-unreleased.h0', spec: 'file:vendor/aiao-rx-collaboration-0.0.33-unreleased.h0.tgz' }
  ]
]);

/** 写进树里的协作包与它的登记。 */
export const vendored = new Map([
  ['vendor/aiao-rx-collaboration-0.0.33-unreleased.h0.tgz', Buffer.from([0x1f, 0x8b, 0])],
  ['vendor/README.md', '# 以文件安装的包\n']
]);

/** 协作包允许使用的入口。 */
export const entries = new Set(['.', './server', './package.json']);

/** 还没到任务的越界：商城目录等 T14。 */
export const allowlist = [
  { file: 'deploy/scripts/lib/paths.mjs', kind: 'packages/rx-collaboration/shop', count: 1, task: 'T14' },
  { file: 'deploy/scripts/lib/stack.mjs', kind: 'packages/rx-collaboration/shop', count: 1, task: 'T14' }
];

const readme = '# 模板\n\n见[协作包](../packages/rx-collaboration/README.md#安装)与[部署](deploy/README.md)。\n';
const rules = '# 规则\n\n产品根在 rx-admin-template/。\n';
const sha256 = text => createHash('sha256').update(text).digest('hex');

/** 两份成品，照着这里的 README 与 AGENTS 写的。 */
export const finished = new Map([
  ['README.md', { text: readme.replace('模板', '新仓库'), sha256: sha256(readme) }],
  ['AGENTS.md', { text: '# 规则\n\n产品根就是仓库根。\n', sha256: sha256(rules) }]
]);

const handbook = `# 部署

回到[模板](../README.md)，源码见[目录](../../packages/rx)。先装平台的日志 SQL（仓库根 \`docker/sql\` 的 01），再装协作包的 \`packages/rx-collaboration/supabase/migrations/\`。

协作包现在还和模板在同一个仓库里，先跑 \`pnpm nx run-many -t build build-edge -p rx-collaboration\`。

平台 SQL 直接读仓库根 \`docker/sql\` 里的同一份文件，不复制；不装测试夹具。误授权之后先重跑 \`docker/sql/production/rx-change-grants.sql\`。

\`\`\`bash
export A="$PWD/rx-admin-template/packages/shop-server/shop"
pnpm -C rx-admin-template exec rx-admin-collaboration
pnpm nx dev rx-admin-template
\`\`\`

\`\`\`bash
# 在仓库根。两条都先建平台包
(cd packages/rx-collaboration && pnpm exec vitest run)
(cd rx-admin-template/packages/shop-server && pnpm exec vitest run)
\`\`\`

第一条重写协作包自己的那一份，第二条重写商城的。只改了商城的迁移时跑第二条就行。
`;

export const product = () =>
  new Map(
    Object.entries({
      'README.md': readme,
      'AGENTS.md': rules,
      'package.json': json({
        name: '@aiao/rx-admin-template',
        private: true,
        type: 'module',
        devDependencies: { '@aiao/rx': 'workspace:*', pg: '^8.23.1' }
      }),
      'project.json': json({
        $schema: '../node_modules/nx/schemas/project-schema.json',
        name: 'rx-admin-template',
        namedInputs: {
          production: [
            'default',
            '!{projectRoot}/scripts/boundary/**/*',
            '!{projectRoot}/scripts/check-boundary*.mjs',
            '!{projectRoot}/scripts/standalone/**/*'
          ]
        },
        targets: {
          'boundary-check': {
            options: { cwd: 'rx-admin-template', command: 'node scripts/check-boundary.mjs' },
            metadata: { description: 'ADMIN-US-005: references from the template, counted in scripts/boundary/a.json' }
          },
          'boundary-test': { options: { command: 'node --test scripts/check-boundary.spec.mjs' } },
          'standalone-check': { options: { command: 'node scripts/standalone/check.mjs' } },
          'standalone-test': { options: { command: 'node --test scripts/standalone/*.spec.mjs' } },
          'deploy-test': {
            dependsOn: [{ projects: ['rx-collaboration'], target: 'build' }],
            options: { cwd: 'rx-admin-template', command: 'node --test deploy/scripts/*.spec.mjs' }
          },
          'secrets-check': {
            dependsOn: [{ projects: ['rx-admin-template-react', 'rx-collaboration'], target: 'build' }],
            options: { command: 'node scripts/check-secrets.mjs --artifact ../dist/apps/rx-admin-template-angular' }
          },
          test: {
            inputs: ['default', '{workspaceRoot}/rx-admin-template/apps/**/*', '{workspaceRoot}/packages/rx/**/*'],
            dependsOn: ['boundary-check', 'boundary-test', 'standalone-test', 'deploy-test']
          }
        }
      }),
      'apps/angular/project.json': json({
        $schema: '../../../node_modules/nx/schemas/project-schema.json',
        name: 'rx-admin-template-angular',
        implicitDependencies: ['rx-admin-template'],
        sourceRoot: 'rx-admin-template/apps/angular/src',
        targets: {
          build: {
            options: {
              conditions: ['@aiao/source', 'module', 'production'],
              assets: [{ input: 'packages/rx-adapter-sqlite-wasm/node_modules/@subframe7536/sqlite-wasm/dist' }]
            },
            configurations: { development: { conditions: ['@aiao/source', 'module', 'development'] } }
          },
          'build-e2e': { options: { outputPath: 'dist/apps/rx-admin-template-angular-e2e' } },
          serve: { dependsOn: ['build', { target: 'build', projects: ['rx-admin-angular'] }] }
        }
      }),
      'apps/fullstack-e2e/project.json': json({
        name: 'rx-admin-template-fullstack-e2e',
        implicitDependencies: ['rx-admin-template-angular', 'rx-collaboration'],
        targets: {
          e2e: {
            inputs: ['default', '{workspaceRoot}/docker/**/*'],
            dependsOn: [
              { projects: ['rx-collaboration'], target: 'build' },
              { projects: ['rx-admin-template-react', 'rx-admin-template-angular'], target: 'build-e2e' }
            ]
          },
          lint: { dependsOn: [] }
        }
      }),
      'apps/fullstack-e2e/e2e-app.mjs': `const build = name => fileURLToPath(new URL(\`../../../dist/apps/rx-admin-template-\${name}\`, import.meta.url));
export default {
  sites: [
    { port: 0, directory: build('react-e2e') },
    { port: 1, directory: build('angular-e2e/browser') }
  ]
};
`,
      'apps/react/project.json': json({
        name: 'rx-admin-template-react',
        targets: {
          'build-e2e': {
            options: {
              cwd: 'rx-admin-template/apps/react',
              command:
                'node ../../../node_modules/vite/bin/vite.js build --mode e2e --outDir ../../../dist/apps/rx-admin-template-react-e2e'
            }
          }
        }
      }),
      'apps/angular/tsconfig.app.json': json({
        extends: '../../../tsconfig.base.json',
        compilerOptions: { rootDir: '../../..' },
        references: references('../../packages/orders/tsconfig.lib.json', '../../../packages/rx/tsconfig.lib.json')
      }),
      'packages/orders/tsconfig.lib.json': json({
        extends: '../../../tsconfig.base.json',
        references: references('../../../packages/rx/tsconfig.lib.json')
      }),
      'packages/orders/package.json': json({
        name: '@aiao/rx-admin-template-orders',
        dependencies: { '@aiao/rx-collaboration': 'workspace:*' }
      }),
      'apps/angular/package.json': json({
        dependencies: { '@aiao/rx-admin': 'workspace:*', '@aiao/rx-admin-template-orders': 'workspace:*' }
      }),
      'apps/react/src/main.tsx': "import { routes } from './app/router';\n\nimport './styles.css';\n",
      'apps/vue/src/main.ts': "import App from './app/App.vue';\nimport './styles.css';\n",
      'apps/react/vite.config.mts': viteConfig,
      'apps/vue/vite.config.mts': viteConfig,
      'packages/orders/vitest.config.mts': vitestConfig,
      'apps/angular/vitest.config.mts': `import angular from '@analogjs/vite-plugin-angular';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
${alias}
const appRoot = import.meta.dirname;
/** Angular 绑定包由 ng-packagr 构建、package.json 没有 exports / main，Node 解析不到，页面单测只能指到源码。 */
const angularPackages = ['rx-admin-angular'].map(name => ({
  find: \`@aiao/\${name}\`,
  replacement: resolve(appRoot, '../../../packages', name, 'src/index.ts')
}));

export default defineConfig({
  plugins: [angular({ tsconfig: resolve(appRoot, 'tsconfig.spec.json') })],
  resolve: { alias: [...sourceAlias, ...angularPackages] },
  test: { environment: 'happy-dom' }
});
`,
      'apps/storefront/vitest.config.mts': `import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const appRoot = import.meta.dirname;
/** Angular 绑定包由 ng-packagr 构建、package.json 没有 exports / main，Node 解析不到，页面单测只能指到源码。 */
const source = (name: string): string => resolve(appRoot, '../../../packages', name, 'src/index.ts');

export default defineConfig({
  root: resolve(appRoot, '.'),
  resolve: {
    alias: {
      '@aiao/rx-i18n-angular': source('rx-i18n-angular')
    }
  },
  test: { environment: 'happy-dom' }
});
`,
      'apps/storefront/scripts/check-admin-isolation.spec.mjs': `const nodes = {
  angular: node('rx-admin-template/apps/angular'),
  collaboration: node('packages/rx-collaboration'),
  rx: node('packages/rx')
};
`,
      'apps/react/scripts/profile-dashboard-activity.mjs':
        "const wasm = resolve(workspace, 'packages/rx-adapter-sqlite-wasm/node_modules/@subframe7536/a.wasm');\n",
      'deploy/README.md': handbook,
      'apps/storefront/README.md': '# 用户端\n\n见 `rx-admin-template/scripts/framework-parity.mjs`。\n',
      'requirements/CONVENTIONS.md': '# 约定\n\n`rx-admin-template/requirements/` 是唯一真相源。\n',
      'requirements/plans/custom-pages-navigation.md': '# 页面\n\n三端在 `rx-admin-template/apps/vue`。\n',
      'deploy/evidence/2026/run.json': '{ "command": "node rx-admin-template/deploy/scripts/a.mjs" }\n',
      'packages/shop-server/tests/fixtures/shop-releases/releases.json':
        '{ "moved": ["rx-admin-template/supabase/migrations/1_a.sql"] }\n',
      'deploy/scripts/build-prerequisites.spec.mjs': "it('脚本要加载协作包的目标都先构建它', () => {});\n",
      'deploy/scripts/evidence-target.spec.mjs': "const evidenceRoot = '/repo/rx-admin-template/deploy/evidence';\n",
      'deploy/scripts/lib/paths.mjs': `import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const workspaceRoot = path.resolve(here, '../../../..');
export const productRoot = path.join(workspaceRoot, 'rx-admin-template');
export const collaborationRoot = path.join(workspaceRoot, 'packages', 'rx-collaboration');
export const shopRoot = path.join(collaborationRoot, 'shop');
export const storefrontBuild = path.join(workspaceRoot, 'dist', 'apps', 'rx-admin-template-storefront');
`,
      'deploy/scripts/lib/process.mjs': `import { execFileSync } from 'node:child_process';
import { workspaceRoot } from './paths.mjs';

export const run = async (command, args, { cwd = workspaceRoot } = {}) =>
  execFileSync(command, args, { cwd, encoding: 'utf8' });
`,
      'deploy/scripts/lib/stack.mjs': `import path from 'node:path';
import {
  collaborationRoot,
  shopRoot,
  workspaceRoot
} from './paths.mjs';
import { run } from './process.mjs';

/**
 * 当前提交、产品（模板目录与协作包）是否有未提交的改动。
 */
export async function gitState() {
  const commit = (await run('git', ['rev-parse', 'HEAD'], { capture: true })).trim();
  const collaboration = path.relative(workspaceRoot, collaborationRoot);
  const changes = await run('git', ['status', '--porcelain', '--', 'rx-admin-template', collaboration], {
    capture: true
  });
  return {
    commit,
    dirty: changes.trim().length > 0
  };
}

export const shop = path.join(shopRoot);
`,
      'requirements/decisions.md':
        '# 决策\n\n- [约定](../../requirements/README.md)、[检查](../scripts/check-boundary.mjs)、`[样例](../../x.md)`\n',
      'scripts/boundary/at-switch.json': '[]\n',
      'scripts/boundary/references.mjs': "// 认得 '../../node_modules/a' 与 rx-admin-template/b\n",
      'scripts/check-boundary.mjs': "import '../../packages/rx-collaboration/scripts/package-manifest.mjs';\n",
      'scripts/check-boundary.spec.mjs': "const outside = '../../docker/a';\n",
      'scripts/check-secrets.spec.mjs': `for (const root of ['rx-admin-template/apps', 'rx-admin-template/packages']) check(root);
const hint = '见 [D-01](../../decisions.md#d-01)';
`,
      'scripts/dev/dashboard.html': `<div>
            <div class="row">
              <span class="row-label">产品门禁</span>
              <button data-copy="pnpm nx run rx-admin-template:test" type="button">复制</button>
            </div>
            <div class="row">
              <span class="row-label">协作单测</span>
              <span class="row-value"><code>pnpm nx run rx-collaboration:test</code></span>
              <button data-copy="pnpm nx run rx-collaboration:test" type="button">复制</button>
            </div>
            <div class="row">
              <a class="row-value" href="{{ EDITOR_ROOT }}packages/rx-collaboration/README.md">
                <code>packages/rx-collaboration/README.md</code>
              </a>
            </div>
            <a href="{{ EDITOR_ROOT }}rx-admin-template/README.md">说明</a>
</div>
`,
      'scripts/dev/dashboard.spec.mjs':
        "html.includes('vscode://file/work/rx%20product/rx-admin-template/README.md');\n",
      'scripts/dev/services.spec.mjs': `assert.deepEqual(targets['dev-stack'].dependsOn, [
  'dev-ports',
  { projects: ['rx-collaboration'], target: 'build' }
]);
`,
      'scripts/dev/collaboration-source.spec.mjs': "const production = ['@aiao/source', 'module', 'production'];\n",
      'scripts/standalone/check.mjs': "const root = 'rx-admin-template/';\n"
    })
  );

const commitFiles = [
  'README.md',
  'package.json',
  'packages/rx/src/index.ts',
  'packages/rx-collaboration/README.md',
  'requirements/README.md',
  'rx-admin-template/scripts/check-boundary.mjs'
];

/** 来源提交里有没有这个路径：`blob`、`tree` 或 `undefined`。 */
export const typeOf = path => {
  if (commitFiles.includes(path)) return 'blob';
  return commitFiles.some(file => file.startsWith(`${path}/`)) ? 'tree' : undefined;
};
export const commit = '0123456789abcdef0123456789abcdef01234567';
