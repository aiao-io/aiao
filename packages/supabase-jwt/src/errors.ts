/**
 * 验签错误的分类：
 * - `invalid`：验签不通过（签名、算法、签发者、受众、角色、有效期或格式不合格），调用方通常映射为 401；
 * - `unavailable`：验签暂不可用（JWKS 取不到、超时、内容不合规，或刷新后仍找不到令牌声明的 kid），调用方通常映射为 503；
 * - `configuration`：签名方式配置不合规，在创建校验器或读取环境变量时抛出，服务不应启动。
 */
export type SupabaseJwtErrorCode = 'invalid' | 'unavailable' | 'configuration';

const messages: Record<SupabaseJwtErrorCode, string> = {
  invalid: 'Supabase access token is invalid',
  unavailable: 'Supabase access token cannot be verified right now',
  configuration: 'Supabase JWT verification is misconfigured'
};

/**
 * 配置错误的原因：`signing-keys`（JWKS 与共享密钥没有恰好给一个，或签名方式未知）、`jwks-url`（JWKS 地址不合法）、
 * `issuer`（用 JWKS 却没给签发者）、`secret`（共享密钥为空）。
 */
export type SupabaseJwtConfigurationReason = 'signing-keys' | 'jwks-url' | 'issuer' | 'secret';

/** {@link SupabaseJwtError} 的附加信息。 */
export interface SupabaseJwtErrorOptions {
  /** 追加在通用消息后的说明（不得含密钥或令牌）。 */
  detail?: string;
  /** 配置错误的原因。 */
  reason?: SupabaseJwtConfigurationReason;
  /** 配置错误涉及的环境变量名。 */
  variables?: readonly string[];
}

/**
 * 本包抛出的唯一错误类型。`invalid` 不说明是哪一项不合格（不向客户端泄露校验细节），
 * `configuration` 带出原因与出错的环境变量名，从不带出变量值。
 */
export class SupabaseJwtError extends Error {
  /** 错误分类，见 {@link SupabaseJwtErrorCode}。 */
  readonly code: SupabaseJwtErrorCode;
  /** 校验规则不合规的原因；其余分类，以及 `jwksMaxAgeMs` 不合规（见错误消息）时为 `undefined`。 */
  readonly reason: SupabaseJwtConfigurationReason | undefined;
  /** 配置错误涉及的环境变量名（只在 {@link supabaseJwtRulesFromEnv} 读取环境时给出）。 */
  readonly variables: readonly string[];

  /**
   * @param code - 错误分类
   * @param options - 说明、配置错误的原因与涉及的变量名
   */
  constructor(code: SupabaseJwtErrorCode, options: SupabaseJwtErrorOptions = {}) {
    super(options.detail ? `${messages[code]}: ${options.detail}` : messages[code]);
    this.name = 'SupabaseJwtError';
    this.code = code;
    this.reason = options.reason;
    this.variables = options.variables ?? [];
  }
}

/** 统一的拒绝：不透露是哪一项不合格。 */
export const invalid = () => new SupabaseJwtError('invalid');
/** 验签暂不可用。 */
export const unavailable = () => new SupabaseJwtError('unavailable');
