import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { packedStackFiles } from '../scripts/package-manifest.mjs';
import { platformScripts } from '../src/server/platform-sql.js';

/**
 * `test` 目标开了 Nx 缓存：用例读取的、协作包之外的文件必须列进它的 `inputs`。不列，改这些文件既不改变任务哈希、也不让本项目进
 * `nx affected`（根脚本与部署脚本都不是本项目的依赖），用例就会回放陈旧的绿灯。
 *
 * 下面的清单是对整个 `test` 目标（`vitest run`）做文件读取追踪得到的，不是凭印象写的；新增读取包外文件的用例时，
 * 同批补进 `project.json` 的 inputs 与这里。
 */
const { namedInputs, targets } = JSON.parse(readFileSync(new URL('../project.json', import.meta.url), 'utf8')) as {
  namedInputs: Record<'default', string[]>;
  targets: Record<'test' | 'test-integration', { inputs?: string[]; dependsOn?: string[] }>;
};
const inputs = targets.test.inputs;

const crossProjectReads: [string, string[]][] = [
  [
    '协作包自己的全栈用例（e2e-app 核对它的应用配置；install-entries、role-consistency、e2e-cases 扫它的源码；test 先跑的 secrets-check 在里面找密钥）',
    ['{workspaceRoot}/apps/rx-collaboration-e2e/**/*']
  ],
  [
    '平台 SQL（install.spec 照安装清单读首次安装与升级用到的每一份，核对登记的平台表与认版本的记号）',
    [...new Set([...platformScripts.first, ...platformScripts.upgrade])].map(
      script => `{workspaceRoot}/docker/sql/${script}`
    )
  ],
  [
    '三端实体列表组件的源码（space-features 在其中找只读说明）',
    ['react', 'angular', 'vue'].map(app => `{workspaceRoot}/packages/rx-model-${app}/src/**/*`)
  ],
  [
    '一次性栈的 compose 文件、它挂载的文件与起停脚本（stack-command 核对清单并照装好的包起命令，compose-fixtures 校验夹具取值，isolated-stack 与身份脚本的推导逐字比对）',
    packedStackFiles.map(file => `{workspaceRoot}/docker/${file}`)
  ],
  ['外壳自带主题的色值（theme-contrast 按每个主题算对比度）', ['{workspaceRoot}/packages/rx-admin/admin.css']],
  [
    '读发布标签的脚本（released-platform 导入 scripts/released-platform.mjs，它再导入这一份）',
    ['{workspaceRoot}/scripts/audit/lib/package-discovery.mjs']
  ],
  [
    '算标题锚点的函数（doc-links 导入 scripts/check-doc-links.mjs，它再导入这一份，与需求门禁用同一份）',
    ['{workspaceRoot}/scripts/audit/requirements-consistency.mjs']
  ]
];

describe('协作包 test 目标的缓存 inputs 覆盖用例实际读取的包外文件', () => {
  it.each(crossProjectReads)('%s', (_reads, globs) => {
    expect(inputs).toEqual(expect.arrayContaining(globs));
  });

  it('保留默认输入与依赖项目的产物', () => {
    expect(inputs).toEqual(expect.arrayContaining(['default', '^production']));
  });

  it('规则文档不在默认输入里（改它不用重新构建，也不用跑集成用例与全栈用例），test 另外列上：doc-links 读它', () => {
    expect(namedInputs.default).toContain('!{projectRoot}/docs/**/*');
    expect(inputs).toContain('{workspaceRoot}/packages/rx-collaboration/docs/**/*');
  });
});

/**
 * `test-integration`（要 Docker 的集成用例，`cache: false`）的 inputs 不管缓存，管的是 CI 的任务级 affected：setup 按
 * `nx show projects --affected --withTarget=test-integration` 决定跑不跑 integration job。用例读取的包外文件不列进 inputs，
 * 只改这些文件（例如只改一个迁移或平台 SQL）的 PR 就不会跑集成用例。清单来自集成用例与它们用到的夹具
 * （`test-database.testing.ts`、`install.ts`、`install-check.ts`、`migrate.ts`、`edge-fixture.ts`、`schema.testing.ts`）读取的文件。
 * 迁移、迁移的回滚说明、安装基线与函数目录在包自己的 `supabase/` 里，由默认输入覆盖。
 */
const integrationReads: [string, string[]][] = [
  ['平台 SQL（安装清单的 docker/sql：01、02、04 与 production/ 下的权限脚本）', ['{workspaceRoot}/docker/sql/**/*']],
  [
    'demo 的 SQL（install.integration 在一次性库的回滚事务里执行 dev-rx-supabase 的两份 demo，核对种子数据，ADMIN-US-281 AC#2）',
    ['{workspaceRoot}/apps/dev-rx-supabase/supabase/**/*']
  ]
];

describe('协作包 test-integration 目标的 inputs 覆盖集成用例读取的包外文件（CI 的 affected 据此选中它）', () => {
  const integration = targets['test-integration'].inputs;

  it.each(integrationReads)('%s', (_reads, globs) => {
    expect(integration).toEqual(expect.arrayContaining(globs));
  });

  it('保留默认输入与依赖项目的产物', () => {
    expect(integration).toEqual(expect.arrayContaining(['default', '^production']));
  });

  it('先构建协作包与 Edge 产物：夹具脚本导入 dist 的 roles.js，契约用例起的函数容器加载 Edge 产物（干净的 CI 检出里两样都没有）', () => {
    expect(targets['test-integration'].dependsOn).toEqual(expect.arrayContaining(['build-edge', 'build']));
  });
});

/** 一个文件里不在注释中、指向管理端模板目录的行：`文件:行`。 */
const templateReads = (path: string, source: string): string[] =>
  source
    .split('\n')
    .flatMap((line, index) =>
      line.includes('rx-admin-template/') && !/^\s*(?:\/\/|\/?\*)/.test(line) ? [`${path}:${index + 1}`] : []
    );

describe('协作包不读管理端模板的文件：模板依赖协作包，不反过来', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  /** 从 git 历史取手写迁移和旧版的安装文件，或写明它们的来源，路径以当时的仓库为准。 */
  const history = [
    'scripts/sql-templates-parity.mjs',
    'src/server/released-install.testing.ts',
    'tests/fixtures/shop-releases/releases.json'
  ];

  it('源码、脚本、用例与项目配置里都没有指向模板目录的路径', () => {
    const files = ['src', 'scripts', 'shop', 'tests', 'bench'].flatMap(directory =>
      readdirSync(`${root}${directory}`, { recursive: true, encoding: 'utf8' })
        .map(path => `${directory}/${path.replaceAll('\\', '/')}`)
        .filter(path => /\.(?:ts|mts|mjs|js|json)$/.test(path) && path !== 'tests/test-inputs.spec.ts')
    );
    expect(files.length).toBeGreaterThan(300);
    const found = ['project.json', ...files].flatMap(path =>
      templateReads(path, readFileSync(`${root}${path}`, 'utf8'))
    );
    expect(found.filter(line => !history.some(file => line.startsWith(`${file}:`)))).toEqual([]);
  });

  it('只在注释里提到模板的不算，写进代码的算', () => {
    const source = [
      ' * 见 `rx-admin-template/deploy/README.md`',
      '// rx-admin-template/schema',
      "new URL('../../../rx-admin-template/schema/a.json', import.meta.url);"
    ].join('\n');
    expect(templateReads('a.ts', source)).toEqual(['a.ts:3']);
  });
});
