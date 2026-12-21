import { serializeCommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Identity } from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema } from '../schema.testing.js';
import { adminTrunk, CollaborationRepository } from './repository.js';
import { collaborationRuntime, edgeEntry, nodeEntry, type CollaborationRuntime } from './runtime.js';
import { servicePasswordStatement, serviceRole } from './service-role.js';
import { joinTeam, setTeamMember } from './team-members.testing.js';
import { TeamBench, type BenchUnit } from './team-storage.testing.js';
import { registerUsers, startTestDatabase, type TestDatabase } from './test-database.testing.js';

/**
 * 平台命令入口挂在 Admin 运行时上（ADMIN-US-290 阶段 E2，D-49）：用 `collaborationRuntime()` 装出的处理函数（Node 与 Edge 两种入口前缀），
 * 数据库连接是协作专用角色 `admin_collaboration`（它从 `rx_team_commands` 继承平台的权限），令牌是真的 HS256 会话令牌：
 * - 成员经 `teams/:团队/apps/:应用/...` 推送分支、送审、读工作台与 PR；平台钩子里 Admin 的扩展在同一个事务里写 Admin 的附表；
 * - 非成员被拒（不泄露工作台是否存在的细节以外的任何内容）、没有令牌 401、白名单外的来源 403、预检 204；
 * - Admin 自己的 `POST workspaces/:团队/:应用/commands` 照旧可用，两条路径可以交替使用。
 */
let db: TestDatabase;
let runtime: CollaborationRuntime;
let edge: CollaborationRuntime;

const origin = 'https://product.example';
const secret = `team-entry-${randomUUID()}-${randomUUID()}`;
const person = (name: string): Identity => ({ id: randomUUID(), email: `${name}@example.test`, verified: true });
const admin = person('team-entry-admin');
const editor = person('team-entry-editor');
const reviewer = person('team-entry-reviewer');
const outsider = person('team-entry-outsider');

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function sign(claims: Record<string, unknown>): string {
  const input = `${base64url({ alg: 'HS256', typ: 'JWT' })}.${base64url(claims)}`;
  return `${input}.${createHmac('sha256', secret).update(input).digest('base64url')}`;
}
const tokenOf = (who: Identity) =>
  sign({
    sub: who.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: who.email,
    exp: Math.floor(Date.now() / 1000) + 3600
  });

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-team-entry', poolSize: 8 });
  await registerUsers(db, [admin, editor, reviewer, outsider]);
  const password = randomUUID();
  await db.pool.query(await servicePasswordStatement(password));
  const connection = new URL(`postgres://127.0.0.1:${db.connection.port}/${db.connection.database}`);
  connection.username = serviceRole;
  connection.password = password;
  const environment = {
    SUPABASE_URL: 'http://auth.invalid',
    SUPABASE_ANON_KEY: sign({ role: 'anon' }),
    SUPABASE_JWT_SECRET: secret,
    ADMIN_JWT_SECRET: secret,
    ADMIN_DATABASE_URL: connection.href,
    ADMIN_ALLOWED_ORIGINS: origin
  };
  runtime = collaborationRuntime(environment, nodeEntry);
  edge = collaborationRuntime(environment, edgeEntry);
}, 180_000);
afterAll(async () => {
  await runtime?.pool.end().catch(() => undefined);
  await edge?.pool.end().catch(() => undefined);
  await db?.stop();
});

const unit = (entityId: string, name: string): BenchUnit => ({
  unitId: randomUUID(),
  transactionId: null,
  namespace: 'assets',
  entity: 'AssetCategory',
  entityId,
  operation: 'insert',
  patch: { name },
  inversePatch: null,
  origin: 'local'
});

/** 一个新工作台：管理员初始化，编辑者与审核者加入，局外人不是成员。 */
async function workbench() {
  const partition = { teamId: `team-entry-${randomUUID()}`, appId: 'assets' };
  await new CollaborationRepository(db.pool).initialize({
    ...partition,
    name: '平台入口',
    bootstrapKey: randomUUID(),
    admin,
    schema: assetSchema
  });
  await joinTeam(db.pool, partition.teamId, admin, editor, rolePresets.editor);
  await joinTeam(db.pool, partition.teamId, admin, reviewer, rolePresets.reviewer);
  return { partition, bench: new TeamBench(db.pool, partition) };
}
type Workbench = Awaited<ReturnType<typeof workbench>>;

