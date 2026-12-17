import assert from 'node:assert/strict';
import { createHmac, createPrivateKey, generateKeyPairSync, randomUUID, sign, webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  accessTokenTtl,
  decodeJwt,
  evaluateAccessToken,
  evaluateCommandEntry,
  evaluateJwks,
  evaluateMail,
  evaluatePostgrest,
  forgeHs256,
  issueAccessToken,
  mailTemplateVariables,
  minMaxRows,
  privateJwkMembers,
  probeCommandEntry,
  probeCommandType,
  signHs256,
  summarizeConfiguration
} from './lib/config-check.mjs';
import { secretValues } from './lib/container-secrets.mjs';
import { apiKey, generateSecrets } from './lib/env.mjs';
import { localRoot } from './lib/paths.mjs';

/**
 * 部署配置的核对（ADMIN-US-270 AC#1，`env-check.mjs` 的 `configuration` 一节）：JWKS 只有公钥、access token 的算法 / kid /
 * 签发者 / 有效期、命令入口拒绝 HS256、PostgREST 的 max-rows 与 Auth 的发信配置。密钥与令牌都按 `lib/env.mjs` 的生成方式现造，
 * 不碰任何部署栈。
 */
const issuer = 'http://127.0.0.1:4500/auth/v1';
const env = generateSecrets();
const signingKey = JSON.parse(env.JWT_KEYS).find(key => key.d);
/** GoTrue 在 `/auth/v1/.well-known/jwks.json` 公开的：只有 ES256 公钥（对称密钥不公开），use sig、key_ops verify。 */
const published = { keys: JSON.parse(env.JWT_JWKS).keys.filter(key => key.kty !== 'oct') };
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');

