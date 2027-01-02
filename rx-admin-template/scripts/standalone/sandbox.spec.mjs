import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  assertStandalone,
  cleanEnvironment,
  cloneRepository,
  commitAll,
  createRepository,
  emptyDirectory,
  ownIdentity,
  run
} from './sandbox.mjs';
import { temporary } from './temporary.testing.mjs';

describe('副本与本仓库隔开', () => {
  it('不带会把命令引回本仓库的环境变量：git、nx、npm 的设置，与 PATH 里本仓库的目录', () => {
    const environment = cleanEnvironment('/repo', '/tmp/copy', {
      GIT_DIR: '/repo/.git',
      NX_WORKSPACE_ROOT: '/repo',
      npm_config_registry: 'x',
      PNPM_HOME: '/home/a/pnpm',
      NODE_PATH: '/repo/node_modules',
      HOME: '/home/a',
      PATH: ['/repo/node_modules/.bin', '/usr/bin'].join(path.delimiter)
    });
    for (const name of ['GIT_DIR', 'NX_WORKSPACE_ROOT', 'npm_config_registry', 'NODE_PATH'])
      assert.equal(name in environment, false, name);
    assert.equal(environment.PATH, '/usr/bin');
    assert.equal(environment.HOME, '/home/a');
    assert.equal(environment.PNPM_HOME, '/home/a/pnpm', 'pnpm 按它找存放目录，去掉就要全部重新下载');
    assert.equal(environment.NX_NO_CLOUD, 'true');
    assert.equal(environment.GIT_CEILING_DIRECTORIES, '/tmp');
  });

  it('Nx 的缓存放在工作区自己的目录里：默认在 ~/.nx 下，副本删了它还留着', () => {
    const outside = { NX_CACHE_DIRECTORY: '/repo/.nx/cache' };
    assert.equal(cleanEnvironment('/repo', '/tmp/copy', outside).NX_CACHE_DIRECTORY, '.nx/cache');
  });

  it('全栈用例的设置由副本里的目标自己给：外面的命令入口、应用配置与栈标识不带进去，只留起始端口', () => {
    const environment = cleanEnvironment('/repo', '/tmp/copy', {
      ADMIN_E2E_COMMANDS: 'edge',
      ADMIN_E2E_APP: '/repo/e2e-app.mjs',
      ADMIN_E2E_TARGET: 'deployed',
      SUPABASE_CI_ID: 'x',
      ADMIN_E2E_PORT_BASE: '8406'
    });
    const kept = Object.keys(environment).filter(name => /^(?:ADMIN|SUPABASE)_/.test(name));
    assert.deepEqual(kept, ['ADMIN_E2E_PORT_BASE'], '与另一次运行并行时靠它错开端口');
  });

  it('写到别的仓库里、或上级目录装着 node_modules 时停下：装不到的包会往上找到它', () =>
    temporary(async directory => {
      const inside = path.join(directory, 'repo/a/b');
      await mkdir(inside, { recursive: true });
      assertStandalone(inside);
      assertStandalone(path.join(inside, '还没建的目录'));
      for (const marker of ['.git', 'node_modules']) {
        await mkdir(path.join(directory, 'repo', marker));
        assert.throws(() => assertStandalone(inside), new RegExp(`repo/${marker}`));
        await rm(path.join(directory, 'repo', marker), { recursive: true });
      }
    }));

  it('放仓库的目录要是空的，返回真实路径：临时目录常是软链，git 认出的是真实的那个', () =>
    temporary(async directory => {
      await mkdir(path.join(directory, 'real'));
      await symlink(path.join(directory, 'real'), path.join(directory, 'link'));
      const made = await emptyDirectory(path.join(directory, 'link/a/b'));
      assert.equal(made, path.join(directory, 'real/a/b'));
      await writeFile(path.join(made, 'x'), '');
      await assert.rejects(emptyDirectory(made), /不是空目录/);
      await mkdir(path.join(directory, 'real/.git'));
      await assert.rejects(emptyDirectory(path.join(directory, 'real/c')), /\.git/);
      await mkdir(path.join(directory, 'real/inner'));
      await symlink(path.join(directory, 'real/inner'), path.join(directory, 'outside'));
      for (const name of ['outside', 'outside/c'])
        await assert.rejects(
          emptyDirectory(path.join(directory, name)),
          /real\/\.git/,
          '软链在外面，落进别的仓库里也一样'
        );
    }));

  it('建的仓库与它的克隆都是自己的 git 仓库，提交不靠这台机器上的身份、钩子与忽略规则', () =>
    temporary(async directory => {
      const repository = path.join(directory, 'repository');
      const copy = path.join(directory, 'copy');
      const home = path.join(directory, 'home');
      await mkdir(repository);
      await mkdir(home);
      await writeFile(path.join(home, 'ignore'), '*.spec.ts\n');
      await writeFile(
        path.join(home, '.gitconfig'),
        `[core]\n  excludesFile = ${home}/ignore\n[commit]\n  gpgsign = true\n`
      );
      const environment = cleanEnvironment('/repo', copy, { PATH: process.env.PATH, HOME: home });
      const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: environment }).trim();

      createRepository(repository, environment);
      await writeFile(path.join(repository, '.gitignore'), '.env*\n');
      await writeFile(path.join(repository, 'a.spec.ts'), '');
      await writeFile(path.join(repository, '.env.local'), '');
      commitAll(repository, environment, '导入');
      assert.equal(git(repository, 'rev-parse', '--show-toplevel'), repository);
      assert.equal(git(repository, 'ls-files'), '.gitignore\na.spec.ts', '只有仓库自己的忽略规则算数');

      cloneRepository(repository, copy, environment);
      assert.equal(git(copy, 'rev-parse', '--show-toplevel'), copy);
      await writeFile(path.join(copy, 'b.spec.ts'), '');
      commitAll(copy, environment, '跳过用例');
      assert.equal(git(copy, 'log', '--format=%s'), '跳过用例\n导入');
      assert.equal(git(copy, 'status', '--porcelain'), '');
    }));

  it('本人的身份照这台机器上的 git 设置，没有设置就停下，说明缺哪一项', () =>
    temporary(async home => {
      const environment = cleanEnvironment('/repo', home, { PATH: process.env.PATH, HOME: home });
      const identity = async settings => {
        await writeFile(path.join(home, '.gitconfig'), `[user]\n${settings}`);
        return ownIdentity(home, environment);
      };
      await assert.rejects(identity(''), /user\.name/);
      await assert.rejects(identity('name = 本人\n'), /user\.email/);
      assert.deepEqual(await identity('name = 本人\nemail = me@example.com\n'), {
        GIT_AUTHOR_NAME: '本人',
        GIT_AUTHOR_EMAIL: 'me@example.com',
        GIT_COMMITTER_NAME: '本人',
        GIT_COMMITTER_EMAIL: 'me@example.com'
      });
    }));

  it('命令失败时返回 false，不中断后面的检查', () => {
    const options = { cwd: os.tmpdir(), env: process.env };
    assert.equal(run(process.execPath, ['-e', ''], options), true);
    assert.equal(run(process.execPath, ['-e', 'process.exit(3)'], options), false);
  });
});
