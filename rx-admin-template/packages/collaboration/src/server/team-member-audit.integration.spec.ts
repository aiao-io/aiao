import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import type { Command, Identity, MemberAction, Permission } from '../model.js';
import { rolePresets, type RoleId } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { memberAuditFields } from './audit-details.js';
import { entryCommands } from './entry-commands.testing.js';
import type { CommandExecutor } from './local-commands.js';
import { CollaborationRepository } from './repository.js';
import { adminBroadcastsOf, teamTopic } from './team-broadcast.testing.js';
import { asMember, inviteLifetime } from './team-members.testing.js';
import { registerUsers, startTestDatabase, type TestDatabase } from './test-database.testing.js';

/**
 * 成员与邀请命令写下的审计、通知、修订号与广播的金样（ADMIN-US-290 阶段 M 的 AC#4 判据，构建计划 T1、T5）。
 *
 * 金样 `team-member-audit.golden.json` 在阶段 M 改动任何东西之前，经当时的命令入口（Admin 引擎，`commands.operation()`）录下：邀请、重发、
 * 撤销；邀请后接受；两名管理者时邀请后拒绝；另一名管理者改角色；同样的权限再提交一次；移出名下有分支与进行中变更请求的成员；移出已停用
 * 的成员；名下有遗留时自己退出；重复接受与重复拒绝；自己把权限清空。每一步记下它写进审计的事件、写进通知表的通知（类别、收件人、详情）、
 * 版本行的修订号与审计条数的增量、回执条数的增量，以及从 `realtime.messages` 读到的广播（当时在 `collab:<团队>:<应用>` 上）。标识、操作 ID、时刻与序号换成占位，
 * 人换成角色名。金样此后不再重录：它是引擎的判据。
 *
 * 阶段 M 起同一组场景经平台的 `rx_team_*` RPC 执行（{@link rpcDriver}），审计、通知、修订号与广播由 Admin 挂在平台成员表与邀请表上的
 * 触发器在 RPC 的事务里写。与金样只差下面五处，各自在 {@link withPhaseMDeltas} 里写明并逐项核对，其余逐项相同：
 * - 操作 ID 由服务端在每个事务里生成一个（客户端不再给），同一步的审计事件共用它，各步互不相同；
 * - 没有回执：成员与邀请动作不进命令入口的回执表；
 * - 自己把权限清空记成退出（`leave`）：平台的触发器分不清「对自己调权限为空」与「退出」，两者是同一件事；
 * - 接受邀请时成员的邮箱存小写：遗留通知详情里的邮箱是小写的写法；
 * - 阶段 E1 起广播在平台的团队频道 `rx:team:<团队>` 上（读法见 `team-broadcast.testing.ts`，解码回金样的形状），撤权事件由平台成员表上的
 *   触发器发、只在原来可读的成员少了权限时发：移出已停用的成员不再有撤权事件。
 *
 * 另有三处金样的场景碰不到（金样里的人邮箱本来就是小写、客户端按预设的顺序发权限、场景里没有再撤销一次），写在这里以免误会：
 * - 初始管理员的邮箱同样存小写：初始化经 `rx_team.ensure_team()` 建团队，它存 `lower(btrim(email))`（原先按初始化给的写法存），遗留通知
 *   与邀请预览里的邀请人随之是小写；
 * - `member` 审计与「角色变更」通知里的权限是平台存下的词表顺序（原先按命令发来的顺序）；
 * - 撤销已撤销的邀请与阶段 M 之前一样放行并记一条撤销邀请（预期版本是撤销前的版本），见 `team-members.integration.spec.ts`
 *   「撤销已撤销的邀请」。
 */
const goldenFile = new URL('./team-member-audit.golden.json', import.meta.url);

let db: TestDatabase;
let pool: pg.Pool;
let repository: CollaborationRepository;
let commands: CommandExecutor;

/** 用例里的一个人：角色名（金样里的占位）与登录身份。 */
interface Person extends Identity {
  readonly name: string;
}
/** 一个工作台：团队、应用与其中的人。 */
interface Bench {
  readonly teamId: string;
  readonly appId: string;
  readonly people: Map<string, Person>;
  /** 金样里换成占位的取值：标识与有效期。 */
  readonly labels: Map<string, string>;
}

