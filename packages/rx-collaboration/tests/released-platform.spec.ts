import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { changedPlatform, unreleasedUses } from '../scripts/released-platform.mjs';

let workspace = '';
const write = (files: Record<string, string>) => {
  for (const [file, text] of Object.entries(files)) {
    const target = path.join(workspace, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
};
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', ...args], {
    cwd: workspace,
    stdio: 'pipe'
  });
const manifest = (name: string, version = '1.0.0', extra = {}) =>
  JSON.stringify({ name, version, type: 'module', exports: { '.': { '@aiao/source': './src/index.ts' } }, ...extra });
const tsconfig = (packages: string[]) =>
  JSON.stringify({
    compilerOptions: {
      strict: true,
      target: 'es2022',
      lib: ['es2022'],
      types: [],
      module: 'nodenext',
      moduleResolution: 'nodenext',
      skipLibCheck: true,
      customConditions: ['@aiao/source'],
      paths: Object.fromEntries(packages.map(name => [`@aiao/${name}`, [`./packages/${name}/src/index.ts`]]))
    }
  });
const core = `export class UniqueError extends Error { code = 'unique'; }
export const load = (id: string): string => id;
`;
const sql = `export interface InviteOptions { schema: string }
export const inviteSql = (options: InviteOptions): string => options.schema;
`;
/** 协作包的源码：默认只用 1.0.0 已有的东西。 */
const uses = (text: string) => write({ 'packages/collab/src/index.ts': text });
const check = (version = '1.0.0', dependencies = ['@aiao/core', '@aiao/sql'], sql: string[] = []) =>
  unreleasedUses({ workspace, project: path.join(workspace, 'packages/collab'), version, dependencies, sql });
const named = (version?: string, dependencies?: string[]) =>
  check(version, dependencies).map(({ entry, name }) => `${entry} ${name}`);

beforeEach(() => {
  workspace = realpathSync(mkdtempSync(path.join(tmpdir(), 'released-platform-')));
  write({
    'tsconfig.base.json': tsconfig(['core', 'sql']),
    'packages/core/package.json': manifest('@aiao/core'),
    'packages/core/src/index.ts': core,
    'packages/sql/package.json': manifest('@aiao/sql'),
    'packages/sql/src/index.ts': sql,
    'docker/sql/01-tables.sql': 'CREATE TABLE a ();\n',
    'docker/sql/02-functions.sql': 'SELECT 1;\n',
    'packages/collab/package.json': manifest('@aiao/collab', '0.0.1', { private: true }),
    'packages/collab/tsconfig.package.json': JSON.stringify({
      extends: '../../tsconfig.base.json',
      compilerOptions: { rootDir: 'src', outDir: 'dist', paths: {}, customConditions: [] },
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.spec.ts']
    })
  });
  uses(`import { load } from '@aiao/core';\nexport const first = load('a');\n`);
  git('init', '--quiet');
  git('add', '-A');
  git('commit', '--quiet', '-m', 'release');
  git('tag', 'v1.0.0');
});
afterEach(() => rmSync(workspace, { recursive: true, force: true }));

