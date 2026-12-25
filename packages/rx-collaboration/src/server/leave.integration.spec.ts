import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import type { Command, Identity, Permission } from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { entryCommands } from './entry-commands.testing.js';
import type { CommandExecutor } from './local-commands.js';
import { CollaborationRepository } from './repository.js';
import { adminBroadcastsOf, teamTopic } from './team-broadcast.testing.js';
import { asMember, joinTeam, rpcFailure, setTeamMember } from './team-members.testing.js';
import { teamTables } from './team-tables.testing.js';
import { registerUsers, startTestDatabase, type TestDatabase } from './test-database.testing.js';

/**
 * 退出工作台（ADMIN-US-272）在真实 PostgreSQL 上的证据。ADMIN-US-290 阶段 M 起退出经平台的 `rx_team_leave` RPC（以登录用户身份调用），
 * 审计、遗留通知、修订号与广播由 Admin 挂在平台成员表上的触发器在同一个事务里写：成员行停用、代次递增，审计一条且不含邮箱（结果带名下
 * 进行中的两个数）；名下有进行中的分支或变更请求时给成员管理者各写一条遗留通知（两条计数在库里读，已合并、已被接替的分支与变更请求不计入），
 * 没有时不写；撤权事件随同一事务广播；退出者经只读投影再也读不到成员表与通知。唯一的管理员不先接任即退出、只剩本人一名成员时退出都被拒，
 * 成员表与审计不变；先把编辑者设为管理员再退出则两条依次生效。
 */
let db: TestDatabase;
let pool: pg.Pool;
let repository: CollaborationRepository;
let commands: CommandExecutor;

const person = (name: string): Identity => ({ id: randomUUID(), email: `${name}@example.test`, verified: true });
/** 工作台所在团队的频道（ADMIN-US-290 阶段 E1）。 */
const topic = (workspace: { teamId: string; appId: string }) => teamTopic(workspace.teamId);

/** 一个新工作台：管理员加上 `others` 里按角色预设加入的成员（自定义权限加入之后由管理员改）。 */
async function workbench(admin: Identity, others: readonly [Identity, readonly Permission[]][] = []) {
  const space = { teamId: randomUUID(), appId: 'assets' };
  // 读取判定要求调用者邮箱已验证（ADMIN-US-280）：临时库没有 GoTrue，工作台的成员都登记为已验证
  await registerUsers(db, [admin, ...others.map(([who]) => who)]);
  await repository.initialize({ ...space, name: 'Leave', bootstrapKey: randomUUID(), admin, schema: assetSchema });
  const op = (who: Identity, data: Record<string, unknown>) =>
    commands.operation(who, space.teamId, space.appId, { operationId: randomUUID(), ...data } as Command);
  // 经平台的邀请与接受 RPC 加入；不是预设的组合先以查看者加入、再由管理员调整（`joinTeam()`）
  for (const [who, permissions] of others) await joinTeam(pool, space.teamId, admin, who, permissions);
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
/** 以 `who` 的身份经平台的 RPC 退出工作台所在的团队。 */
const leave = (bench: { space: { teamId: string } }, who: Identity) =>
  asMember(pool, who, 'rx_team_leave', { p_team_id: bench.space.teamId });
/** 最后一条审计的结果字段。 */
const lastResult = async (space: Bench['space']) =>
  ((await audit(space)).at(-1)?.details['details'] as { result: Record<string, unknown> }).result;
const head = async (space: Bench['space']) =>
  (
    await pool.query<{ head: string }>(
      "SELECT head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'",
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
    'SELECT head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = $3',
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

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-leave' });
  pool = db.pool;
  repository = new CollaborationRepository(pool);
  commands = entryCommands(pool);
}, 120_000);

afterAll(async () => {
  await db?.stop();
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
      `SELECT p.candidate_id, c.source, c.target FROM ${teamTables.prs} p
       JOIN ${teamTables.candidates} c ON c.team_id = p.team_id AND c.app_id = p.app_id AND c.id = p.candidate_id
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

    await leave(bench, editor);

    expect(await lastResult(bench.space)).toMatchObject({ userId: editor.id, branches: 1, requests: 1 });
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
    // 失效通知（Admin 的触发器）与撤权事件（平台成员表上的触发器）在同一个事务里写出：解码之后撤权按这次的 Admin 修订号比对
    const messages = await pool.query<{ event: string; payload: Record<string, unknown> }>(
      `SELECT event, payload FROM realtime.messages WHERE topic = $1 AND extension = 'broadcast'`,
      [topic(bench.space)]
    );
    const broadcasts = adminBroadcastsOf(messages.rows, bench.space.appId) as {
      event: string;
      payload: { revision: number };
    }[];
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
    expect((await rpcFailure(leave(bench, editor))).code).toBe('forbidden');
  }, 60_000);

  it('名下的分支更新过两次（ADMIN-US-256 接替登记）：已被接替的两条不计入，只算接替到最后的一条，遗留通知同样写 1 条分支', async () => {
    const admin = person('succession-admin');
    const editor = person('succession-editor');
    const bench = await workbench(admin, [[editor, rolePresets.editor]]);
    await pushed(bench, editor, 'kept');
    const taskHead = async (taskId: string) =>
      (
        await pool.query<{ head: string }>(
          'SELECT head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = $3',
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

    await leave(bench, editor);
    expect(await lastResult(bench.space)).toMatchObject({ branches: 1, requests: 0 });
    const written = await notices(bench.space);
    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({ user_id: admin.id, details: { branches: 1, requests: 0 } });
  }, 60_000);

  it('名下没有进行中的分支与变更请求（只读成员）：不写遗留通知，退出在成员表与审计里可查', async () => {
    const admin = person('quiet-admin');
    const viewer = person('quiet-viewer');
    const bench = await workbench(admin, [[viewer, rolePresets.viewer]]);
    await leave(bench, viewer);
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
    expect((await rpcFailure(leave(bench, admin))).code).toBe('state');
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
    expect((await rpcFailure(leave(solo, alone))).code).toBe('state');
    expect((await membership(solo.space, alone.id)).active).toBe(true);
    expect(await audit(solo.space)).toHaveLength(soloEvents);
  }, 60_000);

  it('先把编辑者设为管理员再退出：两条依次生效，审计依次是角色调整与退出；退出者名下没有遗留时谁都不收到通知', async () => {
    const admin = person('handover-admin');
    const editor = person('handover-editor');
    const bench = await workbench(admin, [[editor, rolePresets.editor]]);
    await setTeamMember(pool, bench.space.teamId, admin, editor.id, rolePresets.admin);
    await leave(bench, admin);
    expect(await membership(bench.space, editor.id)).toMatchObject({ active: true, permissions: rolePresets.admin });
    expect((await membership(bench.space, admin.id)).active).toBe(false);
    expect((await audit(bench.space)).slice(-2).map(row => row.action)).toEqual(['member', 'leave']);
    expect(await notices(bench.space)).toEqual([]);
  }, 60_000);
});
