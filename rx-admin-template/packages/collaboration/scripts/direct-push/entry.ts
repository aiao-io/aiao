import type { TeamCandidate, TeamPull, TeamPullView } from '@aiao/rx-plugin-team';
import type { Command } from '../../src/model.js';
import { entryRequestOf, type EntryRequest, type TeamStateReads } from '../../src/server/command-driver.js';
import { collaborationRuntime, edgeEntry } from '../../src/server/runtime.js';

/**
 * ADMIN-US-226 V6 的测量专用入口（只打进直接推送基准的函数产物，不进部署产物）：与部署的 Edge Function 同一个处理函数，另加
 * `POST …/bench/direct-push`——在同一个请求、同一个 worker 里按顺序执行一组命令（分支登记、上传、变更请求、请求审核、合并预览
 * 与合并，按契约 C06 补充第 1 条的顺序），每一步原样交给部署的处理函数（认证、授权、事务都与线上相同），任一步失败即停。返回每一步的
 * 状态码与入口的应答，原样（换回 Admin 的写法由基准做）。
 *
 * 走平台的命令（ADMIN-US-290 阶段 E2）由基准先翻成平台的请求；请求审核、合并预览与合并要用前几步的结果才翻得出来，交命令本身，在这里
 * 翻译：平台的修订号取自前几步的应答，不另发读取；合并一步的 `candidateId` 写 `$candidate` 时取前一步合并预览的标识。
 */
declare const Deno: {
  env: { toObject(): Record<string, string> };
  serve(handler: (request: Request) => Promise<Response>): unknown;
};

/** 一步：基准先翻好的请求，或留给这里翻译的命令。 */
type Step = { readonly type: Command['type']; readonly request: EntryRequest } | { readonly command: Command };

/** 前几步的应答里后面要用的：变更请求此刻的样子，与合并预览的标识。 */
interface Progress {
  readonly view?: Pick<TeamPullView, 'pull' | 'candidate'>;
  readonly candidateId?: string;
}

const suffix = '/bench/direct-push';
const { handler } = collaborationRuntime(Deno.env.toObject(), edgeEntry);

/** 前几步的应答已经给出平台的状态：要另外读就是命令的顺序错了。 */
const noReads: TeamStateReads = {
  pull: pullId => Promise.reject(new Error(`unexpected read of pull ${pullId}`)),
  workbench: () => Promise.reject(new Error('unexpected read of the workbench'))
};

/** 一步要发的请求。 */
async function requestOf(workspace: { teamId: string; appId: string }, step: Step, { view, candidateId }: Progress) {
  if ('request' in step) return step.request;
  const { command } = step;
  const previewed = 'candidateId' in command && command.candidateId === '$candidate';
  return entryRequestOf(workspace, (previewed ? { ...command, candidateId } : command) as Command, noReads, { view });
}

/** 一步成功之后，它的应答里后面要用的。 */
function learned(type: Command['type'], body: unknown): Progress {
  if (type === 'pr') return { view: { pull: body as TeamPull, candidate: null } };
  if (type === 'pr_state') return { view: body as Pick<TeamPullView, 'pull' | 'candidate'> };
  if (type === 'candidate') return { candidateId: (body as TeamCandidate).candidateId };
  return {};
}

Deno.serve(async request => {
  const url = new URL(request.url);
  if (request.method !== 'POST' || !url.pathname.endsWith(suffix)) return handler(request);
  const { steps, ...workspace } = (await request.json()) as { teamId: string; appId: string; steps: Step[] };
  const entry = `${url.origin}${url.pathname.slice(0, -suffix.length)}`;
  const headers = {
    authorization: request.headers.get('authorization') ?? '',
    'content-type': 'application/json'
  };
  const results: { status: number; body: unknown }[] = [];
  let progress: Progress = {};
  for (const step of steps) {
    const { path, body } = await requestOf(workspace, step, progress);
    const response = await handler(
      new Request(`${entry}${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
    );
    const answer: unknown = await response.json();
    results.push({ status: response.status, body: answer });
    if (response.status !== 200) break;
    progress = { ...progress, ...learned('request' in step ? step.type : step.command.type, answer) };
  }
  return Response.json(results);
});
