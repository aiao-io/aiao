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

const encoder = new TextEncoder();

/**
 * 一条 Admin 命令经平台的某一步执行时，那一步在平台上的操作 ID（ADMIN-US-290 阶段 C，构建计划 C7）：`<步骤>:<Admin 操作 ID 的
 * SHA-256 十六进制>`，至多 75 个字符，落在平台操作 ID 的写法里；同一条 Admin 命令重试时得到同一个 ID，不同步骤的回执互不相撞。
 * 用 Web Crypto 算摘要，Node 进程与 Edge Function 同一份代码。
 *
 * @param step - 步骤名（如 `retarget`）
 * @param operationId - Admin 命令的操作 ID
 * @returns 平台那一步的操作 ID
 *
 * @example
 * ```ts
 * await stepOperationId('retarget', 'op-1'); // 'retarget:6b86…'
 * ```
 */
export async function stepOperationId(step: string, operationId: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(operationId)));
  return `${step}:${[...digest].map(byte => byte.toString(16).padStart(2, '0')).join('')}`;
}
