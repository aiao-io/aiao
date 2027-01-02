import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { test } from 'node:test';
import {
  deploymentFiles,
  packedPlatformSql,
  packedScripts,
  packedStackFiles
} from '../../packages/rx-collaboration/scripts/package-manifest.mjs';
import { projectsByTarget } from './projects-by-target.mjs';

const fullstack = 'rx-admin-template-fullstack-e2e:e2e';
const collaboration = 'rx-collaboration-e2e:e2e';
const edge = 'rx-admin-template-fullstack-e2e:e2e-edge';
const spec = 'packages/rx/src/__tests__/AiaoRx.config-freeze.spec.ts';
const appSpec = 'rx-admin-template/apps/storefront/src/app/storefront.spec.ts';
const roadmap = 'rx-admin-template/requirements/roadmap.md';
const contract = 'packages/rx-collaboration/docs/contract.md';
const runtime = [
  'packages/rx/src/index.ts',
  'rx-admin-template/apps/storefront/src/app/storefront.ts',
  'rx-admin-template/apps/fullstack-e2e/e2e/app/list-view.spec.ts',
  'rx-admin-template/packages/orders/src/order-list.ts',
  'rx-admin-template/packages/shop-server/src/handler.ts',
  'packages/rx-collaboration/src/e2e/fixtures.testing.ts',
  'packages/rx-collaboration/scripts/browser-server.mjs',
  'packages/rx-collaboration/supabase/migrations/202612200290_team_storage.sql',
  'rx-admin-template/packages/shop-server/shop/migrations/202612130286_storefront_checkout.sql',
  'docker/sql/02-rx-sync-functions.sql',
  'docker/docker-compose.ci.yml',
  'docker/supabase-ci-up.sh'
];

/** 按命令行长度分批：Windows 的 cmd.exe 一条命令最多 8191 个字符，pnpm 转交时还会给每个逗号加转义。 */
function batchesOf(files, limit = 6000) {
  const batches = [[]];
  let length = 0;
  for (const file of files) {
    length += file.length + 1;
    if (length > limit) {
      batches.push([]);
      length = file.length + 1;
    }
    batches.at(-1).push(file);
  }
  return batches;
}

/** 让 Nx 展开真实任务图，检查每个文件命中的任务，包含隐式依赖与包外用例；默认查 `test` 与 `e2e`。 */
function affected(files, targets = 'test e2e') {
  const env = { ...process.env, NX_TUI: 'false' };
  delete env.NX_BASE;
  delete env.NX_HEAD;
  const output = execSync(`pnpm nx affected -t ${targets} --files=${files.join(',')} --explain=stdout`, {
    encoding: 'utf8',
    env,
    maxBuffer: 64 * 1024 * 1024
  });
  return JSON.parse(output).affected;
}

