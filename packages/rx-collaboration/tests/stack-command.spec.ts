import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { cp, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { packedScripts, packedStackFiles } from '../scripts/package-manifest.mjs';

/** 起栈命令 `rx-admin-collaboration-e2e` 与它要的 compose 文件、脚本。不起容器：起栈的整套由全栈用例跑。 */
const root = fileURLToPath(new URL('../', import.meta.url));
const docker = fileURLToPath(new URL('../../../docker/', import.meta.url));
const text = (file: string) => readFileSync(path.join(docker, file), 'utf8');
const created: string[] = [];
afterEach(async () => {
  await Promise.all(created.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

/** 不带任何协作配置地起一次命令，返回它的输出。 */
function start(command: string, args: string[], env: Record<string, string> = {}): string {
  const clean = Object.entries(process.env).filter(
    ([name]) => !/^(ADMIN|SUPABASE)_|^(FORCE_COLOR|NODE_OPTIONS)$/.test(name)
  );
  const { stdout, stderr } = spawnSync(process.execPath, [command, ...args], {
    env: { ...Object.fromEntries(clean), ...env },
    encoding: 'utf8',
    timeout: 30_000
  });
  return `${stdout}${stderr}`;
}

describe('随包的栈文件', () => {
  it('compose 挂载的每个文件、脚本引用的每个文件都在清单里，清单里的也都存在', () => {
    for (const file of packedStackFiles) expect(statSync(path.join(docker, file)).isFile(), file).toBe(true);
    const mounted = [...text('docker-compose.ci.yml').matchAll(/^\s*- \.\/([^:\s]+):/gm)].map(([, file]) => file);
    expect(mounted.length).toBeGreaterThan(0);
    // init-db.sh 装平台的参考 SQL 与演示数据，只在 SUPABASE_CI_INIT=full 时用；这个命令总是 none
    const used = packedStackFiles
      .filter(file => file.endsWith('.sh'))
      .flatMap(file => [...text(file).matchAll(/(?:\$DOCKER_DIR|\s\.)\/([\w.-]+\.(?:sh|yml))|-f ([\w.-]+\.yml)/g)])
      .map(([, beside, compose]) => beside ?? compose)
      .filter(file => file !== 'init-db.sh');
    expect(used).toEqual(expect.arrayContaining(['supabase-ci-identity.sh', 'docker-compose.ci.yml']));
    expect([...mounted, ...used].filter(file => !packedStackFiles.includes(file))).toEqual([]);
  });
});

describe('命令 rx-admin-collaboration-e2e', () => {
  const command = path.join(root, 'scripts/e2e.mjs');

  it.each([[[]], [['start']], [['toString']]])('没写做哪一件事或写错（%j）：报配置错误，列出能用的', args => {
    const output = start(command, args);
    expect(output).toContain('run, serve, fixtures, verify-install');
    expect(output).toContain("code: 'configuration'");
  });

  /** 每个子命令没有配置时各自停在哪里：能走到这里，说明它引用的模块都载入了。 */
  const stops: [string, string][] = [
    ['run', 'ADMIN_E2E_APP is not set'],
    ['serve', 'supabase-ci-url.sh'],
    ['fixtures', 'Missing ADMIN_E2E_SUPABASE_URL'],
    ['verify-install', 'SUPABASE_CI_ID is required']
  ];

  // Windows 上跳过：栈脚本由 bash 执行，状态目录只认以 / 开头的绝对路径
  const installs = it.skipIf(process.platform === 'win32');
  installs(
    '装成包之后用包自带的栈文件，不用宿主仓库里同名的 docker 目录；每个子命令都载入得了',
    async () => {
      const host = await realpath(await mkdtemp(path.join(tmpdir(), 'collaboration-stack-')));
      created.push(host);
      const installed = path.join(host, 'node_modules/@aiao/rx-collaboration');
      await mkdir(path.join(host, 'docker'), { recursive: true });
      await writeFile(path.join(host, 'docker/supabase-ci-url.sh'), 'echo host-file; exit 1\n');
      await mkdir(installed, { recursive: true });
      await writeFile(path.join(host, 'package.json'), JSON.stringify({ name: 'host' }));
      // dist 里还放着打包的暂存目录与打好的包，同时有人打包时它们会变，不复制
      const packing = ['package', 'tarball'].map(name => path.join(root, 'dist', name));
      for (const file of ['package.json', 'dist', ...packedScripts])
        await cp(path.join(root, file), path.join(installed, file), {
          recursive: true,
          filter: source => !packing.includes(source)
        });
      for (const file of ['sql/01-rx-system-tables.sql', ...packedStackFiles])
        await cp(path.join(docker, file), path.join(installed, 'docker', file));
      await symlink(path.join(root, 'node_modules'), path.join(installed, 'node_modules'));
      // 指向一个没有起过的栈：状态文件不存在，取地址那一步停下，报错里带着它找的位置
      const state = path.join(host, 'state');
      await mkdir(state);
      for (const [name, reason] of stops) {
        const output = start(path.join(installed, 'scripts/e2e.mjs'), [name], { SUPABASE_CI_STATE_DIR: state });
        expect(output, name).toContain(reason);
        expect(output, name).not.toContain('ERR_MODULE_NOT_FOUND');
        if (name === 'serve') {
          expect(output).toContain(path.join(installed, 'docker/supabase-ci-url.sh'));
          expect(output).toContain(`${state}/.supabase-ci-state.`);
          expect(output).not.toContain('host-file');
        }
      }
    },
    60_000
  );
});
