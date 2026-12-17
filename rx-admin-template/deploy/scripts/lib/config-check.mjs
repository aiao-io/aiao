/**
 * 部署配置的核对（ADMIN-US-270 AC#1，`env-check.mjs` 的 `configuration` 一节用）：公开的 JWKS 只有非对称签名公钥、
 * GoTrue 签发的 access token 的算法 / kid / 签发者 / 有效期、命令入口拒绝 HS256 令牌、PostgREST 的 max-rows、Auth 的发信配置。
 * 这里只有判定逻辑与两个经注入的 fetch 访问部署栈的小函数（单测注入替身），读容器环境与写报告在 `env-check.mjs`。
 * 判定结果统一是 `{ ok, observed, problems }`：`observed` 进验收报告，只放公开的值（算法、kid、地址、数字），不放令牌与密钥；
 * `problems` 是给人看的一行说明。
 */
import { createHmac, randomUUID } from 'node:crypto';

/** 私钥分量：JWK 里出现任何一个就不是公钥（EC 的 d；RSA 的 d、p、q、dp、dq、qi、oth；对称密钥的 k）。 */
export const privateJwkMembers = Object.freeze(['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k']);
/** 公开 JWKS 允许的密钥类型与它对应的算法：只有非对称签名公钥（与命令入口接受的 ES256 / RS256 一致）。 */
const publicKeyAlgorithms = new Map([
  ['EC', 'ES256'],
  ['RSA', 'RS256']
]);
/** access token 有效期（秒）的允许范围：生产计划 10～15 分钟。 */
export const accessTokenTtl = Object.freeze({ min: 600, max: 900 });
/** PostgREST 的 max-rows 下限：读取按 500 行一页（托管 Supabase 默认 1000）。 */
export const minMaxRows = 500;
/** Auth 容器里的邮件模板变量：与 `deploy/local/docker-compose.yml` 的 auth 服务逐个对应（单测对着 compose 文件核对）。 */
export const mailTemplateVariables = Object.freeze([
  'GOTRUE_MAILER_TEMPLATES_MAGIC_LINK',
  'GOTRUE_MAILER_TEMPLATES_CONFIRMATION'
]);
/**
 * 探测命令入口用的命令类型：不是任何受支持的操作。令牌通过验签时命令入口按 `invalid`（409）拒绝，不会写入任何东西；
 * 即使伪造的令牌被误收，同样什么也不写。
 */
export const probeCommandType = 'env-check-probe';

/** @param {unknown} value */
const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);
/** @param {unknown} value */
const filled = value => typeof value === 'string' && value.trim() !== '';
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');

/**
 * 不验签地解出 JWS 紧凑格式令牌的头部与载荷。不是三段、某段不是 JSON 对象时抛错。
 * @param {string} token
 * @returns {{ header: Record<string, unknown>, claims: Record<string, unknown> }}
 */
