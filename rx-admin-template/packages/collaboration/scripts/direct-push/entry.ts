import { TeamCommitClient, TeamPullClient } from '@aiao/rx-plugin-team';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CollaborationError, type Command } from '../../src/model.js';
import { collaborationRuntime, edgeEntry } from '../../src/server/runtime.js';
import { isPlatformCommand, runPlatformCommand } from '../../src/team-commands.js';

/**
 * ADMIN-US-226 V6 的测量专用入口（只打进直接推送基准的函数产物，不进部署产物）：与部署的 Edge Function 同一个处理函数，另加
 * `POST …/bench/direct-push`——在同一个请求、同一个 worker 里按顺序执行一组命令（分支登记、上传、变更请求、请求审核、合并预览
 * 与合并，按契约 C06 补充第 1 条的顺序），每一步原样交给部署的处理函数（认证、授权、事务都与线上相同），任一步失败即停。
 * 合并一步的 `candidateId` 写 `$candidate` 时取前一步合并预览的结果。返回每一步的状态码与应答。
 *
 * 阶段 E2（ADMIN-US-290，D-46 复测）起十二种上移命令（`team-commands.ts` 的 `platformCommandTypes`）与浏览器同一条路：同一份客户端映射
 * （`runPlatformCommand`）加平台的 `TeamCommitClient` / `TeamPullClient`，请求交给部署的处理函数的 `teams/:团队/apps/:应用/...`；Admin 专属命令
 * （`task`）照旧走 `workspaces/:团队/:应用/commands`。变更请求的修订号写 `$revision` 时取前一步结果里的 `revision`，前一步没有（建变更请求的
 * 结果不带）就读一次平台的变更请求，与浏览器从读取层拿修订号同一个来源。
 */
declare const Deno: {
  env: { toObject(): Record<string, string> };
  serve(handler: (request: Request) => Promise<Response>): unknown;
};

const { handler } = collaborationRuntime(Deno.env.toObject(), edgeEntry);

/** 一步的应答。 */
interface StepResult {
  status: number;
  body: unknown;
}

/** 上移命令经平台入口：平台的客户端以这一个请求的令牌连到处理函数，返回状态与 Admin 命令的结果（或 Admin 错误的正文）。 */
async function lifted(
  request: Request,
  base: string,
  partition: { teamId: string; appId: string },
  command: Command,
  revision: number | undefined
): Promise<StepResult> {
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
  const statuses: number[] = [];
  const options = {
    url: base,
    accessToken: async () => token,
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await handler(new Request(input, init));
      statuses.push(response.status);
      return response;
    }
  };
  const clients = {
    commits: new TeamCommitClient({ ...options, supabase: {} as SupabaseClient }),
    pulls: new TeamPullClient(options)
  };
  const sent = { ...command } as Record<string, unknown>;
  if (sent['expectedRevision'] === '$revision')
    sent['expectedRevision'] = revision ?? (await clients.pulls.read(partition, String(sent['prId']))).pull.revision;
  try {
    const body = await runPlatformCommand(
      clients,
      partition,
      sent as unknown as Parameters<typeof runPlatformCommand>[2],
      { locate: () => undefined, pull: () => undefined, keepApprovals: undefined }
    );
    return { status: 200, body };
  } catch (error) {
    if (!(error instanceof CollaborationError)) throw error;
    return {
      status: statuses.at(-1) ?? 0,
      body: { error: error.code, message: error.message, details: error.details }
    };
  }
}

Deno.serve(async request => {
  const url = new URL(request.url);
  if (request.method !== 'POST' || !url.pathname.endsWith('/bench/direct-push')) return handler(request);
  const { teamId, appId, steps } = (await request.json()) as {
    teamId: string;
    appId: string;
    steps: Record<string, unknown>[];
  };
  const prefix = url.pathname.replace(/\/bench\/direct-push$/, '');
  const target = new URL(`${prefix}/workspaces/${teamId}/${appId}/commands`, url);
  const results: StepResult[] = [];
  let candidateId: unknown;
  let revision: number | undefined;
  for (const step of steps) {
    const command = (step['candidateId'] === '$candidate' ? { ...step, candidateId } : step) as unknown as Command;
    let result: StepResult;
    if (isPlatformCommand(command))
      result = await lifted(request, `${url.origin}${prefix}`, { teamId, appId }, command, revision);
    else {
      const response = await handler(
        new Request(target, {
          method: 'POST',
          headers: { authorization: request.headers.get('authorization') ?? '', 'content-type': 'application/json' },
          body: JSON.stringify(command)
        })
      );
      result = { status: response.status, body: (await response.json()) as Record<string, unknown> };
    }
    results.push(result);
    if (result.status !== 200) break;
    const body = result.body as Record<string, unknown>;
    revision = typeof body['revision'] === 'number' ? body['revision'] : undefined;
    if (command.type === 'candidate') candidateId = body['candidateId'];
  }
  return Response.json(results);
});
