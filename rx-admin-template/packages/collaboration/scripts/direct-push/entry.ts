import { collaborationRuntime, edgeEntry } from '../../src/server/runtime.js';

/**
 * ADMIN-US-226 V6 的测量专用入口（只打进直接推送基准的函数产物，不进部署产物）：与部署的 Edge Function 同一个处理函数，另加
 * `POST …/bench/direct-push`——在同一个请求、同一个 worker 里按顺序执行一组命令（分支登记、上传、变更请求、请求审核、合并预览
 * 与合并，按契约 C06 补充第 1 条的顺序），每一步原样交给部署的处理函数（认证、授权、事务都与线上相同），任一步失败即停。
 * 合并一步的 `candidateId` 写 `$candidate` 时取前一步合并预览的结果。返回每一步的状态码与应答。
 */
declare const Deno: {
  env: { toObject(): Record<string, string> };
  serve(handler: (request: Request) => Promise<Response>): unknown;
};

const { handler } = collaborationRuntime(Deno.env.toObject(), edgeEntry);

Deno.serve(async request => {
  const url = new URL(request.url);
  if (request.method !== 'POST' || !url.pathname.endsWith('/bench/direct-push')) return handler(request);
  const { teamId, appId, steps } = (await request.json()) as {
    teamId: string;
    appId: string;
    steps: Record<string, unknown>[];
  };
  const target = new URL(url.pathname.replace(/\/bench\/direct-push$/, `/workspaces/${teamId}/${appId}/commands`), url);
  const results: { status: number; body: unknown }[] = [];
  let candidateId: unknown;
  for (const step of steps) {
    const command = step['candidateId'] === '$candidate' ? { ...step, candidateId } : step;
    const response = await handler(
      new Request(target, {
        method: 'POST',
        headers: { authorization: request.headers.get('authorization') ?? '', 'content-type': 'application/json' },
        body: JSON.stringify(command)
      })
    );
    const body = (await response.json()) as Record<string, unknown>;
    results.push({ status: response.status, body });
    if (response.status !== 200) break;
    if (command['type'] === 'candidate') candidateId = body['candidateId'];
  }
  return Response.json(results);
});
