import { createErrorReporter, errorReport, type ErrorReporter } from '@aiao/error-reporting';
import { unverifiedClaims } from '@aiao/supabase-jwt';
import { shopHandler, type ShopHandler } from './handler.js';

/** 服务的环境变量。 */
export type ShopEnvironment = Readonly<Record<string, string | undefined>>;

/** 一个部署入口的固定设置：错误报告里的入口名与入口自身的路径前缀。 */
export interface ShopEntry {
  readonly name: string;
  readonly basePath: string;
}

/** Supabase Edge Function 的函数名（`supabase/functions/<函数名>`），也是 Supabase 交给函数的第一段路径。 */
export const edgeFunctionName = 'admin-shop';
/** Node 入口：单独的进程，路径没有前缀。 */
export const nodeEntry: ShopEntry = { name: 'shop-node', basePath: '' };
/** Edge Function 入口：路径的第一段是函数名。 */
export const edgeEntry: ShopEntry = { name: 'shop-edge', basePath: `/${edgeFunctionName}` };

/** 装配时的注入项，测试用：访问 Supabase 与投递错误报告的 fetch，以及错误上报器。 */
export interface ShopServiceOptions {
  readonly fetch?: typeof globalThis.fetch;
  readonly reporter?: ErrorReporter;
}

/** 读一个必需的环境变量；没有或是空串时不启动。 */
function required(env: ShopEnvironment, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`缺少环境变量 ${name}`);
  return value;
}

/** 读出 JWT 形状的 key 的角色；不是 JWT 时没有角色。 */
function roleOf(key: string): unknown {
  try {
    return unverifiedClaims(key)['role'];
  } catch {
    return undefined;
  }
}

/** 只认公开的 key：误填 service role key 时启动即失败，不带着过大的权限读目录。报错里不写 key 本身。 */
function publicKey(env: ShopEnvironment): string {
  const key = required(env, 'SUPABASE_ANON_KEY');
  if (!key.startsWith('sb_publishable_') && roleOf(key) !== 'anon')
    throw new Error('SUPABASE_ANON_KEY 必须是公开 anon 或 publishable key');
  return key;
}

/**
 * 按部署环境装配商城服务，Node 入口（`server.ts`）与 Supabase Edge Function（`edge.ts`）共用这一份，只是 `entry` 不同。
 * 变量名与协作服务相同，托管项目的函数密钥是全项目共用的，同一个取值只设一次：
 * - `SUPABASE_URL`、`SUPABASE_ANON_KEY`：服务访问 Supabase 的地址与公开 key，Edge Function 里由平台注入；
 * - `ADMIN_ALLOWED_ORIGINS`：允许的来源，逗号分隔；
 * - 可选的 `ADMIN_RELEASE`（发布标识，写进错误报告）与 `ADMIN_ERROR_REPORT_URL`（错误收集器地址）。
 *
 * 只读取这些变量：服务不连数据库，也不用任何服务端密钥。未处理错误脱敏后写日志，配置了收集器时另发一份。
 *
 * @param env - 环境变量
 * @param entry - 部署入口，{@link nodeEntry} 或 {@link edgeEntry}
 * @param options - 注入项
 * @returns fetch 风格的处理函数
 * @throws Error 缺少必需的变量，或 key 不是公开的
 */
export function shopService(env: ShopEnvironment, entry: ShopEntry, options: ShopServiceOptions = {}): ShopHandler {
  const { fetch } = options;
  const catalog = { supabaseUrl: required(env, 'SUPABASE_URL'), supabaseKey: publicKey(env), fetch };
  const origins = required(env, 'ADMIN_ALLOWED_ORIGINS')
    .split(',')
    .map(value => value.trim());
  const release = env['ADMIN_RELEASE'] || null;
  const reporter = options.reporter ?? createErrorReporter({ collectorUrl: env['ADMIN_ERROR_REPORT_URL'], fetch });
  return shopHandler({
    catalog,
    origins,
    basePath: entry.basePath,
    onError: async (error, request) =>
      reporter.report(errorReport(error, { entry: entry.name, release, source: 'request', request }))
  });
}
