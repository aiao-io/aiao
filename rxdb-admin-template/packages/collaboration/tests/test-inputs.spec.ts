import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * `test` 目标开了 Nx 缓存：用例读取的、协作包之外的文件必须列进它的 `inputs`。不列，改这些文件既不改变任务哈希、也不让本项目进
 * `nx affected`（三端与根脚本都不是本项目的依赖），三端契约门禁就会回放陈旧的绿灯。
 *
 * 下面的清单是对整个 `test` 目标（`vitest run`）做文件读取追踪得到的，不是凭印象写的；新增读取包外文件的用例时，
 * 同批补进 `project.json` 的 inputs 与这里。
 */
const inputs = (
  JSON.parse(readFileSync(new URL('../project.json', import.meta.url), 'utf8')) as {
    targets: { test: { inputs: string[] } };
  }
).targets.test.inputs;

const product = '{workspaceRoot}/rxdb-admin-template';
const apps = ['react', 'angular', 'vue'] as const;

const crossProjectReads: [string, string[]][] = [
  [
    '三端应用的全部源码（space-features、role-consistency、e2e-migration、sync-workbench-bindings 的扫描）',
    apps.map(app => `${product}/apps/${app}/src/**/*`)
  ],
  [
    '三端的 app.config.json（space-features 比对 spaceAccess）',
    apps.map(app => `${product}/apps/${app}/app.config.json`)
  ],
  [
    '三端的 README、产品根与部署的 README（docs-glossary 核对停用词）',
    [...apps.map(app => `${product}/apps/${app}/README.md`), `${product}/README.md`, `${product}/deploy/README.md`]
  ],
  [
    '开发种子与导航（role-consistency 扫描、导入 accounts.mjs；它再导入部署的 paths.mjs）',
    [`${product}/scripts/dev/**/*`, `${product}/deploy/scripts/lib/paths.mjs`]
  ],
  ['数据模式清单与指纹表（schema 用例读取）', [`${product}/schema/**/*`]],
  [
    '产品的数据库迁移（migrate、invitation-preview、legacy-audit-fixture 读取）',
    [`${product}/supabase/migrations/**/*`]
  ],
  [
    '三端实体列表组件的源码（e2e-migration 在其中找 testid）',
    apps.map(app => `{workspaceRoot}/packages/rxdb-model-${app}/src/**/*`)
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
