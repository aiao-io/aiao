/**
 * US-340 真栈上的部署登记，Node 与 Edge Function 两个入口装同一份（AC#9）：
 * - `<前缀>/deploy/schema`、`<前缀>/deploy/preview`：在入口自己的服务端连接池（`rx_team_commands` 的成员）上调用
 *   `deployTeamSchema()` / `previewTeamSchema()`，与部署脚本在服务端连接上调用同一个函数；只在一次性栈上，不验身份；
 * - `<前缀>/deploy-only/...`：打开 `deployOnlySchema` 的命令入口（不装扩展），成员会话登记 schema 一律被拒。
 */
import {
  deployTeamSchema,
  pgCommitDatabase,
  previewTeamSchema,
  TeamCommitError,
  teamCommitHandlerFromEnv,
  type TeamCommitRequestHandler,
  type TeamSqlPool
} from '../../server.js';

/** 部署登记与预演的请求体：分区、部署身份（预演不用）、清单与可选的主干名。 */
interface DeployRequest {
  readonly teamId: string;
  readonly appId: string;
  readonly deployId: string;
  readonly schema: Parameters<typeof deployTeamSchema>[0]['schema'];
  readonly trunk?: string;
}

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

/**
 * 平台错误按错误码交出（409 / 400 / 404 与命令入口同一套）；别的错误只回 500 `internal` 与空细节，原文与堆栈写进入口容器的
 * 日志（不经响应交给客户端，CodeQL js/stack-trace-exposure）。
 */
function failure(error: unknown): Response {
  if (!(error instanceof TeamCommitError)) {
    console.error('[stack-schema] 部署登记的内部错误', error);
    return json({ error: 'internal', details: {} }, 500);
  }
  const status: Partial<Record<string, number>> = { invalid: 400, not_found: 404, state: 409 };
  return json({ error: error.code, details: error.details }, status[error.code] ?? 500);
}

/** 部署登记或预演：在入口的连接池上直接调平台的函数。 */
async function deployResponse(pool: TeamSqlPool, action: string, request: Request): Promise<Response> {
  const body = (await request.json()) as DeployRequest;
  const target = {
    database: pgCommitDatabase(pool),
    partition: { teamId: body.teamId, appId: body.appId },
    schema: body.schema,
    ...(body.trunk === undefined ? {} : { trunk: body.trunk })
  };
  try {
    if (action === 'preview') return json(await previewTeamSchema(target), 200);
    return json(await deployTeamSchema({ ...target, deployId: body.deployId }), 200);
  } catch (error) {
    return failure(error);
  }
}

/**
 * 在入口的处理函数前面挂上部署登记的路由：`<前缀>/deploy/<schema | preview>` 与 `<前缀>/deploy-only/...`，其余原样交给 `next`。
 *
 * @param env - 部署环境
 * @param pool - 连接池
 * @param entry - 入口名
 * @param basePath - 入口的路径前缀
 * @param next - 别的请求交给它
 * @returns 处理函数
 */
export function withSchemaDeploy(
  env: Readonly<Record<string, string | undefined>>,
  pool: TeamSqlPool,
  entry: 'node' | 'edge',
  basePath: string,
  next: TeamCommitRequestHandler
): TeamCommitRequestHandler {
  const deployOnly = teamCommitHandlerFromEnv(env, {
    database: pgCommitDatabase(pool),
    entry,
    basePath: `${basePath}/deploy-only`,
    deployOnlySchema: true
  });
  return request => {
    const { pathname } = new URL(request.url);
    const action = pathname.startsWith(`${basePath}/deploy/`) ? pathname.slice(`${basePath}/deploy/`.length) : null;
    if (request.method === 'POST' && (action === 'schema' || action === 'preview'))
      return deployResponse(pool, action, request);
    return pathname.startsWith(`${basePath}/deploy-only/`) ? deployOnly(request) : next(request);
  };
}