export function decodeJwt(token) {
  const parts = String(token).split('.');
  if (parts.length !== 3) throw new Error('令牌不是 JWS 紧凑格式（三段）');
  const [header, claims] = parts.slice(0, 2).map(part => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')));
  if (!isObject(header) || !isObject(claims)) throw new Error('令牌的头部或载荷不是 JSON 对象');
  return { header, claims };
}

/**
 * 以 HS256 共享密钥签一个令牌（密钥按字符串的 UTF-8 字节，与 GoTrue 和 `lib/env.mjs` 的 `apiKey` 相同）。
 * 头部是 `{ alg: 'HS256', typ: 'JWT' }`，给了 `kid` 时另带 kid。
 * @param {Record<string, unknown>} claims
 * @param {string} secret
 * @param {string} [kid]
 * @returns {string}
 */
export function signHs256(claims, secret, kid) {
  const header = { alg: 'HS256', typ: 'JWT', ...(kid === undefined ? {} : { kid }) };
  const input = `${encode(header)}.${encode(claims)}`;
  return `${input}.${createHmac('sha256', secret).update(input).digest('base64url')}`;
}

/**
 * 把一个 access token 原样的声明（sub、role、aud、iss、iat、exp……）与 kid 改用共享密钥签成 HS256：与被接受的令牌只差算法与签名，
 * 命令入口据此只能因为算法拒绝它。
 * @param {string} token GoTrue 签发的 access token
 * @param {string} secret `.env.local` 的 `JWT_SECRET`
 * @returns {string}
 */
export function forgeHs256(token, secret) {
  const { header, claims } = decodeJwt(token);
  return signHs256(claims, secret, typeof header.kid === 'string' ? header.kid : undefined);
}

/** JWKS 里一项的公开描述：只写类型、算法、kid 与成员名，不写分量的值。 */
function describeKey(key) {
  if (!isObject(key)) return { kid: null, kty: null, alg: null, crv: null, use: null, members: [] };
  const pick = name => (typeof key[name] === 'string' ? key[name] : null);
  return {
    kid: pick('kid'),
    kty: pick('kty'),
    alg: pick('alg'),
    crv: pick('crv'),
    use: pick('use'),
    members: Object.keys(key).sort()
  };
}

/** 一把公开密钥的问题：不是 JWK 对象、不是 ES256 / RS256 公钥，或带私钥分量。 */
function keyProblems(key, index) {
  if (!isObject(key)) return [`JWKS 里的第 ${index + 1} 项不是 JWK 对象`];
  const { kid, kty, alg } = describeKey(key);
  const name = kid === null ? `第 ${index + 1} 把密钥` : `密钥（kid ${kid}）`;
  const problems = [];
  if (publicKeyAlgorithms.get(kty ?? '') !== alg)
    problems.push(`JWKS 里的${name}不是 ES256 / RS256 公钥：kty ${kty}，alg ${alg}`);
  const secrets = privateJwkMembers.filter(member => Object.hasOwn(key, member));
  if (secrets.length) problems.push(`JWKS 里的${name}带私钥分量：${secrets.join('、')}`);
  return problems;
}

/**
 * 公开的 JWKS 只有非对称签名公钥：接口回 200，`keys` 是非空数组，每一项都是 kty EC + alg ES256 或 kty RSA + alg RS256，
 * 且不带任何私钥分量（{@link privateJwkMembers}，含对称密钥的 k）。
 * @param {number} status JWKS 接口的 HTTP 状态
 * @param {unknown} body 响应体（非 200 时传 null）
 * @returns {{ ok: boolean, observed: { status: number, keys: object[] }, kids: string[], problems: string[] }}
 */
export function evaluateJwks(status, body) {
  const keys = isObject(body) && Array.isArray(body.keys) ? body.keys : undefined;
  const observed = { status, keys: (keys ?? []).map(describeKey) };
  const kids = observed.keys.map(key => key.kid).filter(kid => kid !== null);
  const problems = [];
  if (status !== 200) problems.push(`JWKS 接口（不带 apikey）返回 ${status}`);
  else if (!keys) problems.push('JWKS 响应里没有 keys 数组');
  else if (!keys.length) problems.push('JWKS 里没有任何公钥');
  problems.push(...(keys ?? []).flatMap(keyProblems));
  return { ok: problems.length === 0, observed, kids, problems };
}

/**
 * GoTrue 签发的 access token：头部 alg 是 ES256、kid 在公开的 JWKS 里，载荷的 iss 是网关的 `/auth/v1`，
 * 有效期 `exp - iat` 在 {@link accessTokenTtl} 之内（含两端）。只解码、不验签（验签由命令入口与 PostgREST 负责）。
 * @param {string} token
 * @param {{ kids: readonly string[], issuer: string }} expected JWKS 里的 kid 与期望的签发者
 * @returns {{ ok: boolean, observed: { alg: unknown, kid: unknown, kidInJwks: boolean, iss: unknown, ttlSeconds: number | null }, problems: string[] }}
 */
export function evaluateAccessToken(token, { kids, issuer }) {
  const { header, claims } = decodeJwt(token);
  const timed = Number.isFinite(claims.exp) && Number.isFinite(claims.iat);
  const observed = {
    alg: header.alg ?? null,
    kid: header.kid ?? null,
    kidInJwks: typeof header.kid === 'string' && kids.includes(header.kid),
    iss: claims.iss ?? null,
    ttlSeconds: timed ? claims.exp - claims.iat : null
  };
  const problems = [];
  if (observed.alg !== 'ES256') problems.push(`access token 不是以 ES256 签发的（alg ${observed.alg}）`);
  if (!observed.kidInJwks) problems.push(`access token 的 kid（${observed.kid}）不在公开的 JWKS 里`);
  if (observed.iss !== issuer) problems.push(`access token 的签发者是 ${observed.iss}，应是 ${issuer}`);
  const ttl = observed.ttlSeconds;
  if (ttl === null || ttl < accessTokenTtl.min || ttl > accessTokenTtl.max)
    problems.push(`access token 有效期 ${ttl} 秒，不在 ${accessTokenTtl.min}～${accessTokenTtl.max} 秒之间`);
  return { ok: problems.length === 0, observed, problems };
}

/**
 * 命令入口拒绝 HS256 令牌：同一条探测命令，HS256 伪造令牌回 401 `unauthenticated`；GoTrue 签发的原令牌回 409 `invalid`
 * （通过了验签、在解析命令时才被拒），证明 401 只因为算法，而不是命令入口拒绝一切令牌。
 * @param {{ hs256: { status: number, error: string | null }, es256: { status: number, error: string | null } }} observed
 * @returns {{ ok: boolean, observed: typeof observed, problems: string[] }}
 */
export function evaluateCommandEntry(observed) {
  const { hs256, es256 } = observed;
  const problems = [];
  if (hs256.status !== 401 || hs256.error !== 'unauthenticated')
    problems.push(`命令入口没有拒绝 HS256 令牌：${hs256.status} ${hs256.error}`);
  if (es256.status !== 409 || es256.error !== 'invalid')
    problems.push(
      `命令入口对 GoTrue 签发的 ES256 令牌的应答不是 409 invalid（验签没通过或命令入口异常）：${es256.status} ${es256.error}`
    );
  return { ok: problems.length === 0, observed, problems };
}

/**
 * PostgREST 的 max-rows：rest 容器的 `PGRST_DB_MAX_ROWS` 是不小于 {@link minMaxRows} 的整数（没配置即不通过）。
 * @param {Record<string, string>} variables rest 容器的环境变量
 * @returns {{ ok: boolean, observed: { PGRST_DB_MAX_ROWS: string | null }, problems: string[] }}
 */
export function evaluatePostgrest(variables) {
  const value = variables.PGRST_DB_MAX_ROWS;
  const ok = typeof value === 'string' && /^\d+$/.test(value) && Number(value) >= minMaxRows;
  const problems = ok ? [] : [`PostgREST 的 max-rows（PGRST_DB_MAX_ROWS=${value}）不是不小于 ${minMaxRows} 的整数`];
  return { ok, observed: { PGRST_DB_MAX_ROWS: value ?? null }, problems };
}

/**
 * Auth 的发信配置：SMTP 主机已配置，{@link mailTemplateVariables} 的每个模板都已配置，`GOTRUE_MAILER_AUTOCONFIRM` 是 'false'
 * （新邮箱必须收信验证）。这些值都不是密钥（主机名、模板地址与开关），原样记进报告。
 * @param {Record<string, string>} variables auth 容器的环境变量
 * @returns {{ ok: boolean, observed: Record<string, string | null>, problems: string[] }}
 */
export function evaluateMail(variables) {
  const names = ['GOTRUE_SMTP_HOST', ...mailTemplateVariables, 'GOTRUE_MAILER_AUTOCONFIRM'];
  const observed = Object.fromEntries(names.map(name => [name, variables[name] ?? null]));
  const problems = [];
  if (!filled(variables.GOTRUE_SMTP_HOST)) problems.push('Auth 没有配置 SMTP 主机（GOTRUE_SMTP_HOST）');
  for (const name of mailTemplateVariables)
    if (!filled(variables[name])) problems.push(`Auth 没有配置邮件模板 ${name}`);
  if (variables.GOTRUE_MAILER_AUTOCONFIRM !== 'false')
    problems.push(`Auth 的 GOTRUE_MAILER_AUTOCONFIRM 是 ${variables.GOTRUE_MAILER_AUTOCONFIRM}，应为 false`);
  return { ok: problems.length === 0, observed, problems };
}

/** @typedef {{ ok: boolean, observed: object, problems: string[] }} Evaluation 一项核对的判定结果 */

/**
 * 五项核对汇成验收报告的 `configuration` 一节：`checks` 是每项的布尔结论（`jwksPublicOnly`、`accessToken`、
 * `commandEntryRejectsHs256`、`postgrestMaxRows`、`mail`），其余是各项观察到的公开值；`problems` 并进报告的问题列表。
 * @param {{ jwks: Evaluation, accessToken: Evaluation, commandEntry: Evaluation, postgrest: Evaluation, mail: Evaluation }} results
 * @returns {{ configuration: { checks: Record<string, boolean> } & Record<string, object>, problems: string[] }}
 */
export function summarizeConfiguration(results) {
  const { jwks, accessToken, commandEntry, postgrest, mail } = results;
  return {
    configuration: {
      checks: {
        jwksPublicOnly: jwks.ok,
        accessToken: accessToken.ok,
        commandEntryRejectsHs256: commandEntry.ok,
        postgrestMaxRows: postgrest.ok,
        mail: mail.ok
      },
      jwks: jwks.observed,
      accessToken: accessToken.observed,
      commandEntry: commandEntry.observed,
      postgrest: postgrest.observed,
      mail: mail.observed
    },
    problems: [jwks, accessToken, commandEntry, postgrest, mail].flatMap(result => result.problems)
  };
}

/**
 * 以真实的验证码登录一个已有账号，返回 access token：Auth 管理接口（service key）签出验证码
 * （`POST /auth/v1/admin/generate_link`，type magiclink，不发信），再以 anon key 提交（`POST /auth/v1/verify`，type email）。
 * 与 `lib/clients.mjs` 的 `signIn` 走同一条路，只是不经 supabase-js，因而不依赖协作包的服务端构建产物。任一步失败即抛错，
 * 错误里只有步骤与 HTTP 状态，不带验证码与令牌。
 * @param {(url: string, init?: RequestInit) => Promise<Response>} fetcher 带超时的 fetch（单测注入替身）
 * @param {{ supabaseUrl: string, anonKey: string, serviceKey: string, email: string }} target
 * @returns {Promise<string>}
 */
export async function issueAccessToken(fetcher, { supabaseUrl, anonKey, serviceKey, email }) {
  const json = { 'content-type': 'application/json' };
  const link = await fetcher(`${supabaseUrl}/auth/v1/admin/generate_link`, {
    method: 'POST',
    headers: { ...json, apikey: serviceKey, authorization: `Bearer ${serviceKey}` },
    body: JSON.stringify({ type: 'magiclink', email })
  });
  if (!link.ok) throw new Error(`Auth 管理接口签发验证码失败：HTTP ${link.status}`);
  const otp = (await link.json()).email_otp;
  if (!filled(otp)) throw new Error('Auth 管理接口的应答里没有验证码（email_otp）');
  const verified = await fetcher(`${supabaseUrl}/auth/v1/verify`, {
    method: 'POST',
    headers: { ...json, apikey: anonKey, authorization: `Bearer ${anonKey}` },
    body: JSON.stringify({ type: 'email', email, token: otp })
  });
  if (!verified.ok) throw new Error(`验证码登录失败：HTTP ${verified.status}`);
  const token = (await verified.json()).access_token;
  if (!filled(token)) throw new Error('验证码登录的应答里没有 access token');
  return token;
}

/**
 * 以某个令牌向命令入口提交一条探测命令（{@link probeCommandType}，与 `lib/clients.mjs` 的 `command` 同一个地址与请求头），
 * 返回 HTTP 状态与命令入口给出的错误码（响应体不是 JSON 或没有错误码时为 null）。
 * @param {(url: string, init?: RequestInit) => Promise<Response>} fetcher 带超时的 fetch（单测注入替身）
 * @param {{ functionUrl: string, workspace: { teamId: string, appId: string }, token: string }} target
 * @returns {Promise<{ status: number, error: string | null }>}
 */
export async function probeCommandEntry(fetcher, { functionUrl, workspace, token }) {
  const response = await fetcher(`${functionUrl}/workspaces/${workspace.teamId}/${workspace.appId}/commands`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ type: probeCommandType, operationId: randomUUID() })
  });
  const body = await response.json().catch(() => null);
  return { status: response.status, error: isObject(body) && typeof body.error === 'string' ? body.error : null };
}
