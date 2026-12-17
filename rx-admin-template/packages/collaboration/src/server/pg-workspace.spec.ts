import { describe, expect, it } from 'vitest';
import { CollaborationError } from '../model.js';
import { emptyState, PgWorkspaceLoader, PgWorkspaceWriter, type Queryable } from './pg-workspace.js';
import { noEffects } from './plan.js';
import { stateChanges } from './state-changes.js';

/**
 * 数据损坏时的防线（真实读写路径见 `repository.integration.spec.ts`）：初始化随工作区写入的行缺失时，命令按带标识的内部错误失败，
 * 不让 null 流进引擎，也不静默空转。这里用按 SQL 片段应答的连接模拟缺行，没有登记的语句按「没有行」应答。
 */
type Answer = { rows: unknown[]; rowCount: number };
function connection(answers: [fragment: string, answer: Answer][]): Queryable {
  const empty: Answer = { rows: [], rowCount: 0 };
  return {
    query: async (sql: string) => answers.find(([fragment]) => sql.includes(fragment))?.[1] ?? empty
  } as unknown as Queryable;
}
const one = (row: unknown = {}): Answer => ({ rows: [row], rowCount: 1 });

describe('命令路径读取治理行', () => {
  const governance = one({ name: 'Team', initial_admin_id: 'admin', schema_version: 1, policy_version: 2 });
  const rest = (overrides: Record<string, unknown>) =>
    one({ stages: [], schema: { schemaVersion: 1, entities: [] }, head: 'c1', root: 'c0', members: [], ...overrides });

  it('治理行指向的审批策略版本缺失时按内部错误失败，不把 null 交给引擎', async () => {
    const loader = new PgWorkspaceLoader(
      connection([
        ['AS stages', rest({ stages: null })],
        ['FROM admin_private.workspaces', governance]
      ]),
      'team',
      'app'
    );
    await expect(loader.governance('none')).rejects.toThrow('The policy 2 of team/app is missing');
  });
});

describe('命令写回的最后两步', () => {
  const before = { ...emptyState('team', 'app'), head: 'c1', revision: 4 };
  const present: [string, Answer][] = [
    ['UPDATE admin_private.refs', one({ revision: 2 })],
    ['UPDATE public.admin_shared', one()],
    ['WITH version AS', one()]
  ];
  const save = (answers: [string, Answer][], after: typeof before) =>
    new PgWorkspaceWriter(connection(answers), 'team', 'app').save(stateChanges(before, after), noEffects(), 0);

  it('行都在时照常写回', async () => {
    await expect(save(present, { ...before, head: 'c2', revision: 5 })).resolves.toBeUndefined();
  });
  it('版本行缺失时按内部错误失败：不能提交了业务行却不前进修订号、也不广播失效通知', async () => {
    const answers = present.filter(([fragment]) => fragment !== 'WITH version AS');
    await expect(save(answers, { ...before, revision: 5 })).rejects.toThrow(
      'The workspace version of team/app is missing'
    );
  });
  it('公开的共享头投影缺失时按内部错误失败，不让浏览器读到的共享头停在旧值', async () => {
    const answers = present.filter(([fragment]) => fragment !== 'UPDATE public.admin_shared');
    await expect(save(answers, { ...before, head: 'c2', revision: 5 })).rejects.toThrow(
      'The shared head projection of team/app is missing'
    );
  });
});

