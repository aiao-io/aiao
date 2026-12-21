/**
 * 集成用例的平台路线的录制上下文（ADMIN-US-290 阶段 E2）：录制上下文（`command-golden.testing.ts` 的 {@link GoldenContext}）照旧收 Admin 的命令，
 * 上移命令改经平台路线（`platform-route.testing.ts`：客户端同一份映射与平台的命令入口），Admin 专属命令照旧经 Admin 的命令入口。阶段 C 的金样与场景
 * 因此原样核对阶段 E2 的服务端与客户端映射。只给用例用。
 */
import { CollaborationError, type Command } from '../model.js';
import { isPlatformCommand } from '../team-commands.js';
import type { GoldenContext } from './command-golden.testing.js';
import { errorResponse } from './handler.js';
import { platformRoute } from './platform-route.testing.js';

/**
 * 平台路线的录制上下文：在 `base` 的 Admin 命令入口前面接一层，上移命令改经客户端的映射与平台的命令入口。
 *
 * @param base - Admin 命令入口的录制上下文
 * @returns 收 Admin 命令、上移命令经平台执行的录制上下文
 */
export function teamRouteContext(base: GoldenContext): GoldenContext {
  const route = platformRoute(base.db.pool, token => base.tokens.get(token)?.id ?? null);
  return {
    ...base,
    handler: async request => {
      const command = (await request.clone().json()) as Command;
      if (!isPlatformCommand(command)) return base.handler(request);
      const [, teamId, appId] = new URL(request.url).pathname.split('/').filter(Boolean);
      const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1] ?? null;
      try {
        return Response.json(await route.run(token, { teamId, appId }, command), { status: 200 });
      } catch (error) {
        if (error instanceof CollaborationError) return errorResponse(error);
        throw error;
      }
    }
  };
}