/**
 * 成员与邀请动作的执行方式：阶段 M 之前经 Admin 的命令入口，之后经平台的 `rx_team_*` RPC（T5）。场景只经这一层调用，两种执行方式
 * 跑的是同一组场景。
 */
interface MemberDriver {
  invite(
    bench: Bench,
    actor: Person,
    input: { id: string; email: string; role: RoleId; expectedVersion: number }
  ): Promise<void>;
  revoke(bench: Bench, actor: Person, id: string, expectedVersion: number): Promise<void>;
  accept(bench: Bench, user: Person, id: string): Promise<void>;
  decline(bench: Bench, user: Person, id: string): Promise<void>;
  setMember(
    bench: Bench,
    actor: Person,
    userId: string,
    permissions: readonly Permission[],
    generation: number
  ): Promise<void>;
  leave(bench: Bench, user: Person): Promise<void>;
}

/** 经平台的 `rx_team_*` RPC 执行（阶段 M 起，以登录用户身份调用）：令牌由服务端生成，只在邀请的返回值里出现一次。 */
function rpcDriver(): MemberDriver {
  const tokens = new Map<string, string>();
  const tokenOf = (bench: Bench, id: string) => {
    const token = tokens.get(`${bench.teamId}/${id}`);
    if (token === undefined) throw new Error(`No token was issued for invitation ${id}`);
    return token;
  };
  return {
    async invite(bench, actor, input) {
      const expiresAt = Date.now() + inviteLifetime;
      bench.labels.set(String(expiresAt), '<expiresAt>');
      const issued = await asMember<{ token: string }>(pool, actor, 'rx_team_invite', {
        p_team_id: bench.teamId,
        p_invitation_id: input.id,
        p_email: input.email,
        p_permissions: [...rolePresets[input.role]],
        p_expires_at: expiresAt,
        p_expected_version: input.expectedVersion
      });
      tokens.set(`${bench.teamId}/${input.id}`, issued.token);
    },
    async revoke(bench, actor, id, expectedVersion) {
      await asMember(pool, actor, 'rx_team_invitation_revoke', {
        p_team_id: bench.teamId,
        p_invitation_id: id,
        p_expected_version: expectedVersion
      });
    },
    async accept(bench, user, id) {
      await asMember(pool, user, 'rx_team_invitation_accept', {
        p_team_id: bench.teamId,
        p_invitation_id: id,
        p_token: tokenOf(bench, id)
      });
    },
    async decline(bench, user, id) {
      await asMember(pool, user, 'rx_team_invitation_decline', {
        p_team_id: bench.teamId,
        p_invitation_id: id,
        p_token: tokenOf(bench, id)
      });
    },
    async setMember(bench, actor, userId, permissions, generation) {
      await asMember(pool, actor, 'rx_team_set_permissions', {
        p_team_id: bench.teamId,
        p_user_id: userId,
        p_permissions: [...permissions],
        p_expected_generation: generation
      });
    },
    async leave(bench, user) {
      await asMember(pool, user, 'rx_team_leave', { p_team_id: bench.teamId });
    }
  };
}

const driver = rpcDriver();

/** 新工作台：初始管理员 `admin`，其余人按 `others` 的角色经邀请与接受加入（加入不录进金样）。 */
async function workbench(
  others: readonly [name: string, role: RoleId, mailbox?: readonly [local: string, domain: string]][] = []
): Promise<Bench> {
  const teamId = `golden-${randomUUID()}`;
  const admin = person('admin');
  const people = new Map<string, Person>([['admin', admin]]);
  for (const [name, , mailbox] of others) people.set(name, person(name, ...(mailbox ?? [])));
  const labels = new Map<string, string>([[teamId, '<team>']]);
  for (const who of people.values()) label(labels, who);
  await registerUsers(db, [...people.values()]);
  await repository.initialize({
    teamId,
    appId: 'assets',
    name: 'Golden',
    bootstrapKey: randomUUID(),
    admin,
    schema: assetSchema
  });
  const bench: Bench = { teamId, appId: 'assets', people, labels };
  for (const [name, role] of others) {
    const who = of(bench, name);
    await driver.invite(bench, admin, { id: `join-${name}`, email: who.email, role, expectedVersion: 0 });
    await driver.accept(bench, who, `join-${name}`);
  }
  return bench;
}
/**
 * 一个人：邮箱的本地部分带一段随机的加号后缀（认证服务的邮箱唯一，各场景的人互不相同），脱敏之后只剩首字母与域名，与后缀无关。
 */
