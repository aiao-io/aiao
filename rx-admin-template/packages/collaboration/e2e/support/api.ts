import { computeCommitExchangeRecordFingerprint } from '@aiao/rx-plugin-working-tree/exchange';
import { expect, type BrowserContext, type CDPSession, type Page, type Route } from '@playwright/test';
import type { Audit, ChangeSet, Commit } from '../../src/model.js';
import { isLiftedFunction, isLiftedPath, liftedRest, liftedRpc, type LiftedSource } from './lifted-reads.js';
import { isMemberCommand, memberCall, memberRpcRoute, pageFetch, pageStack } from './members.js';
import { commandRoute, isLiftedCommand, pagePlatform, platformClients, platformCommand } from './platform.js';
import type { StackKeys, WorkspaceKey } from './types.js';

/**
 * 把页面里请求拿回的状态码与正文解析为 JSON。正文不是 JSON（如网关返回的 HTML 错误页）时带上请求、状态码与正文开头报错，
 * 而不是抛出无从定位的 SyntaxError。
 */
export function parsed<T>(
  label: string,
  { status, text }: { status: number; text: string }
): { status: number; body: T } {
  try {
    return { status, body: JSON.parse(text) as T };
  } catch {
    throw new Error(`${label} 返回 ${status}，正文不是 JSON：${text.slice(0, 200)}`);
  }
}
/**
 * 以页面里的会话提交一条命令。成员与邀请的六种命令（ADMIN-US-290 阶段 M）换成平台的 `rx_team_*` RPC，结果写成命令入口的形状
 * （见 `members.ts`）；十二种上移命令（阶段 E2）经平台客户端发到命令入口的 `teams/:团队/apps/:应用/...`，与浏览器同一份写法，结果与错误同样写成命令入口的形状
 * （见 `platform.ts`）；其余命令发往协作命令入口。
 */
export async function api(page: Page, workspace: { teamId: string; appId: string }, command: Record<string, unknown>) {
  if (isMemberCommand(command)) return memberCall(pageFetch(page), await pageStack(page), workspace.teamId, command);
  if (isLiftedCommand(command)) return platformCommand(await pagePlatform(page), workspace, command);
  const response = await page.evaluate(
    async ({ workspace, command }) => {
      const key = Object.keys(localStorage).find(key => key.startsWith('admin-collaboration-auth:'));
      if (!key) throw new Error('Missing authenticated test session');
      const session = JSON.parse(localStorage.getItem(key)!) as { access_token: string };
      const response = await fetch(`/collaboration-api/workspaces/${workspace.teamId}/${workspace.appId}/commands`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...command, operationId: crypto.randomUUID() })
      });
      return { status: response.status, text: await response.text() };
    },
    { workspace, command }
  );
  return parsed<Record<string, unknown>>(`命令 ${String(command['type'])}`, response);
}
export async function act(page: Page, workspace: { teamId: string; appId: string }, command: Record<string, unknown>) {
  const response = await api(page, workspace, command);
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body;
}
/**
 * PostgREST 正在重载结构缓存时（503 `PGRST002`：一次性栈刚起来、或夹具刚改过数据库对象之后）短暂重试，至多约 5 秒；其余结果原样交回。
 * 同验证页 v10 的做法，免得一轮里第一个读取撞上重载而失败。
 */