/** 经运行时的处理函数发请求；`prefix` 是入口自己的路径前缀。 */
async function call(
  who: Identity | null,
  method: string,
  path: string,
  body?: Record<string, unknown>,
  options: { entry?: CollaborationRuntime; headers?: Record<string, string> } = {}
) {
  const entry = options.entry ?? runtime;
  const prefix = entry === edge ? '/admin-collaboration' : '';
  const headers: Record<string, string> = { ...options.headers };
  if (who) headers['authorization'] = `Bearer ${tokenOf(who)}`;
  if (body) headers['content-type'] = 'application/json';
  const response = await entry.handler(
    new Request(`http://entry.test${prefix}/${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined
    })
  );
  return {
    status: response.status,
    headers: response.headers,
    body: (await response.json()) as Record<string, unknown>
  };
}
const teamPath = (space: Workbench, rest: string) =>
  `teams/${space.partition.teamId}/apps/${space.partition.appId}/${rest}`;

describe('平台命令入口挂在 Admin 运行时上（ADMIN-US-290 阶段 E2）', () => {
  it('成员经 teams/... 读工作台（Node 与 Edge 两种入口前缀），响应带 Server-Timing', async () => {
    const space = await workbench();
    for (const entry of [runtime, edge]) {
      const answer = await call(editor, 'GET', teamPath(space, 'workbench'), undefined, { entry });
      expect(answer.status).toBe(200);
      expect(answer.body).toMatchObject({ trunk: adminTrunk });
      expect(answer.headers.get('server-timing')).toMatch(/^app;dur=/);
    }
  });

  it('成员经平台入口推送分支、送审，再读 PR；Admin 的扩展在同一个事务里写了 Admin 的附表', async () => {
    const space = await workbench();
    const branch = randomUUID();
    const trunk = await space.bench.head(adminTrunk);
    expect(trunk).not.toBeNull();
    const commit = space.bench.draft(editor.id, trunk!, [unit(randomUUID(), '分类-A')]);
    const pushed = await call(editor, 'POST', teamPath(space, 'commits'), {
      operationId: randomUUID(),
      ref: `tasks/${branch}`,
      expectedHead: null,
      commits: [serializeCommitExchangeRecord(commit)],
      meta: { register: { name: branch, base: trunk, originBase: null } }
    });
    expect(pushed.status, JSON.stringify(pushed.body)).toBe(200);
    expect(await space.bench.head(`tasks/${branch}`)).toBe(commit.commitId);
    // 分支登记是 Admin 的扩展在 afterCommand 里写的 Admin 附表（以 admin_collaboration 的权限）
    const registered = await db.pool.query(
      'SELECT count(*)::int AS n FROM admin_private.tasks WHERE team_id = $1 AND app_id = $2 AND id = $3',
      [space.partition.teamId, space.partition.appId, branch]
    );
    expect(registered.rows[0]).toEqual({ n: 1 });

    const pullId = randomUUID();
    const submitted = await call(editor, 'POST', teamPath(space, 'pulls/submit'), {
      operationId: randomUUID(),
      pullId,
      sourceRef: `tasks/${branch}`,
      title: '送审',
      expectedSourceHead: commit.commitId
    });
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
    const meta = await db.pool.query(
      'SELECT count(*)::int AS n FROM admin_private.pull_meta WHERE team_id = $1 AND app_id = $2',
      [space.partition.teamId, space.partition.appId]
    );
    expect(meta.rows[0]).toEqual({ n: 1 });

    // 同一个 PR，编辑者、审核者读得到，状态与来源一致；Edge 前缀的入口读到同一份
    for (const [who, entry] of [
      [editor, runtime],
      [reviewer, runtime],
      [reviewer, edge]
    ] as const) {
      const read = await call(who, 'GET', teamPath(space, `pulls/${pullId}`), undefined, { entry });
      expect(read.status, JSON.stringify(read.body)).toBe(200);
      expect(JSON.stringify(read.body)).toContain(pullId);
      expect(read.body).toMatchObject({ pull: { pullId, state: 'open', sourceRef: `tasks/${branch}` } });
    }
    const list = await call(reviewer, 'GET', teamPath(space, 'pulls'));
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).toContain(pullId);
  });

  it('非成员被拒，没有令牌 401，白名单外的来源 403；拒绝的响应不含工作台的内容', async () => {
    const space = await workbench();
    for (const path of ['workbench', 'pulls', `pulls/${randomUUID()}`]) {
      const denied = await call(outsider, 'GET', teamPath(space, path));
      expect(denied.status, path).toBe(403);
      expect(denied.body, path).toMatchObject({ error: 'forbidden' });
      expect(JSON.stringify(denied.body), path).not.toContain(adminTrunk);
    }
    const anonymous = await call(null, 'GET', teamPath(space, 'workbench'));
    expect(anonymous.status).toBe(401);
    const foreign = await call(editor, 'GET', teamPath(space, 'workbench'), undefined, {
      headers: { origin: 'https://evil.example' }
    });
    expect(foreign.status).toBe(403);
    // 撤权即时生效：成员被移出之后同一个令牌立刻被拒
    const gone = person('team-entry-gone');
    await registerUsers(db, [gone]);
    await joinTeam(db.pool, space.partition.teamId, admin, gone, rolePresets.viewer);
    expect((await call(gone, 'GET', teamPath(space, 'workbench'))).status).toBe(200);
    await setTeamMember(db.pool, space.partition.teamId, admin, gone.id, []);
    expect((await call(gone, 'GET', teamPath(space, 'workbench'))).status).toBe(403);
  });

  it('预检：teams/... 与 workspaces/... 一样回 204 与 Admin 允许的方法和头；白名单内的来源带跨源头', async () => {
    const space = await workbench();
    for (const path of [teamPath(space, 'commits'), `workspaces/${space.partition.teamId}/assets/commands`]) {
      const preflight = await runtime.handler(
        new Request(`http://entry.test/${path}`, { method: 'OPTIONS', headers: { origin } })
      );
      expect(preflight.status, path).toBe(204);
      expect(preflight.headers.get('access-control-allow-origin'), path).toBe(origin);
      expect(preflight.headers.get('access-control-allow-methods'), path).toBe('GET, POST, OPTIONS');
      expect(preflight.headers.get('access-control-allow-headers'), path).toBe('Authorization, Content-Type');
    }
    const cross = await call(editor, 'GET', teamPath(space, 'workbench'), undefined, { headers: { origin } });
    expect(cross.status).toBe(200);
    expect(cross.headers.get('access-control-allow-origin')).toBe(origin);
    expect(cross.headers.get('access-control-expose-headers')).toBe('Retry-After, Server-Timing');
  });

  it('Admin 自己的 POST workspaces/.../commands 照旧可用，与平台入口交替使用同一个工作台', async () => {
    const space = await workbench();
    const trunk = await space.bench.head(adminTrunk);
    const taskId = randomUUID();
    const created = await call(
      editor,
      'POST',
      `workspaces/${space.partition.teamId}/${space.partition.appId}/commands`,
      {
        type: 'task',
        operationId: randomUUID(),
        id: taskId,
        name: '分支',
        expectedHead: trunk
      }
    );
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    // 刚经 Admin 入口登记的分支，平台入口读得到它的引用，在它上面继续推送
    const commit = space.bench.draft(editor.id, trunk!, [unit(randomUUID() as string, '分类-B')]);
    const pushed = await call(editor, 'POST', teamPath(space, 'commits'), {
      operationId: randomUUID(),
      ref: `tasks/${taskId}`,
      expectedHead: trunk,
      commits: [serializeCommitExchangeRecord(commit)]
    });
    expect(pushed.status, JSON.stringify(pushed.body)).toBe(200);
  });
});
