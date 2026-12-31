import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';

/**
 * 本地生成物：预演栈的 `deploy/local/.state/`（含 Kong 声明式配置与 PgBouncer 口令等密钥）、Angular 构建前生成的
 * `apps/angular/.generated/`。
 */
const generatedFiles = ['deploy/local/.state/private/kong.yml', 'apps/angular/.generated/index.html'];
const root = path.resolve(import.meta.dirname, '..');

// 产品根里的目录搬走时，嵌套的 .gitignore 跟着走，磁盘上留下的生成物就不再被忽略，密钥会被一次 `git add -A` 带进仓库。
// 所以忽略规则在产品根的哪个目录下都要成立。产品根自己改名时留下的生成物在产品根之外，这里查不到：由仓库根的
// scripts/gitignore.spec.mjs 查，直到产品根就是仓库根。
test('生成物在产品根的任何目录下都被忽略', () => {
  for (const file of [...generatedFiles, ...generatedFiles.map(name => `moved/${name}`)]) {
    const { status } = spawnSync('git', ['check-ignore', '-q', '--no-index', file], { cwd: root });
    assert.equal(status, 0, `${file} 没有被 .gitignore 忽略`);
  }
});

test('git 不跟踪任何生成物', () => {
  const pathspecs = generatedFiles.map(file => `:(glob)**/${file.split('/').slice(0, -1).join('/')}/**`);
  assert.equal(execFileSync('git', ['ls-files', '--', ...pathspecs], { cwd: root, encoding: 'utf8' }), '');
});
