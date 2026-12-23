/**
 * 一次性 Supabase 栈上的公共夹具：`scripts/stack.mjs` 起栈并经环境变量给出连接信息，各个 `*.stack.spec.ts` 共用。
 *
 * 账号经 GoTrue 的管理接口建（邮箱已验证或未验证），访问令牌按栈的 JWT 密钥签发（与适配器的真栈用例同一做法），PostgREST、
 * Realtime 与命令入口都据它认人；团队与成员以迁移所有者在库里建（自助建团队不在范围内）。
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { execFile, spawn } from 'node:child_process';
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

/** 在一条连接上执行一段多语句 SQL（经 stdin，出错即停，事务由 SQL 自己写），交出标准输出（不对齐、不带表头）。 */
export async function script(text: string, user = 'postgres'): Promise<string> {
  const child = spawn(
    'docker',
    ['exec', '-i', container, 'psql', '-X', '-q', '-tA', '-v', 'ON_ERROR_STOP=1', '-U', user, '-d', 'postgres'],
    { stdio: ['pipe', 'pipe', 'pipe'] }
  );
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
  const closed = new Promise<number | null>(resolve => child.once('close', resolve));
  child.stdin.end(text);
  const code = await closed;
  if (code !== 0) throw new Error(`psql as ${user} exited with ${String(code)}:\n${stderr}`);
  return stdout;
}

/**
 * 在一条单独的连接上开事务、锁住工作台表（ACCESS EXCLUSIVE）不放，等交回的函数被调用才回滚：模拟一个挡在中间的在途事务。
 * 并发用例借它让命令停在读工作台表的那一步（上传读主干名、PR 命令读工作台），之前拿到的锁一直拿着。确认锁已拿到才交回。
 */
export async function holdWorkbenches(): Promise<() => Promise<void>> {
  const holder = spawn(
    'docker',
    ['exec', '-i', container, 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'supabase_admin', '-d', 'postgres'],
    { stdio: ['pipe', 'ignore', 'inherit'] }
  );
  const closed = new Promise<void>(resolve => holder.once('close', () => resolve()));
  holder.stdin.write('BEGIN;\nLOCK TABLE rx_team.workbenches IN ACCESS EXCLUSIVE MODE;\n');
  // 等不到锁时也要收掉 psql 子进程：留着它会让测试进程一直不退出
  await until(`EXISTS (SELECT 1 FROM pg_locks
    WHERE relation = 'rx_team.workbenches'::regclass AND mode = 'AccessExclusiveLock' AND granted)`).catch(
    async (error: unknown) => {
      holder.stdin.end('ROLLBACK;\n');
      await closed;
      throw error;
    }
  );
  return async () => {
    holder.stdin.end('ROLLBACK;\n');
    await closed;
  };
}

/**
 * 一条单独的 SQL 会话（超级用户），语句经 `send` 一段段送进去，`finish` 结束输入并交回退出码与输出：并发用例借它在别的命令
 * 停在某把锁上时，按指定的顺序再取锁、再写，复现两个事务的交错。会话里的语句出错即退出（`ON_ERROR_STOP`）。
 */
export function holdSession(): {
  send(statements: string): void;
  finish(): Promise<{ readonly code: number | null; readonly output: string }>;
} {
  const session = spawn(
    'docker',
    [
      'exec',
      '-i',
      container,
      'psql',
      '-X',
      '-q',
      '-tA',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'supabase_admin',
      '-d',
      'postgres'
    ],
    { stdio: ['pipe', 'pipe', 'pipe'] }
  );
  let output = '';
  session.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
  session.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const closed = new Promise<number | null>(resolve => session.once('close', code => resolve(code)));
  return {
    send: statements => {
      session.stdin.write(`${statements}\n`);
    },
    finish: async () => {
      session.stdin.end();
      return { code: await closed, output };
    }
  };
}

/** 反复以超级用户执行一条布尔查询（看得到别的会话正在执行的语句），直到它为真；10 秒内等不到即失败。 */
export async function until(query: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while ((await sql(`SELECT (${query})::text`, 'supabase_admin')) !== 'true') {
    if (Date.now() > deadline) throw new Error(`10 秒内等不到：${query}`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

/** 立刻接住一条并发命令的结果（成功、失败都变成值）：它在断言之前就失败时不会成为未处理的拒绝。 */
export const settle = <T>(work: Promise<T>): Promise<PromiseSettledResult<T>> =>
  work.then(
    value => ({ status: 'fulfilled' as const, value }),
    (reason: unknown) => ({ status: 'rejected' as const, reason })
  );

/** 并发用例里一条命令的结果：成功记作 `ok`，失败交出错误码、消息与细节（断言失败时看得到是不是死锁、哪个 SQLSTATE）。 */
export function outcomeOf(result: PromiseSettledResult<unknown>): unknown {
  if (result.status === 'fulfilled') return 'ok';
  const reason: unknown = result.reason;
  return reason instanceof Error ? { ...reason, message: reason.message } : reason;
}

/** 布尔查询：有一个后端在等锁，它当前的语句匹配 `LIKE` 模式 `pattern`——并发用例据此确认命令停在了哪一步。 */
export const waitingOn = (pattern: string) =>
  `EXISTS (SELECT 1 FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND wait_event_type = 'Lock'
    AND query LIKE ${literal(pattern)})`;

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
