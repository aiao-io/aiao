import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { CollaborationError, type Command, type Identity, type Permission } from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { applyMigrations } from './migrate.js';
import { installRealtime } from './realtime-fixture.js';
import { CollaborationRepository } from './repository.js';

/**
 * 退出工作台（ADMIN-US-272）在真实 PostgreSQL 上的证据：退出命令走仓储的命令事务（治理行排他锁、按成员计数的读取、写回与广播），
 * 成员行停用、代次递增，审计一条且不含邮箱；名下有进行中的分支或变更请求时给成员管理者各写一条遗留通知（两条计数在库里读，已合并的
 * 分支与变更请求不计入），没有时不写；撤权事件随同一事务广播；退出者经只读投影再也读不到成员表与通知。唯一的管理员不先接任即退出、
 * 只剩本人一名成员时退出都被拒，成员表与审计不变；先把编辑者设为管理员再退出则两条依次生效。
 */
const run = promisify(execFile);
const container = `admin-leave-${randomUUID()}`;
let pool: pg.Pool;
let repository: CollaborationRepository;
let started = false;

const person = (name: string): Identity => ({ id: randomUUID(), email: `${name}@example.test`, verified: true });
const topic = (workspace: { teamId: string; appId: string }) => `collab:${workspace.teamId}:${workspace.appId}`;

/** 一个新工作台：管理员加上 `others` 里按角色预设加入的成员（自定义权限加入之后由管理员改）。 */
async function workbench(admin: Identity, others: readonly [Identity, readonly Permission[]][] = []) {
  const space = { teamId: randomUUID(), appId: 'assets' };
  await repository.initialize({ ...space, name: 'Leave', bootstrapKey: randomUUID(), admin, schema: assetSchema });
  const op = (who: Identity, data: Record<string, unknown>) =>
    repository.operation(who, space.teamId, space.appId, { operationId: randomUUID(), ...data } as Command);
  for (const [who, permissions] of others) {
    const preset = Object.values(rolePresets).find(
      item => item.length === permissions.length && item.every(p => permissions.includes(p))
    );
    await op(admin, {
      type: 'invite',
      id: `invite-${who.id}`,
      email: who.email,
      permissions: preset ?? rolePresets.viewer,
      tokenHash: `hash-${who.id}`,
      expiresAt: Date.now() + 3_600_000,
      expectedVersion: 0
    });
    await op(who, { type: 'accept_invite', id: `invite-${who.id}`, tokenHash: `hash-${who.id}` });
    if (!preset) await op(admin, { type: 'member', userId: who.id, permissions, active: true, expectedGeneration: 1 });
  }
  return { space, op };
}
type Bench = Awaited<ReturnType<typeof workbench>>;

const scoped = (space: { teamId: string; appId: string }) => [space.teamId, space.appId];
const membership = async (space: Bench['space'], userId: string) =>
  (
    await pool.query<{ active: boolean; permissions: string[]; generation: number }>(
      'SELECT active, permissions, generation FROM admin_private.memberships WHERE team_id = $1 AND app_id = $2 AND user_id = $3',
      [...scoped(space), userId]
    )
  ).rows[0];
const audit = async (space: Bench['space']) =>
  (
    await pool.query<{ actor_id: string; action: string; details: Record<string, unknown> }>(
      'SELECT actor_id, action, details FROM public.admin_audit WHERE team_id = $1 AND app_id = $2 ORDER BY seq',
      [...scoped(space)]
    )
  ).rows;
const notices = async (space: Bench['space']) =>
  (
    await pool.query<{ user_id: string; kind: string; pr_id: string | null; details: Record<string, unknown> }>(
      "SELECT user_id, kind, pr_id, details FROM admin_private.notifications WHERE team_id = $1 AND app_id = $2 AND kind = 'member-left'",
      [...scoped(space)]
    )
  ).rows;
const head = async (space: Bench['space']) =>
  (
    await pool.query<{ head: string }>(
      "SELECT head FROM admin_private.refs WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'",
      [...scoped(space)]
    )
  ).rows[0].head;

/** 建一条已推送一个版本的分支。 */
async function pushed(bench: Bench, who: Identity, id: string) {
  const parent = await head(bench.space);
  await bench.op(who, { type: 'task', id, name: id, expectedHead: parent });
  await bench.op(who, {
    type: 'upload',
    register: null,
    taskId: id,
    expectedHead: parent,
    commits: [
      taskCommit({
        id: randomUUID(),
        parent,
        authorId: who.id,
        message: id,
        changes: diffAssets(
          {},
          { [randomUUID()]: { entity: 'AssetCategory', fields: { name: `${id}-${randomUUID()}` } } }
        )
      })
    ]
  });
}
/** 送审一条已推送的分支，返回变更请求标识。 */
async function submitted(bench: Bench, who: Identity, taskId: string) {
  const id = randomUUID();
  const { rows } = await pool.query<{ head: string }>(
    'SELECT head FROM admin_private.refs WHERE team_id = $1 AND app_id = $2 AND ref = $3',
    [...scoped(bench.space), `tasks/${taskId}`]
  );
  await bench.op(who, { type: 'submit', id, taskId, title: taskId, description: '', expectedSource: rows[0].head });
  return id;
}

