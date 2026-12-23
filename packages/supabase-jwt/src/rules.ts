import { SupabaseJwtError, type SupabaseJwtConfigurationReason } from './errors.js';

/** 本地验签用的签名密钥：JWKS 地址（生产，ES256 / RS256），或 HS256 共享密钥（本机隔离栈）。 */
export type SigningKeys = { kind: 'jwks'; url: string } | { kind: 'secret'; secret: string };

/**
 * 校验规则：签名密钥与期望的签发者。
 * `issuer` 为 `undefined` 时要求令牌不带 `iss`（本机隔离栈的 GoTrue 不签发 iss）；用 JWKS 时必须给出签发者。
 */
export interface SupabaseJwtRules {
  /** 签名密钥，二者择一，运行中不切换。 */
  keys: SigningKeys;
  /** 期望的签发者（`iss` 完全一致），如 `https://<project>.supabase.co/auth/v1`。 */
  issuer: string | undefined;
}

/** 三个设置在部署环境里的变量名：JWKS 地址、HS256 共享密钥与签发者。由使用方决定（例如 Edge Function 不能用 `SUPABASE_` 前缀）。 */
export interface SupabaseJwtVariables {
  /** JWKS 地址的变量名。 */
  jwksUrl: string;
  /** HS256 共享密钥的变量名。 */
  jwtSecret: string;
  /** 签发者的变量名。 */
  jwtIssuer: string;
}

const configured = (value: string | undefined) => (value === undefined || value === '' ? undefined : value);
const misconfigured = (reason: SupabaseJwtConfigurationReason, detail: string, variables: readonly string[] = []) =>
  new SupabaseJwtError('configuration', { reason, detail, variables });

/**
 * 校验规则本身是否合规：JWKS 地址可解析且给了签发者，共享密钥非空。不合规即抛出 `configuration` 错误。
 *
 * @param rules - 待校验的规则
 * @throws {@link SupabaseJwtError} `configuration`
 */
export function assertSupabaseJwtRules(rules: SupabaseJwtRules): void {
  const { keys } = rules;
  if (keys.kind === 'secret') {
    if (typeof keys.secret !== 'string' || keys.secret === '') throw misconfigured('secret', 'HS256 secret is empty');
    return;
  }
  if (keys.kind !== 'jwks') throw misconfigured('signing-keys', 'signing keys must be either "jwks" or "secret"');
  if (typeof keys.url !== 'string' || !URL.canParse(keys.url))
    throw misconfigured('jwks-url', 'JWKS URL is not a valid URL');
  if (!rules.issuer) throw misconfigured('issuer', 'an issuer is required when verifying with JWKS');
}

/**
 * 从部署环境读取校验规则：JWKS 地址与共享密钥恰好给一个（空串视同未给）；用 JWKS 时签发者必填，用共享密钥时可选。
 * 都缺或都给时抛出配置错误，服务不启动——不在两种方式之间回退。
 *
 * @param env - 环境变量（如 `process.env`、`Deno.env.toObject()`、Workers 的 `env`）
 * @param variables - 三个设置的变量名
 * @returns 校验规则
 * @throws {@link SupabaseJwtError} `configuration`，`variables` 列出出错的变量名（不含变量值）
 *
 * @example
 * ```ts
 * const rules = supabaseJwtRulesFromEnv(process.env, {
 *   jwksUrl: 'SUPABASE_JWKS_URL',
 *   jwtSecret: 'SUPABASE_JWT_SECRET',
 *   jwtIssuer: 'SUPABASE_JWT_ISSUER'
 * });
 * ```
 */
export function supabaseJwtRulesFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  variables: SupabaseJwtVariables
): SupabaseJwtRules {
  const url = configured(env[variables.jwksUrl]);
  const secret = configured(env[variables.jwtSecret]);
  const issuer = configured(env[variables.jwtIssuer]);
  if ((url === undefined) === (secret === undefined))
    throw misconfigured('signing-keys', 'configure exactly one of the JWKS URL and the HS256 secret', [
      variables.jwksUrl,
      variables.jwtSecret
    ]);
  if (secret !== undefined) return { keys: { kind: 'secret', secret }, issuer };
  if (!URL.canParse(url!)) throw misconfigured('jwks-url', 'JWKS URL is not a valid URL', [variables.jwksUrl]);
  if (issuer === undefined)
    throw misconfigured('issuer', 'an issuer is required when verifying with JWKS', [variables.jwtIssuer]);
  return { keys: { kind: 'jwks', url: url! }, issuer };
}
