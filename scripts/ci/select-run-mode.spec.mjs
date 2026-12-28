import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./select-run-mode.mjs', import.meta.url));
const workflow = name => readFileSync(new URL(`../../.github/workflows/${name}.yml`, import.meta.url), 'utf8');

test('main 推送请求增量，手动运行保留全量，gate 按实际模式检查整仓任务', () => {
  assert.match(workflow('main'), /run_mode: \$\{\{ github.event_name == 'push' && 'affected' \|\| 'run-many' \}\}/);
  const ci = workflow('ci-template');
  assert.match(ci, /id: shas\n +uses: nrwl\/nx-set-shas@/);
  assert.match(ci, /NO_PREVIOUS_BUILD: \$\{\{ steps.shas.outputs.noPreviousBuild \}\}/);
  assert.match(ci, /SCOPE=\$\(node scripts\/ci\/select-run-mode.mjs\)/);
  assert.match(ci, /--admin-scope="\$ADMIN_SCOPE"/);
  assert.match(ci, /admin_scope: \$\{\{ steps.plan.outputs.admin_scope \}\}/);
  assert.match(ci, /ADMIN_E2E_SCOPE: \$\{\{ needs.setup.outputs.admin_scope \}\}/);
  assert.match(ci, /run_mode: \$\{\{ steps.plan.outputs.run_mode \}\}/);
  assert.match(ci, /echo "run_mode=\$RUN_MODE"/);
  assert.match(ci, /if \[ "\$\{\{ needs.setup.outputs.run_mode \}\}" = "run-many" \]/);
  assert.match(ci, /ADMIN_E2E_WORKERS: \$\{\{ matrix\.workers \}\}/);
});

