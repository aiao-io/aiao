/**
 * 运行时无关的编码工具：只用 `TextDecoder`，
 * 命令入口的 Node 进程与 Supabase Edge Function（Deno）跑同一份代码，不依赖 `Buffer` 或 `node:crypto`。
 * 令牌的 base64url 解码与验签在 `@aiao/supabase-jwt` 里，这里不再保留。
 */
const decoder = new TextDecoder();

/** UTF-8 字节解码为文本；非法序列按替换字符处理（与 `Buffer#toString('utf8')` 一致）。 */
export function fromUtf8(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}
