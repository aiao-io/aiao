/**
 * 一次性 Supabase 栈上的公共夹具：`scripts/stack.mjs` 起栈并经环境变量给出连接信息，各个 `*.stack.spec.ts` 共用。
 *
 * 账号经 GoTrue 的管理接口建（邮箱已验证或未验证），访问令牌按栈的 JWT 密钥签发（与适配器的真栈用例同一做法），PostgREST、
 * Realtime 与命令入口都据它认人；团队与成员以迁移所有者在库里建（自助建团队不在范围内）。
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { execFile } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import type { TeamPermission } from '../../types.js';

const run = promisify(execFile);
export const url = process.env['TEAM_STACK_URL'] ?? '';
export const anonKey = process.env['TEAM_STACK_ANON_KEY'] ?? '';
const serviceKey = process.env['TEAM_STACK_SERVICE_KEY'] ?? '';
export const jwtSecret = process.env['TEAM_STACK_JWT_SECRET'] ?? '';
export const container = process.env['TEAM_STACK_DB_CONTAINER'] ?? '';
export const runId = randomUUID().slice(0, 8);

const base64Url = (value: Buffer | string) => Buffer.from(value).toString('base64url');
/** 以栈的 JWT 密钥签发 authenticated 访问令牌（与 GoTrue 签发的同形）。 */
export function accessToken(userId: string): string {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${base64Url(
    JSON.stringify({ sub: userId, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 3600 })
  )}`;
  return `${unsigned}.${createHmac('sha256', jwtSecret).update(unsigned).digest('base64url')}`;
}

/** 以某个用户身份连栈的客户端；`endpoint` 可以换成本机的转发端口（断线用例）。 */
export function clientOf(userId: string, endpoint = url): SupabaseClient {
  return createClient(endpoint, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    accessToken: async () => accessToken(userId)
  });
}

/** 以迁移所有者（或超级用户）在库里执行 SQL。 */
export async function sql(query: string, user = 'postgres'): Promise<string> {
  const { stdout } = await run('docker', [
    'exec',
    container,
    'psql',
    '-X',
    '-tA',
    '-v',
    'ON_ERROR_STOP=1',
    '-U',
    user,
    '-d',
    'postgres',
    '-c',
    query
  ]);
  return stdout.trim();
}
export const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;

export interface Account {
  id: string;
  email: string;
}
/** 以 service_role 连栈的客户端：建账号用。 */
export const service = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
export async function account(name: string, verified = true): Promise<Account> {
  const email = `${name}-${runId}@team.test`;
  const { data, error } = await service.auth.admin.createUser({ email, email_confirm: verified });
  expect(error).toBeNull();
  return { id: data.user?.id ?? '', email };
}
export async function team(teamId: string, admin: Account): Promise<void> {
  await sql(
    `SELECT rx_team.ensure_team(${literal(teamId)}, ${literal(`团队 ${teamId}`)}, ${literal(admin.id)}, ${literal(admin.email)})`
  );
}
export async function member(teamId: string, who: Account, permissions: readonly TeamPermission[]): Promise<void> {
  await sql(`INSERT INTO rx_team.members (team_id, user_id, email, permissions, generation, active)
    VALUES (${literal(teamId)}, ${literal(who.id)}, ${literal(who.email)}, ARRAY[${permissions.map(literal).join(', ')}]::text[], 1, true)`);
}
export async function verified(who: Account, value: boolean): Promise<void> {
  await sql(
    `UPDATE auth.users SET email_confirmed_at = ${value ? 'now()' : 'NULL'} WHERE id = ${literal(who.id)}`,
    'supabase_admin'
  );
}
