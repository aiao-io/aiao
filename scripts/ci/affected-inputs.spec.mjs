import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { test } from 'node:test';
import { projectsByTarget } from './projects-by-target.mjs';

const fullstack = 'rxdb-admin-template-fullstack-e2e:e2e';
const spec = 'packages/rxdb/src/__tests__/RxDB.config-freeze.spec.ts';
const appSpec = 'rxdb-admin-template/apps/storefront/src/app/storefront.spec.ts';
const roadmap = 'rxdb-admin-template/requirements/roadmap.md';
const runtime = [
  'packages/rxdb/src/index.ts',
  'rxdb-admin-template/apps/storefront/src/app/storefront.ts',
  'rxdb-admin-template/packages/collaboration/e2e/app/list-view.spec.ts',
  'rxdb-admin-template/packages/collaboration/scripts/browser-server.mjs',
  'rxdb-admin-template/supabase/migrations/202612130286_storefront_checkout.sql',
  'docker/sql/02-rxdb-sync-functions.sql',
  'docker/docker-compose.ci.yml',
  'docker/supabase-ci-up.sh'
];

/** 让 Nx 展开真实任务图，检查每个文件命中的任务，包含隐式依赖与包外用例。 */
function affected(files) {
  const env = { ...process.env, NX_TUI: 'false' };
  delete env.NX_BASE;
  delete env.NX_HEAD;
  const output = execSync(`pnpm nx affected -t test e2e --files=${files.join(',')} --explain=stdout`, {
    encoding: 'utf8',
    env
  });
  return JSON.parse(output).affected;
}

test('只改上游单测或管理台需求文档仍跑各自的测试，不启动全栈 E2E', () => {
  const tasks = affected([spec, appSpec, roadmap]);
  assert.ok(tasks['rxdb:test']);
  assert.ok(tasks['rxdb-admin-template-storefront:test']);
  assert.ok(tasks['rxdb-admin-template:test']);
  assert.equal(tasks[fullstack], undefined);
});

test('管理台全栈 E2E 覆盖上游实现、外置用例、迁移、平台 SQL 和隔离栈', () => {
  const inputs = affected(runtime)[fullstack].map(reason => reason.file);
  assert.deepEqual(
    runtime.filter(file => !inputs.includes(file)),
    []
  );
});

test('一次查询按目标拆开，保留 Angular 默认配置、作用域包名和空集，不把前置任务当成变更', () => {
  const plan = projectsByTarget({
    requested: { targets: ['test', 'lint', 'build', 'e2e'] },
    affected: { 'angular:build:production': [], '@aiao/source:lint': [], 'rxdb:test': [] },
    upstream: { 'utils:build': [] }
  });
  assert.deepEqual(plan, { test: ['rxdb'], lint: ['@aiao/source'], build: ['angular'], e2e: [] });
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
