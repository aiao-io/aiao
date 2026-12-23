/**
 * 用真实 GoTrue 签发的 access token 验本包的构建产物（US-913 AC#1、#2、#4、#6），Nx 目标 `supabase-jwt:test-gotrue`。
 *
 * 每次起一套一次性的容器（docker 网络 + `supabase/postgres` + `supabase/gotrue`，与 Supabase CLI 栈同版本），跑完无论成败都删掉：
 * 1. JWKS（ES256）：注册一个账号拿 access token，按 GoTrue 的 `/.well-known/jwks.json` 验签通过、身份取自 sub；之后再验零网络调用；
 *    篡改载荷、换签发者、换受众的令牌被拒（`invalid`）；
 * 2. 公钥轮换：GoTrue 换成新签名密钥（旧公钥仍发布），新令牌的 kid 未命中、刷新一次 JWKS 后通过；伪造的 kid 刷新后仍未知按 `unavailable` 拒绝；
 * 3. 残留窗口：在库里删掉账号，删除前签发的令牌在过期前仍通过本地验签；
 * 4. HS256：GoTrue 只配共享密钥时签发的令牌按共享密钥规则通过，按 JWKS 规则不通过（两种方式互不回退）。
 * 失败时退出码非 0。
 */
import { execFile } from 'node:child_process';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { promisify } from 'node:util';
import { createSupabaseJwtVerifier, SupabaseJwtError } from '../dist/index.js';

const run = promisify(execFile);
const images = { db: 'supabase/postgres:17.6.1.136', auth: 'supabase/gotrue:v2.189.0' };
const id = `aiao-jwt-${randomUUID().slice(0, 8)}`;
const network = id;
const db = `${id}-db`;
const issuer = 'http://gotrue.test/auth/v1';
const hsSecret = `local-secret-${randomUUID()}-with-enough-length`;
/** 本轮起的全部 GoTrue 容器：失败路径上同样逐个删掉。 */
const containers = new Set();
const docker = (...args) => run('docker', args, { maxBuffer: 16 * 1024 * 1024 });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** 一把 GoTrue 能用的 ES256 私钥（JWK）；`sign` 为 false 时只发布、不用于签发。 */
function signingKey(kid, sign = true) {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return {
    ...privateKey.export({ format: 'jwk' }),
    kid,
    alg: 'ES256',
    use: 'sig',
    key_ops: sign ? ['sign', 'verify'] : ['verify']
  };
}

async function waitUntil(label, probe, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await probe().catch(() => false)) return;
    await sleep(500);
  }
  throw new Error(`${label} 在 ${timeoutMs / 1000} 秒内没有就绪`);
}

async function startDatabase() {
  await docker('network', 'create', network);
  await docker('run', '-d', '--name', db, '--network', network, '-e', 'POSTGRES_PASSWORD=postgres', images.db);
  // 经 TCP 连（-h 127.0.0.1）：镜像初始化期间只开 unix socket，这时 GoTrue 还连不上
  const sql = statement =>
    docker('exec', db, 'psql', '-h', '127.0.0.1', '-U', 'supabase_admin', '-d', 'postgres', '-tAc', statement);
  await waitUntil('数据库', async () => (await sql('select 1')).stdout.trim() === '1');
  await sql("alter role supabase_auth_admin with password 'auth-password'");
  return sql;
}

/** 本机一个空闲端口：轮换前后的 GoTrue 用同一个地址，校验器不换 JWKS 地址。 */
const freePort = () =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

/**
 * 起一个 GoTrue：`keys` 给 JWKS 签名密钥（不给即只用 HS256 共享密钥签发），`port` 是本机端口。
 * 返回它的地址与停止函数。
 */