/** 以 `.env.local` 的 ES256 私钥签一个与 GoTrue 同形的 access token。 */
function es256Token({ header = {}, claims = {} } = {}) {
  const { kty, crv, x, y, d } = signingKey;
  const key = createPrivateKey({ key: { kty, crv, x, y, d }, format: 'jwk' });
  const iat = Math.floor(Date.now() / 1000);
  const body = {
    aud: 'authenticated',
    exp: iat + 900,
    iat,
    iss: issuer,
    sub: randomUUID(),
    email: 'owner@admin-template.local',
    role: 'authenticated',
    session_id: randomUUID(),
    ...claims
  };
  const input = `${encode({ alg: 'ES256', kid: signingKey.kid, typ: 'JWT', ...header })}.${encode(body)}`;
  return `${input}.${sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}
/** 以 WebCrypto 按 HS256 验一个令牌的签名（与命令入口的共享密钥模式同一种算法）。 */
async function hs256Valid(token, secret) {
  const [header, claims, signature] = token.split('.');
  const key = await webcrypto.subtle.importKey(
    'raw',
    Buffer.from(secret, 'utf8'),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify']
  );
  return webcrypto.subtle.verify('HMAC', key, Buffer.from(signature, 'base64url'), Buffer.from(`${header}.${claims}`));
}
/** compose 文件里一个服务的 `environment`（变量名 → 字面值，去掉单引号）。 */
async function composeEnvironment(service) {
  const text = await readFile(path.join(localRoot, 'docker-compose.yml'), 'utf8');
  const start = text.indexOf(`\n  ${service}:\n`);
  assert.ok(start >= 0, `compose 里没有服务 ${service}`);
  const rest = text.slice(start + 1);
  const end = rest.search(/\n {2}[a-z][\w-]*:\s*\n/);
  const block = end < 0 ? rest : rest.slice(0, end);
  return Object.fromEntries(
    [...block.matchAll(/^ {6}([A-Z][A-Z0-9_]*): ?(.*)$/gm)].map(([, name, value]) => [
      name,
      value.replace(/^'(.*)'$/, '$1')
    ])
  );
}

describe('公开的 JWKS 只有非对称签名公钥', () => {
  it('GoTrue 公开的 ES256 公钥：通过，报告只写类型、算法、kid 与成员名，不写分量的值', () => {
    const result = evaluateJwks(200, published);
    assert.equal(result.ok, true, result.problems.join('；'));
    assert.deepEqual(result.kids, [signingKey.kid]);
    assert.deepEqual(result.observed, {
      status: 200,
      keys: [
        {
          kid: signingKey.kid,
          kty: 'EC',
          alg: 'ES256',
          crv: 'P-256',
          use: 'sig',
          members: ['alg', 'crv', 'key_ops', 'kid', 'kty', 'use', 'x', 'y']
        }
      ]
    });
    const text = JSON.stringify(result.observed);
    assert.ok(!text.includes(signingKey.x) && !text.includes(signingKey.y));
  });
  it('PostgREST / Realtime 用的那份 JWKS（另带 HS256 对称密钥）不能公开：oct 不是公钥，k 是私钥分量', () => {
    const result = evaluateJwks(200, JSON.parse(env.JWT_JWKS));
    assert.equal(result.ok, false);
    assert.deepEqual(result.problems, [
      'JWKS 里的第 2 把密钥不是 ES256 / RS256 公钥：kty oct，alg HS256',
      'JWKS 里的第 2 把密钥带私钥分量：k'
    ]);
  });
  it('带私钥分量 d 的签名密钥（JWT_KEYS 里那一把）不通过', () => {
    const result = evaluateJwks(200, { keys: [signingKey] });
    assert.equal(result.ok, false);
    assert.deepEqual(result.problems, [`JWKS 里的密钥（kid ${signingKey.kid}）带私钥分量：d`]);
  });
  it('RS256 公钥通过；RSA 私钥的 d、p、q、dp、dq、qi 一个个列出', () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const rsaPublic = { ...publicKey.export({ format: 'jwk' }), kid: 'rsa-1', alg: 'RS256', use: 'sig' };
    assert.equal(evaluateJwks(200, { keys: [...published.keys, rsaPublic] }).ok, true);
    const rsaPrivate = { ...privateKey.export({ format: 'jwk' }), kid: 'rsa-2', alg: 'RS256' };
    assert.deepEqual(evaluateJwks(200, { keys: [rsaPrivate] }).problems, [
      'JWKS 里的密钥（kid rsa-2）带私钥分量：d、p、q、dp、dq、qi'
    ]);
  });
  it('私钥分量的清单含对称密钥的 k 与多素数 RSA 的 oth', () => {
    assert.deepEqual([...privateJwkMembers], ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k']);
    const [ec] = published.keys;
    assert.deepEqual(evaluateJwks(200, { keys: [{ ...ec, oth: [] }] }).problems, [
      `JWKS 里的密钥（kid ${ec.kid}）带私钥分量：oth`
    ]);
  });
  it('类型与算法必须配对：EC 配 RS256、RSA 配 ES256、没有 alg、未知类型都不通过', () => {
    const [ec] = published.keys;
    for (const key of [
      { ...ec, alg: 'RS256' },
      { ...ec, kty: 'RSA' },
      { ...ec, alg: undefined },
      { ...ec, kty: 'OKP', alg: 'EdDSA' },
      { ...ec, kty: 'constructor', alg: undefined }
    ]) {
      const result = evaluateJwks(200, { keys: [JSON.parse(JSON.stringify(key))] });
      assert.equal(result.ok, false, JSON.stringify(key));
      assert.match(result.problems[0], /不是 ES256 \/ RS256 公钥/);
    }
  });
  it('接口没回 200、没有 keys 数组、keys 为空、某一项不是对象，都不通过', () => {
    assert.deepEqual(evaluateJwks(401, null).problems, ['JWKS 接口（不带 apikey）返回 401']);
    assert.deepEqual(evaluateJwks(200, { jwks: [] }).problems, ['JWKS 响应里没有 keys 数组']);
    assert.deepEqual(evaluateJwks(200, []).problems, ['JWKS 响应里没有 keys 数组']);
    assert.deepEqual(evaluateJwks(200, { keys: [] }).problems, ['JWKS 里没有任何公钥']);
    const mixed = evaluateJwks(200, { keys: [...published.keys, 'k'] });
    assert.equal(mixed.ok, false);
    assert.deepEqual(mixed.problems, ['JWKS 里的第 2 项不是 JWK 对象']);
    assert.deepEqual(mixed.kids, [signingKey.kid]);
  });
});

describe('GoTrue 签发的 access token', () => {
  const expected = { kids: [signingKey.kid], issuer };

  it('ES256、kid 在 JWKS 里、签发者是网关的 /auth/v1、有效期 900 秒：通过，报告不含 sub 与令牌本身', () => {
    const token = es256Token();
    const result = evaluateAccessToken(token, expected);
    assert.equal(result.ok, true, result.problems.join('；'));
    assert.deepEqual(result.observed, {
      alg: 'ES256',
      kid: signingKey.kid,
      kidInJwks: true,
      iss: issuer,
      ttlSeconds: 900
    });
    const text = JSON.stringify(result);
    assert.ok(!text.includes(token) && !text.includes(decodeJwt(token).claims.sub));
  });
  it('有效期的两端（600、900 秒）都算在内；599、901、3600 秒不通过', () => {
    const ttl = seconds => {
      const iat = 1_800_000_000;
      return evaluateAccessToken(es256Token({ claims: { iat, exp: iat + seconds } }), expected);
    };
    assert.deepEqual([accessTokenTtl.min, accessTokenTtl.max], [600, 900]);
    assert.equal(ttl(600).ok, true);
    assert.equal(ttl(900).ok, true);
    for (const seconds of [599, 901, 3600]) {
      const result = ttl(seconds);
      assert.equal(result.ok, false);
      assert.deepEqual(result.problems, [`access token 有效期 ${seconds} 秒，不在 600～900 秒之间`]);
    }
  });
  it('没有 iat 或 exp 时有效期记为 null，不通过', () => {
    for (const claims of [{ iat: undefined }, { exp: undefined }, { exp: '900' }]) {
      const result = evaluateAccessToken(es256Token({ claims }), expected);
      assert.equal(result.observed.ttlSeconds, null);
      assert.deepEqual(result.problems, ['access token 有效期 null 秒，不在 600～900 秒之间']);
    }
  });
  it('算法不是 ES256（含 HS256 与 RS256）不通过', () => {
    for (const alg of ['HS256', 'RS256']) {
      const result = evaluateAccessToken(es256Token({ header: { alg } }), expected);
      assert.equal(result.observed.alg, alg);
      assert.deepEqual(result.problems, [`access token 不是以 ES256 签发的（alg ${alg}）`]);
    }
  });
  it('kid 不在 JWKS 里或没有 kid 都不通过', () => {
    const unknown = evaluateAccessToken(es256Token({ header: { kid: 'rotated-away' } }), expected);
    assert.equal(unknown.observed.kidInJwks, false);
    assert.deepEqual(unknown.problems, ['access token 的 kid（rotated-away）不在公开的 JWKS 里']);
    const missing = evaluateAccessToken(es256Token({ header: { kid: undefined } }), expected);
    assert.equal(missing.observed.kid, null);
    assert.deepEqual(missing.problems, ['access token 的 kid（null）不在公开的 JWKS 里']);
    // JWKS 本身取不到时 kid 列表为空，令牌这一项同样不通过
    assert.equal(evaluateAccessToken(es256Token(), { kids: [], issuer }).ok, false);
  });
  it('签发者不一致（结尾多一个斜杠、旧式的 supabase、没有 iss）不通过', () => {
    for (const iss of [`${issuer}/`, 'supabase', undefined]) {
      const result = evaluateAccessToken(es256Token({ claims: { iss } }), expected);
      assert.equal(result.ok, false);
      assert.deepEqual(result.problems, [`access token 的签发者是 ${iss ?? null}，应是 ${issuer}`]);
    }
  });
  it('不是三段的 JWS、某段不是 JSON 对象：解码即报错', () => {
    assert.throws(() => decodeJwt('a.b'), /三段/);
    assert.throws(() => decodeJwt(`${encode([1])}.${encode({})}.x`), /不是 JSON 对象/);
    assert.throws(() => decodeJwt(`${encode({ alg: 'ES256' })}.${encode(null)}.x`), /不是 JSON 对象/);
    assert.throws(() => decodeJwt('not-json.e30.x'));
  });
});

describe('以共享密钥另签的 HS256 令牌', () => {
  it('与 lib/env.mjs 签 API key 的编码逐字节相同（GoTrue、PostgREST 接受的就是这种 HS256）', () => {
    const now = 1_800_000_000;
    for (const role of ['anon', 'service_role'])
      assert.equal(
        signHs256({ role, iss: 'supabase', iat: now, exp: now + 10 * 365 * 86400 }, env.JWT_SECRET),
        apiKey(role, env.JWT_SECRET, now)
      );
  });
  it('签名与 node:crypto 的 HMAC-SHA256 一致', () => {
    const [header, claims, signature] = signHs256({ a: 1 }, 'secret').split('.');
    assert.equal(signature, createHmac('sha256', 'secret').update(`${header}.${claims}`).digest('base64url'));
  });
  it('签名用共享密钥的 UTF-8 字节，WebCrypto 按 HS256 验得过；换一把密钥验不过', async () => {
    const token = signHs256({ sub: 'x' }, env.JWT_SECRET, 'kid-1');
    assert.deepEqual(decodeJwt(token).header, { alg: 'HS256', typ: 'JWT', kid: 'kid-1' });
    assert.equal(await hs256Valid(token, env.JWT_SECRET), true);
    assert.equal(await hs256Valid(token, `${env.JWT_SECRET}x`), false);
  });
  it('伪造令牌与 GoTrue 的原令牌只差算法与签名：声明逐项相同、kid 不变', async () => {
    const original = es256Token();
    const forged = forgeHs256(original, env.JWT_SECRET);
    assert.deepEqual(decodeJwt(forged).header, { alg: 'HS256', typ: 'JWT', kid: signingKey.kid });
    assert.deepEqual(decodeJwt(forged).claims, decodeJwt(original).claims);
    assert.equal(await hs256Valid(forged, env.JWT_SECRET), true);
    assert.notEqual(forged, original);
  });
  it('原令牌没有 kid 时伪造令牌也不带 kid（旧式 HS256 令牌的样子）', () => {
    const forged = forgeHs256(es256Token({ header: { kid: undefined } }), env.JWT_SECRET);
    assert.deepEqual(decodeJwt(forged).header, { alg: 'HS256', typ: 'JWT' });
  });
});

describe('命令入口拒绝 HS256 令牌', () => {
  const accepted = { status: 409, error: 'invalid' };
  const rejected = { status: 401, error: 'unauthenticated' };

  it('HS256 回 401 unauthenticated、原令牌回 409 invalid（过了验签、在解析命令时被拒）：通过', () => {
    const result = evaluateCommandEntry({ hs256: rejected, es256: accepted });
    assert.equal(result.ok, true, result.problems.join('；'));
    assert.deepEqual(result.observed, { hs256: rejected, es256: accepted });
  });
  it('HS256 令牌被收下（与原令牌同样走到解析命令）不通过', () => {
    const result = evaluateCommandEntry({ hs256: accepted, es256: accepted });
    assert.deepEqual(result.problems, ['命令入口没有拒绝 HS256 令牌：409 invalid']);
  });
  it('401 不是命令入口自己的 unauthenticated（例如网关或运行时回的）不算', () => {
    const result = evaluateCommandEntry({ hs256: { status: 401, error: null }, es256: accepted });
    assert.deepEqual(result.problems, ['命令入口没有拒绝 HS256 令牌：401 null']);
  });
  it('原令牌也被 401 拒绝（命令入口拒绝一切令牌）或 503（取不到 JWKS）时，HS256 的 401 不能作数', () => {
    for (const es256 of [rejected, { status: 503, error: 'unavailable' }, { status: 200, error: null }]) {
      const result = evaluateCommandEntry({ hs256: rejected, es256 });
      assert.equal(result.ok, false);
      assert.match(result.problems[0], new RegExp(`应答不是 409 invalid.*：${es256.status} ${es256.error}$`));
    }
  });
});

describe('PostgREST 的 max-rows', () => {
  it('compose 里配置的 1000 通过；恰好 500 也通过', async () => {
    const rest = await composeEnvironment('rest');
    assert.equal(rest.PGRST_DB_MAX_ROWS, '1000');
    assert.deepEqual(evaluatePostgrest(rest), { ok: true, observed: { PGRST_DB_MAX_ROWS: '1000' }, problems: [] });
    assert.equal(minMaxRows, 500);
    assert.equal(evaluatePostgrest({ PGRST_DB_MAX_ROWS: '500' }).ok, true);
  });
  it('小于 500、不是十进制整数、空值或没配置都不通过；没配置时报告里记 null', () => {
    for (const value of ['499', '0', '1e3', '1000.5', ' 1000', '', '-1000'])
      assert.equal(evaluatePostgrest({ PGRST_DB_MAX_ROWS: value }).ok, false, value);
    const missing = evaluatePostgrest({});
    assert.deepEqual(missing.observed, { PGRST_DB_MAX_ROWS: null });
    assert.deepEqual(missing.problems, ['PostgREST 的 max-rows（PGRST_DB_MAX_ROWS=undefined）不是不小于 500 的整数']);
  });
});

describe('Auth 的发信配置', () => {
  it('web 从本地运行目录只读挂载邮件模板，检出分支时挂载不会失效', async () => {
    const compose = await readFile(path.join(localRoot, 'docker-compose.yml'), 'utf8');
    assert.ok(
      compose.includes('      - ./.state/templates:/srv/templates:ro\n'),
      '邮件模板必须从 .state/templates 挂载'
    );
  });
  it('模板变量的清单与 compose 里 auth 服务配置的 GOTRUE_MAILER_TEMPLATES_* 逐个相同', async () => {
    const auth = await composeEnvironment('auth');
    const templates = Object.keys(auth).filter(name => name.startsWith('GOTRUE_MAILER_TEMPLATES_'));
    assert.deepEqual([...mailTemplateVariables].sort(), templates.sort());
  });
  it('compose 里的配置通过：SMTP 发往本地收件服务、两个模板都配置、不自动确认邮箱；报告原样记下这些值', async () => {
    const result = evaluateMail(await composeEnvironment('auth'));
    assert.equal(result.ok, true, result.problems.join('；'));
    assert.deepEqual(result.observed, {
      GOTRUE_SMTP_HOST: 'mail',
      GOTRUE_MAILER_TEMPLATES_MAGIC_LINK: 'http://web:8080/magic-link.html',
      GOTRUE_MAILER_TEMPLATES_CONFIRMATION: 'http://web:8080/confirmation.html',
      GOTRUE_MAILER_AUTOCONFIRM: 'false'
    });
  });
  it('没有 SMTP 主机、某个模板为空或没配置、自动确认邮箱或没配置该开关，都逐条列出', async () => {
    const auth = await composeEnvironment('auth');
    const result = evaluateMail({
      ...auth,
      GOTRUE_SMTP_HOST: undefined,
      GOTRUE_MAILER_TEMPLATES_MAGIC_LINK: ' ',
      GOTRUE_MAILER_TEMPLATES_CONFIRMATION: undefined,
      GOTRUE_MAILER_AUTOCONFIRM: 'true'
    });
    assert.equal(result.ok, false);
    assert.deepEqual(result.problems, [
      'Auth 没有配置 SMTP 主机（GOTRUE_SMTP_HOST）',
      'Auth 没有配置邮件模板 GOTRUE_MAILER_TEMPLATES_MAGIC_LINK',
      'Auth 没有配置邮件模板 GOTRUE_MAILER_TEMPLATES_CONFIRMATION',
      'Auth 的 GOTRUE_MAILER_AUTOCONFIRM 是 true，应为 false'
    ]);
    assert.equal(result.observed.GOTRUE_SMTP_HOST, null);
    const unset = evaluateMail({ ...auth, GOTRUE_MAILER_AUTOCONFIRM: undefined });
    assert.deepEqual(unset.problems, ['Auth 的 GOTRUE_MAILER_AUTOCONFIRM 是 undefined，应为 false']);
  });
});

describe('汇成报告的 configuration 一节', () => {
  async function report(overrides = {}) {
    const token = es256Token();
    const jwks = evaluateJwks(200, published);
    return summarizeConfiguration({
      jwks,
      accessToken: evaluateAccessToken(token, { kids: jwks.kids, issuer }),
      commandEntry: evaluateCommandEntry({
        hs256: { status: 401, error: 'unauthenticated' },
        es256: { status: 409, error: 'invalid' }
      }),
      postgrest: evaluatePostgrest(await composeEnvironment('rest')),
      mail: evaluateMail(await composeEnvironment('auth')),
      ...overrides
    });
  }

  it('每项一个布尔结论，名字固定；全部通过时没有问题', async () => {
    const { configuration, problems } = await report();
    assert.deepEqual(configuration.checks, {
      jwksPublicOnly: true,
      accessToken: true,
      commandEntryRejectsHs256: true,
      postgrestMaxRows: true,
      mail: true
    });
    assert.deepEqual(Object.keys(configuration), [
      'checks',
      'jwks',
      'accessToken',
      'commandEntry',
      'postgrest',
      'mail'
    ]);
    assert.deepEqual(problems, []);
  });
  it('任一项不通过：对应的结论为 false，问题按五项的顺序并进列表', async () => {
    const { configuration, problems } = await report({
      jwks: evaluateJwks(200, JSON.parse(env.JWT_JWKS)),
      postgrest: evaluatePostgrest({ PGRST_DB_MAX_ROWS: '100' })
    });
    assert.equal(configuration.checks.jwksPublicOnly, false);
    assert.equal(configuration.checks.postgrestMaxRows, false);
    assert.equal(configuration.checks.mail, true);
    assert.equal(problems.length, 3);
    assert.match(problems[0], /JWKS/);
    assert.match(problems[2], /max-rows/);
  });
  it('报告里没有任何密钥原值（含 ES256 私钥分量与 JWK 编码的共享密钥）、令牌与公钥分量', async () => {
    const token = es256Token();
    const forged = forgeHs256(token, env.JWT_SECRET);
    const jwks = evaluateJwks(200, published);
    const { configuration } = await report({
      accessToken: evaluateAccessToken(token, { kids: jwks.kids, issuer })
    });
    const text = JSON.stringify(configuration);
    for (const [name, value] of secretValues(env)) assert.ok(!text.includes(value), `报告里有 ${name} 的值`);
    for (const value of [env.ANON_KEY, token, forged, signingKey.x, signingKey.y]) assert.ok(!text.includes(value));
  });
});

describe('经 HTTP 登录与探测命令入口（替身）', () => {
  const supabaseUrl = 'http://127.0.0.1:4500';
  const email = 'owner@admin-template.local';
  const target = { supabaseUrl, anonKey: env.ANON_KEY, serviceKey: env.SERVICE_ROLE_KEY, email };

  /** GoTrue 的替身：`POST /auth/v1/admin/generate_link`（应答把验证码平铺在顶层）与 `POST /auth/v1/verify`。 */
  function gotrue({ linkStatus = 200, link = { email_otp: '493817' }, verifyStatus = 200, session } = {}) {
    const calls = [];
    const fetcher = async (input, init = {}) => {
      const url = new URL(input);
      calls.push({ method: init.method, path: url.pathname, headers: init.headers, body: JSON.parse(init.body) });
      if (url.pathname === '/auth/v1/admin/generate_link')
        return Response.json({ id: 'user-1', email, ...link }, { status: linkStatus });
      if (url.pathname === '/auth/v1/verify')
        return Response.json(session ?? { access_token: 'the-access-token', token_type: 'bearer' }, {
          status: verifyStatus
        });
      throw new Error(`未预期的请求：${url.pathname}`);
    };
    return { fetcher, calls };
  }

  it('管理接口（service key）签出验证码，再以 anon key 按 type email 提交，返回 access token', async () => {
    const server = gotrue();
    assert.equal(await issueAccessToken(server.fetcher, target), 'the-access-token');
    assert.deepEqual(server.calls, [
      {
        method: 'POST',
        path: '/auth/v1/admin/generate_link',
        headers: {
          'content-type': 'application/json',
          apikey: env.SERVICE_ROLE_KEY,
          authorization: `Bearer ${env.SERVICE_ROLE_KEY}`
        },
        body: { type: 'magiclink', email }
      },
      {
        method: 'POST',
        path: '/auth/v1/verify',
        headers: { 'content-type': 'application/json', apikey: env.ANON_KEY, authorization: `Bearer ${env.ANON_KEY}` },
        body: { type: 'email', email, token: '493817' }
      }
    ]);
  });
  it('任一步失败即抛错，错误里只有步骤与状态，不带密钥与验证码', async () => {
    const leaks = error => [env.SERVICE_ROLE_KEY, env.ANON_KEY, '493817'].some(value => error.message.includes(value));
    await assert.rejects(issueAccessToken(gotrue({ linkStatus: 401 }).fetcher, target), error => {
      assert.equal(error.message, 'Auth 管理接口签发验证码失败：HTTP 401');
      return !leaks(error);
    });
    await assert.rejects(issueAccessToken(gotrue({ link: {} }).fetcher, target), /应答里没有验证码/);
    await assert.rejects(issueAccessToken(gotrue({ verifyStatus: 403 }).fetcher, target), error => {
      assert.equal(error.message, '验证码登录失败：HTTP 403');
      return !leaks(error);
    });
    await assert.rejects(issueAccessToken(gotrue({ session: { user: {} } }).fetcher, target), /没有 access token/);
  });
  it('探测命令与 lib/clients.mjs 的 command 同一个地址与请求头，命令类型不受支持，返回状态与错误码', async () => {
    const requests = [];
    const fetcher = async (input, init) => {
      requests.push({ url: input, ...init, body: JSON.parse(init.body) });
      return Response.json(
        { error: 'unauthenticated', message: '会话已失效，请重新登录', details: {} },
        { status: 401 }
      );
    };
    const functionUrl = 'http://127.0.0.1:4500/functions/v1/admin-collaboration';
    const workspace = { teamId: 'admin-template-local', appId: 'assets' };
    const result = await probeCommandEntry(fetcher, { functionUrl, workspace, token: 'forged' });
    assert.deepEqual(result, { status: 401, error: 'unauthenticated' });
    const [request] = requests;
    assert.equal(request.url, `${functionUrl}/workspaces/admin-template-local/assets/commands`);
    assert.equal(request.method, 'POST');
    assert.deepEqual(request.headers, { authorization: 'Bearer forged', 'content-type': 'application/json' });
    assert.equal(request.body.type, probeCommandType);
    assert.match(request.body.operationId, /^[0-9a-f-]{36}$/);
  });
  it('响应体不是 JSON 或没有错误码时错误码记为 null', async () => {
    const target = { functionUrl: 'http://x', workspace: { teamId: 't', appId: 'a' }, token: 't' };
    const text = async () => new Response('Bad Gateway', { status: 502 });
    assert.deepEqual(await probeCommandEntry(text, target), { status: 502, error: null });
    const array = async () => Response.json([{ error: 'x' }], { status: 409 });
    assert.deepEqual(await probeCommandEntry(array, target), { status: 409, error: null });
  });
});
