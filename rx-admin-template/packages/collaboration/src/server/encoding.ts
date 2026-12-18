/**
 * 运行时无关的编码工具：只用 `btoa`、`TextEncoder` / `TextDecoder` 与 `crypto.subtle`，
 * 命令入口的 Node 进程与 Supabase Edge Function（Deno）跑同一份代码，不依赖 `Buffer` 或 `node:crypto`。
 * 令牌的 base64url 解码与验签在 `@aiao/supabase-jwt` 里，这里不再保留。
 */
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** 文本的 UTF-8 字节。 */
export function utf8(text: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(text);
}

/** UTF-8 字节解码为文本；非法序列按替换字符处理（与 `Buffer#toString('utf8')` 一致）。 */
export function fromUtf8(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}

/** 字节的标准 base64（带填充）编码。 */
export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** 文本 UTF-8 字节的 SHA-256 摘要，64 位十六进制小写。 */
export async function sha256Hex(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(text)));
  return [...digest].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