/** 以 PostgREST 的方式扮演登录用户，在只读事务里数某个投影里属于这个工作台的行。 */
async function visible(who: Identity, relation: string, space: Bench['space']): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE authenticated');
    await client.query(
      "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
      [JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }), who.id]
    );
    const { rows } = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM public.${relation} WHERE team_id = $1 AND app_id = $2`,
      [...scoped(space)]
    );
    return rows[0].count;
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

const rejection = async (work: Promise<unknown>) => {
  const error = await work.then(
    () => null,
    (failure: unknown) => failure
  );
  expect(error).toBeInstanceOf(CollaborationError);
  return error as CollaborationError;
};

beforeAll(async () => {
  const password = randomUUID();
  await run('docker', [
    'run',
    '--rm',
    '-d',
    '--name',
    container,
    '-e',
    `POSTGRES_PASSWORD=${password}`,
    '-p',
    '127.0.0.1::5432',
    'supabase/postgres:17.6.1.136'
  ]);
  started = true;
  const { stdout } = await run('docker', ['port', container, '5432']);
  const connection = {
    host: '127.0.0.1',
    port: Number(stdout.trim().split(':').at(-1)),
    password,
    database: 'postgres',
    connectionTimeoutMillis: 2000
  };
  pool = new pg.Pool({ ...connection, user: 'postgres', max: 6 });
  await vi.waitFor(
    async () => {
      await pool.query('SELECT 1');
    },
    { timeout: 45000, interval: 500 }
  );
  const superuser = new pg.Client({ ...connection, user: 'supabase_admin' });
  await superuser.connect();
  try {
    await installRealtime(superuser);
  } finally {
    await superuser.end();
  }
  await applyMigrations(pool);
  repository = new CollaborationRepository(pool);
}, 120_000);

afterAll(async () => {
  await pool?.end();
  if (started) await run('docker', ['rm', '-f', container]);
});

describe('退出工作台在 PostgreSQL 上（ADMIN-US-272）', () => {
  it('编辑者退出：成员行停用、权限清空、代次加一；两名管理员各收到一条遗留通知（已合并的不计入）；审计一条不含邮箱；撤权随同一事务广播；之后读不到成员表与通知', async () => {
    const admin = person('leave-admin');
    const second = person('leave-second');
    const editor = person('leave-editor');
    const bench = await workbench(admin, [
      [second, rolePresets.admin],
      [editor, rolePresets.editor]
    ]);
    // 进行中：一条已推送的分支（送审中，计为 1 条分支与 1 条变更请求）；已合并的一条不计入
    await pushed(bench, editor, 'open');
    await submitted(bench, editor, 'open');
    await pushed(bench, editor, 'landed');
    const landed = await submitted(bench, editor, 'landed');
    const { rows } = await pool.query<{ candidate_id: string; source: string; target: string }>(
      `SELECT p.candidate_id, c.source, c.target FROM admin_private.prs p
       JOIN admin_private.candidates c ON c.team_id = p.team_id AND c.app_id = p.app_id AND c.id = p.candidate_id
       WHERE p.team_id = $1 AND p.app_id = $2 AND p.id = $3`,
      [...scoped(bench.space), landed]
    );
    const candidate = rows[0];
    await bench.op(admin, {
      type: 'review',
      prId: landed,
      candidateId: candidate.candidate_id,
      expectedSource: candidate.source,
      decision: 'approve',
      reason: '',
      expectedRevision: 0
    });
    await bench.op(admin, {
      type: 'merge',
      prId: landed,
      candidateId: candidate.candidate_id,
      expectedSource: candidate.source,
      expectedTarget: candidate.target
    });
    expect(await visible(editor, 'admin_members', bench.space)).toBe(3);
    const before = await membership(bench.space, editor.id);

    const result = await bench.op(editor, { type: 'leave' });

    expect(result).toMatchObject({ userId: editor.id, branches: 1, requests: 1 });
    expect(await membership(bench.space, editor.id)).toEqual({
      active: false,
      permissions: [],
      generation: before.generation + 1
    });
    const written = await notices(bench.space);
    expect(written.map(row => row.user_id).sort()).toEqual([admin.id, second.id].sort());
    for (const row of written)
      expect(row).toMatchObject({
        pr_id: null,
        details: { userId: editor.id, email: editor.email, branches: 1, requests: 1 }
      });
    const last = (await audit(bench.space)).at(-1)!;
    expect(last).toMatchObject({ actor_id: editor.id, action: 'leave' });
    expect(JSON.stringify(last.details)).not.toContain(editor.email);
    // 失效通知与撤权事件在同一条语句里写出，修订号相同（同一时刻插入，先后不定）
    const { rows: broadcasts } = await pool.query<{ event: string; payload: { revision: number; userIds?: string[] } }>(
      `SELECT event, payload FROM realtime.messages WHERE topic = $1 AND extension = 'broadcast'`,
      [topic(bench.space)]
    );
    const latest = Math.max(...broadcasts.map(row => row.payload.revision));
    expect(
      broadcasts
        .filter(row => row.payload.revision === latest)
        .map(row => row.event)
        .sort()
    ).toEqual(['changed', 'revoked']);
    expect(broadcasts.find(row => row.event === 'revoked')).toMatchObject({ payload: { userIds: [editor.id] } });
    expect(await visible(editor, 'admin_members', bench.space)).toBe(0);
    expect(await visible(editor, 'admin_notifications', bench.space)).toBe(0);
    expect(await visible(admin, 'admin_members', bench.space)).toBe(2);
    // 同一会话再发退出（含重放）：已不是成员，被拒
    expect((await rejection(bench.op(editor, { type: 'leave' }))).code).toBe('forbidden');
  }, 60_000);

  it('名下的分支更新过两次（ADMIN-US-256 接替登记）：已被接替的两条不计入，只算接替到最后的一条，遗留通知同样写 1 条分支', async () => {
    const admin = person('succession-admin');
    const editor = person('succession-editor');
    const bench = await workbench(admin, [[editor, rolePresets.editor]]);
    await pushed(bench, editor, 'kept');
    const taskHead = async (taskId: string) =>
      (
        await pool.query<{ head: string }>(
          'SELECT head FROM admin_private.refs WHERE team_id = $1 AND app_id = $2 AND ref = $3',
          [...scoped(bench.space), `tasks/${taskId}`]
        )
      ).rows[0].head;
    for (const [id, taskId] of [
      ['kept-2', 'kept'],
      ['kept-3', 'kept-2']
    ])
      await bench.op(editor, {
        type: 'succeed',
        id,
        taskId,
        expectedHead: await taskHead(taskId),
        base: await head(bench.space),
        commits: []
      });

    expect(await bench.op(editor, { type: 'leave' })).toMatchObject({ branches: 1, requests: 0 });
    const written = await notices(bench.space);
    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({ user_id: admin.id, details: { branches: 1, requests: 0 } });
  }, 60_000);

  it('名下没有进行中的分支与变更请求（只读成员）：不写遗留通知，退出在成员表与审计里可查', async () => {
    const admin = person('quiet-admin');
    const viewer = person('quiet-viewer');
    const bench = await workbench(admin, [[viewer, rolePresets.viewer]]);
    await bench.op(viewer, { type: 'leave' });
    expect(await notices(bench.space)).toEqual([]);
    expect((await membership(bench.space, viewer.id)).active).toBe(false);
    expect((await audit(bench.space)).at(-1)).toMatchObject({ actor_id: viewer.id, action: 'leave' });
  }, 60_000);

  it('唯一的管理员不先接任即退出被拒（另有只持有成员管理的自定义成员也一样），成员表与审计不变；只剩本人一名成员时同样被拒', async () => {
    const admin = person('sole-admin');
    const editor = person('sole-editor');
    const custom = person('sole-custom');
    const bench = await workbench(admin, [
      [editor, rolePresets.editor],
      [custom, ['read', 'comment', 'manage']]
    ]);
    const members = await pool.query('SELECT * FROM admin_private.memberships WHERE team_id = $1 ORDER BY seq', [
      bench.space.teamId
    ]);
    const events = (await audit(bench.space)).length;
    const error = await rejection(bench.op(admin, { type: 'leave' }));
    expect(error.code).toBe('state');
    expect(
      (
        await pool.query('SELECT * FROM admin_private.memberships WHERE team_id = $1 ORDER BY seq', [
          bench.space.teamId
        ])
      ).rows
    ).toEqual(members.rows);
    expect(await audit(bench.space)).toHaveLength(events);
    const alone = person('alone-admin');
    const solo = await workbench(alone);
    const soloEvents = (await audit(solo.space)).length;
    expect((await rejection(solo.op(alone, { type: 'leave' }))).code).toBe('state');
    expect((await membership(solo.space, alone.id)).active).toBe(true);
    expect(await audit(solo.space)).toHaveLength(soloEvents);
  }, 60_000);

  it('先把编辑者设为管理员再退出：两条依次生效，审计依次是角色调整与退出；退出者名下没有遗留时谁都不收到通知', async () => {
    const admin = person('handover-admin');
    const editor = person('handover-editor');
    const bench = await workbench(admin, [[editor, rolePresets.editor]]);
    const generation = (await membership(bench.space, editor.id)).generation;
    await bench.op(admin, {
      type: 'member',
      userId: editor.id,
      permissions: rolePresets.admin,
      active: true,
      expectedGeneration: generation
    });
    await bench.op(admin, { type: 'leave' });
    expect(await membership(bench.space, editor.id)).toMatchObject({ active: true, permissions: rolePresets.admin });
    expect((await membership(bench.space, admin.id)).active).toBe(false);
    expect((await audit(bench.space)).slice(-2).map(row => row.action)).toEqual(['member', 'leave']);
    expect(await notices(bench.space)).toEqual([]);
  }, 60_000);
});
