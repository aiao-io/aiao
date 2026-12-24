import { createErrorReporter, errorReport, type ErrorReporter, type RequestContext } from '@aiao/error-reporting';
import { teamCommitHandler } from '@aiao/rx-plugin-team/server';
import { createSupabaseJwtVerifier } from '@aiao/supabase-jwt';
import pg from 'pg';
import { demand } from '../model.js';
import { compositeHandler } from './composite-handler.js';
import { assertPublicKey, assertServiceConnection, quotaSettings } from './config.js';
import { bodyLimit, commandHandler, type CommandHandler } from './handler.js';
import { authProbe, databaseProbe, healthCheck } from './health.js';
import {
  createIdentities,
  edgeTokenVariables,
  hostIdentities,
  hostTeamVerifier,
  nodeTokenVariables,
  tokenRulesFromEnv,
  type HostVerifier,
  type TokenRules,
  type TokenVariables
} from './identity.js';
import { CollaborationRepository } from './repository.js';
import { adminTeamDatabase } from './team-database.js';
import { adminTeamExtension, type AdminExtensionOptions } from './team-extension.js';

/**
 * 连接池设置：连接数上限、取连接的最长等待（超时即按「连接池耗尽」返回可重试的 503，见 `repository.ts`）与空闲连接的回收时间。
 * 不在连接参数里带 statement_timeout 等启动参数：Supavisor / PgBouncer 的 transaction 模式不转发它们，超时改由每个事务的
 * `SET LOCAL` 设置（见 `repository.ts`）。
 */
export interface PoolSettings {
  max: number;
  connectionTimeoutMillis: number;
  idleTimeoutMillis: number;
}
/** 错误发生的位置：请求处理中，或连接池里的空闲连接。 */
type ErrorSource = 'request' | 'pool';
/** 一个部署入口的固定设置：入口名（健康检查与错误报告里的 `entry`）、身份校验的变量名、入口自身的路径前缀与连接池。 */
export interface EntrySettings {
  name: 'node' | 'edge';
  variables: TokenVariables;
  basePath: string;
  pool: PoolSettings;
}
/** Supabase Edge Function 的函数名（`supabase/functions/<函数名>`），也是 Supabase 交给函数的第一段路径。 */
export const edgeFunctionName = 'admin-collaboration';
/** Node 入口：常驻进程，连接池可以大一些。 */
export const nodeEntry: EntrySettings = {
  name: 'node',
  variables: nodeTokenVariables,
  basePath: '',
  pool: { max: 10, connectionTimeoutMillis: 5000, idleTimeoutMillis: 30000 }
};
/**
 * Edge Function 入口：每个 worker 一个小连接池，经 Supavisor transaction 模式复用服务端连接；
 * worker 可能随时被回收，空闲连接早一点关闭。
 */
export const edgeEntry: EntrySettings = {
  name: 'edge',
  variables: edgeTokenVariables,
  basePath: `/${edgeFunctionName}`,
  pool: { max: 3, connectionTimeoutMillis: 5000, idleTimeoutMillis: 10000 }
};

/** 按部署环境装配出的命令入口：处理函数（组合入口）、两侧共用的数据库连接池与令牌校验规则（宿主自己校验令牌时为 null）。 */
export interface CollaborationRuntime {
  handler: CommandHandler;
  pool: pg.Pool;
  rules: TokenRules | null;
}
/**
 * 装配时的扩展：引擎扩展（特殊业务检查，交给平台事务里的 Admin 扩展）、取 JWKS、探测 Auth、读公开目录与投递错误报告用的 fetch（测试注入），
 * 以及错误上报器。
 * `verifier` 是宿主自己的令牌校验：给了就由它校验两侧的每个请求，不读也不要求签名密钥与签发者的环境变量。
 * `catalog` 给 `false` 时没有商品目录的两个接口（`GET /catalog/*`）：它们读示例业务的公开投影，没装示例迁移的库上没有。
 * 不给 `reporter` 时按环境建（`@aiao/error-reporting` 的 `createErrorReporter`：控制台日志汇，配置了 `ADMIN_ERROR_REPORT_URL` 时另发 HTTP 收集器）。
 */
export interface RuntimeOptions {
  engine?: Pick<AdminExtensionOptions, 'checks'>;
  fetch?: typeof globalThis.fetch;
  reporter?: ErrorReporter;
  verifier?: HostVerifier;
  catalog?: false;
}

/** 两侧的令牌校验：宿主给了就用宿主的，否则按环境里的签名密钥本地验签，两侧用同一份规则。 */
function verificationOf(
  env: Readonly<Record<string, string | undefined>>,
  entry: EntrySettings,
  { verifier, fetch }: RuntimeOptions
) {
  if (verifier) return { rules: null, identities: hostIdentities(verifier), verifier: hostTeamVerifier(verifier) };
  const rules = tokenRulesFromEnv(env, entry.variables);
  return {
    rules,
    identities: createIdentities({ rules, fetch }),
    verifier: createSupabaseJwtVerifier({ rules, fetch })
  };
}