describe('命令路径读写分支的接替关系（ADMIN-US-256）', () => {
  /** 记下每条语句与参数的连接，按 SQL 片段应答。 */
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
  /** 登记行与引用头：取锁的那条语句读的列（名称、所有者与状态在状态行里另读）。 */
  const row = {
    id: 't',
    base: 'b',
    origin_task_id: null,
    succeeded_from: null,
    origin_base: 'o',
    head: 'h'
  };
  /** 状态行（ADMIN-US-253）连同被谁接替：取锁之后另发的那条语句读的列；驱动把 bigint 读成字符串。 */
  const stateRow = {
    task_id: 't',
    name: '调价',
    owner_id: 'u',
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

  it('读分支先按锁读登记行与引用（带接替自与原起点），再另发一条不加锁的查询读状态行与被谁接替：等在行锁上的命令看得到锁释放之前刚提交的接替、改名、归档与删除', async () => {
    const { client, statements } = recording([
      ['FOR UPDATE OF r', one(row)],
      ['FROM admin_private.task_states', one(stateRow)]
    ]);
    const loader = new PgWorkspaceLoader(client, 'team', 'app');
    await loader.task('t', 'update');
    expect(statements).toHaveLength(2);
    const [locking, states] = statements;
    expect(locking.sql).toContain('t.succeeded_from, t.origin_base');
    expect(locking.sql).toContain('FOR UPDATE OF r');
    expect(locking.sql).not.toContain('succeeded_by');
    expect(locking.sql).not.toContain('task_states');
    expect(states.sql).not.toMatch(/FOR (UPDATE|SHARE)/);
    expect(states.sql).toContain('succeeded_from = s.task_id');
    expect(states.params).toEqual(['team', 'app', ['t']]);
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
      // 两份审核资格名单与待接收的移交（ADMIN-US-254）：时间列换成毫秒数
      pastOwners: ['u'],
      versionAuthors: ['u'],
      transfer: { toId: 'v', byId: 'u', at: 1700000000001 }
    });
  });

  it('没有接替者时被谁接替为 null；分支不存在时不另发查询', async () => {
    const found = recording([
      ['FOR SHARE OF r', one(row)],
      ['FROM admin_private.task_states', one({ ...stateRow, succeeded_by: null })]
    ]);
    const loader = new PgWorkspaceLoader(found.client, 'team', 'app');
    await loader.task('t', 'share');
    expect(found.statements).toHaveLength(2);
    expect(loader.state.tasks.t.succeededBy).toBeNull();
    const missing = recording([]);
    const empty = new PgWorkspaceLoader(missing.client, 'team', 'app');
    await empty.task('gone', 'update');
    expect(missing.statements).toHaveLength(1);
    expect(empty.state.tasks).toEqual({});
  });

  it('分支没有状态行时按内部错误失败（每条分支都由插入触发器得到状态行，ADMIN-US-253），不按默认状态放行', async () => {
    const { client } = recording([['FOR UPDATE OF r', one(row)]]);
    const loader = new PgWorkspaceLoader(client, 'team', 'app');
    await expect(loader.task('t', 'update')).rejects.toThrow('The state row of task t in team/app is missing');
    expect(loader.state.tasks).toEqual({});
  });

  it('来源链仍是一条递归查询读完（RV-01a239c809df74599b501219fa5b274d），沿另存来源与接替自走（接替分支继承退回修改，默认做法，待产品确认）', async () => {
    // 来源链的行带状态列，不带被谁接替（接替关系另由来源链本身走）
    const states = {
      name: stateRow.name,
      owner_id: stateRow.owner_id,
      archived_at: stateRow.archived_at,
      deleted_at: stateRow.deleted_at,
      state_revision: stateRow.state_revision,
      state_changed_at: stateRow.state_changed_at,
      state_changed_by: stateRow.state_changed_by,
      past_owners: stateRow.past_owners,
      version_authors: stateRow.version_authors,
      transfer_to: null,
      transfer_by: null,
      transfer_at: null
    };
    const { client, statements } = recording([['WITH RECURSIVE chain', one({ ...row, ...states })]]);
    const loader = new PgWorkspaceLoader(client, 'team', 'app');
    expect(await loader.taskLineage('t')).toEqual(['t']);
    expect(statements).toHaveLength(1);
    expect(statements[0].sql).toContain('coalesce(t.origin_task_id, t.succeeded_from)');
    // 来源链不加锁，名称、所有者与状态在同一条语句里连状态行读出（ADMIN-US-253：已删除的来源分支照样在链上）
    expect(statements[0].sql).toContain('JOIN admin_private.task_states s');
    expect(statements[0].sql).not.toMatch(/FOR (UPDATE|SHARE)/);
    expect(loader.state.tasks.t).toMatchObject({
      name: '调价',
      ownerId: 'u',
      succeededFrom: null,
      originBase: 'o',
      archivedAt: 1700000000000,
      stateRevision: 2
    });
  });

  it('写回新分支的登记行时带上接替自与原起点（插入时写定，表仍只追加）', async () => {
    const { client, statements } = recording([]);
    const before = emptyState('team', 'app');
    const after = {
      ...before,
      tasks: {
        next: {
          id: 'next',
          name: '调价',
          ownerId: 'u',
          base: 'm2',
          head: 'm2',
          originTaskId: null,
          succeededFrom: 't',
          originBase: 'b',
          archivedAt: null,
          deletedAt: null,
          stateRevision: 0,
          stateChangedAt: null,
          stateChangedBy: null,
          pastOwners: ['u'],
          versionAuthors: [],
          transfer: null
        }
      }
    };
    await new PgWorkspaceWriter(client, 'team', 'app').save(stateChanges(before, after), noEffects(), 0);
    const insert = statements.find(statement => statement.sql.includes('INSERT INTO admin_private.tasks'));
    expect(insert?.sql).toContain('succeeded_from text');
    expect(insert?.sql).toContain('origin_base text');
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
    expect(statements.some(statement => /UPDATE admin_private\.tasks/.test(statement.sql))).toBe(false);
    // 新分支的状态行由插入触发器写（ADMIN-US-253），写回不另插状态行
    expect(statements.some(statement => statement.sql.includes('admin_private.task_states'))).toBe(false);
  });
});

