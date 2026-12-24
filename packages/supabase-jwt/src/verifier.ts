import { decode, type Token } from './decode.js';
import { utf8 } from './encoding.js';
import { invalid, SupabaseJwtError } from './errors.js';
import { algorithms, asymmetric, KeySet, type AsymmetricAlgorithm } from './keys.js';
import { assertSupabaseJwtRules, type SupabaseJwtRules } from './rules.js';

/** Supabase access token 的受众与角色：只接受已登录用户的令牌，anon / service_role 等 API key 一律拒绝。 */
const audience = 'authenticated';
/** 等 JWKS 端点应答（含读完响应体）的默认上限。 */
const defaultJwksTimeoutMs = 5_000;
/** 取到的公钥的默认有效期。 */
const defaultJwksMaxAgeMs = 600_000;

/** 本地验签通过的会话。 */
export interface SupabaseSession {
  /** 账号标识（`sub`）。 */
  sub: string;
  /** 令牌里的邮箱声明；没有时为 `undefined`。它只是签发时的快照，是否已验证须向 Auth 确认。 */
  email: string | undefined;
  /** 令牌载荷的全部声明（只读快照）。 */
  claims: Readonly<Record<string, unknown>>;
}

/** 本地验签的校验器。 */
export interface SupabaseJwtVerifier {
  /**
   * 本地验签并返回会话；稳态不访问 Auth。
   *
   * @param token - Supabase access token（JWS 紧凑格式）
   * @throws {@link SupabaseJwtError} `invalid`（验签不通过）或 `unavailable`（验签暂不可用）
   */
  verify(token: string): Promise<SupabaseSession>;
}

/** {@link createSupabaseJwtVerifier} 的参数。 */
export interface SupabaseJwtVerifierOptions {
  /** 校验规则：签名方式二选一与期望的签发者。 */
  rules: SupabaseJwtRules;
  /** 取 JWKS 用的 fetch，默认全局 `fetch`；只在 JWKS 模式下调用：首次、公钥缓存到期与 kid 未命中时。 */
  fetch?: typeof globalThis.fetch;
  /** 等 JWKS 应答的上限（毫秒），默认 5000。 */
  timeoutMs?: number;
  /**
   * 公钥缓存的有效期（毫秒），默认 600000（10 分钟），必须是正的有限数；只在 JWKS 模式下起作用。
   *
   * @remarks
   * 到期后的下一次校验先重新取 JWKS 再验签（并发的校验共用一次请求），换成端点此刻公布的那一组：端点可达时，撤下的公钥最多再用
   * 一个有效期。端点前面有 HTTP 缓存（如 CDN）时，另加它的缓存时间。
   *
   * 重新取失败时继续用手上的公钥，至多每 5 秒重试一次；重试期间到达的校验都一起等结果，最多等 `timeoutMs`。从取到公钥算起满两个
   * 有效期仍取不到，就按 `unavailable` 拒绝，直到端点恢复。一次网络抖动因此不会让登录失败，手上的公钥也不会一直沿用。
   */
  jwksMaxAgeMs?: number;
  /** 当前时刻（毫秒），默认 `Date.now`，供测试注入时钟。 */
  now?: () => number;
}

const withinValidity = (claims: Record<string, unknown>, seconds: number) =>
  typeof claims['exp'] === 'number' &&
  claims['exp'] > seconds &&
  (claims['nbf'] === undefined || (typeof claims['nbf'] === 'number' && claims['nbf'] <= seconds));

/** 声明的校验：签发者完全一致（未配置即要求没有），受众含 authenticated，角色是 authenticated，在有效期内，sub 非空。 */
function checkClaims(claims: Record<string, unknown>, issuer: string | undefined, now: number): SupabaseSession {
  const audiences = Array.isArray(claims['aud']) ? claims['aud'] : [claims['aud']];
  const sub = claims['sub'];
  const valid =
    claims['iss'] === issuer &&
    audiences.includes(audience) &&
    claims['role'] === audience &&
    withinValidity(claims, now / 1000) &&
    typeof sub === 'string' &&
    sub.length > 0;
  if (!valid) throw invalid();
  const email = claims['email'];
  return {
    sub: sub as string,
    email: typeof email === 'string' ? email : undefined,
    claims: Object.freeze({ ...claims })
  };
}