function person(name: string, local = name, domain = 'example.test'): Person {
  return { id: randomUUID(), email: `${local}+${randomUUID().slice(0, 8)}@${domain}`, verified: true, name };
}
/** 金样里人的占位：标识换成角色名，邮箱换成 `<email:角色>`，邮箱带大写时它的小写写法另记成 `<email-lower:角色>`。 */
function label(labels: Map<string, string>, who: Person): void {
  labels.set(who.id, `<${who.name}>`);
  labels.set(who.email, `<email:${who.name}>`);
  if (who.email !== who.email.toLowerCase()) labels.set(who.email.toLowerCase(), `<email-lower:${who.name}>`);
}
/** 工作台之外的一个人（受邀而尚未加入）：登记账号与占位。 */
async function outsider(bench: Bench, name: string): Promise<Person> {
  const who = person(name);
  bench.people.set(name, who);
  label(bench.labels, who);
  await registerUsers(db, [who]);
  return who;
}
function of(bench: Bench, name: string): Person {
  const who = bench.people.get(name);
  if (!who) throw new Error(`No person ${name} in this workbench`);
  return who;
}
const scope = (bench: Bench) => [bench.teamId, bench.appId];
async function generation(bench: Bench, name: string): Promise<number> {
  const { rows } = await pool.query<{ generation: number }>(
    'SELECT generation FROM admin_private.memberships WHERE team_id = $1 AND app_id = $2 AND user_id = $3',
    [...scope(bench), of(bench, name).id]
  );
  if (!rows[0]) throw new Error(`${name} has no membership row`);
  return rows[0].generation;
}

/** 以成员身份建一条分支并推送一个版本，返回分支标识。 */
async function pushedBranch(bench: Bench, who: Person, name: string): Promise<string> {
  const id = randomUUID();
  bench.labels.set(id, `<branch:${name}>`);
  const op = (data: Record<string, unknown>) =>
    commands.operation(who, bench.teamId, bench.appId, { operationId: randomUUID(), ...data } as Command);
  const parent = await sharedHead(bench);
  await op({ type: 'task', id, name, expectedHead: parent });
  await op({
    type: 'upload',
    register: null,
    taskId: id,
    expectedHead: parent,
    commits: [
      taskCommit({
        id: randomUUID(),
        parent,
        authorId: who.id,
        message: name,
        changes: diffAssets(
          {},
          { [randomUUID()]: { entity: 'AssetCategory', fields: { name: `${name}-${randomUUID()}` } } }
        )
      })
    ]
  });
  return id;
}
/** 送审一条已推送的分支（进行中的变更请求）。 */
async function submittedRequest(bench: Bench, who: Person, taskId: string): Promise<void> {
  const id = randomUUID();
  bench.labels.set(id, '<request>');
  const { rows } = await pool.query<{ head: string }>(
    'SELECT head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = $3',
    [...scope(bench), `tasks/${taskId}`]
  );
  await commands.operation(who, bench.teamId, bench.appId, {
    operationId: randomUUID(),
    type: 'submit',
    id,
    taskId,
    title: 'leftover',
    description: '',
    expectedSource: rows[0].head
  } as Command);
}
async function sharedHead(bench: Bench): Promise<string> {
  const { rows } = await pool.query<{ head: string }>(
    "SELECT head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'",
    scope(bench)
  );
  return rows[0].head;
}

