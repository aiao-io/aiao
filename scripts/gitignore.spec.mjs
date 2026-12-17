import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * Admin 模板的本地生成物：本地预演栈的 `deploy/local/.state/`（含 Kong 声明式配置与 PgBouncer 口令等密钥）、
 * Angular 构建前生成的 `apps/angular/.generated/`。
 *
 * 产品目录改名（#267）时，嵌套 .gitignore 随 `git mv` 去了新目录，
 * 旧目录里留在磁盘上的生成物随即不再被忽略，被一次 `git add -A` 带进 main：Format check 与旧名门禁双红，
 * 本地栈的密钥也进了公开仓库。忽略规则因此不能绑定产品目录名。
 */
const root = fileURLToPath(new URL('..', import.meta.url));
const generatedFiles = ['deploy/local/.state/private/kong.yml', 'apps/angular/.generated/index.html'];

test('Admin 模板的生成物在任何产品目录名下都被忽略', () => {
  for (const product of ['rx-admin-template', 'renamed-admin-template']) {
    for (const file of generatedFiles) {
      const path = `${product}/${file}`;
      const { status } = spawnSync('git', ['check-ignore', '-q', '--no-index', path], { cwd: root });
      assert.equal(status, 0, `${path} 没有被 .gitignore 忽略`);
    }
  }
});

test('仓库不跟踪任何 Admin 模板的生成物', () => {
  const pathspecs = generatedFiles.map(file => `:(glob)**/${file.split('/').slice(0, -1).join('/')}/**`);
  const tracked = execFileSync('git', ['ls-files', '--', ...pathspecs], { cwd: root, encoding: 'utf8' });
  assert.equal(tracked, '');
});
