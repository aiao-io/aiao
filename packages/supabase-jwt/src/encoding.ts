/**
 * 运行时无关的编码：只用 `atob`、`TextEncoder` / `TextDecoder`，Node、Deno 与 Workers 跑同一份代码，不依赖 `Buffer`。
 */
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** 文本的 UTF-8 字节。 */
export function utf8(text: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(text);
}

/** base64url（有无填充均可）解码为字节；含非法字符或长度不合法时抛出。 */
export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const base64 = text.replaceAll('-', '+').replaceAll('_', '/');
  const binary = atob(base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '='));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

/** base64url 编码的 JSON 值（JWT 的头部与载荷）；编码或 JSON 不合法时抛出。 */
export function base64UrlJson(text: string): unknown {
  return JSON.parse(decoder.decode(fromBase64Url(text)));
}
