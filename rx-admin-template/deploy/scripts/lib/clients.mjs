/**
 * 验收脚本访问部署栈的客户端（ADMIN-US-217）：supabase-js、协作包的只读访问（`CollaborationReader`）与入口（命令入口与平台的团队路由）。
 * supabase-js 与平台交换格式按协作包的依赖解析，协作包的读取与领域函数取它的服务端构建产物（`admin-collaboration:build-server`）。
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { collaborationRoot, local } from './paths.mjs';

const require = createRequire(path.join(collaborationRoot, 'package.json'));
const load = specifier => import(pathToFileURL(require.resolve(specifier)).href);
const dist = file => import(pathToFileURL(path.join(collaborationRoot, 'dist', 'server', file)).href);

export const { createClient } = await load('@supabase/supabase-js');
export const { computeCommitExchangeRecordFingerprint } = await load('@aiao/rx-plugin-working-tree/exchange');
export const { CollaborationReader } = await dist('reader.js');
export const { supabaseReadSource } = await dist('read-source.js');
export const { diffRecords } = await dist('changes.js');
const { adminReplyOf, entryReads, entryRequestOf } = await dist('server/command-driver.js');

const quiet = { auth: { persistSession: false, autoRefreshToken: false } };
/** service key 的客户端：只用 Auth 管理接口（建账号、签验证码），只在验收脚本里。 */
export const adminClient = secrets => createClient(local.supabaseUrl, secrets.SERVICE_ROLE_KEY, quiet);

/**
 * 以真实的验证码登录一个账号（管理接口签出验证码，再走 verifyOtp），返回已登录的客户端与 access token（部署栈按 ES256 签发）。
 * @param {Record<string, string>} secrets
 * @param {string} email
 */
export async function signIn(secrets, email) {
  const link = await adminClient(secrets).auth.admin.generateLink({ type: 'magiclink', email });
  if (link.error) throw link.error;
  const client = createClient(local.supabaseUrl, secrets.ANON_KEY, quiet);
  const { data, error } = await client.auth.verifyOtp({ email, token: link.data.properties.email_otp, type: 'email' });
  if (error) throw error;
  return { client, token: data.session.access_token, userId: data.user.id };
}

/**
 * 向入口发一个请求，返回状态、响应体、端到端耗时与入口自报的服务端耗时（毫秒，取自 `Server-Timing: app;dur=…`，不含网关、Edge Function
 * 冷启动与网络；没有自报时为 null）。
 */
async function exchange(fetcher, url, init) {
  const started = performance.now();
  const response = await fetcher(url, init);
  const body = await response.json();
  const server = /(?:^|,)\s*app;dur=([\d.]+)/.exec(response.headers.get('server-timing') ?? '')?.[1];
  return {
    status: response.status,
    body,
    ms: performance.now() - started,
    serverMs: server === undefined ? null : Number(server)
  };
}
/** 带 JSON 请求体的 `POST`。 */
const posted = (headers, body) => ({
  method: 'POST',
  headers: { ...headers, 'content-type': 'application/json' },
  body: JSON.stringify(body)
});

/**
 * 向部署出的命令入口（经网关的函数地址）提交一条 Admin 自己的命令，原样发出；走平台的命令用 {@link teamCommand}。
 * @param {string} token
 * @param {{ teamId: string, appId: string }} workspace
 * @param {Record<string, unknown>} command 须带 operationId
 * @returns 见 {@link exchange}
 */
export const command = (token, workspace, command) =>
  exchange(
    fetch,
    `${local.functionUrl}/workspaces/${workspace.teamId}/${workspace.appId}/commands`,
    posted({ authorization: `Bearer ${token}` }, command)
  );

