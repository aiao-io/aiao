import { describe, expect, it } from 'vitest';
import { CollaborationError } from '../model.js';
import { assetSchema } from '../schema.testing.js';
import { emptyState, PgWorkspaceLoader, PgWorkspaceWriter, teamRefLockKey, type Queryable } from './pg-workspace.js';
import { noEffects } from './plan.js';
import { defaultQuota } from './quota.js';
import { stateChanges } from './state-changes.js';

/**
 * 命令路径的读写在 SQL 一层的约定（ADMIN-US-290 阶段 C 起读写平台的 `rx_team` 与 Admin 的附表；真实读写见
 * `admin-commands.integration.spec.ts`）：初始化随工作区写入的行缺失时按带标识的内部错误失败，不让 null 流进引擎；分支在取引用锁之后另发
 * 一条语句读登记行与状态行；走平台的命令才写的那几类明确拒绝。这里用按 SQL 片段应答的连接模拟，没有登记的语句按「没有行」应答。
 */
type Answer = { rows: unknown[]; rowCount: number };
const one = (row: unknown = {}): Answer => ({ rows: [row], rowCount: 1 });
/** 记下每条语句与参数的连接，按 SQL 片段应答（先登记的先匹配）。 */
function recording(answers: [fragment: string, answer: Answer][]) {
  const statements: { sql: string; params: unknown[] }[] = [];
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      statements.push({ sql, params });
      return answers.find(([fragment]) => sql.includes(fragment))?.[1] ?? { rows: [], rowCount: 0 };
    }
  } as unknown as Queryable;
  return { client, statements };
}
const context = { actorId: 'u', operationId: 'op', quota: defaultQuota };

describe('命令路径读取工作台', () => {
  const workspace: [string, Answer] = [
    'FROM admin_private.workspaces w',
    one({ name: 'Team', initial_admin_id: 'admin', member_usage: [] })
  ];
  const workbench: [string, Answer] = [
    'FROM rx_team.workbenches',
    one({
      trunk: 'shared',
      schema: { version: 2, entities: [] },
      policy: { stages: [], keepApprovals: false, mergeMethod: 'squash' },
      policy_revision: 3
    })
  ];

  it('工作区行不在时返回 false（与无权访问同样拒绝），不读平台', async () => {
    const { client, statements } = recording([]);
    expect(await new PgWorkspaceLoader(client, 'team', 'app').workbench()).toBe(false);
    expect(statements).toHaveLength(1);
  });
  it('平台的工作台行或它当前版本的清单缺失时按内部错误失败，不把 null 交给引擎', async () => {
    await expect(new PgWorkspaceLoader(recording([workspace]).client, 'team', 'app').workbench()).rejects.toThrow(
      'The platform workbench of team/app is missing'
    );
    await expect(
      new PgWorkspaceLoader(recording([workspace, workbench]).client, 'team', 'app').workbench()
    ).rejects.toThrow('The schema 2 of team/app is missing');
  });
  it('取工作台不加任何锁：治理行与全部成员行的共享锁（阶段 M 的 lock_members）不在了', async () => {
    const { client, statements } = recording([
      [
        'JOIN public.admin_workspace_versions v',
        one({ root: 'c0', mainline_versions: 0, storage_bytes: 0, quota_versions: null, quota_storage: null })
      ],
      workspace,
      workbench,
      ['FROM admin_private.schema_meta', one({ manifest: { ...assetSchema, schemaVersion: 2 } })],
      ['FROM rx_team.refs', one({ head: 'c1' })]
    ]);
    const loader = new PgWorkspaceLoader(client, 'team', 'app');
    expect(await loader.workbench()).toBe(true);
    expect(loader.state).toMatchObject({
      name: 'Team',
      schemaVersion: 2,
      head: 'c1',
      root: 'c0',
      policy: { version: 3 }
    });
    for (const { sql } of statements) {
      expect(sql).not.toMatch(/FOR (NO KEY UPDATE|UPDATE|SHARE)|advisory|lock_members|pull_members/);
    }
  });
});

