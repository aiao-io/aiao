import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkHostedSecrets } from './hosted-secrets-check.mjs';
import { installedSql } from './lib/stack.mjs';

const names = ['angular', 'react', 'vue'];
const marker = 'only-for-this-test-do-not-report';
const secret = ['sb', 'secret', marker].join('_');
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = role => `${encode({ alg: 'HS256' })}.${encode({ role })}.dummy_signature`;
const config = {
  supabaseUrl: 'https://project.example.test',
  supabaseKey: 'sb_publishable_fixture',
  quota: { versions: 100, storage: 1024, share: 50, historyHint: 10 }
};

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'admin-hosted-secrets-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const repositoryRoot = path.join(root, 'repository');
  await mkdir(repositoryRoot);
  execFileSync('git', ['init', '-q'], { cwd: repositoryRoot });
  const targets = {};
  for (const name of names) {
    const artifact = path.join(root, name);
    await mkdir(path.join(artifact, 'assets'), { recursive: true });
    await writeFile(path.join(artifact, 'index.html'), '<script src="/assets/app.js"></script>');
    await writeFile(path.join(artifact, 'assets/app.js'), 'export const status = "ready";');
    targets[name] = { artifact, origin: `https://${name}.example.test` };
  }
  targets.function = { artifact: path.join(root, 'function') };
  await mkdir(path.join(targets.function.artifact, 'dist'), { recursive: true });
  await writeFile(path.join(targets.function.artifact, 'index.ts'), "import './dist/collaboration.js';");
  await writeFile(path.join(targets.function.artifact, 'dist/collaboration.js'), 'Deno.env.get("ADMIN_DATABASE_URL");');
  targets.shopFunction = { artifact: path.join(root, 'shop-function') };
  await mkdir(path.join(targets.shopFunction.artifact, 'dist'), { recursive: true });
  await writeFile(path.join(targets.shopFunction.artifact, 'index.ts'), "import './dist/shop.js';");
  await writeFile(path.join(targets.shopFunction.artifact, 'dist/shop.js'), 'Deno.env.get("ADMIN_ALLOWED_ORIGINS");');
  return { targets, repositoryRoot };
}

it('检查三端与两个函数的产物、匿名 GET 配置，接受 publishable key、旧式 anon JWT 与函数里的服务端变量名', async t => {
  const { targets, repositoryRoot } = await fixture(t);
  const requests = [];
  const report = await checkHostedSecrets(targets, {
    repositoryRoot,
    fetchImpl: async (url, options) => {
      assert.equal(options.method, 'GET');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.redirect, 'error');
      requests.push(url.href);
      const key = url.hostname.startsWith('vue.') ? jwt('anon') : config.supabaseKey;
      return Response.json({ ...config, supabaseKey: key });
    }
  });
  assert.deepEqual(requests.sort(), names.map(name => `${targets[name].origin}/collaboration-api/config`).sort());
  assert.deepEqual(report, {
    exactSecretValuesChecked: 0,
    repositoryFindings: 0,
    sqlFindings: 0,
    functionFindings: 0,
    shopFunctionFindings: 0,
    frontends: Object.fromEntries(names.map(name => [name, { artifactFindings: 0, configIssue: null }]))
  });
});

it('复用仓库值规则与产物变量名规则，结果只带命中计数', async t => {
  const { targets, repositoryRoot } = await fixture(t);
  await writeFile(path.join(repositoryRoot, 'tracked.txt'), secret);
  execFileSync('git', ['add', 'tracked.txt'], { cwd: repositoryRoot });
  await writeFile(path.join(targets.angular.artifact, 'assets/app.js'), `const key = "${jwt('service_role')}";`);
  await writeFile(path.join(targets.react.artifact, 'assets/app.js'), 'const variable = "ADMIN_DATABASE_URL";');
  const report = await checkHostedSecrets(targets, {
    repositoryRoot,
    fetchImpl: async () => Response.json(config)
  });
  assert.equal(report.repositoryFindings, 1);
  assert.deepEqual(
    Object.values(report.frontends).map(result => result.artifactFindings),
    [1, 1, 0]
  );
  assert.doesNotMatch(JSON.stringify(report), /sb_secret_|only-for-this-test|ADMIN_DATABASE_URL|eyJ/);
});