/**
 * 向一个入口发命令（ADMIN-US-290 阶段 E2，T55）：走平台的十三种经与浏览器同一份翻译发到平台的团队路由，其余照旧发到命令入口；回应一律是命令
 * 入口的写法。翻译要用平台的修订号时先以同一身份读一次平台的状态，不算在返回的耗时里。
 * @param {{ base: string, headers: Record<string, string>, fetcher?: typeof fetch }} entry 函数地址、每个请求都带的请求头与发请求的函数
 * @returns 发一条命令：`(workspace, command, known) => { status, body, ms, serverMs }`，命令须带 operationId。`known` 只在两种写法里要给，
 *   见 {@link teamCommand}。没有请求可发时（会话里登记数据模式、读平台的状态被拒）抛出 `CollaborationError`
 */
export function commandSender({ base, headers, fetcher = fetch }) {
  const get = path => exchange(fetcher, `${base}${path}`, { headers });
  return async (workspace, command, known) => {
    const { path, body } = await entryRequestOf(workspace, command, entryReads(workspace, get), known);
    return adminReplyOf(command, await exchange(fetcher, `${base}${path}`, posted(headers, body)));
  };
}

/**
 * 向部署出的入口提交一条命令，十六种 Admin 自己的与十三种走平台的都行，见 {@link commandSender}。
 *
 * 有两种写法要的平台状态从平台的接口读不到，由调用方在 `known` 里给出：
 * - `submit` 送审一条已有的草稿：`draft: { revision }`，草稿的 Admin 修订号。不给就当作新建，标识已被占用由平台拒绝；
 * - `upload` 带登记信息：`refHead`，分支在平台上的头，还没有这条分支为 null。不给就报错，不猜。
 * @param {string} token
 * @param {{ teamId: string, appId: string }} workspace
 * @param {Record<string, unknown>} command 须带 operationId
 * @param {{ draft?: { revision: number }, refHead?: string | null }} [known] 上面两种写法之外不必给
 */
export const teamCommand = (token, workspace, command, known) =>
  commandSender({ base: local.functionUrl, headers: { authorization: `Bearer ${token}` } })(workspace, command, known);

/** 一个计数响应字节的 fetch：团队页经 PostgREST 读取时，统计浏览器实际收到的字节数。 */
export function countingFetch() {
  const stats = { requests: 0, bytes: 0 };
  const wrapped = async (input, init) => {
    const response = await fetch(input, init);
    const body = await response.arrayBuffer();
    stats.requests += 1;
    stats.bytes += body.byteLength;
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  };
  return { fetch: wrapped, stats };
}

/** 以某个 access token 读部署栈的只读投影（与浏览器同一个 CollaborationReader 与 PostgREST 读取来源）。 */
export function readerFor(secrets, token, fetcher = fetch) {
  const client = createClient(local.supabaseUrl, secrets.ANON_KEY, {
    ...quiet,
    global: { fetch: fetcher, headers: { Authorization: `Bearer ${token}` } }
  });
  return new CollaborationReader(() => supabaseReadSource(client));
}

/**
 * 手工形成一个任务提交（平台交换记录）：唯一的父是 `parent`，单元共用提交 ID、来源 local，内容指纹由平台函数计算。
 * @param {{ id: string, parent: string, authorId: string, message: string, before: object, after: object }} input
 */
export function taskCommit(input) {
  const changes = diffRecords(input.before, input.after, () => 'assets');
  const draft = {
    commitId: input.id,
    parentIds: [input.parent],
    kind: 'normal',
    message: input.message,
    authorId: input.authorId,
    createdAt: new Date().toISOString(),
    units: changes.map(change => ({ ...change, unitId: input.id, transactionId: null, origin: 'local' }))
  };
  return { ...draft, contentFingerprint: computeCommitExchangeRecordFingerprint(draft) };
}

/** 一组耗时的统计：次数、中位数、p95 与最大值（毫秒，保留一位小数）。 */
export function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const pick = ratio => sorted[Math.min(sorted.length - 1, Math.floor(ratio * sorted.length))];
  const round = value => Math.round(value * 10) / 10;
  return { count: sorted.length, p50: round(pick(0.5)), p95: round(pick(0.95)), max: round(sorted.at(-1)) };
}