/** 一步写下的东西（金样里的一项）。 */
interface StepRecord {
  step: string;
  revision: number;
  auditCount: number;
  receipts: number;
  audit: unknown[];
  notifications: unknown[];
  broadcasts: unknown[];
}
/** 一步之前的读数。 */
interface Mark {
  auditSeq: number;
  noticeSeq: number;
  revision: number;
  auditCount: number;
  receipts: number;
  messages: Set<string>;
}

async function mark(bench: Bench): Promise<Mark> {
  const { rows } = await pool.query<{
    audit_seq: string;
    notice_seq: string;
    revision: string;
    audit_count: string;
    receipts: string;
    messages: string[];
  }>(
    `SELECT
       (SELECT coalesce(max(seq), 0) FROM public.admin_audit WHERE team_id = $1 AND app_id = $2) AS audit_seq,
       (SELECT coalesce(max(seq), 0) FROM admin_private.notifications WHERE team_id = $1 AND app_id = $2) AS notice_seq,
       (SELECT revision FROM public.admin_workspace_versions WHERE team_id = $1 AND app_id = $2) AS revision,
       (SELECT audit_count FROM public.admin_workspace_versions WHERE team_id = $1 AND app_id = $2) AS audit_count,
       (SELECT count(*) FROM admin_private.operations WHERE team_id = $1 AND app_id = $2) AS receipts,
       ARRAY(SELECT id::text FROM realtime.messages WHERE topic = $3) AS messages`,
    [...scope(bench), topicOf(bench)]
  );
  const row = rows[0];
  return {
    auditSeq: Number(row.audit_seq),
    noticeSeq: Number(row.notice_seq),
    revision: Number(row.revision),
    auditCount: Number(row.audit_count),
    receipts: Number(row.receipts),
    messages: new Set(row.messages)
  };
}
/** 工作台所在团队的频道（ADMIN-US-290 阶段 E1 起广播在平台的团队频道上，读出来解码回原来的形状，见 `team-broadcast.testing.ts`）。 */
const topicOf = (bench: Bench) => teamTopic(bench.teamId);

/** 深度替换：标识与有效期换成占位。 */
function relabel(value: unknown, labels: Map<string, string>): unknown {
  if (typeof value === 'string') return labels.get(value) ?? value;
  if (typeof value === 'number') return labels.get(String(value)) ?? value;
  if (Array.isArray(value)) return value.map(item => relabel(item, labels));
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, relabel(item, labels)]));
  return value;
}

/** 各步审计事件的操作 ID（每步至多一个），按执行顺序。 */
const stepOperations: unknown[] = [];

/** 按 JSON 文本排序：同一步里的通知与广播没有先后之分，换成占位之后按内容排。 */
const byJson = (a: unknown, b: unknown) => JSON.stringify(a).localeCompare(JSON.stringify(b));

