import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseArgs, scanArtifacts, scanFiles, SERVER_ONLY_VARIABLES } from './check-secrets.mjs';

// 假密钥一律在运行时拼出来：本文件被 git 跟踪，`--tracked` 扫描会扫到它自己，
// 字面量写在源码里就会让门禁永远红（也会招来托管平台的密钥扫描告警）。
const base64url = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = payload => [base64url({ alg: 'HS256', typ: 'JWT' }), base64url(payload), 'c2lnbmF0dXJl'].join('.');
const serviceJwt = () => jwt({ iss: 'supabase', role: ['service', 'role'].join('_') });
const anonJwt = () => jwt({ iss: 'supabase', role: 'anon' });
const secretKey = () => ['sb', 'secret', 'Q'.repeat(24)].join('_');
const databaseUrl = () => ['postgres', '://admin:', 'hunter2', '@db.example.com:5432/postgres'].join('');
const privateKey = () => ['-----BEGIN', 'PRIVATE', 'KEY-----'].join(' ');
// JWK 私钥同样在运行时拼：私钥分量与对称密钥的取值用 `repeat` 生成，源码里没有任何能被规则命中的整段字面量。
const component = char => char.repeat(43);
const ecPublicJwk = () => ({ kty: 'EC', crv: 'P-256', x: component('X'), y: component('Y'), kid: 'signing-1' });
const ecPrivateJwk = () => ({ ...ecPublicJwk(), d: component('D'), alg: 'ES256', use: 'sig' });
const rsaPublicJwk = () => ({ kty: 'RSA', n: component('N'), e: 'AQAB', kid: 'rsa-1', alg: 'RS256' });
const rsaPrivateJwk = () => ({
  ...rsaPublicJwk(),
  d: component('D'),
  p: component('P'),
  q: component('Q'),
  dp: component('A'),
  dq: component('B'),
  qi: component('C')
});
const okpPrivateJwk = () => ({ kty: 'OKP', crv: 'Ed25519', x: component('X'), d: component('D') });
const octJwk = () => ({ kty: 'oct', k: component('K'), alg: 'HS256', use: 'sig' });

async function fixture(files) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'admin-secrets-'));
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), content);
  }
  return dir;
}

async function withFixture(files, run) {
  const dir = await fixture(files);
  try {
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const rules = findings => findings.map(finding => finding.rule).sort();

test('passes an artifact that only carries the public anon key', async () => {
  await withFixture({ 'assets/main.js': `const key = "${anonJwt()}";` }, async dir => {
    assert.deepEqual(await scanArtifacts([dir]), []);
  });
});

test('flags every kind of server secret value inside an artifact', async () => {
  const files = {
    'a.js': `const key = "${serviceJwt()}";`,
    'b.js': `const key = "${secretKey()}";`,
    'c.js': `const url = "${databaseUrl()}";`,
    'd.js': `const pem = "${privateKey()}";`
  };
  await withFixture(files, async dir => {
    assert.deepEqual(rules(await scanArtifacts([dir])), [
      'database-url',
      'private-key',
      'secret-api-key',
      'service-role-jwt'
    ]);
  });
});

test('flags server-only variable names in artifacts but allows them in tracked source', async () => {
  const content = "const url = process.env['ADMIN_DATABASE_URL'];\n";
  await withFixture({ 'server.js': content }, async dir => {
    assert.deepEqual(rules(await scanArtifacts([dir])), ['server-variable']);
    assert.deepEqual(await scanFiles([path.join(dir, 'server.js')]), []);
  });
});

test('flags every server-only variable name listed for artifacts', async () => {
  const files = Object.fromEntries(SERVER_ONLY_VARIABLES.map((name, index) => [`f${index}.js`, `read("${name}")`]));
  await withFixture(files, async dir => {
    const findings = await scanArtifacts([dir]);
    assert.equal(findings.length, SERVER_ONLY_VARIABLES.length);
    assert.ok(findings.every(finding => finding.rule === 'server-variable'));
  });
});

test('reports file, line and a masked preview without echoing the secret', async () => {
  const secret = secretKey();
  await withFixture({ 'nested/app.js': `first line\nconst key = "${secret}";\n` }, async dir => {
    const [finding] = await scanArtifacts([dir]);
    assert.equal(finding.file, path.join(dir, 'nested/app.js'));
    assert.equal(finding.line, 2);
    assert.ok(!finding.preview.includes(secret), 'preview must not contain the full secret');
    assert.ok(finding.preview.startsWith(secret.slice(0, 6)));
  });
});

test('accepts documented placeholders in connection strings', async () => {
  const placeholder = [
    'postgresql',
    '://postgres.[PROJECT-REF]:',
    '[YOUR-PASSWORD]',
    '@pooler.example.com:6543/postgres'
  ];
  const template = ['postgres', '://admin:', '${PASSWORD}', '@localhost/postgres'];
  await withFixture({ 'README.md': `${placeholder.join('')}\n${template.join('')}\n` }, async dir => {
    assert.deepEqual(await scanFiles([path.join(dir, 'README.md')]), []);
  });
});

test('skips binary files instead of matching inside them', async () => {
  const binary = Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from(secretKey())]);
  await withFixture({ 'logo.png': binary }, async dir => {
    assert.deepEqual(await scanArtifacts([dir]), []);
  });
});