describe('命令路径按平台的锁读分支（ADMIN-US-290 阶段 C，构建计划 §6）', () => {
  /** Admin 存储读出的分支登记行连同状态行与被谁接替（驱动把 bigint 读成字符串）。 */
  const taskRow = {
    id: 't',
    name: '调价',
    owner_id: 'u',
    base: 'b',
    origin_task_id: null,
    succeeded_from: null,
    origin_base: 'o',
    archived_at: '1700000000000',
    deleted_at: null,
    state_revision: 2,
    state_changed_at: '1700000000000',
    state_changed_by: 'u',
    past_owners: ['u'],
    version_authors: ['u'],
    transfer_to: 'v',
    transfer_by: 'u',
    transfer_at: '1700000000001',
    succeeded_by: 's'
  };

  it('排他锁分支引用就是平台的 lockRef（同一个咨询锁键），锁之后另发语句读引用的头与登记行、状态行：等在锁上的命令看得到锁释放之前刚提交的变化', async () => {
    const { client, statements } = recording([
      ['FROM rx_team.refs', one({ head: 'h', revision: 4, squashed_by: null })],
      ['FROM admin_private.tasks t', one(taskRow)]
    ]);
    const loader = new PgWorkspaceLoader(client, 'team', 'app');
    await loader.task('t', 'update');
    const [lock, ref, registration] = statements;
    expect(lock.sql).toContain('pg_advisory_xact_lock(hashtextextended($1, 0))');
    expect(lock.params).toEqual([teamRefLockKey({ teamId: 'team', appId: 'app' }, 'tasks/t')]);
    expect(lock.params).toEqual(['rx_team/ref/team/app/tasks/t']);
    expect(ref.sql).toContain('FROM rx_team.refs');
    expect(registration.sql).toContain('succeeded_from = t.id');
    expect(registration.sql).not.toMatch(/FOR (UPDATE|SHARE)/);
    expect(loader.state.tasks.t).toEqual({
      id: 't',
      name: '调价',
      ownerId: 'u',
      base: 'b',
      head: 'h',
      originTaskId: null,
      succeededFrom: null,
      originBase: 'o',
      succeededBy: 's',
      archivedAt: 1700000000000,
      deletedAt: null,
      stateRevision: 2,
      stateChangedAt: 1700000000000,
      stateChangedBy: 'u',
      pastOwners: ['u'],
      versionAuthors: ['u'],
      transfer: { toId: 'v', byId: 'u', at: 1700000000001 }
    });
  });

  it('共享锁取同一个键上的 pg_advisory_xact_lock_shared（与平台的排他锁互斥）；分支不存在时什么都不放进状态', async () => {
    const { client, statements } = recording([]);
    const loader = new PgWorkspaceLoader(client, 'team', 'app');
    await loader.task('gone', 'share');
    expect(statements[0].sql).toContain('pg_advisory_xact_lock_shared(hashtextextended($1, 0))');
    expect(statements[0].params).toEqual(['rx_team/ref/team/app/tasks/gone']);
    expect(loader.state.tasks).toEqual({});
  });

  it('引用在而登记行或状态行不在（或反过来）时按内部错误失败，不按初始状态放行', async () => {
    const refOnly = recording([['FROM rx_team.refs', one({ head: 'h', revision: 1, squashed_by: null })]]);
    await expect(new PgWorkspaceLoader(refOnly.client, 'team', 'app').task('t', 'update')).rejects.toThrow(
      'Task t in team/app lacks its registration or its ref'
    );
    const rowOnly = recording([['FROM admin_private.tasks t', one(taskRow)]]);
    await expect(new PgWorkspaceLoader(rowOnly.client, 'team', 'app').task('t', 'none')).rejects.toThrow(
      'Task t in team/app lacks its registration or its ref'
    );
  });

  it('来源链仍是一条递归查询读完（RV-01a239c809df74599b501219fa5b274d），分支头读平台的引用，不加锁', async () => {
    const row = Object.fromEntries(Object.entries(taskRow).filter(([key]) => key !== 'succeeded_by'));
    const { client, statements } = recording([['WITH RECURSIVE chain', one({ ...row, head: 'h' })]]);
    const loader = new PgWorkspaceLoader(client, 'team', 'app');
    expect(await loader.taskLineage('t')).toEqual(['t']);
    expect(statements).toHaveLength(1);
    expect(statements[0].sql).toContain('coalesce(t.origin_task_id, t.succeeded_from)');
    expect(statements[0].sql).toContain('FROM rx_team.refs x');
    expect(statements[0].sql).not.toMatch(/FOR (UPDATE|SHARE)/);
    expect(loader.state.tasks.t).toMatchObject({ name: '调价', head: 'h', originBase: 'o', stateRevision: 2 });
  });

  it('锁成员只锁用到的几行（平台的 pull_members），锁之后重读；锁后已不是成员的从状态里拿掉', async () => {
    const { client, statements } = recording([
      ['FROM rx_team.pull_members', { rows: [], rowCount: 0 }],
      [
        'user_id = ANY($3::text[])',
        one({ user_id: 'a', email: 'a@example.test', permissions: ['read'], generation: 3, active: true })
      ]
    ]);
    const loader = new PgWorkspaceLoader(client, 'team', 'app');
    loader.state.members = {
      a: { id: 'a', email: 'a@example.test', permissions: ['read', 'edit'], generation: 2, active: true },
      b: { id: 'b', email: 'b@example.test', permissions: ['read'], generation: 1, active: true }
    };
    await loader.lockMembers(['a', 'b']);
    expect(statements[0].sql).toContain('rx_team.pull_members($1, $2::text[])');
    expect(statements[0].params).toEqual(['team', ['a', 'b']]);
    expect(loader.state.members).toEqual({
      a: { id: 'a', email: 'a@example.test', permissions: ['read'], generation: 3, active: true }
    });
  });
});

