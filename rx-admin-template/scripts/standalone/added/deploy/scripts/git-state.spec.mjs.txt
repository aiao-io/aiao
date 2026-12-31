import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { it } from 'node:test';
import { gitState } from './lib/stack.mjs';

// 在 git 钩子里跑时环境里有 GIT_DIR，下面的 git add 与 commit 会落到真实仓库
for (const name of Object.keys(process.env)) if (name.startsWith('GIT_')) delete process.env[name];

it('仓库里任何一处有没提交的改动，发布清单都记成 dirty', async () => {
  const repository = await mkdtemp(path.join(os.tmpdir(), 'admin-git-state-'));
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...args], {
      cwd: repository
    });
  try {
    git('init', '-q');
    git('commit', '-qm', 'a', '--allow-empty', '--no-verify');
    const clean = await gitState(repository);
    assert.equal(clean.commit, git('rev-parse', 'HEAD').toString().trim());
    assert.equal(clean.dirty, false);
    await mkdir(path.join(repository, 'apps'));
    await writeFile(path.join(repository, 'apps/new.txt'), '');
    assert.equal((await gitState(repository)).dirty, true);
  } finally {
    await rm(repository, { recursive: true, force: true });
  }
});
