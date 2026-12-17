import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readlink, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { ensureEnvFile, formatEnv, generateSecrets, loadEnv, secretNames } from './lib/env.mjs';
import { runPipeline } from './lib/pipeline.mjs';
import {
  appendRecord,
  linkedRelease,
  onlineRestored,
  pointToRelease,
  previousRelease,
  pruneReleases,
  readRecords,
  releaseId,
  releasePattern,
  removeLink,
  switchCurrent,
  treeDigest
} from './lib/releases.mjs';

/** 发布目录、原子切换与发布记录（ADMIN-US-217 AC#2 / AC#8），以及 `.env.local` 的生成（AC#3）。 */
const roots = [];
async function sandbox() {
  const root = await mkdtemp(path.join(tmpdir(), 'admin-releases-'));
  roots.push(root);
  await mkdir(path.join(root, 'releases'), { recursive: true });
  return root;
}
after(async () => {
  await Promise.all(roots.map(root => rm(root, { recursive: true, force: true })));
});
const ids = ['r20261118-010000-aaaaaaa', 'r20261118-020000-bbbbbbb', 'r20261118-030000-ccccccc'];
async function release(root, id) {
  await mkdir(path.join(root, 'releases', id, 'web', 'react'), { recursive: true });
  await mkdir(path.join(root, 'releases', id, 'functions'), { recursive: true });
  await writeFile(path.join(root, 'releases', id, 'web', 'react', 'index.html'), `<html>${id}</html>`);
}

describe('发布 ID 与目录', () => {
  it('发布 ID 由 UTC 时刻与提交前 7 位组成，按字典序即按时间排序', () => {
    const first = releaseId(new Date('2026-11-18T01:02:03Z'), '76b5e2c9e00000');
    assert.equal(first, 'r20261118-010203-76b5e2c');
    assert.match(first, releasePattern);
    assert.ok(releaseId(new Date('2026-11-18T10:00:00Z'), 'aaaaaaa') > first);
  });
  it('原子切换：链接从旧发布直接换到新发布，读者看到的始终是完整的某一个版本；函数链接指向发布里的函数目录', async () => {
    const root = await sandbox();
    for (const id of ids) await release(root, id);
    assert.equal(await linkedRelease(root, 'current'), null);
    await pointToRelease(root, 'current', ids[0]);
    assert.equal(await readlink(path.join(root, 'current')), `releases/${ids[0]}`);
    assert.equal(
      await readFile(path.join(root, 'current', 'web', 'react', 'index.html'), 'utf8'),
      `<html>${ids[0]}</html>`
    );
    await pointToRelease(root, 'current', ids[1]);
    assert.equal(await linkedRelease(root, 'current'), ids[1]);
    assert.equal(
      await readFile(path.join(root, 'current', 'web', 'react', 'index.html'), 'utf8'),
      `<html>${ids[1]}</html>`
    );
    await pointToRelease(root, 'functions', ids[1]);
    assert.equal(await readlink(path.join(root, 'functions')), `releases/${ids[1]}/functions`);
    assert.equal(await linkedRelease(root, 'functions'), ids[1]);
    await assert.rejects(pointToRelease(root, 'current', '../etc'), /格式不对/);
    // 临时链接不留在目录里
    assert.deepEqual(
      (await import('node:fs/promises').then(fs => fs.readdir(root))).filter(name => name.startsWith('.')),
      []
    );
    await removeLink(root, 'staged');
    await pointToRelease(root, 'staged', ids[2]);
    await removeLink(root, 'staged');
    assert.equal(await linkedRelease(root, 'staged'), null);
    // 只删链接，不删它指向的发布
    assert.ok((await stat(path.join(root, 'releases', ids[2]))).isDirectory());
    await assert.rejects(removeLink(root, 'releases'), /不是符号链接/);
  });
  it('目录摘要覆盖相对路径与内容：内容或文件名一变摘要就变', async () => {
    const root = await sandbox();
    await release(root, ids[0]);
    const tree = path.join(root, 'releases', ids[0], 'web');
    const first = await treeDigest(tree);
    assert.equal(first.files, 1);
    await writeFile(path.join(tree, 'react', 'index.html'), '<html>changed</html>');
    assert.notEqual((await treeDigest(tree)).sha256, first.sha256);
  });
  it('清理旧发布：失败的发布全部删除，上线过的保留最近的若干个，受保护的无论多旧都保留', async () => {
    const root = await sandbox();
    const failed = 'r20261118-040000-ddddddd';
    for (const id of [...ids, failed]) await release(root, id);
    const removed = await pruneReleases(path.join(root, 'releases'), {
      keep: 1,
      released: ids,
      protect: [ids[0], null]
    });
    assert.deepEqual(removed, [ids[1], failed]);
    assert.ok((await stat(path.join(root, 'releases', ids[0]))).isDirectory());
    assert.ok((await stat(path.join(root, 'releases', ids[2]))).isDirectory());
  });
});