/**
 * 按部署环境装配命令入口，Node 入口（`start.ts`）与 Supabase Edge Function（`edge.ts`）共用这一份，只是 `entry` 不同：
 * - `SUPABASE_URL`、`SUPABASE_ANON_KEY`：本入口访问 Supabase（健康检查探测 Auth、读公开目录）的地址与公开 key，后者只能是 anon /
 *   publishable key，Edge Function 里二者由平台注入；它们也是 `GET /config` 下发给浏览器的公开配置。只有入口访问 Supabase 的地址
 *   与浏览器不同时（自托管时函数经内部网络访问网关）才另设 `ADMIN_PUBLIC_SUPABASE_URL`，作为下发给浏览器的地址；
 * - 身份校验：JWKS 地址或 HS256 共享密钥恰好一个，以及签发者，变量名见 `entry.variables`；宿主给出 `options.verifier` 时不读；
 * - `ADMIN_DATABASE_URL`：协作专用数据库角色的连接（生产经 Supavisor transaction 模式），不是 postgres / service_role，
 *   也不用平台注入的 `SUPABASE_DB_URL`（它以 postgres 角色连接）；
 * - `ADMIN_ALLOWED_ORIGINS`：允许的工作台来源，逗号分隔；
 * - 可选的 `ADMIN_RELEASE`（发布标识，出现在健康检查与错误报告里，不是密钥）与 `ADMIN_ERROR_REPORT_URL`（错误收集器地址）。
 * 只读取这些变量，平台注入的 service role key 与数据库连接串一概不读。缺少或配置矛盾时抛出配置错误，入口不启动。
 * 处理函数另带健康检查（`GET /health`：数据库与 Auth，见 `health.ts`）与公开目录的版本清单和共享快照
 * （`GET /catalog/manifest`、`GET /catalog/snapshot`，以公开 key 读，见 `catalog-snapshot.ts`）；未处理错误与连接池错误经上报器脱敏后上报（`@aiao/error-reporting`）。
 *
 * 处理函数是组合入口（`composite-handler.ts`，ADMIN-US-290 阶段 E2）：`/teams` 之下是平台的命令入口，挂着 Admin 的常设扩展
 * （`team-extension.ts`），其余是 Admin 的命令入口。两侧共用连接池、令牌校验规则、来源白名单、请求体上限、配额设置与上报器；
 * 入口的路径前缀只由组合入口去掉。
 */
export function collaborationRuntime(
  env: Readonly<Record<string, string | undefined>>,
  entry: EntrySettings,
  options: RuntimeOptions = {}
): CollaborationRuntime {
  const required = (name: string) => {
    const value = env[name];
    demand(value, 'configuration', `缺少环境变量 ${name}`);
    return value;
  };
  const supabaseUrl = required('SUPABASE_URL');
  const publicUrl = env['ADMIN_PUBLIC_SUPABASE_URL'] || supabaseUrl;
  const supabaseKey = required('SUPABASE_ANON_KEY');
  assertPublicKey(supabaseKey);
  const { rules, identities, verifier } = verificationOf(env, entry, options);
  const connection = required('ADMIN_DATABASE_URL');
  assertServiceConnection(connection);
  const origins = required('ADMIN_ALLOWED_ORIGINS')
    .split(',')
    .map(value => value.trim());
  // 配额设置（ADMIN-US-248 AC#8）：取值不合法时启动即报配置错误
  const quota = quotaSettings(env);
  const release = env['ADMIN_RELEASE'] || null;
  // 收集器地址是服务端设置，只在命令入口的环境里，前端产物不得出现；空串等同未配置
  const reporter =
    options.reporter ?? createErrorReporter({ collectorUrl: env['ADMIN_ERROR_REPORT_URL'], fetch: options.fetch });
  const report = (error: unknown, source: ErrorSource, request: RequestContext | null) =>
    reporter.report(errorReport(error, { entry: entry.name, release, source, request }));
  const pool = new pg.Pool({ connectionString: connection, ...entry.pool });
  // 空闲连接被对端断开（数据库重启、连接池回收空闲连接）只上报：下一次取连接时自动新建，不让进程或 worker 崩溃
  pool.on('error', error => void report(error, 'pool', null));
  // 两个处理函数拿到的是去掉前缀的请求（compositeHandler），报告里补回来：按函数名找得到是哪一个入口的错误
  const onError = (error: unknown, request: RequestContext) =>
    report(error, 'request', { ...request, path: `${entry.basePath}${request.path}` });
  const admin = commandHandler({
    repository: new CollaborationRepository(pool, { quota }),
    identities,
    origins,
    publicConfig: { supabaseUrl: publicUrl, supabaseKey, quota },
    // 公开目录的版本清单与共享快照（US-248）：入口自己访问 Supabase 的地址，与健康检查探测 Auth 同一个
    catalog: options.catalog === false ? undefined : { supabaseUrl, supabaseKey, fetch: options.fetch },
    basePath: '',
    onError,
    health: healthCheck({
      entry: entry.name,
      release,
      probes: {
        database: databaseProbe(pool),
        auth: authProbe({ url: supabaseUrl, key: supabaseKey, fetch: options.fetch })
      }
    })
  });
  // 不给默认的合并规则：工作台与它的主干保护由部署的初始化写下，平台不替成员登记
  const team = teamCommitHandler({
    database: adminTeamDatabase(pool, { onClientError: error => void report(error, 'pool', null) }),
    extension: adminTeamExtension({ ...options.engine, quota }),
    verifier,
    origins,
    bodyLimit,
    onError,
    deployOnlySchema: true,
    regenerateOnPush: true,
    // 失去审核权的审核者的退回修改随之失效（契约 C12，D-55），与 `approval.ts` 的 `branchBlockers()` 同一口径
    onlyActiveReviewersBlock: true
  });
  return { handler: compositeHandler({ admin, team, basePath: entry.basePath }), pool, rules };
}