it('函数产物按值规则与原值扫描：协作包的源码不在产品根里，打进函数的密钥在这里拦下', async t => {
  const { targets, repositoryRoot } = await fixture(t);
  const raw = ['release', 'password', marker].join('-');
  const bundle = path.join(targets.function.artifact, 'dist/collaboration.js');
  await writeFile(bundle, `const key = "${secret}"; const text = "${raw}";`);
  const check = () =>
    checkHostedSecrets(targets, {
      repositoryRoot,
      knownSecretValues: [raw],
      fetchImpl: async () => Response.json(config)
    });
  const report = await check();
  assert.equal(report.functionFindings, 2);
  assert.equal(JSON.stringify(report).includes(marker), false);
  assert.equal(report.shopFunctionFindings, 0);
  await rm(bundle);
  assert.equal((await check()).functionFindings, null, '函数还没有构建时不能算通过');
  const shopBundle = path.join(targets.shopFunction.artifact, 'dist/shop.js');
  await writeFile(shopBundle, `const key = "${secret}"; const text = "${raw}";`);
  assert.equal((await check()).shopFunctionFindings, 2);
  await rm(shopBundle);
  assert.equal((await check()).shopFunctionFindings, null, '商城服务的函数还没有构建时不能算通过');
});

it('安装的 SQL 按值规则与原值扫描：协作包自己的扫描只认得出有固定形状的密钥，认不出这次部署的口令', async t => {
  const { targets, repositoryRoot } = await fixture(t);
  const raw = ['release', 'password', marker].join('-');
  const file = path.join(repositoryRoot, '202612200290_team_storage.sql');
  await writeFile(file, `-- ${raw}\n-- ${secret}\n`);
  const check = () =>
    checkHostedSecrets(targets, {
      repositoryRoot,
      listSql: async () => [{ name: path.basename(file), file }],
      knownSecretValues: [raw],
      fetchImpl: async () => Response.json(config)
    });
  const report = await check();
  assert.equal(report.sqlFindings, 2);
  assert.equal(JSON.stringify(report).includes(marker), false);
  await rm(file);
  assert.equal((await check()).sqlFindings, null, '读不到要安装的 SQL 时不能算通过');
});

it('检查部署环境给出的原值，在三种来源均只报告命中数或位置', async t => {
  const { targets, repositoryRoot } = await fixture(t);
  const raw = ['release', 'password', marker].join('-');
  await writeFile(path.join(repositoryRoot, 'tracked.txt'), raw);
  execFileSync('git', ['add', 'tracked.txt'], { cwd: repositoryRoot });
  await writeFile(path.join(targets.vue.artifact, 'assets/app.js'), `const text = "${raw}";`);
  const report = await checkHostedSecrets(targets, {
    repositoryRoot,
    knownSecretValues: [raw],
    fetchImpl: async () => Response.json({ ...config, supabaseUrl: `https://${raw}.example.test` })
  });
  assert.equal(report.exactSecretValuesChecked, 1);
  assert.equal(report.repositoryFindings, 1);
  assert.equal(report.frontends.vue.artifactFindings, 1);
  assert.equal(report.frontends.react.configIssue, 'secretValue');
  assert.equal(JSON.stringify(report).includes(raw), false);
});

it('拒绝服务端 key、意外字段和可夹带凭据的公开配置字段', async t => {
  const { targets, repositoryRoot } = await fixture(t);
  const cases = [
    [{ ...config, supabaseKey: secret }, 'supabaseKey'],
    [{ ...config, supabaseKey: jwt('service_role') }, 'supabaseKey'],
    [{ ...config, supabaseKey: 'a.eA.b' }, 'supabaseKey'],
    [{ ...config, extra: marker }, 'fields'],
    [{ ...config, quota: { ...config.quota, extra: marker } }, 'quota'],
    [{ ...config, quota: { ...config.quota, storage: marker } }, 'quota'],
    [{ ...config, supabaseUrl: `https://user:${marker}@project.example.test` }, 'supabaseUrl'],
    [{ ...config, supabaseUrl: `https://project.example.test/?key=${marker}` }, 'supabaseUrl'],
    [{ ...config, supabaseUrl: 'http://127.0.0.1:4500' }, 'supabaseUrl'],
    [null, 'fields']
  ];
  for (const [payload, issue] of cases) {
    const report = await checkHostedSecrets(targets, {
      repositoryRoot,
      fetchImpl: async () => Response.json(payload)
    });
    assert.deepEqual(
      Object.values(report.frontends).map(result => result.configIssue),
      Array(3).fill(issue)
    );
    assert.equal(JSON.stringify(report).includes(marker), false);
  }
});

