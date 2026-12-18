/**
 * 用例自己签测试令牌：只用 WebCrypto 与标准库，Node、Deno 与 workerd 里跑同一份代码，不依赖任何 JWT 库或 `node:crypto`。
 * 不进构建产物（tsconfig.lib.json 排除 `src/__tests__`）。
 */
const encoder = new TextEncoder();

/** 字节的 base64url（无填充）编码。 */
export function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
/** JSON 值的 base64url 编码（JWT 的头部与载荷）。 */
export const encode = (value: unknown) => base64Url(encoder.encode(JSON.stringify(value)));

/** 签名函数：输入 `<头部>.<载荷>`，返回 JWS 签名字节。 */
export type Signer = (input: string) => Promise<Uint8Array>;

export function hs256(secret: string): Signer {
  const key = crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign'
  ]);
  return async input => new Uint8Array(await crypto.subtle.sign('HMAC', await key, encoder.encode(input)));
}
/** WebCrypto 的 ECDSA 签名本就是 r‖s（IEEE P1363），与 JWS 的 ES256 一致。 */
export const es256 =
  (key: CryptoKey): Signer =>
  async input =>
    new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, encoder.encode(input)));
export const rs256 =
  (key: CryptoKey): Signer =>
  async input =>
    new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(input)));

export async function token(header: Record<string, unknown>, claims: Record<string, unknown>, signer: Signer) {
  const input = `${encode(header)}.${encode(claims)}`;
  return `${input}.${base64Url(await signer(input))}`;
}

/** 生成密钥对：workerd 不允许在模块顶层生成随机数，密钥一律在用例里按需生成。 */
export const ecKeys = () =>
  crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as Promise<CryptoKeyPair>;
export const rsaKeys = () =>
  crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify']
  ) as Promise<CryptoKeyPair>;

/** JWKS 里的一项：导出的公钥 JWK 加上 kid / alg / use。 */
export async function jwk(key: CryptoKey, kid: string, alg: string) {
  return { ...(await crypto.subtle.exportKey('jwk', key)), kid, alg, use: 'sig' };
}

/** 记录调用次数的 fetch 替身：不用 vitest 的 `vi.fn`，跨运行时的替身里没有它。 */
export interface CountingFetch {
  (input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  calls: number;
}
export function countingFetch(respond: (init?: RequestInit) => Promise<Response> | Response): CountingFetch {
  const fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    fetch.calls++;
    return respond(init);
  }) as CountingFetch;
  fetch.calls = 0;
  return fetch;
}