test('fails loudly when an artifact directory has not been built', async () => {
  const missing = path.join(os.tmpdir(), `admin-secrets-missing-${process.pid}`);
  await assert.rejects(scanArtifacts([missing]), /产物目录不存在/);
});

test('rejects --artifact without a directory instead of crashing on undefined or swallowing the next flag', () => {
  for (const argv of [['--artifact'], ['--artifact', '--tracked'], ['--tracked', '--artifact'], ['--tracked-dir']])
    assert.throws(() => parseArgs(argv), /^Error: --(artifact|tracked-dir) 需要一个目录/);
  assert.deepEqual(parseArgs(['--tracked', '--artifact', 'dist']), {
    tracked: true,
    trackedDirs: [],
    artifacts: ['dist']
  });
});

// ——JWK 私钥：本产品的签名私钥（env 里的 `JWT_KEYS`）就是 JWK JSON，只认 PEM 头会整个漏掉。——

test('flags a JWK private key whatever its key type and however it is serialised', async () => {
  const quoted = JSON.stringify(JSON.stringify([ecPrivateJwk()]));
  const literal = `const key = { kty: 'EC', crv: 'P-256', x: '${component('X')}', y: '${component('Y')}', d: '${component('D')}' };`;
  const files = {
    'compact.json': JSON.stringify(ecPrivateJwk()),
    // 私钥分量排在 kty 前面，缩进换行：不能靠固定的字段顺序或单行形态命中
    'pretty.json': JSON.stringify({ d: component('D'), ...ecPublicJwk() }, null, 2),
    'escaped.js': `const keys = ${quoted};`,
    'literal.js': literal,
    'bundle.min.js': `var k={kty:"OKP",crv:"Ed25519",x:"${component('X')}",d:"${component('D')}"};`,
    'rsa.json': JSON.stringify(rsaPrivateJwk()),
    'okp.json': JSON.stringify(okpPrivateJwk()),
    'oct.json': JSON.stringify(octJwk())
  };
  await withFixture(files, async dir => {
    const findings = await scanArtifacts([dir]);
    assert.deepEqual(rules(findings), Array(Object.keys(files).length).fill('jwk-private-key'));
    for (const name of Object.keys(files))
      assert.ok(
        findings.some(finding => finding.file.endsWith(name)),
        name
      );
    assert.deepEqual(rules(await scanFiles(Object.keys(files).map(name => path.join(dir, name)))), rules(findings));
  });
});

test('flags every private key inside a key set, and only those', async () => {
  const jwtKeys = `JWT_KEYS='${JSON.stringify([ecPrivateJwk(), { ...octJwk(), kid: 'legacy-hs256' }])}'\n`;
  const mixed = JSON.stringify({ keys: [ecPublicJwk(), rsaPublicJwk(), rsaPrivateJwk()] });
  await withFixture({ 'env.txt': jwtKeys, 'mixed.json': mixed }, async dir => {
    const findings = await scanFiles([path.join(dir, 'env.txt'), path.join(dir, 'mixed.json')]);
    assert.deepEqual(
      findings.map(finding => [path.basename(finding.file), finding.rule]),
      [
        ['env.txt', 'jwk-private-key'],
        ['env.txt', 'jwk-private-key'],
        ['mixed.json', 'jwk-private-key']
      ]
    );
  });
});

test('accepts public JWKs and public key sets', async () => {
  const files = {
    'ec.json': JSON.stringify(ecPublicJwk()),
    'rsa.json': JSON.stringify(rsaPublicJwk()),
    // `kid`、`dp`、`dq` 这类字段名以 d 结尾或以 d 开头，不是私钥分量
    'jwks.json': JSON.stringify(
      { keys: [ecPublicJwk(), { ...rsaPublicJwk(), dp: 'not-a-private-key-component' }] },
      null,
      2
    )
  };
  await withFixture(files, async dir => {
    assert.deepEqual(await scanArtifacts([dir]), []);
  });
});

test('accepts documented placeholders where a private component would be', async () => {
  const placeholders = ['…', '<private-key>', '${PRIVATE_COMPONENT}', 'REDACTED', 'base64url'];
  const files = Object.fromEntries(
    placeholders.map((value, index) => [
      `doc${index}.md`,
      `${JSON.stringify({ ...ecPublicJwk(), d: value })}\n${JSON.stringify({ kty: 'oct', k: value })}\n`
    ])
  );
  await withFixture(files, async dir => {
    assert.deepEqual(await scanFiles(Object.keys(files).map(name => path.join(dir, name))), []);
  });
});

test('points at the line of the private component and never echoes it', async () => {
  const text = JSON.stringify(ecPrivateJwk(), null, 2);
  const expectedLine = text.split('\n').findIndex(line => line.includes('"d"')) + 1;
  await withFixture({ 'signing.json': text }, async dir => {
    const [finding] = await scanFiles([path.join(dir, 'signing.json')]);
    assert.equal(finding.rule, 'jwk-private-key');
    assert.equal(finding.line, expectedLine);
    assert.ok(!finding.preview.includes(component('D').slice(0, 8)), 'preview must not carry the private component');
  });
});