describe('命令路径写回分支的可变状态（ADMIN-US-253）', () => {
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
  const before = { ...emptyState('team', 'app'), revision: 4, tasks: { t: task } };
  const after = {
    ...before,
    revision: 5,
    tasks: { t: { ...task, name: '调价（二）', stateRevision: 4, stateChangedAt: 1000 } }
  };
  const present: [string, Answer][] = [['WITH version AS', one()]];

  it('按旧修订号比较交换写状态行（名称、所有者、归档、删除、修订号与最后变更），不动登记行与引用', async () => {
    const { client, statements } = recording([...present, ['UPDATE admin_private.task_states', one()]]);
    await new PgWorkspaceWriter(client, 'team', 'app').save(stateChanges(before, after), noEffects(), 1000);
    const update = statements.find(statement => statement.sql.includes('UPDATE admin_private.task_states'));
    expect(update?.sql).toContain('s.revision = x.expected');
    expect(JSON.parse(String(update?.params[2]))).toEqual([
      {
        task_id: 't',
        expected: 3,
        name: '调价（二）',
        owner_id: 'u',
        archived_at: null,
        deleted_at: null,
        revision: 4,
        changed_at: 1000,
        changed_by: 'u',
        transfer_to: null,
        transfer_by: null,
        transfer_at: null
      }
    ]);
    expect(statements.some(statement => /admin_private\.(tasks|refs)/.test(statement.sql))).toBe(false);
    // 名单没有变化时不写名单（ADMIN-US-254）
    expect(statements.some(statement => statement.sql.includes('past_owners ='))).toBe(false);
  });

  it('接收移交：状态行按旧修订号写新所有者与清掉的待接收，名单另取库里现有名单与这次名单的并集（ADMIN-US-254）', async () => {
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
    expect(changes.lists).toEqual({ t: { pastOwners: ['u', 'v'], versionAuthors: ['u'] } });
    const { client, statements } = recording([
      ...present,
      ['UPDATE admin_private.task_states AS s SET name', one()],
      ['past_owners = ARRAY', one()]
    ]);
    await new PgWorkspaceWriter(client, 'team', 'app').save(changes, noEffects(), 1000);
    const state = statements.find(statement => statement.sql.includes('SET name'));
    expect(JSON.parse(String(state?.params[2]))[0]).toMatchObject({ owner_id: 'v', transfer_to: null, expected: 3 });
    const lists = statements.find(statement => statement.sql.includes('past_owners = ARRAY'));
    expect(lists?.sql).toContain('unnest(s.past_owners || x.past_owners)');
    expect(lists?.sql).not.toContain('s.revision');
    expect(JSON.parse(String(lists?.params[2]))).toEqual([
      { task_id: 't', past_owners: ['u', 'v'], version_authors: ['u'] }
    ]);
  });

  it('名单只许变长：缩短说明引擎与存储约定不一致，按内部错误处理（ADMIN-US-254）', () => {
    expect(() => stateChanges(before, { ...before, tasks: { t: { ...task, versionAuthors: [] } } })).toThrow(
      'The review lists of task t may only grow'
    );
  });

  it('比较交换落空（状态行此间被别的命令改过）时以 stale 拒绝，整条命令回滚', async () => {
    const { client } = recording(present);
    const error = await new PgWorkspaceWriter(client, 'team', 'app')
      .save(stateChanges(before, after), noEffects(), 1000)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CollaborationError);
    expect(error).toMatchObject({ code: 'stale' });
  });

  it('退出时名下进行中的分支按状态行的所有者计，排除已归档与已删除的（C09 的数量口径）', async () => {
    const { client, statements } = recording([['AS branches', one({ branches: '2', requests: '1' })]]);
    const loader = new PgWorkspaceLoader(client, 'team', 'app');
    await loader.ownedWork('u');
    expect(statements[0].sql).toContain('FROM admin_private.task_states s');
    expect(statements[0].sql).toContain('s.archived_at IS NULL AND s.deleted_at IS NULL');
    expect(loader.state.owned).toEqual({ u: { branches: 2, requests: 1 } });
  });
});
