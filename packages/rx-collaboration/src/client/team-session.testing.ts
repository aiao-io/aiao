/**
 * 团队库身份与授权来源的桩会话：Node 与真实浏览器里的用例共用，不碰 Node 专有的接口。
 */
import type { AiaoRxIdentity } from '@aiao/rx';
import type { SupabaseClient } from '@supabase/supabase-js';
import { teamAccessScope } from '../model.js';
import type { TeamScope } from './team-database.js';

/** 单测里团队库的身份：后端标识固定，主体是作用域里的用户（与生产里会话给出的口径相同，ADMIN-US-222）。 */
export function teamIdentity(scope: TeamScope): AiaoRxIdentity {
  return { scope: 'https://team.test', subject: scope.userId };
}

/** 桩客户端用的访问令牌：适配器只读载荷里的 `role` 与 `sub`，不校验签名 */
const testToken = (subject: string): string => {
  const encode = (value: object) =>
    btoa(JSON.stringify(value)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ role: 'authenticated', sub: subject })}.signature`;
};

/** 桩会话的服务端：授权函数部署了没有，令牌属于谁 */
interface GrantsServer {
  /** 产品迁移里有没有 `rx_caller_grants()`；默认有 */
  readonly deployed?: boolean;
  /** 会话令牌的主体；默认是作用域里的用户 */
  readonly subject?: string;
}

/** 授权读取的失败响应：网关自己回的没有 `code`，PostgREST 的带 `PGRST*` 或 SQLSTATE */
interface GrantsFailure {
  readonly error: { readonly message: string; readonly code?: string };
  readonly status: number;
}

/**
 * 团队库连授权来源用的桩会话（ADMIN-US-224）：客户端只像团队项目那样有 `rx_caller_grants()`（产品迁移），
 * 别的 RPC 一律按「服务端没部署」应答，表访问与频道直接报错；每一次请求都记在 `requests`。
 * 授权函数与产品迁移对邮箱已验证的调用者的应答相同：这个团队应用的那一行，加上调用者自己的个人分区 `user:<令牌主体>`
 * （read 与 edit，ADMIN-US-285 用户端的购物车用它），按作用域排序。管理端只按团队应用判定，个人分区那一行不该改变任何结果。
 *
 * @param scope - 团队库的作用域：授权函数交出这个团队应用的那一行
 * @param permissions - 调用者在这个团队应用上的权限；`set()` 改它，模拟服务端调整成员权限
 * @param server - 授权函数部署了没有、令牌属于谁
 */
export function grantsSession(
  scope: TeamScope,
  permissions: readonly string[] = ['read', 'edit'],
  server: GrantsServer = {}
) {
  const requests: string[] = [];
  let granted = [...permissions];
  let online = true;
  let reachable = true;
  let failure: GrantsFailure | null = null;
  const grantsRpc = () =>
    failure ? { data: null, ...failure }
    : server.deployed === false ?
      {
        data: null,
        error: { code: 'PGRST202', message: 'Could not find the function public.rx_caller_grants' },
        status: 404
      }
    : {
        data: [
          { scope: teamAccessScope(scope), permissions: granted },
          { scope: `user:${server.subject ?? scope.userId}`, permissions: ['read', 'edit'] }
        ],
        error: null,
        status: 200
      };
  const client = {
    supabaseUrl: teamIdentity(scope).scope,
    rpc: async (name: string) => {
      requests.push(`rpc:${name}`);
      if (!reachable) return { data: null, error: { message: 'TypeError: Failed to fetch' }, status: 0 };
      if (name === 'rx_caller_grants') return grantsRpc();
      return {
        data: null,
        error: { code: 'PGRST202', message: `Could not find the function public.${name}` },
        status: 404
      };
    },
    from: (table: string) => {
      requests.push(`from:${table}`);
      throw new Error(`unexpected table access: ${table}`);
    },
    channel: (topic: string) => {
      requests.push(`channel:${topic}`);
      throw new Error(`unexpected channel: ${topic}`);
    },
    realtime: { setAuth: async () => undefined, accessTokenValue: testToken(server.subject ?? scope.userId) }
  } as unknown as SupabaseClient;
  return {
    requests,
    /** 交给 `openTeamDatabase()` 的会话（`AuthSession` 的那两项）：在线与否随 `goOffline()` / `goOnline()` 变 */
    session: {
      auth: client,
      get online() {
        return online;
      }
    },
    /** 服务端调整了调用者的权限 */
    set(next: readonly string[]) {
      granted = [...next];
    },
    /** 断网：会话按离线处理（身份没经联网确认），请求也发不出去 */
    goOffline() {
      online = false;
      reachable = false;
    },
    /** 联网，会话重新确认了身份 */
    goOnline() {
      online = true;
      reachable = true;
    },
    /** 会话刚在线确认过身份，网络随即断开：请求发不出去 */
    dropNetwork() {
      reachable = false;
    },
    /** 授权函数暂时答不上来（服务端回 503）；`true` 恢复之前一直如此 */
    grantsUnavailable(value = true) {
      failure = value ? { error: { message: 'Service Unavailable' }, status: 503 } : null;
    },
    /** 读取授权以给定的响应失败，直到换成 `null` */
    failGrants(next: GrantsFailure | null) {
      failure = next;
    }
  };
}