describe('打包前核对：用到的平台能力在声明的版本里都有', () => {
  it('平台与发布时相同：没有问题', () => {
    expect(check()).toEqual([]);
  });

  it('平台改过、协作包没用到改动：没有问题', () => {
    write({ 'packages/core/src/index.ts': `${core}export const later = 1;\n` });
    expect(check()).toEqual([]);
  });

  it('用了发布之后才有的导出：报出包、导出与位置，连带的隐式 any 不另列', () => {
    write({ 'packages/core/src/index.ts': `${core}export const constraintsOf = (): { kind: string }[] => [];\n` });
    uses(
      `import { constraintsOf } from '@aiao/core';\nexport const kinds = constraintsOf().map(({ kind }) => kind);\n`
    );
    expect(check()).toEqual([
      {
        entry: '@aiao/core',
        name: 'constraintsOf',
        reason: expect.stringContaining("no exported member 'constraintsOf'"),
        at: ['packages/collab/src/index.ts:1']
      }
    ]);
  });

  it('导出还在、参数多了一项：只比导出名认不出，这里要报出', () => {
    write({ 'packages/sql/src/index.ts': sql.replace('schema: string', 'schema: string; previewGate?: string') });
    uses(`import { inviteSql } from '@aiao/sql';\nexport const text = inviteSql({ schema: 'a', previewGate: 'b' });\n`);
    expect(check()).toEqual([
      expect.objectContaining({
        entry: '@aiao/sql',
        name: 'InviteOptions',
        reason: expect.stringContaining("'previewGate' does not exist")
      })
    ]);
  });

  it('函数多收一个参数、类多一个字段：报出函数与「类.字段」，同一处差异的多个位置合成一条', () => {
    write({
      'packages/core/src/index.ts': core
        .replace("code = 'unique';", "code = 'unique'; fields: string[] = [];")
        .replace('(id: string)', '(id: string, deep?: boolean)')
    });
    uses(`import { load, UniqueError } from '@aiao/core';
export const a = load('a', true);
export const b = (error: UniqueError) => error.fields;
export const c = ({ fields }: UniqueError) => fields.length;
`);
    const found = check();
    expect(found.map(({ entry, name }) => `${entry} ${name}`)).toEqual([
      '@aiao/core load',
      '@aiao/core UniqueError.fields'
    ]);
    expect(found[1].at).toEqual(['packages/collab/src/index.ts:3', 'packages/collab/src/index.ts:4']);
  });

  it('经命名空间与动态导入用到的新导出也报出', () => {
    write({ 'packages/core/src/index.ts': `${core}export const later = 1;\n` });
    uses(`import * as core from '@aiao/core';
export const a = core.later;
export const b = async () => (await import('@aiao/core')).later;
`);
    expect(named()).toEqual(['@aiao/core later']);
  });

  it('新的子路径与新的包：发布里没有就报出，不去读工作区里现成的那一份', () => {
    write({
      'packages/core/package.json': manifest('@aiao/core', '1.0.0', {
        exports: { '.': { '@aiao/source': './src/index.ts' }, './extra': { '@aiao/source': './src/extra.ts' } }
      }),
      'packages/core/src/extra.ts': 'export const extra = 1;\n',
      'node_modules/@aiao/fresh/package.json': manifest('@aiao/fresh', '1.0.0', { exports: './index.js' }),
      'node_modules/@aiao/fresh/index.js': 'export const fresh = 1;\n',
      'node_modules/@aiao/fresh/index.d.ts': 'export declare const fresh: number;\n'
    });
    uses(
      `import { extra } from '@aiao/core/extra';\nimport { fresh } from '@aiao/fresh';\nexport const all = [extra, fresh];\n`
    );
    expect(check('1.0.0', ['@aiao/core', '@aiao/fresh']).map(({ entry }) => entry)).toEqual([
      '@aiao/fresh',
      '@aiao/core/extra',
      '@aiao/fresh'
    ]);
  });

  it('依赖在发布里是私有包、或版本不是声明的那个：报出，使用方装不到', () => {
    write({
      'packages/core/package.json': manifest('@aiao/core', '0.9.0'),
      'packages/sql/package.json': manifest('@aiao/sql', '1.0.0', { private: true })
    });
    git('add', '-A');
    git('commit', '--quiet', '-m', 'next');
    git('tag', 'v1.1.0');
    expect(check('1.1.0')).toEqual([
      expect.objectContaining({ entry: '@aiao/core', reason: expect.stringContaining('0.9.0') }),
      expect.objectContaining({ entry: '@aiao/sql', reason: expect.stringContaining('not published') })
    ]);
  });

  it('不随包交付的用例文件不算', () => {
    write({
      'packages/core/src/index.ts': `${core}export const later = 1;\n`,
      'packages/collab/src/index.spec.ts': `import { later } from '@aiao/core';\nexport const a = later;\n`
    });
    expect(check()).toEqual([]);
  });

  it('没有这个版本的标签：不当作通过，写明要先取标签', () => {
    expect(check('2.0.0')).toEqual([
      { entry: '@aiao/*', name: '2.0.0', reason: expect.stringContaining('git fetch --tags'), at: [] }
    ]);
  });

  it('发布里的源码缺第三方依赖、类型会退化成 any：不当作通过', () => {
    write({ 'packages/core/src/index.ts': `import type { Gone } from 'gone';\n${core}export type Kept = Gone;\n` });
    git('add', '-A');
    git('commit', '--quiet', '-m', 'next');
    git('tag', '--force', 'v1.0.0');
    expect(check()).toEqual([
      expect.objectContaining({ entry: '@aiao/core', name: 'gone', at: ['v1.0.0:packages/core/src/index.ts:1'] })
    ]);
  });

  describe('安装数据库用的 SQL：类型检查管不到，逐份与标签里的比内容', () => {
    const shipped = ['docker/sql/01-tables.sql', 'docker/sql/02-functions.sql'];
    const checkSql = (version?: string, sql = shipped) => check(version, undefined, sql);

    it('与发布时相同：没有问题', () => {
      expect(checkSql()).toEqual([]);
    });

    it('发布之后改过的报出，没改的不列', () => {
      write({ 'docker/sql/02-functions.sql': 'SELECT 2;\n' });
      expect(checkSql()).toEqual([
        { entry: 'docker/sql/02-functions.sql', name: '', reason: 'differs from the one in v1.0.0', at: [] }
      ]);
    });

    it('改动已经提交、只是还没打新标签，同样报出', () => {
      write({ 'docker/sql/01-tables.sql': 'CREATE TABLE b ();\n' });
      git('add', '-A');
      git('commit', '--quiet', '-m', 'next');
      expect(checkSql().map(({ entry }) => entry)).toEqual(['docker/sql/01-tables.sql']);
    });

    it('发布之后才有的文件报出，写明标签里没有', () => {
      write({ 'docker/sql/03-rebuild.sql': 'SELECT 3;\n' });
      expect(checkSql('1.0.0', [...shipped, 'docker/sql/03-rebuild.sql'])).toEqual([
        { entry: 'docker/sql/03-rebuild.sql', name: '', reason: 'v1.0.0 does not have it', at: [] }
      ]);
    });

    it('没给到的 SQL 改了不算', () => {
      write({ 'docker/sql/02-functions.sql': 'SELECT 2;\n' });
      expect(checkSql('1.0.0', ['docker/sql/01-tables.sql'])).toEqual([]);
    });

    it('没有这个版本的标签：只报缺标签，不逐份重复', () => {
      expect(checkSql('2.0.0')).toEqual([expect.objectContaining({ entry: '@aiao/*', name: '2.0.0' })]);
    });
  });
});

