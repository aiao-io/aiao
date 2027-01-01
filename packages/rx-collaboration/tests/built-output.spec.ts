import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { clearBuild } from '../scripts/build.mjs';

/**
 * `build` 的产物（`dist/`）与用它的地方。布局与打出的 tgz 相同（`src/server/start.ts` → `dist/server/start.js`），另外多出脚本用的夹具：普通
 * Node 脚本与 Playwright 不认 `@aiao/source` 条件，拿到的就是这一份；Vite、Angular、vitest 与 tsc 仍用源码。
 */
const root = fileURLToPath(new URL('../', import.meta.url));
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
interface Target {
  readonly dependsOn?: readonly unknown[];
  readonly outputs?: readonly string[];
  readonly options?: { readonly command?: string };
}
const { targets } = JSON.parse(read('project.json')) as { targets: Record<string, Target> };
const { exports: entries } = JSON.parse(read('package.json')) as {
  exports: Record<string, string | Record<string, string>>;
};
const scripts = readdirSync(path.join(root, 'scripts')).filter(name => name.endsWith('.mjs'));

/** 脚本从 `dist/` 引入的文件，相对包根。 */
const builtImports = (script: string) =>
  [...read(`scripts/${script}`).matchAll(/from '\.\.\/(dist\/[^']+)'/g)].map(([, file]) => file);
/** 脚本自己或它（逐层）引入的脚本用不用 `dist/`。 */
function usesBuild(script: string, seen = new Set<string>()): boolean {
  if (seen.has(script)) return false;
  seen.add(script);
  if (builtImports(script).length) return true;
  const imported = [...read(`scripts/${script}`).matchAll(/from '\.\/([\w-]+\.mjs)'/g)];
  return imported.some(([, name]) => usesBuild(name, seen));
}