/** 执行一步并读出它写下的东西；一步里的审计事件共用同一个操作 ID（之后换成占位）。 */
async function record(bench: Bench, step: string, work: () => Promise<void>): Promise<StepRecord> {
  const before = await mark(bench);
  await work();
  const after = await mark(bench);
  const audit = await pool.query<{
    id: string;
    actor_id: string;
    action: string;
    details: Record<string, unknown>;
    created_at: Date;
    pr_id: string | null;
    thread_id: string | null;
  }>(
    `SELECT id, actor_id, action, details, created_at, pr_id, thread_id FROM public.admin_audit
     WHERE team_id = $1 AND app_id = $2 AND seq > $3 ORDER BY seq`,
    [...scope(bench), before.auditSeq]
  );
  const operations = new Set<unknown>();
  const events = audit.rows.map(row => {
    const event = row.details;
    const details = event['details'] as Record<string, unknown>;
    // 审计行的列与事件对象一致；事件的操作 ID 与详情里的一致；时刻是毫秒数，与 created_at 相同
    expect(event['id']).toBe(row.id);
    expect(event['actorId']).toBe(row.actor_id);
    expect(event['action']).toBe(row.action);
    expect(details['operationId']).toBe(event['operationId']);
    expect(event['at']).toBe(row.created_at.getTime());
    operations.add(event['operationId']);
    return relabel(
      {
        actor: row.actor_id,
        action: row.action,
        prId: row.pr_id,
        threadId: row.thread_id,
        event: {
          ...event,
          id: '<event>',
          at: '<at>',
          operationId: '<operation>',
          details: { ...details, operationId: '<operation>' }
        }
      },
      bench.labels
    );
  });
  expect(operations.size).toBeLessThanOrEqual(1);
  stepOperations.push(...operations);
  const notices = await pool.query<{
    user_id: string;
    kind: string;
    pr_id: string | null;
    thread_id: string | null;
    candidate_id: string | null;
    read: boolean;
    at: string;
    details: Record<string, unknown>;
  }>(
    `SELECT user_id, kind, pr_id, thread_id, candidate_id, read, at, details FROM admin_private.notifications
     WHERE team_id = $1 AND app_id = $2 AND seq > $3 ORDER BY seq`,
    [...scope(bench), before.noticeSeq]
  );
  const notifications = notices.rows
    .map(row => {
      expect(Number(row.at)).toBeGreaterThan(0);
      return relabel(
        {
          recipient: row.user_id,
          kind: row.kind,
          prId: row.pr_id,
          threadId: row.thread_id,
          candidateId: row.candidate_id,
          read: row.read,
          details: row.details
        },
        bench.labels
      );
    })
    .sort(byJson);
  const messages = await pool.query<{ id: string; event: string; payload: Record<string, unknown> }>(
    `SELECT id::text, event, payload FROM realtime.messages WHERE topic = $1 AND extension = 'broadcast'`,
    [topicOf(bench)]
  );
  const broadcasts = adminBroadcastsOf(
    messages.rows.filter(row => !before.messages.has(row.id)),
    bench.appId
  )
    .map(row => {
      // realtime.send() 给载荷补的消息标识不比
      const payload = Object.fromEntries(
        Object.entries(row.payload).filter(([key]) => key !== 'id' && key !== 'revision')
      );
      const relabelled = relabel(payload, bench.labels) as Record<string, unknown>;
      // 收件人与撤权的成员按标识排序：换成角色名之后重新排，金样与标识的随机值无关
      for (const key of ['noticeUserIds', 'userIds'])
        if (Array.isArray(relabelled[key])) relabelled[key] = [...(relabelled[key] as string[])].sort();
      return {
        event: row.event,
        payload: { ...relabelled, revision: Number(row.payload['revision']) - before.revision }
      };
    })
    .sort(byJson);
  return {
    step,
    revision: after.revision - before.revision,
    auditCount: after.auditCount - before.auditCount,
    receipts: after.receipts - before.receipts,
    audit: events,
    notifications,
    broadcasts
  };
}

/** 一个场景：名字与录下的各步。 */
type Scenario = readonly [name: string, run: () => Promise<StepRecord[]>];

