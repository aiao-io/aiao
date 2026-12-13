import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { inspectEvidenceTarget, parseEvidenceArgs, planEvidenceOutput } from './lib/evidence-target.mjs';

/**
 * collect-evidence 的输出目录（ADMIN-US-217）：`--out` 缺值、指到别处的非空目录、同一天重跑，都不能静默删掉已有的东西。
 */
const evidenceRoot = '/repo/rxdb-admin-template/deploy/evidence';
const context = { evidenceRoot, date: '2026-12-10', cwd: '/repo/rxdb-admin-template' };
const state = kind => async () => kind;

describe('命令行参数', () => {
  it('没有参数、--out <目录>、--force 各种顺序都能解析', () => {
    assert.deepEqual(parseEvidenceArgs([]), { out: null, force: false });
    assert.deepEqual(parseEvidenceArgs(['--out', 'evidence-x']), { out: 'evidence-x', force: false });
    assert.deepEqual(parseEvidenceArgs(['--out', 'evidence-x', '--force']), { out: 'evidence-x', force: true });
    assert.deepEqual(parseEvidenceArgs(['--force', '--out', 'evidence-x']), { out: 'evidence-x', force: true });
    assert.deepEqual(parseEvidenceArgs(['--force']), { out: null, force: true });
  });
  it('--out 缺值（最后一个参数、后面紧跟另一个选项、空串）时报明确的参数错误，而不是 path.resolve 的 TypeError', () => {
    for (const argv of [['--out'], ['--out', '--force'], ['--out', ''], ['--force', '--out']])
      assert.throws(
        () => parseEvidenceArgs(argv),
        error => error.message.startsWith('--out 需要一个目录') && !(error instanceof TypeError)
      );
  });
  it('重复的 --out、未知参数与 --out=<目录> 写法都报错，不悄悄忽略（忽略就会落到默认目录）', () => {
    assert.throws(() => parseEvidenceArgs(['--out', 'a', '--out', 'b']), /--out 只能指定一次/);
    for (const argv of [['--ou', 'x'], ['x'], ['--out=evidence-x'], ['--force=1']])
      assert.throws(() => parseEvidenceArgs(argv), /未知参数.*用法：/);
  });
});

describe('决定输出目录与是否先清空', () => {
  it('没写 --out：默认 deploy/evidence/local-preview-<日期>，相对路径按当前目录解析，绝对路径原样使用', async () => {
    const plan = (out, inspect = state('missing')) => planEvidenceOutput({ out, force: false }, context, inspect);
    assert.deepEqual(await plan(null), { out: `${evidenceRoot}/local-preview-2026-12-10`, replace: false });
    assert.deepEqual(await plan('deploy/evidence/x'), { out: `${evidenceRoot}/x`, replace: false });
    assert.deepEqual(await plan('/var/tmp/evidence'), { out: '/var/tmp/evidence', replace: false });
  });
  it('目标不存在或是空目录：不管在哪里都直接写（CI 把证据写到 RUNNER_TEMP 下的新目录）', async () => {
    for (const kind of ['missing', 'empty'])
      for (const out of ['/runner/temp/admin-deploy-evidence', `${evidenceRoot}/local-preview-2026-12-11`])
        assert.deepEqual(await planEvidenceOutput({ out, force: false }, context, state(kind)), {
          out,
          replace: false
        });
  });
  it('默认目录同一天重跑：已有证据不静默抹掉，拒绝并说明用 --force 或换目录', async () => {
    await assert.rejects(
      planEvidenceOutput({ out: null, force: false }, context, state('populated')),
      error => /local-preview-2026-12-10/.test(error.message) && /--force/.test(error.message)
    );
  });
  it('显式 --force 才清空 deploy/evidence/ 之下的非空目录', async () => {
    const out = `${evidenceRoot}/local-preview-2026-12-10`;
    assert.deepEqual(await planEvidenceOutput({ out: null, force: true }, context, state('populated')), {
      out,
      replace: true
    });
    await assert.rejects(planEvidenceOutput({ out, force: false }, context, state('populated')), /--force/);
  });
  it('deploy/evidence/ 之外的非空目录一律拒绝，加 --force 也不行：拼错的 --out 删不到别的目录', async () => {
    for (const out of [
      '/Users/someone',
      '/repo/rxdb-admin-template/deploy',
      '/repo/rxdb-admin-template',
      evidenceRoot,
      `${evidenceRoot}/..`,
      `${evidenceRoot}-old/local-preview-2026-12-10`,
      '/'
    ])
      for (const force of [false, true])
        await assert.rejects(
          planEvidenceOutput({ out, force }, context, state('populated')),
          /非空且不在 deploy\/evidence\/ 之下/,
          `${out} force=${force}`
        );
    // 相对路径同样先解析再判断：.. 绕出 evidence 目录就是目录之外
    await assert.rejects(
      planEvidenceOutput({ out: 'deploy/evidence/../../..', force: true }, context, state('populated')),
      /非空且不在 deploy\/evidence\/ 之下/
    );
  });
  it('已存在但不是目录（文件、符号链接）：拒绝', async () => {
    await assert.rejects(
      planEvidenceOutput({ out: `${evidenceRoot}/x`, force: true }, context, state('not-directory')),
      /已存在且不是目录/
    );
  });
});

describe('目标目录现状', () => {
  const roots = [];
  after(async () => {
    await Promise.all(roots.map(root => rm(root, { recursive: true, force: true })));
  });
  async function sandbox() {
    const root = await mkdtemp(path.join(tmpdir(), 'admin-evidence-'));
    roots.push(root);
    return root;
  }

  it('不存在、空目录、有内容的目录、文件、指向目录的符号链接', async () => {
    const root = await sandbox();
    await mkdir(path.join(root, 'empty'));
    await mkdir(path.join(root, 'filled'));
    await writeFile(path.join(root, 'filled', 'ac1.json'), '{}');
    await writeFile(path.join(root, 'file.json'), '{}');
    await symlink(path.join(root, 'filled'), path.join(root, 'link'));
    assert.equal(await inspectEvidenceTarget(path.join(root, 'missing')), 'missing');
    assert.equal(await inspectEvidenceTarget(path.join(root, 'empty')), 'empty');
    assert.equal(await inspectEvidenceTarget(path.join(root, 'filled')), 'populated');
    assert.equal(await inspectEvidenceTarget(path.join(root, 'file.json')), 'not-directory');
    // 符号链接不跟随：当作不是目录拒绝，不会经它清空别处
    assert.equal(await inspectEvidenceTarget(path.join(root, 'link')), 'not-directory');
  });
  it('拒绝时什么都没动：非空的目标目录里的文件原样还在', async () => {
    const root = await sandbox();
    const target = path.join(root, 'documents');
    await mkdir(target);
    await writeFile(path.join(target, 'precious.txt'), 'keep');
    await assert.rejects(
      planEvidenceOutput({ out: target, force: true }, { ...context, evidenceRoot: path.join(root, 'evidence') }),
      /非空且不在 deploy\/evidence\/ 之下/
    );
    assert.deepEqual(await readdir(target), ['precious.txt']);
  });
});
