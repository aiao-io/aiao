import { unavailable } from './errors.js';

/** JWKS 只接受这两种非对称算法，防止拿公钥当 HMAC 密钥的算法混淆。 */
export const asymmetric = ['ES256', 'RS256'] as const;
/** 非对称签名算法。 */
export type AsymmetricAlgorithm = (typeof asymmetric)[number];

/** 导入与验签参数：ES256 是 P-256 上的 ECDSA（签名为 r‖s，与 JWS 一致），RS256 是 RSASSA-PKCS1-v1_5。 */
export const algorithms = {
  ES256: { key: { name: 'ECDSA', namedCurve: 'P-256' }, verify: { name: 'ECDSA', hash: 'SHA-256' } },
  RS256: { key: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, verify: { name: 'RSASSA-PKCS1-v1_5' } }
} as const;

/** kid 未命中时重新取 JWKS 的最短间隔（退避）：轮换的公钥能及时生效，伪造的 kid 也不会把每个请求都变成一次 JWKS 请求。 */
export const refetchIntervalMs = 30_000;
/** 取 JWKS 失败后的冷却时间：期间要取公钥的请求直接按验签不可用返回，故障端点不会被每个请求各打一次。 */
export const failureCooldownMs = 5_000;

/** JWKS 里的一把公钥：它声明的算法与导入后的验签密钥。 */
export interface PublicKey {
  alg: AsymmetricAlgorithm;
  key: CryptoKey;
}
type Jwk = JsonWebKey & { kid?: unknown };

const algorithmOf = (jwk: Jwk): AsymmetricAlgorithm | undefined => {
  if (jwk.kty === 'EC' && jwk.crv === 'P-256' && (jwk.alg === undefined || jwk.alg === 'ES256')) return 'ES256';
  if (jwk.kty === 'RSA' && (jwk.alg === undefined || jwk.alg === 'RS256')) return 'RS256';
  return undefined;
};
const usable = (jwk: Jwk): jwk is Jwk & { kid: string } =>
  typeof jwk.kid === 'string' && (jwk.use === undefined || jwk.use === 'sig');

/** JWKS 缓存的构造参数。 */
export interface KeySetOptions {
  url: string;
  fetch: typeof globalThis.fetch;
  now: () => number;
  timeoutMs: number;
}

/**
 * 按 kid 缓存的 JWKS。缓存命中时零网络调用；kid 未命中时最多每 {@link refetchIntervalMs} 刷新一次，刷新后（或退避期内）
 * 仍找不到即按验签不可用拒绝。取失败（不可达、超时、非 2xx、响应体不是 JSON、公钥无法导入）按验签不可用处理，
 * 已缓存的公钥照常使用；失败后 {@link failureCooldownMs} 内不再重取。并发的刷新合并为一次请求。
 */
export class KeySet {
  private keys = new Map<string, PublicKey>();
  private fetchedAt: number | undefined;
  private failedAt: number | undefined;
  private pending: Promise<void> | undefined;

  constructor(private readonly options: KeySetOptions) {}

  /** 按 kid 找公钥；必要时刷新一次 JWKS。 */
  async find(kid: string): Promise<PublicKey> {
    const known = this.keys.get(kid);
    if (known) return known;
    const { now } = this.options;
    if (this.failedAt !== undefined && now() - this.failedAt < failureCooldownMs) throw unavailable();
    if (this.fetchedAt === undefined || now() - this.fetchedAt >= refetchIntervalMs) await this.refresh();
    const found = this.keys.get(kid);
    if (!found) throw unavailable();
    return found;
  }

  private refresh(): Promise<void> {
    this.pending ??= this.load().finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }

  private async load(): Promise<void> {
    try {
      this.keys = await this.download();
      this.fetchedAt = this.options.now();
      this.failedAt = undefined;
    } catch {
      this.failedAt = this.options.now();
      throw unavailable();
    }
  }

  /** 取一次 JWKS 并导入其中可用于验签的公钥；任何一步失败都抛出，由 {@link KeySet.load} 统一按验签不可用处理。 */
  private async download(): Promise<Map<string, PublicKey>> {
    const response = await this.options.fetch(this.options.url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(this.options.timeoutMs)
    });
    if (!response.ok) throw unavailable();
    const body = (await response.json()) as { keys?: unknown };
    if (!Array.isArray(body.keys)) throw unavailable();
    const keys = new Map<string, PublicKey>();
    for (const jwk of body.keys as Jwk[]) {
      const alg = algorithmOf(jwk);
      if (!alg || !usable(jwk)) continue;
      keys.set(jwk.kid, {
        alg,
        key: await crypto.subtle.importKey('jwk', jwk, algorithms[alg].key, false, ['verify'])
      });
    }
    return keys;
  }
}