test('只有可验证的成功祖先才能收窄 main，基线与 HEAD 之间的每次改动都计入', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'ci-scope-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '--quiet');
  const commit = (file, content = 'test') => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), content);
    git('add', '.');
    git('-c', 'user.name=CI', '-c', 'user.email=ci@example.org', '-c', 'commit.gpgSign=false', 'commit', '-qm', file);
    return git('rev-parse', 'HEAD');
  };
  const initial = commit('README.md');
  const shared = commit('.github/workflows/ci-template.yml');
  const source = commit('packages/example/src/index.ts');
  const head = commit('requirements/roadmap.md');
  const scope = (base, overrides = {}) =>
    JSON.parse(
      execFileSync(process.execPath, [script], {
        cwd,
        encoding: 'utf8',
        env: {
          ...process.env,
          REQUESTED_MODE: 'affected',
          IS_PR: 'false',
          NO_PREVIOUS_BUILD: '',
          NX_BASE: base,
          NX_HEAD: head,
          ...overrides
        }
      })
    );
  const mode = (base, overrides) => scope(base, overrides).mode;

  assert.equal(mode(source), 'affected');
  assert.equal(mode(shared), 'affected');
  assert.equal(mode(initial), 'run-many');
  assert.equal(mode(initial, { IS_PR: 'true' }), 'affected');
  assert.equal(mode(source, { REQUESTED_MODE: 'run-many' }), 'run-many');
  assert.equal(mode(source, { NO_PREVIOUS_BUILD: 'true' }), 'run-many');
  assert.equal(mode(''), 'run-many');
  assert.equal(mode(head), 'run-many');
  assert.equal(mode(shared, { NX_HEAD: source }), 'run-many');
  const newer = commit('pnpm-lock.yaml');
  assert.equal(mode(head, { NX_HEAD: newer }), 'run-many');
  const data = commit('requirements/generated/package-knowledge.json');
  assert.equal(mode(newer, { NX_HEAD: data }), 'run-many');
  const storefront = commit('rx-admin-template/apps/storefront/src/app/storefront.ts');
  const spec = commit('rx-admin-template/apps/fullstack-e2e/e2e/storefront/two-apps.spec.ts');
  const flow = commit('rx-admin-template/apps/fullstack-e2e/e2e/fullflow/storefront-admin.spec.ts');
  assert.deepEqual(scope(data, { NX_HEAD: flow }), { mode: 'affected', admin: 'storefront' });
  assert.equal(scope(storefront, { NX_HEAD: flow, IS_PR: 'true' }).admin, 'storefront');
  assert.equal(scope(spec, { NX_HEAD: flow, REQUESTED_MODE: 'run-many' }).admin, 'all');
  assert.equal(scope(data, { NX_HEAD: flow, NO_PREVIOUS_BUILD: 'true' }).admin, 'all');
  const helper = commit('rx-admin-template/apps/fullstack-e2e/e2e/storefront/support.ts');
  assert.equal(scope(data, { NX_HEAD: helper }).admin, 'all');
  assert.equal(scope(flow, { NX_HEAD: helper, IS_PR: 'true' }).admin, 'all');
  // 英文一组只在管理端产品源码、翻译资源或带文案的公共 UI 包变动时才跑；内核等改动由中文一组验证
  // commit() 之后 HEAD 就是新提交，NX_HEAD 必须与它一致才算可验证的增量
  const admin = (path, overrides = {}) => {
    const base = git('rev-parse', 'HEAD');
    return scope(base, { NX_HEAD: commit(path), ...overrides }).admin;
  };
  const adminWithContent = (path, content, overrides = {}) => {
    const base = git('rev-parse', 'HEAD');
    return scope(base, { NX_HEAD: commit(path, content), ...overrides }).admin;
  };
  assert.equal(admin('packages/rx/src/index.ts'), 'no-en');
  assert.equal(admin('rx-admin-template/requirements/roadmap.md'), 'no-en');
  assert.equal(admin('rx-admin-template/apps/react/src/app/app.tsx'), 'all');
  assert.equal(admin('packages/rx-collaboration/src/client/branch-chip.ts'), 'all');
  assert.equal(admin('packages/rx-collaboration/src/e2e/members.testing.ts'), 'all');
  assert.equal(admin('rx-admin-template/packages/orders/src/order-list.ts'), 'all');
  assert.equal(admin('packages/rx-collaboration/src/server/engine.ts'), 'no-en');
  assert.equal(admin('rx-admin-template/apps/fullstack-e2e/e2e/shell/plain.spec.ts'), 'no-en');
  assert.equal(admin('rx-admin-template/apps/fullstack-e2e/e2e/fullflow/support.ts'), 'no-en');
  assert.equal(
    adminWithContent(
      'rx-admin-template/apps/fullstack-e2e/e2e/shell/bilingual.spec.ts',
      "import { bilingual } from '../support/i18n.js';\ntest('双语', bilingual, async () => undefined);"
    ),
    'all'
  );
  assert.equal(admin('packages/rx-i18n/src/locales/en.json'), 'all');
  // 官网的译文不是管理端界面文案，Admin 的全栈用例也不依赖 website
  assert.equal(admin('website/i18n/en/docusaurus-plugin-content-docs/current/adapters/supabase.md'), 'no-en');
  assert.equal(admin('packages/rx-model/src/index.ts'), 'all');
  assert.equal(admin('packages/rx-admin-react/src/index.ts'), 'all');
  assert.equal(admin('packages/rx/src/other.ts', { REQUESTED_MODE: 'run-many' }), 'all');
  git('switch', '--detach', '--quiet', head);
  assert.equal(mode(newer), 'run-many');
});

test('全量与增量都只展开一次 Nx 项目集合，只有产出覆盖率的任务才启动汇总', () => {
  const ci = workflow('ci-template');
  assert.match(ci, /nx graph --file="\$RUNNER_TEMP\/projects.json"/);
  assert.doesNotMatch(ci, /pnpm exec nx show projects --withTarget/);
  assert.match(ci, /has_lane_coverage=\$\(jq -r 'any\(\.include\[\]; \.coverage\)'/);
  assert.match(
    ci,
    /needs.setup.outputs.has_lane_coverage == 'true' \|\| needs.setup.outputs.has_test_browser == 'true' \|\| needs.setup.outputs.has_acceptance == 'true'/
  );
});