describe('切换 current（发布流水线第 8 步）', () => {
  const quiet = () => undefined;
  /** 旧发布 A 在线（`previous` 为 null 时还没有在线发布）、新发布 B 在 staged 预览的站点目录。 */
  async function site(previous = ids[0]) {
    const root = await sandbox();
    for (const id of ids.slice(0, 2)) await release(root, id);
    if (previous) await pointToRelease(root, 'current', previous);
    await pointToRelease(root, 'staged', ids[1]);
    return root;
  }
  /**
   * 把第 8 步放进流水线：前面的第 3 步登记「函数换回上一份产物」的补偿。`seen` 记下切换核对时与函数补偿执行时 current 指向谁。
   */
  async function deploy(
    root,
    { previous = ids[0], verify = async () => undefined, failStep = null, failPoint = null } = {}
  ) {
    const seen = {};
    const result = await runPipeline(
      [
        {
          n: 3,
          name: '函数',
          run: async context => {
            context.onRollback('函数换回上一份产物', async () => {
              seen.currentAtFunctionUndo = await linkedRelease(root, 'current');
            });
            await context.checkpoint();
          }
        },
        {
          n: 8,
          name: '原子切换 current',
          run: context =>
            switchCurrent(context, {
              site: root,
              id: ids[1],
              previous,
              verify: async () => {
                seen.currentDuringVerify = await linkedRelease(root, 'current');
                await verify();
              }
            })
        }
      ],
      { failStep, failPoint, log: quiet }
    );
    return { result, seen };
  }
  const timeout = async () => {
    throw new Error('等待react 当前版本送出新发布超时（条件未满足）');
  };

  it('切换并核对成功：current 指向新发布、staged 撤掉，没有补偿', async () => {
    const root = await site();
    const { result, seen } = await deploy(root);
    assert.equal(result.ok, true);
    assert.equal(seen.currentDuringVerify, ids[1]);
    assert.equal(await linkedRelease(root, 'current'), ids[1]);
    assert.equal(await linkedRelease(root, 'staged'), null);
    assert.deepEqual(result.compensations, []);
  });
  it('切换之后核对失败：补偿先把 current 换回切换前的发布，再轮到前面步骤的补偿，不留「新网页 + 旧函数」', async () => {
    const root = await site();
    const { result, seen } = await deploy(root, { verify: timeout });
    assert.equal(result.ok, false);
    assert.equal(result.failed.n, 8);
    assert.equal(result.failed.injected, false);
    // 失败发生时 current 确实已经指向新发布；补偿之后换回，且早于第 3 步的函数补偿
    assert.equal(seen.currentDuringVerify, ids[1]);
    assert.equal(await linkedRelease(root, 'current'), ids[0]);
    assert.equal(seen.currentAtFunctionUndo, ids[0]);
    assert.deepEqual(
      result.compensations.map(item => item.status),
      ['ok', 'ok']
    );
    assert.match(result.compensations[0].name, new RegExp(`current 换回切换前的发布（${ids[0]}）`));
  });
  it('切换前还没有在线发布：失败后撤掉刚建的 current 链接', async () => {
    const root = await site(null);
    const { result } = await deploy(root, { previous: null, verify: timeout });
    assert.equal(result.ok, false);
    await assert.rejects(readlink(path.join(root, 'current')), { code: 'ENOENT' });
    assert.match(result.compensations[0].name, /current 换回切换前的发布（无）/);
  });
  it('撤预览链接出错（staged 不是符号链接）同样换回 current', async () => {
    const root = await site();
    await removeLink(root, 'staged');
    await mkdir(path.join(root, 'staged'));
    const { result } = await deploy(root);
    assert.equal(result.ok, false);
    assert.match(result.failed.error, /不是符号链接/);
    assert.equal(await linkedRelease(root, 'current'), ids[0]);
  });
  it('rename 之后的注入失败（switched 注入点）：current 已指向新发布又被换回，走的是真实失败的补偿路径', async () => {
    const root = await site();
    const { result, seen } = await deploy(root, { failStep: 8, failPoint: 'switched' });
    assert.equal(result.failed.injected, true);
    assert.match(result.failed.error, /ADMIN_DEPLOY_FAIL_POINT=switched/);
    // 注入点在核对之前：核对没有执行；current 已被换回
    assert.equal(seen.currentDuringVerify, undefined);
    assert.equal(await linkedRelease(root, 'current'), ids[0]);
    assert.equal(seen.currentAtFunctionUndo, ids[0]);
    assert.deepEqual(
      result.compensations.map(item => item.status),
      ['ok', 'ok']
    );
  });
  it('补偿本身失败时如实记下：current 停在新发布，记录据此说线上没有回到发布前', async () => {
    const root = await site();
    // 换回的目标不是合法的发布 ID，补偿必然失败
    const { result } = await deploy(root, { previous: 'bad id', verify: timeout });
    assert.equal(result.compensations[0].status, 'failed');
    assert.match(result.compensations[0].error, /发布 ID 格式不对/);
    const current = await linkedRelease(root, 'current');
    assert.equal(current, ids[1]);
    assert.equal(onlineRestored({ current: ids[0], functions: ids[0] }, { current, functions: ids[0] }), false);
  });
  it('失败后线上是否回到发布前：current 与函数链接都一致才算', () => {
    const before = { current: ids[0], functions: ids[0] };
    assert.equal(onlineRestored(before, { ...before }), true);
    // 「新网页 + 旧函数」与「旧网页 + 新函数」都不算回到发布前
    assert.equal(onlineRestored(before, { current: ids[1], functions: ids[0] }), false);
    assert.equal(onlineRestored(before, { current: ids[0], functions: ids[1] }), false);
    // 第一次发布失败：发布前什么都没有，之后也该什么都没有
    const empty = { current: null, functions: null };
    assert.equal(onlineRestored(empty, { ...empty }), true);
    assert.equal(onlineRestored(empty, { current: ids[1], functions: null }), false);
  });
  it('rename 之前的注入失败：current 没动，第 8 步没有登记补偿', async () => {
    const root = await site();
    const { result, seen } = await deploy(root, { failStep: 8 });
    assert.equal(result.failed.injected, true);
    assert.equal(seen.currentDuringVerify, undefined);
    assert.equal(await linkedRelease(root, 'current'), ids[0]);
    assert.deepEqual(
      result.compensations.map(item => item.name),
      ['函数换回上一份产物']
    );
  });
});