const trackedFiles = (...directories) =>
  execSync(`git ls-files -z ${directories.join(' ')}`, { encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);

/** 单独改动时选不中 `task` 的文件。 */
function unselected(files, task) {
  const reasons = batchesOf(files).flatMap(batch => affected(batch, 'test')[task] ?? []);
  const inputs = new Set(reasons.map(reason => reason.file));
  return files.filter(file => !inputs.has(file));
}

test('只改上游单测、管理台需求文档、越界检查或需求检查用的函数与清单，仍跑各自的测试，不启动全栈 E2E', () => {
  const stories = 'rx-admin-template/requirements/external/rx-platform-stories.json';
  const checks = [
    'boundary/allowlist.json',
    'boundary/references.mjs',
    'check-boundary.mjs',
    'check-boundary.spec.mjs',
    'standalone/check.mjs',
    'standalone/pending.json',
    'mirror-rx-platform-stories.mjs',
    'requirements-consistency.mjs',
    'requirements-evidence-baseline.json'
  ];
  const tasks = affected([spec, appSpec, roadmap, stories, ...checks.map(name => `rx-admin-template/scripts/${name}`)]);
  assert.ok(tasks['rx:test']);
  assert.ok(tasks['rx-admin-template-storefront:test']);
  assert.ok(tasks['rx-admin-template:test']);
  assert.equal(tasks[fullstack], undefined);
});

test('只改协作包的规则文档，只跑单测：不构建、不打包，也不启动浏览器用例、集成用例与全栈 E2E', () => {
  const targets = 'test test-browser test-integration build build-edge build-pages build-e2e pack-consumer e2e';
  const tasks = Object.keys(affected([contract], targets));
  assert.ok(tasks.includes('rx-collaboration:test'));
  assert.deepEqual(
    tasks.filter(task => !task.endsWith(':test')),
    []
  );
});

test('只改 rx-admin 三端共用的浏览器用例：只重跑三端的浏览器测试与类型检查，不重新构建三个包，也不启动全栈 E2E', () => {
  const shared = 'modules/admin-shell-cases/src/cases/tabs.ts';
  const tasks = Object.keys(affected([shared], 'build test test-browser e2e release-consumers headless-consumer'));
  const browser = ['angular', 'react', 'vue'].map(framework => `rx-admin-${framework}:test-browser`);
  assert.deepEqual(tasks.sort(), ['admin-shell-cases:build', ...browser]);

  const types = affected([shared], 'typecheck');
  for (const framework of ['angular', 'react', 'vue'])
    assert.ok(types[`rx-admin-${framework}:typecheck`], `rx-admin-${framework}:typecheck 没有被选中`);

  const core = affected(['packages/rx-admin/src/sortable/sortable-list.ts'], 'test-browser e2e');
  for (const task of [...browser, fullstack]) assert.ok(core[task], `${task} 没有因核心包的改动被选中`);
});

test('管理台全栈 E2E 覆盖上游实现、外置用例、迁移、平台 SQL 和隔离栈', () => {
  const inputs = affected(runtime)[fullstack].map(reason => reason.file);
  assert.deepEqual(
    runtime.filter(file => !inputs.includes(file)),
    []
  );
});

test('只改订单包时，读它源码的核对都跟着跑：密钥扫描、用户端标记、用例的源码核对', () => {
  const orders = 'rx-admin-template/packages/orders/src/order-list.ts';
  const tasks = affected([orders]);
  for (const project of ['', '-orders', '-storefront', '-fullstack-e2e', '-react', '-angular', '-vue'])
    assert.ok(tasks[`rx-admin-template${project}:test`], `rx-admin-template${project}:test 没有被选中`);
});

test('管理台目录里跟踪的每个文件都选中产品根的 test：密钥扫描与越界检查要扫它们', () => {
  assert.deepEqual(unselected(trackedFiles('rx-admin-template'), 'rx-admin-template:test'), []);
});

test('协作包与它自己的全栈用例项目里跟踪的每个文件都选中协作包的 test：密钥扫描要扫它们，不靠管理台', () => {
  const files = trackedFiles('packages/rx-collaboration', 'apps/rx-collaboration-e2e');
  assert.deepEqual(unselected(files, 'rx-collaboration:test'), []);
});

test('协作包里跟踪的每个文件都选中商城服务的 test：它拿商城现在的表名、实体名与函数名查整个协作包', () => {
  const files = trackedFiles('packages/rx-collaboration');
  assert.deepEqual(unselected(files, 'rx-admin-template-shop-server:test'), []);
});

test('只改平台包的用例时，管理台产品根的 test 照样跑：AC 对照表核对那些用例的标题', () => {
  const evidence = [
    'packages/rx-collaboration/src/server/repository.integration.spec.ts',
    'packages/error-reporting/src/reporting.spec.ts'
  ];
  assert.deepEqual(unselected(evidence, 'rx-admin-template:test'), []);
});

test('只改平台包的用例：协作包重新构建，随包的用例清单才不是旧的；用到它的项目不重新构建，也不打包试装', () => {
  const specs = ['packages/error-reporting/src/reporting.spec.ts', 'packages/rx-collaboration/src/roles.spec.ts'];
  const tasks = affected(specs, 'build build-edge build-pages build-e2e pack-consumer e2e');
  assert.deepEqual(Object.keys(tasks).sort(), ['rx-collaboration:build', 'rx-collaboration:build-edge']);
  assert.deepEqual(tasks['rx-collaboration:build'].map(reason => reason.file).sort(), specs);
});

test('只改 React 构建配置引用的平台源码时，管理台产品根的 test 照样跑：它核对平台包还没构建时配置能加载', () => {
  assert.ok(affected(['packages/rx-admin/src/bootstrap.ts'], 'test')['rx-admin-template:test']);
});

test('协作包自己的全栈用例覆盖协作包、测试页与隔离栈，不随管理台的改动跑', () => {
  const files = [
    ...runtime.filter(file => !file.startsWith('rx-admin-template/')),
    'apps/rx-collaboration-e2e/page/main.ts'
  ];
  const inputs = affected(files)[collaboration].map(reason => reason.file);
  assert.deepEqual(
    files.filter(file => !inputs.includes(file)),
    []
  );
  assert.equal(affected(runtime.filter(file => file.startsWith('rx-admin-template/')))[collaboration], undefined);
});

test('协作包、平台 SQL、商城的迁移或表结构清单变了，商城服务的集成用例都跑；商城的迁移变了，订单包的集成用例也跑', () => {
  const shop = 'rx-admin-template/packages/shop-server/shop/migrations/202612130286_storefront_checkout.sql';
  const files = [
    'packages/rx-collaboration/src/server/install.ts',
    'packages/rx-collaboration/src/server/test-database.testing.ts',
    'packages/rx-collaboration/scripts/e2e-fixtures.mjs',
    'packages/rx-collaboration/supabase/migrations/202612200290_team_storage.sql',
    'packages/rx-plugin-team/sql/06-commits.sql',
    'docker/sql/02-rx-sync-functions.sql',
    'docker/sql/production/rx-change-grants.sql',
    'rx-admin-template/schema/collaboration-schema.json',
    'rx-admin-template/packages/shop-server/src/server/orders.integration.spec.ts',
    'rx-admin-template/packages/shop-server/tests/fixtures/shop-releases/sql.json.br',
    shop
  ];
  const others = [roadmap, contract, 'rx-admin-template/apps/storefront/src/app/storefront.ts'];
  const tasks = affected([...files, ...others], 'test-integration');
  const filesOf = task => [...new Set((tasks[task] ?? []).map(reason => reason.file))].sort();
  assert.deepEqual(filesOf('rx-admin-template-shop-server:test-integration'), files.toSorted());
  assert.ok(filesOf('rx-admin-template-orders:test-integration').includes(shop));
  assert.ok(!filesOf('rx-collaboration:test-integration').includes(shop));
});

test('协作包的打包试装只在包的内容、它要的平台包或试装脚本变了时跑', () => {
  const packed = [
    'packages/rx-collaboration/package.json',
    'packages/rx-collaboration/README.md',
    'packages/rx-collaboration/scripts/package-manifest.mjs',
    'packages/rx-collaboration/src/auth.ts',
    'packages/rx-collaboration/src/server/test-database.testing.ts',
    'packages/rx-collaboration/tests/fixtures/themes.css',
    'packages/rx-collaboration/supabase/migrations/202612200290_team_storage.sql',
    ...deploymentFiles.map(file => `packages/rx-collaboration/${file}`),
    'packages/rx-collaboration/scripts/build-edge.mjs',
    ...packedScripts.map(file => `packages/rx-collaboration/${file}`),
    ...packedStackFiles.map(file => `docker/${file}`),
    ...packedPlatformSql.map(file => `docker/sql/${file}`),
    'packages/rx-model/src/index.ts',
    'packages/utils/src/index.ts',
    'scripts/audit/collaboration-consumer.mjs',
    'scripts/audit/lib/directory-snapshot.mjs',
    'scripts/audit/lib/release-tarballs.mjs'
  ];
  const others = [
    'packages/rx-collaboration/src/roles.spec.ts',
    'rx-admin-template/packages/shop-server/shop/migrations/202612130286_storefront_checkout.sql',
    'packages/rx-collaboration/tests/package-manifest.spec.ts',
    'packages/rx-admin/src/index.ts',
    'apps/rx-collaboration-e2e/e2e/access.spec.ts',
    'docker/docker-compose.ci-studio.yml',
    'docker/init-db.sh',
    'rx-admin-template/apps/storefront/src/app/storefront.ts',
    'scripts/audit/release-consumers.mjs'
  ];
  const reasons = affected([...packed, ...others], 'pack-consumer')['rx-collaboration:pack-consumer'];
  assert.deepEqual([...new Set(reasons.map(reason => reason.file))].sort(), packed.toSorted());
});

test('模板的独立安装检查：模板、它用到的平台包、打包与改写的脚本变了才跑；需求文档、别的包与用例不算', () => {
  // 它也查文档里的链接。需求文档由 check-requirements.mjs 先查，其余的没有别的检查，改了就要选中它
  const documents = trackedFiles('rx-admin-template').filter(
    file => file.endsWith('.md') && !file.startsWith('rx-admin-template/requirements/')
  );
  assert.ok(documents.includes('rx-admin-template/README.md'));
  const checked = [
    'rx-admin-template/apps/react/src/main.tsx',
    'rx-admin-template/packages/orders/src/order-list.ts',
    'rx-admin-template/packages/shop-server/src/handler.ts',
    'rx-admin-template/apps/storefront/src/app/storefront.spec.ts',
    'rx-admin-template/deploy/scripts/lib/paths.mjs',
    'rx-admin-template/scripts/standalone/hoist.mjs',
    'rx-admin-template/scripts/boundary/allowlist.json',
    'rx-admin-template/scripts/check-boundary.mjs',
    'rx-admin-template/scripts/requirements-consistency.mjs',
    ...documents,
    'packages/rx/src/index.ts',
    'packages/rx-admin-vue/src/index.ts',
    'packages/rx-collaboration/src/auth.ts',
    'packages/rx-collaboration/scripts/package-manifest.mjs',
    ...[...packedPlatformSql.map(file => `sql/${file}`), ...packedStackFiles].map(file => `docker/${file}`),
    'scripts/pack-platform.mjs',
    'scripts/audit/lib/directory-snapshot.mjs',
    'scripts/audit/lib/package-discovery.mjs',
    'scripts/audit/link-release-peers.mjs'
  ];
  const others = [
    roadmap,
    spec,
    contract,
    'packages/code-editor/src/index.ts',
    'apps/rx-collaboration-e2e/e2e/access.spec.ts',
    'docker/docker-compose.ci-studio.yml',
    'docker/init-db.sh'
  ];
  const reasons = affected([...checked, ...others], 'standalone-check')['rx-admin-template:standalone-check'];
  assert.deepEqual([...new Set(reasons.map(reason => reason.file))].sort(), checked.toSorted());
});

test('只改平台 SQL 或 CI 栈时，Supabase 适配器的真栈测试照样跑；参考 SQL 的用例只认它读的那一份', () => {
  const businessTables = 'docker/sql/03-business-tables.sql';
  const grants = 'docker/sql/production/rx-change-grants.sql';
  const files = [businessTables, grants, 'docker/docker-compose.ci.yml'];
  const tasks = affected(files);
  const filesOf = task => (tasks[task] ?? []).map(reason => reason.file).sort();
  assert.deepEqual(filesOf('rx-adapter-supabase:test'), [...files].sort());
  assert.deepEqual(filesOf('rx-test:test'), [businessTables]);
  assert.deepEqual(filesOf('rx-adapter-electron:test'), [grants]);
});

test('只改平台 SQL 或 CI 栈时，连真实 Supabase 的 e2e-remote 都被选中', () => {
  for (const file of ['docker/sql/02-rx-sync-functions.sql', 'docker/docker-compose.ci.yml']) {
    const tasks = affected([file], 'e2e-remote');
    for (const project of ['dev-rx-supabase-e2e', 'dev-rx-p2p-e2e']) {
      const files = (tasks[`${project}:e2e-remote`] ?? []).map(reason => reason.file);
      assert.deepEqual(files, [file], `${project} 没有因 ${file} 被选中`);
    }
  }
});

test('协作包、它依赖的平台包、平台 SQL、商城服务或 React 一端变了，就用 Edge 模式跑一组全栈用例；另外两端、用户端、文档、别的包与它不跑的用例不算', () => {
  const selected = [
    'packages/rx-collaboration/src/server/handler.ts',
    'packages/rx-collaboration/src/server/edge-fixture.ts',
    'packages/rx-collaboration/supabase/functions/admin-collaboration/index.ts',
    'packages/rx-collaboration/supabase/migrations/202612200290_team_storage.sql',
    'packages/rx-collaboration/scripts/browser-server.mjs',
    'packages/supabase-jwt/src/index.ts',
    'packages/rx-plugin-team/src/index.ts',
    'packages/error-reporting/src/reporters.ts',
    'docker/sql/02-rx-sync-functions.sql',
    'docker/docker-compose.ci.yml',
    'rx-admin-template/schema/collaboration-schema.json',
    'rx-admin-template/packages/shop-server/src/handler.ts',
    'rx-admin-template/packages/shop-server/supabase/functions/admin-shop/index.ts',
    'rx-admin-template/apps/react/src/app/shell/sync-workbench.ts',
    'rx-admin-template/apps/fullstack-e2e/e2e/collaboration.spec.ts',
    'rx-admin-template/apps/fullstack-e2e/e2e/storefront/support.ts'
  ];
  const others = [
    roadmap,
    contract,
    spec,
    appSpec,
    'rx-admin-template/apps/angular/src/main.ts',
    'rx-admin-template/apps/vue/src/main.ts',
    'rx-admin-template/apps/storefront/src/app/storefront.ts',
    'packages/code-editor/src/index.ts',
    'website/docs/adapters/supabase.md',
    'packages/rx-collaboration/src/server/identity.spec.ts',
    'packages/rx-collaboration/src/server/contract.integration.spec.ts',
    'packages/rx-collaboration/tests/case-list.spec.ts',
    'packages/error-reporting/src/reporting.spec.ts',
    'rx-admin-template/packages/shop-server/src/service.spec.ts',
    'rx-admin-template/apps/fullstack-e2e/tests/i18n.spec.ts',
    'rx-admin-template/apps/fullstack-e2e/e2e/storefront/cart.spec.ts',
    'rx-admin-template/apps/fullstack-e2e/e2e/fullflow/storefront-admin.spec.ts',
    'rx-admin-template/apps/fullstack-e2e/e2e/deployed-rls.spec.ts',
    'rx-admin-template/apps/fullstack-e2e/e2e/projection-guard.spec.ts'
  ];
  const reasons = affected([...selected, ...others], 'e2e-edge')[edge];
  assert.deepEqual([...new Set(reasons.map(reason => reason.file))].sort(), selected.toSorted());
});

test('协作包或它依赖的平台包变了才跑 test-deno；它的规则文档、管理台与平台 SQL 不算', () => {
  const deno = 'rx-collaboration:test-deno';
  const files = [
    'packages/rx-collaboration/scripts/deno-identity.mjs',
    'packages/rx-collaboration/src/server/identity.spec.ts',
    'packages/supabase-jwt/src/index.ts'
  ];
  const others = [contract, roadmap, 'docker/sql/02-rx-sync-functions.sql'];
  const reasons = affected([...files, ...others], 'test-deno')[deno];
  assert.deepEqual([...new Set(reasons.map(reason => reason.file))].sort(), files);
});

test('docker/sql 或它的用例变了，才在真 PostgreSQL 上再跑一遍；别的脚本与文档不算', () => {
  const sql = [
    'docker/sql/02-rx-sync-functions.sql',
    'docker/sql/production/rx-change-grants.sql',
    'scripts/supabase-change-log-policy.spec.mjs',
    'scripts/test-database.testkit.mjs'
  ];
  const others = [
    'docker/docker-compose.ci.yml',
    'scripts/check-migration-release-gate.mjs',
    'website/docs/adapters/supabase.md'
  ];
  const files = (affected([...sql, ...others], 'test-sql')['@aiao/source:test-sql'] ?? []).map(reason => reason.file);
  assert.deepEqual(files.sort(), sql.sort());
  assert.deepEqual(affected(others, 'test-sql'), {});
});

test('一次查询按目标拆开，保留 Angular 默认配置、作用域包名和空集，不把前置任务当成变更', () => {
  const plan = projectsByTarget({
    requested: { targets: ['test', 'lint', 'build', 'e2e'] },
    affected: { 'angular:build:production': [], '@aiao/source:lint': [], 'rx:test': [] },
    upstream: { 'utils:build': [] }
  });
  assert.deepEqual(plan, { test: ['rx'], lint: ['@aiao/source'], build: ['angular'], e2e: [] });
  assert.throws(() => projectsByTarget({ requested: { targets: ['test'] } }));
  assert.throws(() => projectsByTarget({ requested: { targets: ['test'] }, affected: { 'unknown:id': [] } }));
});

test('全量模式复用 Nx 项目图，按目标选项目并保留空目标', () => {
  const graph = {
    nodes: {
      '@aiao/source': { data: { targets: { lint: {}, 'test-scripts': {} } } },
      angular: { data: { targets: { lint: {}, build: { defaultConfiguration: 'production' } } } }
    }
  };
  const selected = projectsByTarget({ graph }, ['lint', 'build', 'test']);
  assert.deepEqual(selected, { lint: ['@aiao/source', 'angular'], build: ['angular'], test: [] });
  assert.throws(() => projectsByTarget({ graph: {} }, ['test']));
});
