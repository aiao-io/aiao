import { base64UrlJson, fromBase64Url, utf8 } from './encoding.js';
import { invalid } from './errors.js';

/** 解码后的 JWS 紧凑格式令牌。 */
export interface Token {
  header: Record<string, unknown>;
  claims: Record<string, unknown>;
  /** 签名覆盖的字节：`<头部>.<载荷>` 的 UTF-8。 */
  input: Uint8Array<ArrayBuffer>;
  signature: Uint8Array<ArrayBuffer>;
}

/** JWS 紧凑格式里的一段 JSON 对象；不是对象（含 null、数组）即不是合法令牌。 */
function segment(text: string): Record<string, unknown> {
  const value = base64UrlJson(text);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  return value as Record<string, unknown>;
}

/** 拆出头部、载荷与签名；任何一段不合规都按 `invalid` 拒绝。 */
export function decode(token: string): Token {
  const parts = token.split('.');
  if (parts.length !== 3) throw invalid();
  try {
    return {
      header: segment(parts[0]),
      claims: segment(parts[1]),
      input: utf8(`${parts[0]}.${parts[1]}`),
      signature: fromBase64Url(parts[2])
    };
  } catch {
    throw invalid();
  }
}

/**
 * 只解码、**不验签**地读出令牌载荷的声明。只用于不涉及身份的检查（例如启动时确认配置的 API key 是 `anon` 而不是
 * `service_role`）；判定请求身份一律用 {@link createSupabaseJwtVerifier}。
 *
 * @param token - JWS 紧凑格式的令牌
 * @returns 载荷声明
 * @throws {@link SupabaseJwtError} `invalid`：不是三段式，或头部 / 载荷不是 base64url 编码的 JSON 对象（签名段不解码）
 */
export function unverifiedClaims(token: string): Record<string, unknown> {
  const parts = token.split('.');
  if (parts.length !== 3) throw invalid();
  try {
    segment(parts[0]);
    return segment(parts[1]);
  } catch {
    throw invalid();
  }
}