describe('用到 build 产物的地方', () => {
  it('脚本与目标用的每个 dist 文件都有对应的源码：布局变了而路径没跟上时，不等跑到那个脚本就报出', () => {
    const used = [
      ...scripts.flatMap(name => builtImports(name).map(file => [`scripts/${name}`, file])),
      ...Object.entries(targets).flatMap(([name, { options }]) =>
        [...(options?.command ?? '').matchAll(/\bdist\/\S+\.js/g)].map(([file]) => [`project.json ${name}`, file])
      )
    ];
    expect(used.length).toBeGreaterThan(50);
    const sourceOf = (file: string) => file.replace(/^dist\//, 'src/').replace(/\.js$/, '.ts');
    expect(used.filter(([, file]) => !existsSync(path.join(root, sourceOf(file))))).toEqual([]);
  });

  it('跑这些脚本或命令的目标都先 build；`test` 也先 build：下面的用例加载它的产物', () => {
    const needsBuild = Object.entries(targets).flatMap(([name, { options }]) => {
      const command = options?.command ?? '';
      const [, script] = /^node scripts\/([\w-]+\.mjs)/.exec(command) ?? [];
      return /^node dist\//.test(command) || (script && usesBuild(script)) ? [name] : [];
    });
    expect(needsBuild).toEqual(expect.arrayContaining(['serve-api', 'install', 'serve-edge', 'benchmark-growth']));
    for (const name of ['test', 'test-integration', ...needsBuild])
      expect(targets[name].dependsOn, name).toContain('build');
  });

  it('入口指向的每个 dist 文件 build 都写出来，也都在它的 outputs 里：干净的检出里只构建或只取缓存，入口都载入得了', () => {
    const files = Object.values(entries)
      .flatMap(target => (typeof target === 'string' ? [target] : Object.values(target)))
      .filter(file => file.startsWith('./dist/'));
    expect(files).toEqual(
      expect.arrayContaining(['./dist/index.js', './dist/index.d.ts', './dist/cases.testing.json'])
    );
    expect(files.filter(file => !existsSync(path.join(root, file)))).toEqual([]);
    const outputs = (targets['build'].outputs ?? []).map(output => output.replace('{projectRoot}/', './'));
    expect(files.filter(file => !outputs.some(output => path.matchesGlob(file, output)))).toEqual([]);
  });

  it('build 的产物不含打包的暂存目录与 tgz：取缓存时不会动以前打出的包', () => {
    expect(targets['build'].outputs).toEqual(
      expect.arrayContaining(['!{projectRoot}/dist/package', '!{projectRoot}/dist/tarball'])
    );
  });

  it('构建前清掉上次的产物，只留打包的两个目录：源码删掉或挪走的文件不会混进这次的产物', async () => {
    const dist = await mkdtemp(path.join(tmpdir(), 'collaboration-dist-'));
    try {
      const files = ['old.js', 'server/server/old.js', 'package/package.json', 'tarball/a.tgz'];
      for (const file of files) {
        await mkdir(path.dirname(path.join(dist, file)), { recursive: true });
        await writeFile(path.join(dist, file), '');
      }
      await clearBuild(dist);
      expect(readdirSync(dist).sort()).toEqual(['package', 'tarball']);
      expect(existsSync(path.join(dist, 'tarball/a.tgz'))).toBe(true);
    } finally {
      await rm(dist, { recursive: true, force: true });
    }
  });
});

/** 不含 `.` 与 `./testing`：它们引入表格库 VTable，它的 ESM 产物漏写扩展名，普通 Node 加载不了（打出的 tgz 也一样），只在浏览器与 vitest 里用。 */
describe('普通 Node 按包名加载脚本与 Playwright 用的入口', () => {
  const run = promisify(execFile);
  /** 从包目录里起一个不带任何加载条件的 Node 进程，按包名引入入口，返回它的导出名。`missing` 里的包当成没有装，引到就报错。 */
  async function exportsOf(entry: string, missing: readonly string[] = []): Promise<string[]> {
    const specifier = `@aiao/rx-collaboration${entry.slice(1)}`;
    const code = `
      import { registerHooks } from 'node:module';
      const missing = ${JSON.stringify(missing)};
      registerHooks({
        resolve(name, context, next) {
          const found = missing.find(one => name === one || name.startsWith(one + '/'));
          if (found) throw new Error('optional peer: ' + found);
          return next(name, context);
        }
      });
      console.log(JSON.stringify(Object.keys(await import(${JSON.stringify(specifier)}))));`;
    const { stdout } = await run(process.execPath, ['--input-type=module', '-e', code], {
      cwd: root,
      env: { ...process.env, NODE_OPTIONS: '', ADMIN_E2E_FIXTURES: 'http://127.0.0.1:1' }
    });
    return JSON.parse(stdout.trim().split('\n').at(-1)!) as string[];
  }

  it.each([
    ['./server', 'collaborationService'],
    ['./schema', 'channelManifest'],
    ['./messages', 'collaborationEnglish'],
    ['./testing/e2e', 'mainRecords'],
    ['./testing/server', 'startTestDatabase'],
    ['./testing/fixtures', 'fixtureService'],
    ['./testing/source', 'findBypasses']
  ])('%s', async (entry, name) => {
    expect(await exportsOf(entry)).toContain(name);
  });

  it('./server 带着部署与验收脚本要用的客户端函数和权限常量：`.` 在普通 Node 里加载不了，脚本只能从这里取', async () => {
    expect(await exportsOf('./server')).toEqual(
      expect.arrayContaining([
        ...['CollaborationReader', 'supabaseReadSource', 'diffRecords'],
        ...['adminReplyOf', 'entryReads', 'entryRequestOf'],
        ...['permissions', 'rolePresets']
      ])
    );
  });

  it('./server 带着安装清单的团队 SQL 与它的根目录：应用拿自己记进发布清单的那份与它比对，不按路径载入构建产物里的文件', async () => {
    expect(await exportsOf('./server')).toEqual(expect.arrayContaining(['teamScripts', 'teamSqlDirectory']));
  });

  it('./testing/server 带着应用给自己的迁移写安装、升级与命令用例要用的助手：应用只从这里取，不按路径引用', async () => {
    expect(await exportsOf('./testing/server')).toEqual(
      expect.arrayContaining([
        ...['installOn', 'rerunProductMigrationsOn', 'installWatchingOverrides', 'digestOf', 'contentChange', 'pull'],
        ...['asCaller', 'entryCommands', 'localCommands', 'taskCommit', 'TeamBench', 'RaceBench', 'withPause'],
        ...['productOverrides', 'mergeApplicationBaseline', 'platformScripts', 'InjectedInstallFailure']
      ])
    );
  });

  it.each(['./testing/server', './testing/fixtures'])(
    '%s 不用任何可选 peer：部署与演练的脚本在普通 Node 里载入它，应用没装 vitest 也起得来',
    async entry => {
      const optional = ['@aiao/rx-adapter-pglite', '@playwright/test', 'happy-dom', 'typescript', 'vitest'];
      expect(await exportsOf(entry, optional)).not.toEqual([]);
      await expect(exportsOf('./testing/source', optional)).rejects.toThrow('optional peer: typescript');
    }
  );
});