/** 验签本身出错（例如签名长度不合规时某些实现直接抛出）一律按签名无效处理。 */
async function signatureValid(work: () => Promise<boolean>): Promise<boolean> {
  try {
    return await work();
  } catch {
    return false;
  }
}

/** HS256：WebCrypto 的 HMAC 验证按常量时间比较。 */
async function verifyHs256(token: Token, key: Promise<CryptoKey>): Promise<void> {
  if (token.header['alg'] !== 'HS256') throw invalid();
  const hmac = await key;
  if (!(await signatureValid(() => crypto.subtle.verify('HMAC', hmac, token.signature, token.input)))) throw invalid();
}

async function verifyAsymmetric(token: Token, keys: KeySet): Promise<void> {
  const { alg, kid } = token.header;
  if (typeof kid !== 'string' || !asymmetric.includes(alg as AsymmetricAlgorithm)) throw invalid();
  const key = await keys.find(kid);
  if (key.alg !== alg) throw invalid();
  const verify = () => crypto.subtle.verify(algorithms[key.alg].verify, key.key, token.signature, token.input);
  if (!(await signatureValid(verify))) throw invalid();
}

/** JWKS 模式的公钥缓存。有效期必须是正的有限数：别的值会让缓存永不到期或永远到期。 */
function keySetOf(url: string, now: () => number, options: SupabaseJwtVerifierOptions): KeySet {
  const maxAgeMs = options.jwksMaxAgeMs ?? defaultJwksMaxAgeMs;
  if (!Number.isFinite(maxAgeMs) || maxAgeMs <= 0)
    throw new SupabaseJwtError('configuration', { detail: 'jwksMaxAgeMs must be a positive finite number' });
  return new KeySet({
    url,
    fetch: options.fetch ?? ((input, init) => fetch(input, init)),
    now,
    timeoutMs: options.timeoutMs ?? defaultJwksTimeoutMs,
    maxAgeMs
  });
}

/**
 * 创建 Supabase access token 的本地校验器：只用 WebCrypto（`crypto.subtle`）与标准库，Node、Deno 与 Workers 跑同一份代码。
 *
 * 签名方式由 `rules.keys` 显式二选一：`jwks`（ES256 / RS256，公钥按 kid 缓存，到期（{@link SupabaseJwtVerifierOptions.jwksMaxAgeMs}）
 * 或 kid 未命中时刷新一次）或 `secret`（HS256 共享密钥）；规则在创建时校验，不合规即抛出，运行中不在两种方式之间切换或回退。
 *
 * 残留窗口：本地验签只证明「这是一个有效会话」。账号在 Auth 里被删除后，已签发的 access token 在过期前仍能通过本地验签，
 * 窗口等于 access token 有效期；需要确认账号仍存在（如接受邀请）时由调用方另向 Auth 查询。
 *
 * @param options - 校验规则、公钥缓存的有效期与可注入的 fetch、超时、时钟
 * @returns 校验器
 * @throws {@link SupabaseJwtError} `configuration`：规则不合规，或公钥缓存的有效期不是正的有限数
 *
 * @example
 * ```ts
 * const verifier = createSupabaseJwtVerifier({
 *   rules: { keys: { kind: 'jwks', url: `${url}/auth/v1/.well-known/jwks.json` }, issuer: `${url}/auth/v1` }
 * });
 * const session = await verifier.verify(accessToken); // { sub, email, claims }
 * ```
 */
export function createSupabaseJwtVerifier(options: SupabaseJwtVerifierOptions): SupabaseJwtVerifier {
  const { rules } = options;
  assertSupabaseJwtRules(rules);
  const now = options.now ?? Date.now;
  const keys = rules.keys.kind === 'jwks' ? keySetOf(rules.keys.url, now, options) : undefined;
  let hmac: Promise<CryptoKey> | undefined;
  const secretKey = (secret: string) =>
    (hmac ??= crypto.subtle.importKey('raw', utf8(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']));
  return {
    async verify(token) {
      const decoded = decode(token);
      if (rules.keys.kind === 'secret') await verifyHs256(decoded, secretKey(rules.keys.secret));
      else await verifyAsymmetric(decoded, keys!);
      return checkClaims(decoded.claims, rules.issuer, now());
    }
  };
}