async function settledRead(read: () => Promise<{ status: number; text: string }>) {
  for (let attempt = 0; ; attempt++) {
    const response = await read();
    if (response.status !== 503 || !response.text.includes('PGRST002') || attempt >= 20) return response;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}
/**
 * 以页面里的会话直接读 Supabase：PostgREST 上 public 下的只读投影与读取函数，可见范围由 RLS 按这个会话裁决，
 * 与浏览器界面的读取同一条路径（读取不经协作命令入口）。
 */
export async function restRaw(page: Page, fixture: StackKeys, path: string) {
  const response = await settledRead(() =>
    page.evaluate(
      async ({ url, key, path }) => {
        const storage = Object.keys(localStorage).find(item => item.startsWith('admin-collaboration-auth:'));
        if (!storage) throw new Error('Missing authenticated test session');
        const session = JSON.parse(localStorage.getItem(storage)!) as { access_token: string };
        const response = await fetch(`${url}/rest/v1/${path}`, {
          headers: { apikey: key, Authorization: `Bearer ${session.access_token}` }
        });
        return { status: response.status, text: await response.text() };
      },
      { url: fixture.supabaseUrl, key: fixture.supabaseKey, path }
    )
  );
  return parsed<unknown>(`GET /rest/v1/${path}`, response);
}
/**
 * 以页面里的会话读一个只读投影或读取函数（路径是 `视图?查询`，读取函数写成 `rpc/函数?参数`）。阶段 E2 起上移的视图（`admin_prs`、`admin_reviews`、`admin_candidates`、
 * `admin_commits`、`shared_records`）不再是读取契约，改读平台命令入口的 GET、平台的版本历史读取函数与 Admin 附表的投影，写成原来的行形状（见 `lifted-reads.ts`）；其余照常经 PostgREST。
 */
export async function rest(page: Page, fixture: StackKeys, path: string) {
  if (!isLiftedPath(path)) return restRaw(page, fixture, path);
  return (await liftedRest(await liftedSource(page, fixture), path))!;
}
/** 页面这一端读上移视图要用的来源：平台客户端从页面里以页面的会话发出，附表的投影照常经 PostgREST。 */
async function liftedSource(page: Page, fixture: StackKeys): Promise<LiftedSource> {
  return {
    clients: platformClients(await pagePlatform(page, fixture)),
    raw: path => restRaw(page, fixture, path)
  };
}
/**
 * 阶段 M 起邀请预览是团队级的（ADMIN-US-290，构建计划 M8）：`admin_invitation_preview(p_team_id, p_invitation_id, p_token_hash)` 不再收
 * `p_app_id`。用例照旧按工作台传参（阶段 C 合入之前全栈用例不改断言），这里去掉它再发；其余函数的参数原样。
 */
function teamLevelArgs(fn: string, args: Record<string, unknown>): Record<string, unknown> {
  if (fn !== 'admin_invitation_preview') return args;
  return Object.fromEntries(Object.entries(args).filter(([name]) => name !== 'p_app_id'));
}
/** 以页面里的会话调用一个读取函数（与浏览器的读取同样经 PostgREST 的 `rpc`，POST 带 JSON 参数）。 */
export async function rpc(page: Page, fixture: StackKeys, fn: string, args: Record<string, unknown>) {
  if (isLiftedFunction(fn)) return (await liftedRpc(await liftedSource(page, fixture), fn, args))!;
  const sent = teamLevelArgs(fn, args);
  const response = await settledRead(() =>
    page.evaluate(
      async ({ url, key, fn, args }) => {
        const storage = Object.keys(localStorage).find(item => item.startsWith('admin-collaboration-auth:'));
        if (!storage) throw new Error('Missing authenticated test session');
        const session = JSON.parse(localStorage.getItem(storage)!) as { access_token: string };
        const response = await fetch(`${url}/rest/v1/rpc/${fn}`, {
          method: 'POST',
          headers: { apikey: key, Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(args)
        });
        return { status: response.status, text: await response.text() };
      },
      { url: fixture.supabaseUrl, key: fixture.supabaseKey, fn, args: sent }
    )
  );
  return parsed<unknown>(`POST /rest/v1/rpc/${fn}`, response);
}
/**
 * 手工形成一个任务提交（平台 working-tree 的交换记录）：普通提交，唯一的父是 `parent`，全部单元共用提交 ID、
 * 不属于任何事务、来源 local，内容指纹由平台的 `computeCommitExchangeRecordFingerprint()` 计算——与客户端形成提交的做法相同。
 */
export function exchangeCommit(
  id: string,
  parent: string,
  authorId: string,
  message: string,
  changes: ChangeSet[]
): Commit {
  const draft = {
    commitId: id,
    parentIds: [parent],
    kind: 'normal' as const,
    message,
    authorId,
    createdAt: new Date().toISOString(),
    units: changes.map(change => ({ ...change, unitId: id, transactionId: null, origin: 'local' as const }))
  };
  return { ...draft, contentFingerprint: computeCommitExchangeRecordFingerprint(draft) };
}
export async function rows<T>(page: Page, fixture: StackKeys, path: string): Promise<T[]> {
  const response = await rest(page, fixture, path);
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body as T[];
}
export const scope = (workspace: { teamId: string; appId: string }) =>
  `team_id=eq.${workspace.teamId}&app_id=eq.${workspace.appId}`;
/** 断言用的工作区状态：经只读投影读出的共享头与根、策略、任务、PR、审核、候选与全部审计（时间正序）。 */
export async function state(page: Page, fixture: StackKeys & Partial<WorkspaceKey>, workspace?: WorkspaceKey) {
  const where = scope(workspace ?? (fixture as WorkspaceKey));
  const [row] = await rows<{ head: string; root: string; policy_version: number }>(
    page,
    fixture,
    `admin_workspaces?${where}&select=head,root,policy_version`
  );
  const tasks = await rows<{ id: string; name: string; origin_task_id: string | null; head: string }>(
    page,
    fixture,
    `admin_tasks?${where}&select=id,name,origin_task_id,head&order=seq`
  );
  const prs = await rows<{ id: string; task_id: string; title: string; revision: number; candidate_id: string | null }>(
    page,
    fixture,
    `admin_prs?${where}&select=id,task_id,title,revision,candidate_id&order=seq`
  );
  const reviews = await rows<{ decision: string; candidate_id: string | null }>(
    page,
    fixture,
    `admin_reviews?${where}&select=decision,candidate_id&order=seq`
  );
  const candidates = await rows<{ id: string; source: string; actor_id: string; policy_version: number }>(
    page,
    fixture,
    `admin_candidates?${where}&select=id,source,actor_id,policy_version&order=seq`
  );
  const audit = await rows<{ details: Audit }>(page, fixture, `admin_audit?${where}&select=details&order=seq`);
  return {
    head: row.head,
    root: row.root,
    policy: { version: row.policy_version },
    tasks: tasks.map(task => ({ id: task.id, name: task.name, originTaskId: task.origin_task_id, head: task.head })),
    prs: prs.map(pr => ({
      id: pr.id,
      taskId: pr.task_id,
      title: pr.title,
      revision: pr.revision,
      candidateId: pr.candidate_id
    })),
    reviews: reviews.map(review => ({ decision: review.decision, candidateId: review.candidate_id })),
    candidates: Object.fromEntries(
      candidates.map(item => [
        item.id,
        { id: item.id, source: item.source, actorId: item.actor_id, policyVersion: item.policy_version }
      ])
    ),
    audit: audit.map(event => event.details)
  };
}
/** 读取一个提交的元数据：经只读投影 `admin_commits`（交换记录去掉单元与内容指纹）。 */
export async function commitOf(page: Page, fixture: StackKeys & WorkspaceKey, id: string) {
  const [row] = await rows<{ parent_ids: string[]; kind: string; author_id: string }>(
    page,
    fixture,
    `admin_commits?${scope(fixture)}&id=eq.${encodeURIComponent(id)}&select=parent_ids,kind,author_id`
  );
  expect(row, `commit ${id}`).toBeDefined();
  return { parentIds: row.parent_ids, kind: row.kind, authorId: row.author_id };
}

/**
 * 让命令入口对接下来的 `count` 条命令返回 `status`（默认 503，与命令入口的 `unavailable` 同形：错误码、消息与 `Retry-After`）。
 * 命令入口是 Admin 自己的 `workspaces/:团队/:应用/commands` 与十二种上移命令的平台入口 `teams/:团队/apps/:应用/...` 上的写请求（{@link commandRoute}，读取不拦）。
 * 在浏览器上下文里拦截、不转发到命令入口，所以空间状态不变；次数用完自动撤销，也可以提前调用返回的函数撤销。
 * 页面与经 {@link api} 绕过界面发出的命令都经过这里（同一个上下文）。成员与邀请的六个平台 RPC（ADMIN-US-290 阶段 M）同样算作命令、
 * 共用这个次数：网关的 5xx 不带 SQLSTATE，应用按没有结果处理（跨源请求，响应带上允许跨源的头）。
 */
export async function failNextCommands(
  target: Page | BrowserContext,
  { count = 1, status = 503 }: { count?: number; status?: 500 | 503 } = {}
) {
  const context = 'context' in target ? target.context() : target;
  let remaining = count;
  const unroute = async () => {
    await Promise.all([context.unroute(commandRoute, handler), context.unroute(memberRpcRoute, handler)]);
  };
  async function handler(route: Route) {
    if (route.request().method() !== 'POST' || remaining <= 0) return route.fallback();
    remaining -= 1;
    const unavailable = status === 503;
    await route.fulfill({
      status,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*', ...(unavailable ? { 'Retry-After': '1' } : {}) },
      body: JSON.stringify({
        error: unavailable ? 'unavailable' : 'internal',
        message: '服务暂时不可用，请稍后按原请求重试',
        details: {}
      })
    });
    if (remaining === 0) await unroute();
  }
  await context.route(commandRoute, handler);
  await context.route(memberRpcRoute, handler);
  return unroute;
}
/**
 * 负例断言用的空间状态：经只读投影读出的主干头、分支（任务与各自的头）、版本（提交 ID）与变更请求（PR 的状态、修订与合并预览）。
 */
export async function spaceSnapshot(page: Page, stack: StackKeys, workspace: WorkspaceKey) {
  const where = scope(workspace);
  const [row] = await rows<{ head: string }>(page, stack, `admin_workspaces?${where}&select=head`);
  const branches = await rows<{ id: string; head: string }>(
    page,
    stack,
    `admin_tasks?${where}&select=id,head&order=seq`
  );
  const versions = await rows<{ id: string }>(page, stack, `admin_commits?${where}&select=id&order=seq`);
  const changeRequests = await rows<{ id: string; status: string; revision: number; candidate_id: string | null }>(
    page,
    stack,
    `admin_prs?${where}&select=id,status,revision,candidate_id&order=seq`
  );
  return { head: row?.head, branches, versions: versions.map(version => version.id), changeRequests };
}
/**
 * 绕过界面的负例：以页面里的会话直接发命令，断言服务端以无权限拒绝（403，错误码 `forbidden`），且命令前后空间的分支、版本、
 * 主干头与变更请求都没有变化（被拒的命令不写任何数据）。后续每条按角色隐藏入口的故事都用它写负例。
 */
export async function expectForbidden(
  page: Page,
  stack: StackKeys,
  workspace: WorkspaceKey,
  command: Record<string, unknown>
) {
  const before = await spaceSnapshot(page, stack, workspace);
  const response = await api(page, workspace, command);
  expect(response.status, JSON.stringify(response.body)).toBe(403);
  expect(response.body['error']).toBe('forbidden');
  expect(await spaceSnapshot(page, stack, workspace)).toEqual(before);
}

/**
 * 主干的记录（经只读读取函数 `admin_shared_records`，与页面同一条读取路径）：主干只读表随 ADMIN-US-238 下线后，
 * 用例经它核对合并之后主干上的内容。
 * @returns 主干记录的字段值文本（按记录展开、便于按值断言）
 */
export async function mainRecords(page: Page, fixture: StackKeys, workspace: WorkspaceKey): Promise<string> {
  const response = await rpc(page, fixture, 'admin_shared_records', {
    p_team_id: workspace.teamId,
    p_app_id: workspace.appId,
    p_record_ids: null
  });
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  const body = response.body as { records: { fields: Record<string, unknown> }[] };
  return body.records.map(record => Object.values(record.fields).map(String).join(' ')).join('\n');
}

/**
 * 让授权来源的读取（`rx_caller_grants()`）返回 503，其余读取照常：用 CDP 的 Fetch 域拦截，Service Worker 发出的读取也拦得到。
 * @returns 放开拦截的函数
 */
export async function failGrants(page: Page): Promise<() => Promise<void>> {
  const cdp: CDPSession = await page.context().newCDPSession(page);
  let failing = true;
  cdp.on('Fetch.requestPaused', event => {
    const request = event.request as { method: string };
    if (failing && request.method === 'POST')
      void cdp.send('Fetch.fulfillRequest', {
        requestId: event.requestId,
        responseCode: 503,
        responseHeaders: [
          { name: 'Content-Type', value: 'application/json' },
          { name: 'Access-Control-Allow-Origin', value: '*' }
        ],
        body: Buffer.from(JSON.stringify({ message: 'Service Unavailable' })).toString('base64')
      });
    else void cdp.send('Fetch.continueRequest', { requestId: event.requestId });
  });
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*/rest/v1/rpc/rx_caller_grants*' }] });
  return async () => {
    failing = false;
    await cdp.send('Fetch.disable');
    await cdp.detach();
  };
}