async function startAuth(name, keys, port) {
  const env = {
    GOTRUE_API_HOST: '0.0.0.0',
    GOTRUE_API_PORT: '9999',
    API_EXTERNAL_URL: 'http://gotrue.test',
    GOTRUE_DB_DRIVER: 'postgres',
    GOTRUE_DB_DATABASE_URL: `postgres://supabase_auth_admin:auth-password@${db}:5432/postgres`,
    GOTRUE_SITE_URL: 'http://localhost:3000',
    GOTRUE_JWT_SECRET: hsSecret,
    GOTRUE_JWT_ISSUER: issuer,
    GOTRUE_JWT_AUD: 'authenticated',
    GOTRUE_JWT_DEFAULT_GROUP_NAME: 'authenticated',
    GOTRUE_JWT_ADMIN_ROLES: 'service_role',
    GOTRUE_JWT_EXP: '3600',
    GOTRUE_MAILER_AUTOCONFIRM: 'true',
    GOTRUE_EXTERNAL_EMAIL_ENABLED: 'true',
    GOTRUE_DISABLE_SIGNUP: 'false',
    ...(keys ? { GOTRUE_JWT_KEYS: JSON.stringify(keys) } : {})
  };
  const container = `${id}-${name}`;
  containers.add(container);
  const flags = Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`]);
  await docker(
    'run',
    '-d',
    '--name',
    container,
    '--network',
    network,
    '-p',
    `127.0.0.1:${port}:9999`,
    ...flags,
    images.auth
  );
  const origin = `http://127.0.0.1:${port}`;
  await waitUntil(`GoTrue ${name}`, async () => (await fetch(`${origin}/health`)).ok);
  return { origin, stop: () => docker('rm', '-f', container).catch(() => undefined) };
}

