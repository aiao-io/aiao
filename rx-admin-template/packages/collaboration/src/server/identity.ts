import { TeamCommitError, type TeamCommitVerifier } from '@aiao/rx-plugin-team/server';
import {
  createSupabaseJwtVerifier,
  SupabaseJwtError,
  supabaseJwtRulesFromEnv,
  type SupabaseJwtConfigurationReason,
  type SupabaseJwtRules,
  type SupabaseJwtVariables
} from '@aiao/supabase-jwt';
import { CollaborationError, type Identity } from '../model.js';

/**
 * 命令入口的身份校验：在本进程里按签名密钥验 Supabase 签发的 access token，稳态下不访问 Auth。
 * 生产用非对称签名密钥（JWKS），本机隔离栈的 GoTrue 用 HS256 共享密钥；二者由部署环境显式二选一，
 * 都缺或都给时启动即失败，运行中不在两种方式之间回退。
 * 验签本身由公共包 `@aiao/supabase-jwt` 完成（只用 WebCrypto），Node 入口与 Supabase Edge Function（Deno）跑同一份代码；
 * 这里只把它的会话与错误换成协作的身份与错误。
 *
 * 本地验签只证明「这是一个有效会话」：成员关系只属于验证过邮箱的账号，由平台的接受邀请命令在数据库里核对（ADMIN-US-290 阶段 M 起成员与
 * 邀请动作不经命令入口，命令入口因此不再向 Auth 确认邮箱）；权限与成员资格仍由每条命令在服务端按成员表裁决，撤权即时生效。
 * 残留窗口：账号在 Auth 里被删除后，已签发的 access token 在过期前仍能通过本地验签（以及 PostgREST、Realtime 的验签），
 * 窗口等于 access token 有效期；团队级撤权不受此影响。
 */

/** 令牌校验规则：签名密钥与期望的签发者（`@aiao/supabase-jwt` 的规则原样使用）。 */
export type TokenRules = SupabaseJwtRules;
/** 命令入口用的身份：每个请求本地验签，不访问 Auth。 */
export interface Identities {
  /** 本地验签并返回会话身份；任何不合格（签名、算法、签发者、受众、角色、有效期）都按 `unauthenticated` 拒绝。 */
  verify(token: string): Promise<Identity>;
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
 * `now` 供测试注入时钟），会话的 sub 与 email 换成协作身份。
 */
export function createIdentities(options: {
  rules: TokenRules;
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
    }
  };
}

/**
 * 宿主自己的令牌校验（{@link RuntimeOptions.verifier}）：服务不能持有签名密钥、令牌交给别处验（例如 PostgREST）时给出它。
 *
 * @remarks
 * 两侧命令入口的每个请求都调用一次。校验通过时交回会话身份；不通过时抛出 {@link TokenRejection}（同步抛出或拒绝都可以），由入口换成对应的状态。
 * 抛出别的错误是校验自己出了问题：入口按 500 回应并上报，不当成令牌无效。
 */
export interface HostVerifier {
  verify(token: string): Promise<{ readonly sub: string; readonly email?: string }>;
}
/** 宿主拒绝一个令牌的原因：令牌无效（401）、令牌有效但账号不能用这个应用（403）、暂时无法判定（503，客户端按原请求重试）。 */
export type TokenRejectionReason = 'invalid' | 'forbidden' | 'unavailable';
/** {@link HostVerifier} 拒绝一个令牌时抛出。 */
export class TokenRejection extends Error {
  constructor(readonly reason: TokenRejectionReason) {
    super(`Token rejected: ${reason}`);
    this.name = 'TokenRejection';
  }
}
const rejections = {
  invalid: { code: 'unauthenticated', message: '会话已失效，请重新登录' },
  forbidden: { code: 'forbidden', message: '此账号不能使用管理后台' },
  unavailable: { code: 'unavailable', message: '服务暂时不可用，请稍后按原请求重试' }
} as const;

/**
 * 调用宿主的校验，把 {@link TokenRejection} 换成 `refusal` 建出的错误，别的错误原样上抛。
 * 用 `await` 而不是 `.catch()`：`verify` 可以不是 async 函数，那时拒绝是同步抛出的。
 */
async function verifyByHost(
  verifier: HostVerifier,
  token: string,
  refusal: (rejection: (typeof rejections)[TokenRejectionReason]) => Error
): ReturnType<HostVerifier['verify']> {
  try {
    return await verifier.verify(token);
  } catch (error) {
    if (!(error instanceof TokenRejection)) throw error;
    throw refusal(rejections[error.reason]);
  }
}

/** 宿主的令牌校验换成 Admin 命令入口用的身份校验。 */
export function hostIdentities(verifier: HostVerifier): Identities {
  return {
    async verify(token) {
      const session = await verifyByHost(verifier, token, ({ code, message }) => new CollaborationError(code, message));
      return { id: session.sub, email: session.email ?? '', verified: true };
    }
  };
}

/** 宿主的令牌校验换成平台命令入口（`teamCommitHandler()`）用的那一种。 */
export function hostTeamVerifier(verifier: HostVerifier): TeamCommitVerifier {
  return {
    async verify(token) {
      const session = await verifyByHost(verifier, token, ({ code, message }) => new TeamCommitError(code, message));
      return { sub: session.sub };
    }
  };
}
