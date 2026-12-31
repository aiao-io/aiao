import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { generateSecrets } from './lib/env.mjs';
import { readEvidence, writeEvidence } from './lib/evidence-files.mjs';

/** 写成 JSON 的验收结果，每类两份：证据取文件名里时刻较晚的那一份。 */
const drills = ['failure-drill', 'env-check', 'retention', 'monitor', 'rollback-drill', 'backup-drill'];
const stamps = ['20261230T080000', '20261231T080000'];
const runs = [
  { kind: 'otp', args: ['--otp', '20'] },
  { kind: 'e2e', args: ['--project', 'react'] },
  { kind: 'e2e', args: ['--project', 'smoke-react'] }
];
const deployments = [{ result: 'released' }];

const root = await mkdtemp(path.join(tmpdir(), 'admin-evidence-'));
after(() => rm(root, { recursive: true, force: true }));

/** 部署验收各步留下的结果，交回 `readEvidence` 要的两个路径；`except` 是没有跑的那一类。 */
async function acceptanceState(name, except) {
  const stateRoot = path.join(root, name);
  const acceptance = path.join(stateRoot, 'acceptance');
  await mkdir(acceptance, { recursive: true });
  for (const at of stamps) {
    for (const drill of drills.filter(kind => kind !== except))
      await writeFile(path.join(acceptance, `${drill}-${at}.json`), JSON.stringify({ kind: drill, at }));
    if (except === 'migration-check') continue;
    const migration = path.join(acceptance, `migration-check-${at}`);
    await mkdir(migration);
    await writeFile(path.join(migration, 'summary.json'), JSON.stringify({ kind: 'migration-check', at }));
    await writeFile(path.join(migration, 'product-schema.sql'), `-- ${at}\n`);
  }
  const lines = records => records.map(record => `${JSON.stringify(record)}\n`).join('');
  await writeFile(path.join(stateRoot, 'acceptance.jsonl'), lines(runs));
  const deploymentsFile = path.join(stateRoot, 'releases.jsonl');
  await writeFile(deploymentsFile, lines(deployments));
  return { stateRoot, deploymentsFile };
}

describe('收集证据', () => {
  it('部署验收各步的结果就够了，不要协作包的基准报告（US-605）', async () => {
    const out = path.join(root, 'out-complete');
    const evidence = await readEvidence(await acceptanceState('complete'));
    const written = await writeEvidence(evidence, { out, replace: false, env: generateSecrets() });

    const names = (await readdir(out)).sort();
    assert.deepEqual(names, [
      'ac1-migration-check.json',
      'ac1-product-schema.sql',
      'ac2-deployments.json',
      'ac2-failure-drill.json',
      'ac3-env-check.json',
      'ac4-otp.json',
      'ac5-e2e.json',
      'ac6-retention.json',
      'ac7-monitor.json',
      'ac8-rollback-drill.json',
      'us270-ac11-backup-drill.json'
    ]);
    assert.equal(written, names.length);

    const read = async name => JSON.parse(await readFile(path.join(out, name), 'utf8'));
    assert.equal((await read('us270-ac11-backup-drill.json')).at, stamps[1]);
    assert.equal(await readFile(path.join(out, 'ac1-product-schema.sql'), 'utf8'), `-- ${stamps[1]}\n`);
    assert.deepEqual((await read('ac2-deployments.json')).records, deployments);
    assert.deepEqual((await read('ac4-otp.json')).runs, [runs[0]]);
    assert.deepEqual((await read('ac5-e2e.json')).runs, [runs[1]]);
    assert.deepEqual((await read('ac8-rollback-drill.json')).smokeRuns, [runs[2]]);
  });

  it('迁移核对与六项演练缺哪一类结果都报错，写明缺的是哪一类', async () => {
    for (const missing of ['migration-check', ...drills]) {
      const state = await acceptanceState(`without-${missing}`, missing);
      await assert.rejects(readEvidence(state), { message: `还没有 ${missing}- 的结果` });
    }
  });

  it('没有对部署地址跑过 e2e 时不报错，两份 e2e 证据的 runs 是空列表', async () => {
    const state = await acceptanceState('without-e2e');
    await rm(path.join(state.stateRoot, 'acceptance.jsonl'));
    const { files } = await readEvidence(state);
    assert.deepEqual(files['ac4-otp.json'].runs, []);
    assert.deepEqual(files['ac5-e2e.json'].runs, []);
  });

  it('证据里出现密钥原值就删掉输出，报错写明文件与密钥名', async () => {
    const env = generateSecrets();
    const state = await acceptanceState('leaking');
    const leaked = path.join(state.stateRoot, 'acceptance', `monitor-${stamps[1]}.json`);
    await writeFile(leaked, JSON.stringify({ log: env.SERVICE_ROLE_KEY }));
    const out = path.join(root, 'out-leaking');
    await assert.rejects(writeEvidence(await readEvidence(state), { out, replace: false, env }), {
      message: '证据里出现了密钥，已删除输出：ac7-monitor.json: SERVICE_ROLE_KEY'
    });
    await assert.rejects(readdir(out), { code: 'ENOENT' });
  });
});