describe('打进协作函数的平台代码：类型检查认不出实现的改动，列出发布之后改过的平台包', () => {
  const modules = ['packages/core/dist/index.js', 'packages/collab/src/index.ts', 'node_modules/pg/lib/index.js'];
  const changed = (files = modules) =>
    changedPlatform({ workspace, version: '1.0.0', modules: files.map(file => path.join(workspace, file)) });

  it('打进去的包改了实现、没改类型：列出；没打进去的包与协作包自己改了不算', () => {
    write({
      'packages/core/src/index.ts': core.replace('=> id', '=> id.trim()'),
      'packages/sql/src/index.ts': `${sql}// changed\n`
    });
    uses('export const own = 1;\n');
    expect(check()).toEqual([]);
    expect(changed()).toEqual(['@aiao/core']);
  });

  it('只改了用例、测试助手与说明文档的不算', () => {
    write({
      'packages/core/README.md': 'changed',
      'packages/core/src/a.spec.ts': 'export {};',
      'packages/core/src/a.testing.ts': 'export {};'
    });
    git('add', '-A');
    expect(changed()).toEqual([]);
  });

  it('一个平台包都没打进去：为空', () => {
    write({ 'packages/core/src/index.ts': `${core}// changed\n` });
    expect(changed(modules.slice(1))).toEqual([]);
  });
});
