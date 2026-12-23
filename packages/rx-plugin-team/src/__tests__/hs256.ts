/** 用例里签 HS256 访问令牌：只用 WebCrypto 与标准库，Node、Deno 与 Workers 都能跑。 */
const base64Url = (bytes: Uint8Array): string =>
  btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
const utf8 = (text: string) => new TextEncoder().encode(text);

/**
 * 以共享密钥签一个 authenticated 访问令牌（与 GoTrue 签发的同形）。
 *
 * @param secret - JWT 共享密钥
 * @param sub - 用户标识
 * @param overrides - 覆盖或追加的声明
 */
export async function hs256Token(
  secret: string,
  sub: string,
  overrides: Record<string, unknown> = {}
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(utf8(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const claims = { sub, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 3600, ...overrides };
  const unsigned = `${header}.${base64Url(utf8(JSON.stringify(claims)))}`;
  const key = await crypto.subtle.importKey('raw', utf8(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8(unsigned)));
  return `${unsigned}.${base64Url(signature)}`;
}
