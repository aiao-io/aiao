import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { packages } from './fixture.testing.mjs';
import { product } from './hoist.mjs';
import { prepareCopy, writeRepository } from './prepare.mjs';
import { cleanEnvironment, commitAll, createRepository } from './sandbox.mjs';
import { readDirectory, writeTree } from './tree.mjs';

const inProduct = files => new Map([...files].map(([file, content]) => [`${product}/${file}`, content]));
const original = new Map([
  ['.gitignore', '.env*\n!.env.example\n'],
  ['apps/a.mjs', 'export const a = 1;\n'],
  ['logo.bin', Buffer.from([0, 13, 10, 255])]
]);
const steps = [
  { message: `导入\n\n来源：某次提交`, files: inProduct(original).set('.gitignore', 'node_modules\n') },
  { message: '提升', files: new Map(original).set('pnpm-lock.yaml', '没有裁过\n') }
];

/** 一个来源仓库、一个空的工作目录，与在里面跑 git 的函数。 */
async function temporary(use) {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'standalone-prepare-')));
  const env = cleanEnvironment('/repo', path.join(directory, 'work/copy'), process.env);
  const git = (cwd, ...args) =>
    execFileSync('git', args, { cwd: path.join(directory, cwd), encoding: 'utf8', env }).trim();
  try {
    await mkdir(path.join(directory, 'source'));
    await mkdir(path.join(directory, 'work'));
    createRepository(path.join(directory, 'source'), env);
    await writeTree(path.join(directory, 'source'), inProduct(original));
    commitAll(path.join(directory, 'source'), env, '来源');
    await use({
      directory,
      work: path.join(directory, 'work'),
      env,
      git,
      tree: git('source', 'rev-parse', `HEAD:${product}`)
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe('把改写的每一步写成一个提交', () => {
  it('提交与步骤一一对应；第一个提交里产品目录的树与来源提交的相同；重跑一遍，每一步的树都相同', () =>
    temporary(async ({ directory, work, env, git, tree }) => {
      assert.deepEqual(readDirectory(path.join(directory, 'source'), 'HEAD', product), original);
      const trees = [];
      for (const name of ['a', 'b']) {
        await mkdir(path.join(work, name));
        await writeRepository(path.join(work, name), { steps, tree, env });
        trees.push(git(`work/${name}`, 'log', '--reverse', '--format=%T %s'));
      }
      assert.deepEqual(
        trees[0].split('\n').map(line => line.split(' ')[1]),
        ['导入', '提升']
      );
      assert.equal(trees[0], trees[1]);
      assert.match(git('work/a', 'log', '--format=%b'), /来源：某次提交/);
      assert.equal(git('work/a', 'rev-parse', `HEAD~1:${product}`), tree);
      assert.equal(git('work/a', 'ls-files'), ['.gitignore', 'apps/a.mjs', 'logo.bin', 'pnpm-lock.yaml'].join('\n'));
      assert.equal(existsSync(path.join(work, 'a', product)), false, '提升之后不留空目录');
    }));

  it('导入的和来源提交不是逐字相同时停下', () =>
    temporary(async ({ work, env, tree }) => {
      const [imported, ...rest] = steps;
      const edited = new Map(imported.files).set(`${product}/apps/a.mjs`, 'export const a = 2;\n');
      const changed = [{ ...imported, files: edited }, ...rest];
      await assert.rejects(writeRepository(work, { steps: changed, tree, env }), /rx-admin-template.*来源提交/);
    }));

  it('忽略规则盖住了要带走的文件时停下，逐个列出：强行加进去的话，别人克隆之后再加同类文件就会漏', () =>
    temporary(async ({ work, env, tree }) => {
      const hidden = [steps[0], { ...steps[1], files: new Map(steps[1].files).set('deploy/.env.local', '') }];
      await assert.rejects(writeRepository(work, { steps: hidden, tree, env }), /deploy\/\.env\.local/);
    }));
});

describe('写出仓库、裁锁文件、克隆、在克隆里装', () => {
  const locked = `packages:\n\n  '@aiao/rx@${packages.get('@aiao/rx').spec}':\n    resolution: {}\n\nsnapshots: {}\n`;
  /**
   * 用假的 pnpm 走一遍：裁锁文件就是写一份新的，安装就是建出存放目录，再做 `onInstall` 要做的。
   *
   * @returns 查出的问题，与依次在哪个目录跑了什么
   */
  async function prepare({ work, env, tree }, { failing, onInstall } = {}) {
    const calls = [];
    const run = (command, args, { cwd }) => {
      calls.push([path.basename(cwd), command, ...args].join(' '));
      if (args.includes(failing)) return false;
      if (args.includes('--lockfile-only')) writeFileSync(path.join(cwd, 'pnpm-lock.yaml'), locked);
      else {
        mkdirSync(path.join(cwd, 'node_modules/.pnpm'), { recursive: true });
        onInstall?.(cwd);
      }
      return true;
    };
    return { problems: await prepareCopy(work, { steps, tree, env, packages, rootLock: locked, run }), calls };
  }

  it('先在写出的仓库里裁锁文件、单独提交，再克隆到旁边，在克隆里按锁文件原样安装', () =>
    temporary(async context => {
      const { git, work } = context;
      assert.deepEqual(await prepare(context), {
        problems: [],
        calls: ['repository pnpm install --lockfile-only --no-frozen-lockfile', 'copy pnpm install --frozen-lockfile']
      });
      assert.equal(git('work/copy', 'log', '--format=%s').split('\n').length, steps.length + 1);
      assert.equal(git('work/copy', 'diff', '--name-only', 'HEAD~1', 'HEAD'), 'pnpm-lock.yaml');
      assert.equal(readFileSync(path.join(work, 'copy/pnpm-lock.yaml'), 'utf8'), locked);
    }));

  it('锁文件没有裁出来就不克隆，安装失败就不核对装了什么', () =>
    temporary(async context => {
      const { problems } = await prepare(context, { failing: '--lockfile-only' });
      assert.deepEqual(problems, ['锁文件没有裁出来']);
      assert.equal(existsSync(path.join(context.work, 'copy')), false);
      await rm(path.join(context.work, 'repository'), { recursive: true });
      assert.deepEqual((await prepare(context, { failing: '--frozen-lockfile' })).problems, ['安装失败']);
    }));

  it('安装改动了入库的文件，报出来：别人克隆之后一装就是脏的', () =>
    temporary(async context => {
      const onInstall = copy => appendFileSync(path.join(copy, 'apps/a.mjs'), '// 改动\n');
      const { problems } = await prepare(context, { onInstall });
      assert.equal(problems.length, 1, problems.join('\n'));
      assert.match(problems[0], /安装改动了入库的文件[\s\S]*apps\/a\.mjs/);
    }));
});