async function signUp(origin) {
  const email = `probe-${randomUUID().slice(0, 8)}@example.test`;
  const response = await fetch(`${origin}/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: `pw-${randomUUID()}` })
  });
  const body = await response.json();
  if (!response.ok || !body.access_token) throw new Error(`注册失败：${response.status} ${JSON.stringify(body)}`);
  return { token: body.access_token, user: body.user.id, email };
}

/** 数一数 JWKS 请求的 fetch。 */
function countingFetch() {
  const counted = async (input, init) => {
    counted.calls++;
    return fetch(input, init);
  };
  counted.calls = 0;
  return counted;
}
const codeOf = async work => {
  try {
    await work();
    return 'none';
  } catch (error) {
    if (error instanceof SupabaseJwtError) return error.code;
    throw error;
  }
};
const checks = [];
function check(label, pass, detail = '') {
  checks.push({ label, pass });
  console.info(`${pass ? '✓' : '✗'} ${label}${detail ? `（${detail}）` : ''}`);
}
/** 换掉载荷里的某些声明（签名不变）。 */
function withClaims(token, overrides) {
  const [header, payload, signature] = token.split('.');
  const claims = { ...JSON.parse(Buffer.from(payload, 'base64url').toString()), ...overrides };
  return `${header}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${signature}`;
}

async function jwksScenario(sql) {
  const first = signingKey('gt-1');
  const port = await freePort();
  let auth = await startAuth('jwks', [first], port);
  try {
    let clock = Date.now();
    const fetch = countingFetch();
    const rules = { keys: { kind: 'jwks', url: `${auth.origin}/.well-known/jwks.json` }, issuer };
    const verifier = createSupabaseJwtVerifier({ rules, fetch, now: () => clock });
    const session = await signUp(auth.origin);
    const verified = await verifier.verify(session.token);
    check(
      'AC#1 GoTrue 签发的 ES256 令牌按 JWKS 验签通过',
      verified.sub === session.user && verified.email === session.email
    );
    await verifier.verify(session.token);
    check('AC#4 公钥已缓存时零网络调用', fetch.calls === 1, `JWKS 请求 ${fetch.calls} 次`);
    check(
      'AC#1 篡改载荷被拒',
      (await codeOf(() => verifier.verify(withClaims(session.token, { sub: randomUUID() })))) === 'invalid'
    );
    const otherIssuer = createSupabaseJwtVerifier({ rules: { ...rules, issuer: 'http://other.test/auth/v1' } });
    check('AC#1 签发者不符被拒', (await codeOf(() => otherIssuer.verify(session.token))) === 'invalid');
    check(
      'AC#1 受众不符被拒',
      (await codeOf(() => verifier.verify(withClaims(session.token, { aud: 'anon' })))) === 'invalid'
    );
    check('AC#1 过期被拒', (await codeOf(() => verifier.verify(withClaims(session.token, { exp: 1 })))) === 'invalid');

    // 轮换：新密钥签发，旧公钥仍发布
    await auth.stop();
    const second = signingKey('gt-2');
    auth = await startAuth('jwks-rotated', [second, { ...first, key_ops: ['verify'] }], port);
    const rotated = await signUp(auth.origin);
    // 刚取过 JWKS（退避期内）：新 kid 暂按验签不可用拒绝，不触发刷新
    check(
      'AC#4 退避期内的未知 kid 不触发刷新',
      (await codeOf(() => verifier.verify(rotated.token))) === 'unavailable' && fetch.calls === 1
    );
    clock += 31_000;
    const rotatedSession = await verifier.verify(rotated.token);
    check(
      'AC#4 轮换后的新令牌经 kid 未命中刷新一次后通过',
      rotatedSession.sub === rotated.user && fetch.calls === 2,
      `JWKS 请求 ${fetch.calls} 次`
    );
    const [, payload, signature] = rotated.token.split('.');
    const unknownKid = `${Buffer.from(JSON.stringify({ alg: 'ES256', kid: 'gt-unknown', typ: 'JWT' })).toString('base64url')}.${payload}.${signature}`;
    clock += 31_000;
    check(
      'AC#4 刷新后仍未知的 kid 按验签不可用拒绝',
      (await codeOf(() => verifier.verify(unknownKid))) === 'unavailable'
    );

    // 残留窗口：账号删除后，删除前签发的令牌在过期前仍通过本地验签
    await sql(`delete from auth.users where id = '${rotated.user}'`);
    const gone = (await sql(`select count(*) from auth.users where id = '${rotated.user}'`)).stdout.trim() === '0';
    const afterDelete = await verifier.verify(rotated.token).then(
      value => value.sub === rotated.user,
      () => false
    );
    check('AC#6 账号已删除、令牌未过期时仍通过本地验签（残留窗口）', gone && afterDelete);
  } finally {
    await auth.stop();
  }
}

async function hs256Scenario() {
  const auth = await startAuth('hs256', undefined, await freePort());
  try {
    const session = await signUp(auth.origin);
    const header = JSON.parse(Buffer.from(session.token.split('.')[0], 'base64url').toString());
    const secret = createSupabaseJwtVerifier({ rules: { keys: { kind: 'secret', secret: hsSecret }, issuer } });
    const verified = await secret.verify(session.token);
    check(
      'AC#2 GoTrue 以共享密钥签发的 HS256 令牌按共享密钥验签通过',
      header.alg === 'HS256' && verified.sub === session.user
    );
    const jwks = createSupabaseJwtVerifier({
      rules: { keys: { kind: 'jwks', url: `${auth.origin}/.well-known/jwks.json` }, issuer }
    });
    check(
      'AC#2/#3 同一令牌按 JWKS 规则不通过（不回退到共享密钥）',
      (await codeOf(() => jwks.verify(session.token))) === 'invalid'
    );
  } finally {
    await auth.stop();
  }
}

try {
  const sql = await startDatabase();
  await jwksScenario(sql);
  await hs256Scenario();
} finally {
  for (const container of containers) await docker('rm', '-f', container).catch(() => undefined);
  await docker('rm', '-f', db).catch(() => undefined);
  await docker('network', 'rm', network).catch(() => undefined);
}
const failed = checks.filter(item => !item.pass);
console.info(`${checks.length - failed.length}/${checks.length} checks passed`);
if (failed.length) process.exit(1);