describe('发布记录与回滚目标', () => {
  it('记录逐行追加；回滚目标是当前之前最近一次上线的发布，失败的发布不算', async () => {
    const root = await sandbox();
    const file = path.join(root, 'deployments.jsonl');
    assert.deepEqual(await readRecords(file), []);
    const records = [
      { release: ids[0], result: 'released' },
      { release: ids[1], result: 'failed', failedStep: 7 },
      { release: ids[2], result: 'released' }
    ];
    for (const record of records) await appendRecord(file, record);
    assert.deepEqual(await readRecords(file), records);
    assert.equal(previousRelease(records, ids[2]), ids[0]);
    assert.equal(previousRelease([...records, { result: 'rolled_back', from: ids[2], to: ids[0] }], ids[0]), ids[2]);
    assert.equal(previousRelease([{ release: ids[0], result: 'released' }], ids[0]), null);
  });
});

describe('部署环境的密钥（AC#3）', () => {
  it('生成的密钥齐全且各不相同；JSON 值写成单引号，读回来与原值一致', async () => {
    const root = await sandbox();
    const file = path.join(root, '.env.local');
    assert.equal(await ensureEnvFile(file), true);
    // 已存在时不覆盖
    const before = await readFile(file, 'utf8');
    assert.equal(await ensureEnvFile(file), false);
    assert.equal(await readFile(file, 'utf8'), before);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    const env = await loadEnv(file);
    for (const name of secretNames) assert.ok(env[name], name);
    assert.equal(new Set(secretNames.map(name => env[name])).size, secretNames.length);
    const jwks = JSON.parse(env.JWT_JWKS);
    assert.deepEqual(
      jwks.keys.map(key => [key.kty, key.alg]),
      [
        ['EC', 'ES256'],
        ['oct', 'HS256']
      ]
    );
    // 公开的 JWKS 里没有私钥分量；私钥只在 GoTrue 的 JWT_KEYS 里
    assert.equal(jwks.keys[0].d, undefined);
    assert.ok(JSON.parse(env.JWT_KEYS)[0].d);
    assert.equal(env.REALTIME_DB_ENC_KEY.length, 16);
    for (const name of ['POSTGRES_PASSWORD', 'ADMIN_SERVICE_PASSWORD']) assert.match(env[name], /^[0-9a-f]{48}$/);
    const roles = ['ANON_KEY', 'SERVICE_ROLE_KEY'].map(
      name => JSON.parse(Buffer.from(env[name].split('.')[1], 'base64url').toString()).role
    );
    assert.deepEqual(roles, ['anon', 'service_role']);
  });
  it('缺少任何一项时报出变量名（不报值）', async () => {
    const root = await sandbox();
    const file = path.join(root, '.env.local');
    const values = generateSecrets();
    delete values.ADMIN_SERVICE_PASSWORD;
    await writeFile(file, formatEnv(values));
    await assert.rejects(loadEnv(file), /缺少 ADMIN_SERVICE_PASSWORD/);
    await assert.rejects(loadEnv(path.join(root, 'missing')), /local-up/);
  });
});