const scenarios: readonly Scenario[] = [
  [
    'invite, resend, revoke',
    async () => {
      const bench = await workbench();
      const admin = of(bench, 'admin');
      const email = (await outsider(bench, 'invitee')).email;
      return [
        await record(bench, 'invite', () =>
          driver.invite(bench, admin, { id: 'inv', email, role: 'editor', expectedVersion: 0 })
        ),
        await record(bench, 'resend', () =>
          driver.invite(bench, admin, { id: 'inv', email, role: 'editor', expectedVersion: 1 })
        ),
        await record(bench, 'revoke', () => driver.revoke(bench, admin, 'inv', 2))
      ];
    }
  ],
  [
    'invite then accept',
    async () => {
      const bench = await workbench();
      const admin = of(bench, 'admin');
      const invitee = await outsider(bench, 'newcomer');
      return [
        await record(bench, 'invite', () =>
          driver.invite(bench, admin, { id: 'inv', email: invitee.email, role: 'reviewer', expectedVersion: 0 })
        ),
        await record(bench, 'accept', () => driver.accept(bench, invitee, 'inv'))
      ];
    }
  ],
  [
    'invite then decline with two managers',
    async () => {
      const bench = await workbench([['manager', 'admin']]);
      const decliner = await outsider(bench, 'decliner');
      await driver.invite(bench, of(bench, 'admin'), {
        id: 'inv',
        email: decliner.email,
        role: 'viewer',
        expectedVersion: 0
      });
      return [await record(bench, 'decline', () => driver.decline(bench, decliner, 'inv'))];
    }
  ],
  [
    'role change by another manager',
    async () => {
      const bench = await workbench([
        ['manager', 'admin'],
        ['editor', 'editor']
      ]);
      const target = of(bench, 'editor').id;
      const current = await generation(bench, 'editor');
      return [
        await record(bench, 'member', () =>
          driver.setMember(bench, of(bench, 'manager'), target, rolePresets.reviewer, current)
        )
      ];
    }
  ],
  [
    'same permissions resent',
    async () => {
      const bench = await workbench([['editor', 'editor']]);
      const current = await generation(bench, 'editor');
      return [
        await record(bench, 'member', () =>
          driver.setMember(bench, of(bench, 'admin'), of(bench, 'editor').id, rolePresets.editor, current)
        )
      ];
    }
  ],
  [
    'removal of a member who owns a branch and an open request',
    async () => {
      const bench = await workbench([
        ['manager', 'admin'],
        ['editor', 'editor']
      ]);
      const editor = of(bench, 'editor');
      await submittedRequest(bench, editor, await pushedBranch(bench, editor, 'open'));
      await pushedBranch(bench, editor, 'draft');
      const current = await generation(bench, 'editor');
      return [await record(bench, 'member', () => driver.setMember(bench, of(bench, 'admin'), editor.id, [], current))];
    }
  ],
  [
    'removal of an already inactive member',
    async () => {
      const bench = await workbench([['viewer', 'viewer']]);
      const admin = of(bench, 'admin');
      const viewer = of(bench, 'viewer').id;
      await driver.setMember(bench, admin, viewer, [], await generation(bench, 'viewer'));
      const current = await generation(bench, 'viewer');
      return [await record(bench, 'member', () => driver.setMember(bench, admin, viewer, [], current))];
    }
  ],
  [
    'self leave with leftovers',
    async () => {
      // 离开者的邮箱带大写：遗留通知的详情里记的是存下的邮箱
      const bench = await workbench([
        ['manager', 'admin'],
        ['leaver', 'editor', ['Leaver.Mixed', 'Example.test']]
      ]);
      const leaver = of(bench, 'leaver');
      await pushedBranch(bench, leaver, 'leftover');
      return [await record(bench, 'leave', () => driver.leave(bench, leaver))];
    }
  ],
  [
    'repeated accept and decline',
    async () => {
      const bench = await workbench([['joined', 'editor']]);
      const admin = of(bench, 'admin');
      const declined = await outsider(bench, 'declined');
      await driver.invite(bench, admin, {
        id: 'inv-declined',
        email: declined.email,
        role: 'viewer',
        expectedVersion: 0
      });
      await driver.decline(bench, declined, 'inv-declined');
      return [
        await record(bench, 'accept again', () => driver.accept(bench, of(bench, 'joined'), 'join-joined')),
        await record(bench, 'decline again', () => driver.decline(bench, declined, 'inv-declined'))
      ];
    }
  ],
  [
    'self set_permissions([])',
    async () => {
      const bench = await workbench([['manager', 'admin']]);
      const manager = of(bench, 'manager');
      const current = await generation(bench, 'manager');
      return [await record(bench, 'member', () => driver.setMember(bench, manager, manager.id, [], current))];
    }
  ]
];

/** 把一条退出的审计事件写成金样里的形状：自己把权限清空的那一步，平台的触发器记成退出（`leave`）。 */
function asLeave(entry: unknown): unknown {
  const { event, ...row } = entry as { event: Record<string, unknown> } & Record<string, unknown>;
  const details = event['details'] as Record<string, unknown>;
  const result = details['result'] as Record<string, unknown>;
  const snapshot = details['snapshot'] as Record<string, unknown>;
  return {
    ...row,
    action: 'leave',
    event: {
      ...event,
      action: 'leave',
      details: {
        type: 'leave',
        operationId: details['operationId'],
        result: {
          userId: result['userId'],
          generation: result['generation'],
          previousPermissions: result['previousPermissions'],
          branches: 0,
          requests: 0
        },
        snapshot: { actor: snapshot['actor'] }
      }
    }
  };
}