describe('命令路径写回（Admin 专属命令）', () => {
  const task = {
    id: 't',
    name: '调价',
    ownerId: 'u',
    base: 'b',
    head: 'h',
    originTaskId: null,
    succeededFrom: null,
    originBase: null,
    archivedAt: null,
    deletedAt: null,
    stateRevision: 3,
    stateChangedAt: 900,
    stateChangedBy: 'u',
    pastOwners: ['u'],
    versionAuthors: ['u'],
    transfer: null
  };
  const before = { ...emptyState('team', 'app'), head: 'c1', revision: 4, tasks: { t: task } };
  const after = {
    ...before,
    revision: 5,
    tasks: { t: { ...task, name: '调价（二）', stateRevision: 4, stateChangedAt: 1000 } }
  };
  const present: [string, Answer][] = [['WITH version AS', one()]];
  const writer = (client: Queryable) => new PgWorkspaceWriter(client, 'team', 'app', context);

  it('版本行缺失时按内部错误失败：不能提交了业务行却不前进修订号、也不广播失效通知', async () => {
    const { client } = recording([['UPDATE admin_private.task_states', one()]]);
    await expect(writer(client).save(stateChanges(before, after), noEffects(), 1000)).rejects.toThrow(
      'The workspace version of team/app is missing'
    );
  });

  it('上移命令才写的那几类（主干、已有分支头、新的变更请求、候选、审核、策略、数据模式）明确拒绝，什么都不写', async () => {
    const { client, statements } = recording(present);
    const moved = { ...before, head: 'c2', revision: 5 };
    await expect(writer(client).save(stateChanges(before, moved), noEffects(), 1000)).rejects.toThrow(
      'Admin-only commands never write trunk'
    );
    const pushed = { ...before, revision: 5, tasks: { t: { ...task, head: 'h2' } } };
    await expect(writer(client).save(stateChanges(before, pushed), noEffects(), 1000)).rejects.toThrow(
      'Admin-only commands never write branch heads'
    );
    expect(statements).toEqual([]);
  });

  it('新分支：登记行带接替自与原起点（插入时写定、只追加），引用经平台的存储写下（上传者是操作者）并向团队频道发「引用推进了」', async () => {
    const { client, statements } = recording(present);
    const next = {
      ...task,
      id: 'next',
      base: 'm2',
      head: 'm2',
      succeededFrom: 't',
      originBase: 'b',
      stateRevision: 0,
      stateChangedAt: null,
      stateChangedBy: null,
      versionAuthors: []
    };
    await writer(client).save(
      stateChanges(before, { ...before, revision: 5, tasks: { ...before.tasks, next } }),
      noEffects(),
      0
    );
    const insert = statements.find(statement => statement.sql.includes('INSERT INTO admin_private.tasks'));
    expect(JSON.parse(String(insert?.params[2]))).toEqual([
      {
        id: 'next',
        name: '调价',
        owner_id: 'u',
        base: 'm2',
        origin_task_id: null,
        succeeded_from: 't',
        origin_base: 'b'
      }
    ]);
    const ref = statements.find(statement => statement.sql.includes('INSERT INTO rx_team.refs'));
    expect(ref?.params).toEqual(['team', 'app', 'tasks/next', 'm2', 'u']);
    expect(statements.findIndex(statement => statement.sql.includes('rx_team.commit_event'))).toBeGreaterThan(
      statements.indexOf(ref ?? statements[0])
    );
    // 新分支的状态行由插入触发器写（ADMIN-US-253），写回不另插状态行
    expect(statements.some(statement => statement.sql.includes('admin_private.task_states'))).toBe(false);
  });

  it('按旧修订号比较交换写状态行，不动登记行与引用；落空时以 stale 拒绝', async () => {
    const { client, statements } = recording([...present, ['UPDATE admin_private.task_states', one()]]);
    await writer(client).save(stateChanges(before, after), noEffects(), 1000);
    const update = statements.find(statement => statement.sql.includes('UPDATE admin_private.task_states'));
    expect(update?.sql).toContain('s.revision = x.expected');
    expect(JSON.parse(String(update?.params[2]))[0]).toMatchObject({ task_id: 't', expected: 3, revision: 4 });
    expect(statements.some(statement => /admin_private\.tasks|rx_team\.refs/.test(statement.sql))).toBe(false);
    const missed = recording(present);
    const error = await writer(missed.client)
      .save(stateChanges(before, after), noEffects(), 1000)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CollaborationError);
    expect(error).toMatchObject({ code: 'stale' });
  });

  it('接收移交：名单另取库里现有名单与这次名单的并集（ADMIN-US-254），不按修订号比较交换', async () => {
    const offered = { ...task, transfer: { toId: 'v', byId: 'u', at: 950 } };
    const accepted = {
      ...task,
      ownerId: 'v',
      pastOwners: ['u', 'v'],
      stateRevision: 4,
      stateChangedAt: 1000,
      stateChangedBy: 'v'
    };
    const changes = stateChanges({ ...before, tasks: { t: offered } }, { ...after, tasks: { t: accepted } });
    const { client, statements } = recording([
      ...present,
      ['UPDATE admin_private.task_states AS s SET name', one()],
      ['past_owners = ARRAY', one()]
    ]);
    await writer(client).save(changes, noEffects(), 1000);
    const lists = statements.find(statement => statement.sql.includes('past_owners = ARRAY'));
    expect(lists?.sql).toContain('unnest(s.past_owners || x.past_owners)');
    expect(lists?.sql).not.toContain('s.revision');
    expect(JSON.parse(String(lists?.params[2]))).toEqual([
      { task_id: 't', past_owners: ['u', 'v'], version_authors: ['u'] }
    ]);
  });

  it('改订阅者只写 pull_meta：平台持有的字段按加载时的副本核对，不重读平台的 PR（订阅不锁 PR 行，并发关闭不让它失败）', async () => {
    const pr = {
      id: 'p',
      taskId: 't',
      authorId: 'u',
      title: '调价',
      description: '',
      target: 'shared' as const,
      status: 'review' as const,
      revision: 2,
      candidateId: null,
      subscribers: ['u'],
      autoMerge: null
    };
    const loaded = { ...before, prs: { p: pr } };
    const subscribed = { ...loaded, revision: 5, prs: { p: { ...pr, subscribers: ['u', 'v'] } } };
    const { client, statements } = recording([
      ...present,
      ['UPDATE admin_private.pull_meta', one()],
      // 加载之后别人关闭了这个 PR：平台的行已是 closed
      [
        'FROM rx_team.pulls',
        one({ pull_id: 'p', source_ref: 'tasks/t', state: 'closed', draft: false, author_id: 'u', title: '调价' })
      ]
    ]);
    await writer(client).save(stateChanges(loaded, subscribed), noEffects(), 1000);
    expect(statements.some(statement => statement.sql.includes('FROM rx_team.pulls'))).toBe(false);
    const meta = statements.filter(statement => statement.sql.includes('admin_private.pull_meta'));
    expect(meta.map(statement => statement.params)).toEqual([['team', 'app', 'p', 'v']]);
    expect(meta[0].sql).toContain('array_append(subscribers, $4)');
  });

  describe('pull_meta 只写这条命令自己改了的，不把加载时读到的写回去', () => {
    const pr = {
      id: 'p',
      taskId: 't',
      authorId: 'u',
      title: '调价',
      description: '',
      target: 'shared' as const,
      status: 'review' as const,
      revision: 2,
      candidateId: 'c' as string | null,
      subscribers: ['u', 'v'],
      autoMerge: null
    };
    const loaded = { ...before, prs: { p: pr } };
    const answers: [string, Answer][] = [
      ...present,
      ['UPDATE admin_private.pull_meta', one()],
      ['UPDATE admin_private.task_states', one()]
    ];
    const saved = async (patch: Partial<typeof pr>, tasks = before.tasks) => {
      const { client, statements } = recording(answers);
      const changes = stateChanges(loaded, { ...loaded, revision: 5, tasks, prs: { p: { ...pr, ...patch } } });
      await writer(client).save(changes, noEffects(), 1000);
      return statements;
    };
    const metaOf = (statements: Awaited<ReturnType<typeof saved>>) =>
      statements.filter(statement => statement.sql.includes('admin_private.pull_meta'));

    it('取消订阅只移走这一个人；加一个人、移走另一个人各是一条语句', async () => {
      const [left] = metaOf(await saved({ subscribers: ['u'] }));
      expect(left.sql).toContain('array_remove(subscribers, $4)');
      expect(left.params).toEqual(['team', 'app', 'p', 'v']);
      const swapped = metaOf(await saved({ subscribers: ['u', 'w'] }));
      expect(swapped.map(({ sql, params }) => [/array_(append|remove)/.exec(sql)?.[1], params[3]])).toEqual([
        ['append', 'w'],
        ['remove', 'v']
      ]);
    });

    it('订阅者只换了先后不算改动，不发语句', async () => {
      expect(metaOf(await saved({ subscribers: ['v', 'u'] }))).toEqual([]);
    });

    it('修订号按库里此刻的加一，不写加载时算出的数；同时清掉预览，订阅者不动', async () => {
      const [bumped, ...rest] = metaOf(await saved({ revision: 3, candidateId: null }));
      expect(rest).toEqual([]);
      expect(bumped.sql).toContain('SET revision = m.revision + 1');
      expect(bumped.params).toEqual(['team', 'app', ['p'], true, null]);
      const [kept] = metaOf(await saved({ revision: 3 }));
      expect(kept.params).toEqual(['team', 'app', ['p'], false, null]);
    });

    it('修订号一次加了不止一、往回退，或换了预览却没有加修订号：引擎与存储约定不一致，按内部错误处理，不写 pull_meta', async () => {
      for (const patch of [{ revision: 4 }, { revision: 1 }, { candidateId: null }]) {
        const { client, statements } = recording(answers);
        const changes = stateChanges(loaded, { ...loaded, revision: 5, prs: { p: { ...pr, ...patch } } });
        await expect(writer(client).save(changes, noEffects(), 1000)).rejects.toThrow(
          'Admin-only commands revise pull p by one'
        );
        expect(statements.some(({ sql }) => sql.includes('admin_private.pull_meta'))).toBe(false);
      }
    });

    it('取锁的先后（X28）：pull_meta 在分支状态行之前', async () => {
      const accepted = { t: { ...task, ownerId: 'w', pastOwners: ['u', 'w'], stateRevision: 4, stateChangedAt: 1000 } };
      const statements = await saved({ subscribers: ['u', 'v', 'w'] }, accepted);
      const written = statements.flatMap(
        ({ sql }) => /UPDATE admin_private\.(pull_meta|task_states)/.exec(sql)?.[1] ?? []
      );
      expect(written).toEqual(['pull_meta', 'task_states', 'task_states']);
    });
  });

  it('Admin 专属命令改了平台持有的 PR 字段（来源分支之外）：按内部错误处理，什么都不写', async () => {
    const pr = {
      id: 'p',
      taskId: 't',
      authorId: 'u',
      title: '调价',
      description: '',
      target: 'shared' as const,
      status: 'review' as const,
      revision: 2,
      candidateId: null,
      subscribers: ['u'],
      autoMerge: null
    };
    const loaded = { ...before, prs: { p: pr } };
    const { client, statements } = recording(present);
    await expect(
      writer(client).save(
        stateChanges(loaded, { ...loaded, revision: 5, prs: { p: { ...pr, title: '改了标题' } } }),
        noEffects(),
        1000
      )
    ).rejects.toThrow('Admin-only commands changed platform-owned fields of pull p');
    expect(statements.some(statement => statement.sql.includes('pull_meta'))).toBe(false);
  });

  it('名单只许变长：缩短说明引擎与存储约定不一致，按内部错误处理（ADMIN-US-254）', () => {
    expect(() => stateChanges(before, { ...before, tasks: { t: { ...task, versionAuthors: [] } } })).toThrow(
      'The review lists of task t may only grow'
    );
  });
});