// ——服务端变量名：出现在前端包里说明服务端模块被打了进去。——

test('lists the test-side and deploy-side server variables that carry secrets', () => {
  for (const name of [
    'ADMIN_E2E_SERVICE_KEY',
    'ADMIN_E2E_OWNER_DATABASE_URL',
    'RETENTION_STAGING_DATABASE_URL',
    'RETENTION_STAGING_ACCESS_TOKEN',
    'SMTP_PASSWORD'
  ])
    assert.ok(SERVER_ONLY_VARIABLES.includes(name), name);
});

test('covers every secret of the local deploy environment except the public anon key', async () => {
  const { secretNames } = await import('../deploy/scripts/lib/env.mjs');
  const missing = secretNames.filter(name => name !== 'ANON_KEY' && !SERVER_ONLY_VARIABLES.includes(name));
  assert.deepEqual(missing, []);
  assert.ok(!SERVER_ONLY_VARIABLES.includes('ANON_KEY'), 'the anon key is public by design');
});

// ——接线：规则有单测，扫描本身也得在每个 PR 上跑。——

test('the product root test target runs the tracked-files scan; the artifact scan stays out of it', async () => {
  const project = JSON.parse(await readFile(path.resolve(import.meta.dirname, '../project.json'), 'utf8'));
  const tracked = project.targets['secrets-check-tracked'];
  assert.ok(tracked, '缺少 secrets-check-tracked 目标');
  // 协作包与它自己的全栈用例在仓库根的 packages/、apps/ 下，不在产品目录里，要另外列出
  const outside = ['packages/rx-collaboration', 'apps/rx-collaboration-e2e'];
  const scan = `node scripts/check-secrets.mjs --tracked ${outside.map(root => `--tracked-dir ../${root}`).join(' ')}`;
  assert.equal(tracked.options.command, scan);
  assert.equal(tracked.dependsOn, undefined, '只扫被跟踪的文件，不依赖任何构建');
  assert.ok(project.targets.test.dependsOn.includes('secrets-check-tracked'));
  // 带三端构建产物的完整扫描要先建三个应用，不进 test
  assert.ok(!project.targets.test.dependsOn.includes('secrets-check'));
  assert.ok(project.targets['secrets-check'].options.command.startsWith(`${scan} --artifact `));
  // 只改产品里的某个应用、包或产品外的那两处时，按 affected 也要选中 test
  for (const root of ['rx-admin-template/apps', 'rx-admin-template/packages', ...outside])
    assert.ok(project.targets.test.inputs.includes(`{workspaceRoot}/${root}/**/*`), root);
});

// ——命令行入口：门禁就是它的退出码，所以也要真跑一遍。——

const script = fileURLToPath(new URL('./check-secrets.mjs', import.meta.url));

/** 在一个临时 git 仓库里建好 `files` 并 `git add`，让 `run` 在其中跑扫描命令；仓库随后删除。 */
async function withRepository(files, run) {
  return withFixture(files, async dir => {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    execFileSync('git', ['add', '.'], { cwd: dir });
    return run(dir, args => spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8' }));
  });
}

test('the tracked scan passes a clean repository and exits non-zero on a tracked secret, reporting it masked', async () => {
  const secret = secretKey();
  await withRepository({ 'README.md': 'nothing to see\n' }, async (_dir, scan) => {
    const result = scan(['--tracked']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /密钥扫描通过/);
  });
  await withRepository({ 'src/config.js': `// header\nconst key = "${secret}";\n` }, async (_dir, scan) => {
    const result = scan(['--tracked']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /src\/config\.js:2 secret-api-key /);
    assert.ok(!result.stderr.includes(secret), 'the report must not echo the secret');
  });
});

test('--tracked-dir adds the tracked files of a directory outside the current one', async () => {
  const files = { 'product/README.md': 'clean\n', 'packages/shared/config.js': `const key = "${secretKey()}";\n` };
  await withRepository(files, async dir => {
    const scan = args =>
      spawnSync(process.execPath, [script, ...args], { cwd: path.join(dir, 'product'), encoding: 'utf8' });
    assert.equal(scan(['--tracked']).status, 0);
    const result = scan(['--tracked', '--tracked-dir', '../packages/shared']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /packages\/shared\/config\.js:1 secret-api-key /);
    // 目录写错时不能当成没有命中
    assert.notEqual(scan(['--tracked', '--tracked-dir', '../packages/missing']).status, 0);
  });
});

test('the tracked scan skips tracked files that were deleted from the working tree instead of crashing', async () => {
  await withRepository({ 'keep.md': 'kept\n', 'gone.md': 'removed before the commit\n' }, async (dir, scan) => {
    await rm(path.join(dir, 'gone.md'));
    const result = scan(['--tracked']);
    assert.equal(result.status, 0, result.stderr);
  });
});
