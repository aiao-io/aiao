import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { assertStandalone, cleanEnvironment, commitAll, createRepository, run } from './sandbox.mjs';

const temporary = async use => {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'standalone-sandbox-')));
  try {
    await use(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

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

  it('副本是自己的 git 仓库，忽略规则盖住的入库文件也提交进去', () =>
    temporary(async directory => {
      const copy = path.join(directory, 'copy');
      await mkdir(copy);
      await writeFile(path.join(copy, '.gitignore'), '.env*\n');
      await writeFile(path.join(copy, '.env.example'), '');
      const environment = cleanEnvironment('/repo', copy, process.env);
      createRepository(copy, environment);
      const git = (...args) => execFileSync('git', args, { cwd: copy, encoding: 'utf8', env: environment }).trim();
      assert.equal(git('rev-parse', '--show-toplevel'), copy);
      assert.equal(git('ls-files'), '.env.example\n.gitignore');
      assert.equal(git('status', '--porcelain'), '');

      await writeFile(path.join(copy, '.env.local'), '');
      await writeFile(path.join(copy, 'a.spec.ts'), '');
      await rm(path.join(copy, '.env.example'));
      commitAll(copy, environment, '跳过用例');
      assert.equal(git('ls-files'), '.gitignore\na.spec.ts', '后面装出来的、忽略规则盖住的文件不提交');
    }));

  it('命令失败时返回 false，不中断后面的检查', () => {
    const options = { cwd: os.tmpdir(), env: process.env };
    assert.equal(run(process.execPath, ['-e', ''], options), true);
    assert.equal(run(process.execPath, ['-e', 'process.exit(3)'], options), false);
  });
});
