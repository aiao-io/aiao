/**
 * 脱敏规则：按顺序替换。先处理整段的令牌与连接串，再处理键值字段、邮箱、长摘要与数字验证码。
 * 只认得出「有标注」的敏感内容（JWT 形状、Authorization 方案、API key 前缀、连接串口令位、敏感键名、邮箱、长十六进制、6～10 位数字）；
 * 脱离上下文的裸不透明串与普通标识无从区分，不做猜测替换——调用方不得把秘密写进错误消息、详情与堆栈。
 */
const rules: readonly [pattern: RegExp, replacement: string][] = [
  // JWT（access token、anon / service role key）：三段 base64url，头部以 `{"` 编码成的 eyJ 开头
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, '[jwt]'],
  // Authorization 头里的不透明令牌与 Basic 凭据
  [/\b(Bearer|Basic)\s+[^\s"',;]+/gi, '$1 [token]'],
  // Supabase 新格式的 API key
  [/\bsb_(?:secret|publishable)_[\w-]+/g, '[api-key]'],
  // URL 里的口令：scheme://用户:口令@主机
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+):[^\s@/]*@/gi, '$1:[password]@'],
  // 键值形式的敏感字段（JSON、查询串、日志里的 key=value）
  [
    /\b(access_token|refresh_token|token_hash|tokenHash|token|password|secret|apikey|api_key|otp)(["']?\s*[:=]\s*["']?)[^"'\s,;&}]+/gi,
    '$1$2[redacted]'
  ],
  // 邮箱（含受邀邮箱）
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g, '[email]'],
  // 32 位以上的十六进制串：令牌摘要、密钥（UUID 带连字符，不受影响）
  [/\b[a-f0-9]{32,}\b/gi, '[hex]'],
  // 6～10 位的数字：验证码；紧跟冒号的保留（压缩产物里的堆栈行列号），UUID 里恰好全是数字的第一段也保留
  [/(?<!:)\b(?!\d{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b)\d{6,10}\b/gi, '[digits]']
];

/**
 * 去掉文本里的令牌、Authorization 凭据、API key、连接串口令、敏感键值、邮箱、长摘要与数字验证码，
 * 保留其余内容（标识、SQLSTATE、堆栈位置）。
 *
 * @param text - 任意文本（错误消息、数据库错误的 DETAIL、堆栈、路径）
 * @returns 脱敏后的文本
 *
 * @example
 * ```ts
 * redact('Key (email)=(a@b.example) already exists'); // 'Key (email)=([email]) already exists'
 * ```
 */
export function redact(text: string): string {
  return rules.reduce((value, [pattern, replacement]) => value.replace(pattern, replacement), text);
}