it('产物缺失或公开配置无法读取时给出失败位置且隐藏错误内容', async t => {
  const { targets, repositoryRoot } = await fixture(t);
  await rm(targets.angular.artifact, { recursive: true });
  await writeFile(path.join(targets.react.artifact, 'index.html'), '');
  await symlink('app.js', path.join(targets.vue.artifact, 'assets/link.js'));
  const report = await checkHostedSecrets(targets, {
    repositoryRoot,
    fetchImpl: async url => {
      if (url.hostname.startsWith('angular.')) return new Response(marker, { status: 403 });
      if (url.hostname.startsWith('react.')) return new Response(marker);
      throw new Error(marker);
    }
  });
  assert.deepEqual(report.frontends, {
    angular: { artifactFindings: null, configIssue: 'http' },
    react: { artifactFindings: null, configIssue: 'response' },
    vue: { artifactFindings: null, configIssue: 'response' }
  });
});

it('拒绝带凭据的站点入参并跳过对应的网络请求', async t => {
  const { targets, repositoryRoot } = await fixture(t);
  targets.react.origin = `https://user:${marker}@react.example.test`;
  const report = await checkHostedSecrets(targets, {
    repositoryRoot,
    fetchImpl: async url => {
      assert.notEqual(url.hostname, 'react.example.test');
      return Response.json(config);
    }
  });
  assert.equal(report.frontends.react.configIssue, 'origin');
  assert.equal(JSON.stringify(report).includes(marker), false);
});

it('允许已有回环预演的公开 GET，拒绝向其他 HTTP 站点发请求', async t => {
  const { targets, repositoryRoot } = await fixture(t);
  targets.react.origin = 'http://127.0.0.1:4510';
  targets.vue.origin = 'http://vue.example.test';
  const requested = [];
  const report = await checkHostedSecrets(targets, {
    repositoryRoot,
    fetchImpl: async url => {
      requested.push(url.origin);
      const supabaseUrl = url.protocol === 'http:' ? 'http://127.0.0.1:4500' : config.supabaseUrl;
      return Response.json({ ...config, supabaseUrl });
    }
  });
  assert.deepEqual(requested.sort(), [targets.react.origin, targets.angular.origin].sort());
  assert.equal(report.frontends.react.configIssue, null);
  assert.equal(report.frontends.vue.configIssue, 'origin');
});

it('CLI 要求提供三端与两个函数的输入，参数错误时不回显输入', () => {
  const script = fileURLToPath(new URL('./hosted-secrets-check.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, '--angular-artifact', marker], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--angular-origin/);
  assert.match(result.stderr, /--function-artifact/);
  assert.match(result.stderr, /--shop-function-artifact/);
  assert.equal(`${result.stdout}${result.stderr}`.includes(marker), false);
});

it('CLI 在公开配置、函数产物或真实的迁移命中时返回失败状态且不输出正文', async t => {
  const { targets } = await fixture(t);
  const stub = 'data:text/javascript,globalThis.fetch = async () => new Response(process.env.TEST_PUBLIC_CONFIG)';
  const script = fileURLToPath(new URL('./hosted-secrets-check.mjs', import.meta.url));
  const args = names.flatMap(name => [
    `--${name}-artifact`,
    targets[name].artifact,
    `--${name}-origin`,
    targets[name].origin
  ]);
  args.push('--function-artifact', targets.function.artifact);
  args.push('--shop-function-artifact', targets.shopFunction.artifact);
  const run = (publicConfig, env = {}) => {
    const result = spawnSync(process.execPath, ['--import', stub, script, ...args], {
      encoding: 'utf8',
      env: { ...process.env, ...env, TEST_PUBLIC_CONFIG: JSON.stringify(publicConfig) }
    });
    assert.equal(`${result.stdout}${result.stderr}`.includes(marker), false);
    return { status: result.status, report: JSON.parse(result.stdout) };
  };
  assert.equal(run(config).status, 0);
  const exposed = run({ ...config, supabaseKey: secret });
  assert.equal(exposed.status, 1);
  assert.equal(exposed.report.frontends.react.configIssue, 'supabaseKey');
  // 拿一份要安装的 SQL 的开头当口令，就等于口令写进了它，不用改动真实的文件。取第一份：它在平台包里，不是产品跟踪的文件，命中只算在 SQL 上
  const migration = await readFile((await installedSql())[0].file, 'utf8');
  const installed = run(config, { ADMIN_SERVICE_PASSWORD: migration.slice(0, 200) });
  assert.equal(installed.status, 1);
  assert.equal(installed.report.sqlFindings, 1);
  assert.equal(installed.report.repositoryFindings, 0);
  await writeFile(path.join(targets.function.artifact, 'index.ts'), secret);
  const bundled = run(config);
  assert.equal(bundled.status, 1);
  assert.equal(bundled.report.functionFindings, 1);
});
