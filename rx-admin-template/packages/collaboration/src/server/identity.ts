import {
  createSupabaseJwtVerifier,
  SupabaseJwtError,
  supabaseJwtRulesFromEnv,
  type SupabaseJwtConfigurationReason,
  type SupabaseJwtRules,
  type SupabaseJwtVariables
} from '@aiao/supabase-jwt';
import { CollaborationError, demand, type Identity } from '../model.js';

/**
 * 命令入口的身份校验：在本进程里按签名密钥验 Supabase 签发的 access token，稳态下不访问 Auth。
 * 生产用非对称签名密钥（JWKS），本机隔离栈的 GoTrue 用 HS256 共享密钥；二者由部署环境显式二选一，
 * 都缺或都给时启动即失败，运行中不在两种方式之间回退。
 * 验签本身由公共包 `@aiao/supabase-jwt` 完成（只用 WebCrypto），Node 入口与 Supabase Edge Function（Deno）跑同一份代码；
 * 这里只把它的会话与错误换成协作的身份与错误，并保留接受邀请时向 Auth 确认邮箱这一步。
 *
 * 本地验签只证明「这是一个有效会话」：邮箱是否已验证只在接受邀请时向 Auth 确认一次（{@link Identities.confirm}），
 * 成员关系因此只属于验证过邮箱的账号；权限与成员资格仍由每条命令在服务端按成员表裁决，撤权即时生效。
 * 残留窗口：账号在 Auth 里被删除后，已签发的 access token 在过期前仍能通过本地验签（以及 PostgREST、Realtime 的验签），
 * 窗口等于 access token 有效期；团队级撤权不受此影响。
 */

/** 令牌校验规则：签名密钥与期望的签发者（`@aiao/supabase-jwt` 的规则原样使用）。 */
export type TokenRules = SupabaseJwtRules;
/** 接受邀请时向 Auth 确认邮箱所需的最小接口（与 supabase-js 的 `auth.getUser` 同形，见 `auth.ts`）。 */
export interface AuthLookup {
  getUser(token: string): Promise<{
    data: { user: { id: string; email?: string; email_confirmed_at?: string | null } | null };
    error: unknown;
  }>;
}
/** 命令入口用的身份：稳态请求本地验签，接受邀请时再向 Auth 确认邮箱。 */
export interface Identities {
  /** 本地验签并返回会话身份；任何不合格（签名、算法、签发者、受众、角色、有效期）都按 `unauthenticated` 拒绝。 */
  verify(token: string): Promise<Identity>;
  /** 向 Auth 确认该会话的账号仍存在、邮箱已验证，并以 Auth 的邮箱为准；只在接受邀请时调用。 */
  confirm(token: string, identity: Identity): Promise<Identity>;
}
/** 身份校验的三个设置在部署环境里的变量名：JWKS 地址、HS256 共享密钥与签发者。 */
export type TokenVariables = SupabaseJwtVariables;
/** Node 入口的变量名：沿用 Supabase 的命名。 */
export const nodeTokenVariables: TokenVariables = {
  jwksUrl: 'SUPABASE_JWKS_URL',
  jwtSecret: 'SUPABASE_JWT_SECRET',
  jwtIssuer: 'SUPABASE_JWT_ISSUER'
};
/**
 * Edge Function 的变量名：Supabase 不接受 `SUPABASE_` 开头的函数密钥（CLI 设置时直接跳过），平台还会自行注入这个前缀的变量，
 * 函数因此只从自己的 `ADMIN_` 前缀变量读取身份校验设置，不受平台注入的同类变量影响。
 */
export const edgeTokenVariables: TokenVariables = {
  jwksUrl: 'ADMIN_JWKS_URL',
  jwtSecret: 'ADMIN_JWT_SECRET',
  jwtIssuer: 'ADMIN_JWT_ISSUER'
};

/** 本包的配置错误原因对应的协作错误词条（`collaborationEnglish` 里的条目）。 */
const configurationMessages: Record<SupabaseJwtConfigurationReason, string> = {
  'signing-keys': '身份校验必须且只能配置一种签名密钥',
  'jwks-url': '签名密钥地址格式错误',
  issuer: '使用 JWKS 校验令牌时必须配置签发者',
  secret: '身份校验必须且只能配置一种签名密钥'
};
/**
 * 把 `@aiao/supabase-jwt` 的错误换成协作错误：验签不通过按 `unauthenticated`（不透露是哪一项不合格），
 * 验签不可用按 `unavailable`，配置错误按 `configuration` 并带出出错的变量名；其余错误原样抛出。
 */
function collaborationError(error: unknown): unknown {
  if (!(error instanceof SupabaseJwtError)) return error;
  if (error.code === 'invalid') return new CollaborationError('unauthenticated', '会话已失效，请重新登录');
  if (error.code === 'unavailable') return new CollaborationError('unavailable', '服务暂时不可用，请稍后按原请求重试');
  const details = error.variables.length ? { variables: [...error.variables] } : {};
  return new CollaborationError('configuration', configurationMessages[error.reason!], details);
}
function translated<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    throw collaborationError(error);
  }
}

/**
 * 从部署环境读取校验规则（`@aiao/supabase-jwt` 的 `supabaseJwtRulesFromEnv`）：JWKS 地址与共享密钥恰好给一个；
 * 用 JWKS 时签发者必填，用共享密钥时可选（不配置即要求令牌不带 iss）。不满足即抛出配置错误，服务不启动。
 * `variables` 是这三个设置的变量名，默认是 Node 入口的命名（{@link nodeTokenVariables}）。
 */
export function tokenRulesFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  variables: TokenVariables = nodeTokenVariables
): TokenRules {
  return translated(() => supabaseJwtRulesFromEnv(env, variables));
}

/**
 * 按规则建出命令入口的身份校验：本地验签交给 `@aiao/supabase-jwt`（`fetch` 取 JWKS，`timeoutMs` 是等 JWKS 应答的上限，
 * `now` 供测试注入时钟），会话的 sub 与 email 换成协作身份；`auth` 只在 {@link Identities.confirm}（接受邀请）时使用。
 */
export function createIdentities(options: {
  rules: TokenRules;
  auth: AuthLookup;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
  now?: () => number;
}): Identities {
  const { rules, fetch, timeoutMs, now } = options;
  const verifier = translated(() => createSupabaseJwtVerifier({ rules, fetch, timeoutMs, now }));
  return {
    async verify(token) {
      const session = await verifier.verify(token).catch(error => {
        throw collaborationError(error);
      });
      return { id: session.sub, email: session.email ?? '', verified: true };
    },
    async confirm(token, identity) {
      const { data, error } = await options.auth.getUser(token);
      const user = data.user;
      demand(
        !error && user && user.id === identity.id && user.email && user.email_confirmed_at,
        'unauthenticated',
        '会话已失效，请重新登录'
      );
      return { id: user.id, email: user.email, verified: true };
    }
  };
}
