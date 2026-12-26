import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * `test` 目标开了 Nx 缓存：用例读取的、协作包之外的文件必须列进它的 `inputs`。不列，改这些文件既不改变任务哈希、也不让本项目进
 * `nx affected`（根脚本与部署脚本都不是本项目的依赖），用例就会回放陈旧的绿灯。
 *
 * 下面的清单是对整个 `test` 目标（`vitest run`）做文件读取追踪得到的，不是凭印象写的；新增读取包外文件的用例时，
 * 同批补进 `project.json` 的 inputs 与这里。
 */
const targets = (
  JSON.parse(readFileSync(new URL('../project.json', import.meta.url), 'utf8')) as {
    targets: Record<'test' | 'test-integration', { inputs?: string[]; dependsOn?: string[] }>;
  }
).targets;
const inputs = targets.test.inputs;

const product = '{workspaceRoot}/rx-admin-template';

const crossProjectReads: [string, string[]][] = [
  ['协作包自己的全栈用例的应用配置（e2e-app 核对它）', ['{workspaceRoot}/apps/rx-collaboration-e2e/e2e-app.mjs']],
  ['部署脚本的库名解析（install.spec 导入 stack.mjs、paths.mjs）', [`${product}/deploy/scripts/**/*`]],
  [
    '三端实体列表组件的源码（space-features 在其中找只读说明）',
    ['react', 'angular', 'vue'].map(app => `{workspaceRoot}/packages/rx-model-${app}/src/**/*`)
  ],
  [
    '隔离栈的 compose 文件（compose-fixtures 校验仓库里那份的夹具取值）',
    ['{workspaceRoot}/docker/docker-compose.ci.yml']
  ],
  [
    '隔离栈的身份脚本（isolated-stack 与 docker/supabase-ci-identity.sh 的推导逐字比对）',
    ['{workspaceRoot}/docker/supabase-ci-identity.sh']
  ],
  ['外壳自带主题的色值（theme-contrast 按每个主题算对比度）', ['{workspaceRoot}/packages/rx-admin/admin.css']],
  [
    '读发布标签的脚本（released-platform 导入 scripts/released-platform.mjs，它再导入这一份）',
    ['{workspaceRoot}/scripts/audit/lib/package-discovery.mjs']
  ]
];

describe('协作包 test 目标的缓存 inputs 覆盖用例实际读取的包外文件', () => {
  it.each(crossProjectReads)('%s', (_reads, globs) => {
    expect(inputs).toEqual(expect.arrayContaining(globs));
  });

  it('保留默认输入与依赖项目的产物', () => {
    expect(inputs).toEqual(expect.arrayContaining(['default', '^production']));
  });
});

/**
 * `test-integration`（要 Docker 的集成用例，`cache: false`）的 inputs 不管缓存，管的是 CI 的任务级 affected：setup 按
 * `nx show projects --affected --withTarget=test-integration` 决定跑不跑 integration job。用例读取的包外文件不列进 inputs，
 * 只改这些文件（例如只改一个迁移或平台 SQL）的 PR 就不会跑集成用例。清单来自集成用例与它们用到的夹具
 * （`test-database.testing.ts`、`install.ts`、`install-check.ts`、`migrate.ts`、`edge-fixture.ts`、`schema.testing.ts`）读取的文件。
 * 迁移、安装基线与函数目录在包自己的 `supabase/` 里，由默认输入覆盖。
 */
const integrationReads: [string, string[]][] = [
  [
    '产品的数据模式清单与迁移清单（install-host、install 读取）',
    [`${product}/schema/**/*`, `${product}/deploy/migrations.json`]
  ],
  ['平台 SQL（安装清单的 docker/sql：01、02、04 与 production/ 下的权限脚本）', ['{workspaceRoot}/docker/sql/**/*']],
  [
    'demo 的 SQL（install.integration 在一次性库的回滚事务里执行 dev-rx-supabase 的两份 demo，核对种子数据，ADMIN-US-281 AC#2）',
    ['{workspaceRoot}/apps/dev-rx-supabase/supabase/**/*']
  ],
  ['用户端的提示文案（storefront-cart 对照服务端的错误码）', [`${product}/apps/storefront/src/app/model/notices.ts`]]
];

describe('协作包 test-integration 目标的 inputs 覆盖集成用例读取的包外文件（CI 的 affected 据此选中它）', () => {
  const integration = targets['test-integration'].inputs;

  it.each(integrationReads)('%s', (_reads, globs) => {
    expect(integration).toEqual(expect.arrayContaining(globs));
  });

  it('保留默认输入与依赖项目的产物', () => {
    expect(integration).toEqual(expect.arrayContaining(['default', '^production']));
  });

  it('先构建服务端产物：夹具脚本导入 dist/server 的 roles.js（干净的 CI 检出里没有它就找不到模块）', () => {
    expect(targets['test-integration'].dependsOn).toEqual(expect.arrayContaining(['build-edge', 'build-server']));
  });
});
