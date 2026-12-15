/**
 * 容器环境的密钥核对（ADMIN-US-217 AC#3，`env-check.mjs` 用）：服务端密钥只出现在需要它的容器里，其余容器一个都不该有。
 * 矩阵与 `deploy/local/docker-compose.yml` 逐个服务对应（`container-secrets.spec.mjs` 对着 compose 文件核对，新增服务或
 * 新接一个密钥却没登记会让单测失败）。
 */
import { secretNames } from './env.mjs';

/** 公开值：anon key 本来就下发给浏览器，不算密钥。 */
export const publicNames = ['ANON_KEY'];

/**
 * 必选容器应当拿到的密钥（变量名 → 取值来源）；每个本栈起来之后都在，缺一个就是栈没起好（`docker inspect` 会报错，不跳过）。
 */
export const requiredContainers = Object.freeze({
  // 函数：专用角色口令（ADMIN_DATABASE_URL），以及托管平台照例注入、函数从不读取的 service role key 与 postgres 连接串
  functions: ['ADMIN_SERVICE_PASSWORD', 'SERVICE_ROLE_KEY', 'POSTGRES_PASSWORD'],
  db: ['POSTGRES_PASSWORD', 'JWT_SECRET', 'JWT_SECRET#jwk'],
  auth: ['POSTGRES_PASSWORD', 'JWT_SECRET', 'JWT_SECRET#jwk', 'JWT_KEYS', 'JWT_KEYS#d'],
  rest: ['POSTGRES_PASSWORD', 'JWT_JWKS', 'JWT_SECRET#jwk'],
  realtime: ['POSTGRES_PASSWORD', 'JWT_SECRET', 'JWT_SECRET#jwk', 'JWT_JWKS', 'REALTIME_DB_ENC_KEY', 'SECRET_KEY_BASE'],
  pooler: [],
  kong: [],
  web: [],
  mail: [],
  collector: []
});

/**
 * 由 compose profile `studio` 门控的容器（`local-up -- --studio` 才起）：没带 profile 起栈时不存在、跳过，存在时同样核对。
 * 允许的密钥就是它们在 docker-compose.yml 里 `environment` 配的那几个：
 * meta 是数据库口令与加密密钥；studio 另有 service role key（`SUPABASE_SERVICE_KEY`）与 JWT 共享密钥（`AUTH_JWT_SECRET`）。
 */
export const optionalContainers = Object.freeze({
  meta: ['POSTGRES_PASSWORD', 'PG_META_CRYPTO_KEY'],
  studio: ['POSTGRES_PASSWORD', 'PG_META_CRYPTO_KEY', 'SERVICE_ROLE_KEY', 'JWT_SECRET']
});

/**
 * 本次要核对的容器与它们允许携带的密钥：必选容器永远在内（容器不存在由 `docker inspect` 报错，不在这里悄悄跳过）；
 * 可选容器只在栈里有这个容器时加入。
 * @param {Iterable<string>} existing 本栈已有容器所属的服务名
 * @returns {[string, readonly string[]][]} `[服务名, 允许的密钥变量名]`
 */
export function containersToCheck(existing) {
  const present = new Set(existing);
  return [
    ...Object.entries(requiredContainers),
    ...Object.entries(optionalContainers).filter(([service]) => present.has(service))
  ];
}

/**
 * 密钥的原值，另加两种派生形态：ES256 私钥分量（`JWT_KEYS#d`，只该在 Auth 里）与 JWK 编码的 HS256 共享密钥
 * （`JWT_SECRET#jwk`，Auth、PostgREST、Realtime 校验 API key 用），逐字节搜索用。
 * @param {Record<string, string>} env `.env.local` 的内容
 * @returns {Map<string, string>} 密钥名 → 原值
 */
export function secretValues(env) {
  const values = new Map();
  for (const name of secretNames.filter(name => !publicNames.includes(name))) values.set(name, env[name]);
  values.set('JWT_KEYS#d', JSON.parse(env.JWT_KEYS).find(key => key.d).d);
  values.set('JWT_SECRET#jwk', Buffer.from(env.JWT_SECRET, 'utf8').toString('base64url'));
  return values;
}

/**
 * 一个容器的环境变量里出现了哪些密钥原值（按值判断：拼进连接串也算），其中哪些不在它允许携带之列。
 * @param {Record<string, string>} variables 容器的环境变量（名 → 值）
 * @param {Map<string, string>} values {@link secretValues} 的结果
 * @param {readonly string[]} allowed 这个容器允许携带的密钥名
 * @returns {{ present: string[], unexpected: string[] }} 两者都按名字排序
 */
export function auditContainerSecrets(variables, values, allowed) {
  const present = [...values]
    .filter(([, value]) => Object.values(variables).some(item => item.includes(value)))
    .map(([name]) => name)
    .sort();
  return { present, unexpected: present.filter(name => !allowed.includes(name)) };
}
