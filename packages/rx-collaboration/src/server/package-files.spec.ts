import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { installBaselineFile } from './install-check.js';
import { platformSqlDirectory } from './install.js';
import { migrationsDirectory } from './migrate.js';
import { deploymentFiles, packageFiles } from './package-files.js';
import { edgeFunctionName } from './runtime.js';

const created: string[] = [];
/** 临时目录，用例结束后删除。 */
async function scratch(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'collaboration-package-'));
  created.push(directory);
  return directory;
}
const packageName = '@aiao/rx-collaboration';
/** 建一个带 `package.json` 的包目录。 */
async function pack(directory: string, name: string): Promise<void> {
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'package.json'), JSON.stringify({ name }));
}
/** 在目录下放一份平台 SQL、迁移与基线。 */
async function sql(root: string): Promise<void> {
  await mkdir(path.join(root, 'supabase', 'migrations'), { recursive: true });
  await mkdir(path.join(root, 'docker', 'sql'), { recursive: true });
  await writeFile(path.join(root, 'supabase', 'install-baseline.json'), '{}');
  await writeFile(path.join(root, 'docker', 'sql', '01-rx-system-tables.sql'), 'SELECT 1;');
}
afterEach(async () => {
  await Promise.all(created.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

describe('协作包自带的安装文件', () => {
  it('装成 npm 包时只用包里自带的一份，不用宿主仓库里同名的 docker/sql 与 supabase', async () => {
    const host = await scratch();
    await sql(host);
    const root = path.join(host, 'node_modules', '@aiao', 'rx-collaboration');
    await pack(root, packageName);
    await sql(root);
    const from = path.join(root, 'dist', 'server');
    await mkdir(from, { recursive: true });
    expect(await migrationsDirectory(from)).toBe(path.join(root, 'supabase', 'migrations'));
    expect(await platformSqlDirectory(from)).toBe(path.join(root, 'docker', 'sql'));
    expect(await installBaselineFile(from)).toBe(path.join(root, 'supabase', 'install-baseline.json'));
  });

  it('打成单文件放进宿主仓库时不向上借用宿主的 SQL：报错并说明要由调用方传目录', async () => {
    const host = await scratch();
    await pack(host, 'some-host');
    await sql(host);
    const from = path.join(host, 'dist', 'workbench');
    await mkdir(from, { recursive: true });
    for (const find of [migrationsDirectory, platformSqlDirectory, installBaselineFile])
      await expect(find(from)).rejects.toThrow(/pass the directories explicitly/);
  });

  it('在本仓库里运行源码与编译产物时，迁移与基线用包里的，平台 SQL 用仓库根的 docker/sql', async () => {
    const root = path.normalize(fileURLToPath(new URL('../../', import.meta.url)));
    const expected = {
      supabase: path.join(root, 'supabase'),
      platform: path.join(root, '..', '..', 'docker', 'sql')
    };
    expect(await packageFiles()).toEqual(expected);
    expect(await packageFiles(fileURLToPath(new URL('../../dist/server', import.meta.url)))).toEqual(expected);
  });
});

describe('部署用的文件', () => {
  it('装成 npm 包时都在包里：函数目录、本机主服务与回滚说明', async () => {
    const root = path.join(await scratch(), 'node_modules', '@aiao', 'rx-collaboration');
    await pack(root, packageName);
    expect(await deploymentFiles(path.join(root, 'dist', 'server'))).toEqual({
      edgeFunction: path.join(root, 'supabase', 'functions', edgeFunctionName),
      edgeMainService: path.join(root, 'scripts', 'edge-runtime', 'main'),
      migrationNotes: path.join(root, 'supabase', 'migrations.json')
    });
  });

  it('打成单文件之后找不到包：报错，不去用宿主仓库里同名的目录', async () => {
    const host = await scratch();
    await pack(host, 'some-host');
    await sql(host);
    await expect(deploymentFiles(host)).rejects.toThrow(/Cannot find the @aiao\/rx-collaboration package/);
  });

  it('在本仓库里指向源码，三处都在', async () => {
    const { edgeFunction, edgeMainService, migrationNotes } = await deploymentFiles();
    expect(await readFile(path.join(edgeFunction, 'index.ts'), 'utf8')).toContain('./dist/collaboration.js');
    expect(await readFile(path.join(edgeMainService, 'index.ts'), 'utf8')).toContain('Deno.serve');
    expect(JSON.parse(await readFile(migrationNotes, 'utf8'))).toHaveProperty('migrations');
  });
});