/**
 * 阶段 M 起与金样的差异（见文件开头）：没有回执；自己把权限清空记成退出；遗留通知详情里的邮箱是小写的写法；阶段 E1 起移出已停用的
 * 成员不再有撤权事件。操作 ID 在金样与实际里
 * 都换成了占位，服务端生成的那一处另在用例里核对。
 */
function withPhaseMDeltas(golden: Record<string, StepRecord[]>): Record<string, StepRecord[]> {
  const expected = structuredClone(golden);
  // ADMIN-US-290 阶段 E1：撤权事件改由平台成员表上的触发器发，只在原来可读的成员少了权限时发；本来就停用的成员再被移出一次
  // 不再发（他本来就不在频道里，原来的 Admin 触发器照样发了一条）
  for (const step of expected['removal of an already inactive member'])
    step.broadcasts = step.broadcasts.filter(item => (item as { event: string }).event !== 'revoked');
  for (const steps of Object.values(expected)) for (const step of steps) step.receipts = 0;
  for (const step of expected['self set_permissions([])']) step.audit = step.audit.map(asLeave);
  for (const step of expected['self leave with leftovers'])
    step.notifications = step.notifications
      .map(notice => {
        const { details, ...rest } = notice as { details: Record<string, unknown> };
        return { ...rest, details: { ...details, email: '<email-lower:leaver>' } };
      })
      .sort(byJson);
  return expected;
}

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-member-golden' });
  pool = db.pool;
  repository = new CollaborationRepository(pool);
  commands = entryCommands(pool);
}, 120_000);

afterAll(async () => {
  await db?.stop();
});

describe('成员与邀请动作的审计、通知、修订号与广播（ADMIN-US-290 阶段 M，AC#4，T5）', () => {
  it('经平台 RPC 与经 Admin 引擎录下的金样相同，只差写明的四处', { timeout: 120_000 }, async () => {
    const recorded: Record<string, StepRecord[]> = {};
    for (const [name, run] of scenarios) recorded[name] = await run();
    const golden = JSON.parse(await readFile(goldenFile, 'utf8')) as Record<string, StepRecord[]>;
    // 差异一：操作 ID 由服务端每个事务生成一个——都是 UUID，各步互不相同（同一步共用一个已在 record() 里核对）
    expect(stepOperations.length).toBeGreaterThan(0);
    for (const operation of stepOperations)
      expect(operation).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(new Set(stepOperations).size).toBe(stepOperations.length);
    // 差异二至四：没有回执、自己清空权限记成退出、遗留通知里的邮箱是小写
    expect(recorded['self set_permissions([])'][0].audit).toEqual(
      golden['self set_permissions([])'][0].audit.map(asLeave)
    );
    expect(recorded).toEqual(withPhaseMDeltas(golden));
    // 触发器的白名单就是 `memberAuditFields`（引擎里的成员命令删掉之后它是这份白名单的 TypeScript 写法）：每条详情的键不多不少
    const events = Object.values(recorded).flatMap(steps =>
      steps.flatMap(step => step.audit.map(entry => (entry as { event: { details: Record<string, unknown> } }).event))
    );
    expect(events.length).toBeGreaterThan(0);
    for (const event of events) {
      const details = event.details;
      const action = details['type'] as MemberAction;
      const spec = memberAuditFields[action];
      expect(spec, action).toBeDefined();
      expect(Object.keys(details).sort(), action).toEqual(
        ['type', 'operationId', 'result', 'snapshot', ...spec.command.filter(key => Object.hasOwn(details, key))].sort()
      );
      expect(
        spec.command.filter(key => !Object.hasOwn(details, key)),
        `${action} 缺的参数字段`
      ).toEqual([]);
      const result = Object.keys(details['result'] as Record<string, unknown>);
      expect(
        result.filter(key => !spec.result.includes(key)),
        `${action} 多出的结果字段`
      ).toEqual([]);
    }
  });
});
