import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { it } from 'node:test';
import { scanRelease } from './lib/release-secrets.mjs';

// 假密钥在运行时拼出来：这份用例自己也在仓库侧的扫描范围里
const secretKey = ['sb', 'secret', 'Q'.repeat(24)].join('_');
const values = new Map([
  ['JWT_SECRET', 'raw-value-of-this-deployment'],
  ['SHORT', 'short']
]);
const bundle = 'functions/admin-collaboration/dist/collaboration.js';
const migration = '../migrations/202612200290_team_storage.sql';

/** 一次发布：三端与用户端各一个首页，函数产物读服务端变量，另有一个不在发布目录里的迁移；`files` 另外写入或覆盖。 */
async function releaseWith(t, files = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), 'admin-release-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const root = path.join(directory, 'release');
  const pages = ['react', 'angular', 'vue', 'storefront'].map(name => [`web/${name}/index.html`, '<html></html>']);
  const release = {
    ...Object.fromEntries(pages),
    [bundle]: 'Deno.env.get("ADMIN_DATABASE_URL")',
    [migration]: '-- 口令由 ADMIN_SERVICE_PASSWORD 给出',
    ...files
  };
  for (const [name, content] of Object.entries(release)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), content);
  }
  const { files: scanned, findings, hits } = await scanRelease(root, [path.join(root, migration)], values);
  return {
    scanned: scanned.length,
    findings: findings.map(({ file, rule }) => `${path.relative(root, file)} ${rule}`).sort(),
    hits: hits.map(({ file, name }) => `${path.relative(root, file)} ${name}`).sort()
  };
}

it('干净的发布没有命中；函数与迁移只在服务端用，可以出现服务端变量名', async t => {
  assert.deepEqual(await releaseWith(t), { scanned: 5, findings: [], hits: [] });
});

it('页面里不许有密钥与服务端变量名，函数产物与安装的 SQL 里不许有密钥', async t => {
  const { findings } = await releaseWith(t, {
    'web/storefront/main.js': 'const name = "ADMIN_DATABASE_URL";',
    'web/vue/main.js': secretKey,
    [bundle]: secretKey,
    [migration]: secretKey
  });
  assert.deepEqual(findings, [
    `${migration} secret-api-key`,
    `${bundle} secret-api-key`,
    'web/storefront/main.js server-variable',
    'web/vue/main.js secret-api-key'
  ]);
});

it('页面、函数产物与安装的 SQL 都逐字节搜部署环境里的密钥原值，太短的值不搜', async t => {
  const text = `short ${values.get('JWT_SECRET')}`;
  const { hits } = await releaseWith(t, { 'web/react/main.js': text, [bundle]: text, [migration]: text });
  assert.deepEqual(hits, [`${migration} JWT_SECRET`, `${bundle} JWT_SECRET`, 'web/react/main.js JWT_SECRET']);
});
