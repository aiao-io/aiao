/**
 * 数据 PR 的客户端（US-322）：`TeamPullClient` 经内存里的命令入口（真的引擎与处理函数）、`TeamPullSession` 的状态流与命令、
 * 由实体声明生成 schema 清单，以及插件里「仅经 PR」的声明与推送到主干的本机拦截。
 */
import {
  AiaoRx,
  createEntitySyncResolver,
  Entity,
  EntityBase,
  PropertyType,
  RelationKind,
  SyncType,
  type AiaoRxOptions,
  type SyncOptions
} from '@aiao/rx';
import { TeamCommitError } from '../commit-protocol.js';
import { TeamCommitSync } from '../commit-sync.js';
import { AiaoRxPluginTeam } from '../plugin.js';
import { TeamPullClient, TeamPullSession, teamSchemaOf, type TeamPullCommandOptions } from '../pulls.js';
import { memoryTeamServer } from '../testing/index.js';
import { rootCommit, uploadBody } from './commit-fixtures.js';
import { FakeSupabase } from './fake-supabase.js';
import {
  admin,
  author,
  matrix,
  merger,
  prices,
  priceSchema,
  priceUnit,
  reader,
  reviewer,
  taskCommit
} from './pull-fixtures.js';

/** 断言抛出 {@link TeamCommitError} 并交出它。 */
async function rejection(work: Promise<unknown>): Promise<TeamCommitError> {
  const error: unknown = await work.then(
    () => undefined,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(TeamCommitError);
  return error as TeamCommitError;
}

/** 内存里的命令入口：价目表工作台已登记、主干已建、作者上传了一条任务分支并建了 PR。 */
async function desk() {
  const server = memoryTeamServer();
  for (const [userId, permissions] of Object.entries(matrix)) server.database.member('acme', userId, permissions);
  const clientOf = (userId: string) =>
    new TeamPullClient({ url: `${server.url}/`, fetch: server.fetch, accessToken: async () => server.tokenOf(userId) });
  await clientOf(admin).registerSchema(prices, { schema: priceSchema });
  const upload = async (userId: string, body: object) =>
    server.fetch(`${server.url}/teams/acme/apps/prices/commits`, {
      method: 'POST',
      headers: { authorization: `Bearer ${server.tokenOf(userId)}`, 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
  await upload(author, uploadBody('main', null, [rootCommit('root')], 'op-root'));
  const task = taskCommit('t-1', 'root', author, [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
  await upload(author, uploadBody('tasks/t', null, [task], 'op-task'));
  const pull = await clientOf(author).create(prices, { sourceRef: 'tasks/t', title: '新价目' });
  const sessionOf = (userId: string) =>
    new TeamPullSession({ client: clientOf(userId), partition: prices, pullId: pull.pullId });
  return { server, clientOf, sessionOf, pull };
}

describe('TeamPullClient', () => {
  it('经命令入口走完：读工作台、列 PR、生成候选、批准、合并、读回结果', async () => {
    const { clientOf, pull, server } = await desk();
    expect(await clientOf(reader).workbench(prices)).toMatchObject({ trunk: 'main', protection: 'review' });
    expect((await clientOf(reader).list(prices)).map(item => item.pullId)).toEqual([pull.pullId]);
    const candidate = await clientOf(author).generateCandidate(prices, pull.pullId, {
      expectedRevision: pull.revision,
      resolutions: []
    });
    await clientOf(reviewer).review(prices, pull.pullId, {
      verdict: 'approve',
      candidateId: candidate.candidateId,
      expectedRevision: 0
    });
    const receipt = await clientOf(merger).merge(prices, pull.pullId, {
      candidateId: candidate.candidateId,
      expectedSourceHead: candidate.source,
      expectedTargetHead: candidate.target
    });
    expect(server.database.ref(prices, 'main')?.head).toBe(receipt.mergeCommitId);
    expect((await clientOf(reader).read(prices, pull.pullId)).pull.state).toBe('merged');
    const policy = await clientOf(admin).setPolicy(prices, {
      expectedRevision: 1,
      policy: { stages: [], keepApprovals: false }
    });
    expect(policy.protection).toBe('direct');
  });

  it('服务端的拒绝按错误码交回；没有会话、连不上与网关错误页各有对应', async () => {
    const { clientOf, pull, server } = await desk();
    const denied = await rejection(clientOf(reader).close(prices, pull.pullId, { expectedRevision: 1 }));
    expect(denied.code).toBe('forbidden');
    const anonymous = new TeamPullClient({ url: server.url, fetch: server.fetch, accessToken: async () => null });
    expect((await rejection(anonymous.list(prices))).code).toBe('unauthenticated');
    const offline = new TeamPullClient({
      url: server.url,
      accessToken: async () => 'memory:x',
      fetch: () => Promise.reject(new TypeError('network'))
    });
    expect((await rejection(offline.list(prices))).code).toBe('unavailable');
    const gateway = new TeamPullClient({
      url: server.url,
      accessToken: async () => 'memory:x',
      fetch: async () => new Response('<html>bad gateway</html>', { status: 502 })
    });
    expect((await rejection(gateway.list(prices))).details).toEqual({ status: 502 });
    const unknown = new TeamPullClient({
      url: server.url,
      accessToken: async () => 'memory:x',
      fetch: async () => new Response(JSON.stringify({ error: 'weird', details: null }), { status: 500 })
    });
    expect((await rejection(unknown.list(prices))).code).toBe('internal');
    expect((await rejection(clientOf(author).reopen(prices, pull.pullId, { expectedRevision: 1 }))).code).toBe('state');
  });

  it('ADMIN-US-290 P-E2：每条命令都可带 meta，原样进请求体；不带时请求体里没有这一项', async () => {
    const sent: Record<string, unknown>[] = [];
    const client = new TeamPullClient({
      url: 'https://commands.example.test',
      accessToken: async () => 'memory:x',
      fetch: async (_input, init) => {
        sent.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response('{}');
      }
    });
    const heads = { candidateId: 'c', expectedSourceHead: 's', expectedTargetHead: 't' };
    const raise = { sourceRef: 'tasks/t', title: 't', expectedSourceHead: 's' };
    const revision = { expectedRevision: 1 };
    const policy = { stages: [], keepApprovals: false };
    const commands: ((options: TeamPullCommandOptions) => Promise<unknown>)[] = [
      options => client.registerSchema(prices, { schema: priceSchema, ...options }),
      options => client.setPolicy(prices, { ...revision, policy, ...options }),
      options => client.create(prices, { sourceRef: 'tasks/t', title: 't', ...options }),
      options => client.generateCandidate(prices, 'p', { ...revision, resolutions: [], ...options }),
      options => client.review(prices, 'p', { ...revision, verdict: 'request_changes', ...options }),
      options => client.merge(prices, 'p', { ...heads, ...options }),
      options => client.close(prices, 'p', { ...revision, ...options }),
      options => client.reopen(prices, 'p', { ...revision, ...options }),
      options => client.submit(prices, { ...raise, ...options }),
      options => client.mergeBranch(prices, { ...raise, ...options }),
      options => client.approveAndMerge(prices, 'p', { ...heads, ...revision, ...options }),
      options => client.autoMerge(prices, 'p', { ...revision, enabled: true, ...options }),
      options => client.edit(prices, 'p', { ...revision, title: 't', ...options }),
      options => client.setDraft(prices, 'p', { ...revision, draft: true, ...options }),
      options => client.retarget(prices, 'p', { ...revision, sourceRef: 'tasks/u', ...options }),
      options => client.transition(prices, 'p', { ...revision, to: 'closed', ...options })
    ];
    const meta = { admin: { type: 'pr', fingerprint: 'f' } };
    for (const command of commands) {
      sent.length = 0;
      await command({ operationId: 'op-1', meta });
      await command({ operationId: 'op-1' });
      const [withMeta, without] = sent;
      expect(without).toMatchObject({ operationId: 'op-1' });
      expect(Object.hasOwn(without, 'meta')).toBe(false);
      expect(withMeta).toEqual({ ...without, meta });
    }
  });
});

describe('TeamPullSession', () => {
  it('读到 PR 之后入口是服务端判定的那一份；命令之后重新读，状态流跟着变', async () => {
    const { sessionOf } = await desk();
    const author$ = sessionOf(author);
    expect(author$.snapshot).toMatchObject({ status: 'idle', view: null, can: { generateCandidate: false } });
    await author$.refresh();
    expect(author$.snapshot.can).toMatchObject({ generateCandidate: true, approve: false, merge: false, close: true });
    expect(author$.snapshot.blockers).toEqual(['no_candidate', 'approvals_missing']);
    await author$.generateCandidate();
    const reviewer$ = sessionOf(reviewer);
    await reviewer$.refresh();
    expect(reviewer$.snapshot.can).toMatchObject({ approve: true, requestChanges: true, generateCandidate: false });
    await reviewer$.approve();
    const merger$ = sessionOf(merger);
    const statuses: string[] = [];
    const subscription = merger$.state$.subscribe(state => statuses.push(state.status));
    await merger$.merge();
    subscription.unsubscribe();
    expect(statuses).toEqual(['idle', 'working', 'working', 'idle']);
    expect(merger$.snapshot.view?.pull.state).toBe('merged');
    expect(merger$.snapshot.lastMerge?.trunk).toBe('main');
    expect(merger$.snapshot.can.merge).toBe(false);
  });

  it('被拒的命令：错误进状态并原样抛出，下一条命令开始时清空', async () => {
    const { sessionOf } = await desk();
    const reader$ = sessionOf(reader);
    const error = await rejection(reader$.generateCandidate());
    expect(error.details['problem']).toBe('needs_steer');
    expect(reader$.snapshot.error).toBe(error);
    await reader$.refresh();
    expect(reader$.snapshot.error).toBeNull();
    expect((await rejection(reader$.merge())).details['reasons']).toEqual(['no_candidate']);
  });

  it('合并的幂等键由 PR 与候选决定：重试同一个候选得到原回执；要求修改与撤销', async () => {
    const { sessionOf, server } = await desk();
    await sessionOf(author).generateCandidate();
    const finance$ = sessionOf(reviewer);
    await finance$.requestChanges('缺少币种');
    expect(finance$.snapshot.blockers).toContain('changes_requested');
    const admin$ = sessionOf(admin);
    await admin$.refresh();
    expect(admin$.snapshot.can.dismiss).toBe(true);
    await admin$.dismiss(reviewer, '已沟通');
    await admin$.approve();
    const merger$ = sessionOf(merger);
    await merger$.merge();
    const first = merger$.snapshot.lastMerge;
    const commits = server.database.commitIds(prices).length;
    const again = sessionOf(merger);
    await again.refresh();
    await again.merge();
    expect(again.snapshot.lastMerge).toEqual(first);
    expect(server.database.commitIds(prices)).toHaveLength(commits);
  });
});

describe('teamSchemaOf：由实体声明生成清单', () => {
  class CategoryBase extends EntityBase {
    declare name: string;
  }
  const Category = Entity({
    name: 'Category',
    sync: { type: SyncType.None, local: { adapter: 'memory' } },
    properties: [{ name: 'name', type: PropertyType.string }]
  })(CategoryBase);
  class PriceBase extends EntityBase {
    declare sku: string;
  }
  const Price = Entity({
    name: 'Price',
    sync: { type: SyncType.None, local: { adapter: 'memory' } },
    properties: [
      { name: 'sku', type: PropertyType.string, unique: true },
      { name: 'note', type: PropertyType.string, nullable: true },
      { name: 'currency', type: PropertyType.enum, enum: ['CNY', 'USD'], default: 'CNY' }
    ],
    relations: [
      {
        name: 'category',
        kind: RelationKind.MANY_TO_ONE,
        mappedEntity: 'Category',
        mappedProperty: 'prices',
        nullable: true
      },
      {
        name: 'owner',
        kind: RelationKind.MANY_TO_ONE,
        mappedEntity: 'Account',
        mappedProperty: 'prices',
        nullable: true
      }
    ]
  })(PriceBase);

  it('必填、唯一、取值与引用：清单外的引用目标只登记字段', () => {
    expect(teamSchemaOf([Price, Category], 3)).toEqual({
      version: 3,
      entities: [
        {
          namespace: 'public',
          entity: 'Price',
          fields: [
            { name: 'sku', required: true, unique: true },
            { name: 'note' },
            { name: 'currency', values: ['CNY', 'USD'] },
            { name: 'categoryId', references: { namespace: 'public', entity: 'Category' } },
            { name: 'ownerId' }
          ]
        },
        { namespace: 'public', entity: 'Category', fields: [{ name: 'name', required: true }] }
      ]
    });
  });
});

describe('AiaoRxPluginTeam：仅经 PR 的声明', () => {
  class DraftBase extends EntityBase {}
  const Local = Entity({ name: 'LocalDraft', sync: { type: SyncType.None, local: { adapter: 'memory' } } })(DraftBase);
  const Synced = Entity({
    name: 'SyncedDraft',
    sync: { type: SyncType.Full, local: { adapter: 'memory' }, remote: { adapter: 'supabase' } }
  })(class extends EntityBase {});
  /** 只有插件用到的两项：授权快照与本实例的同步解析器（没有数据库默认、没有覆盖，生效的就是装饰器上的 sync）。 */
  const rx = {
    grants: { refresh: () => Promise.resolve() },
    entitySync: createEntitySyncResolver(undefined)
  } as unknown as AiaoRx;
  const supabase = new FakeSupabase().client;

  it('仅经 PR 的实体配了远端同步：拒绝创建（推送与离线重放都会带着它直写）', () => {
    expect(() => new AiaoRxPluginTeam(rx, { supabase, prOnly: { entities: [Synced] } })).toThrow(
      /public\.SyncedDraft is declared pr-only/
    );
  });

  describe('按本实例的生效同步判定（rx.entitySync：实例覆盖 > 装饰器 > 数据库默认）', () => {
    const remoteSync: SyncOptions = {
      type: SyncType.None,
      local: { adapter: 'memory' },
      remote: { adapter: 'supabase' }
    };
    const Inherited = Entity({ name: 'InheritedDraft' })(class extends EntityBase {});
    const opened: AiaoRx[] = [];
    /** 真实的 AiaoRx（不连接）：插件只读它的生效同步。 */
    const database = (options: Pick<AiaoRxOptions, 'entities' | 'syncOverrides'>) => {
      const db = new AiaoRx({ dbName: `pr-only-sync-${opened.length}`, sync: remoteSync, ...options });
      opened.push(db);
      return db;
    };
    afterEach(() => Promise.all(opened.splice(0).map(db => db.destroy())));

    it('不写 sync 的实体继承了数据库默认的远端：拒绝创建', () => {
      const db = database({ entities: [Inherited] });
      expect(() => new AiaoRxPluginTeam(db, { supabase, prOnly: { entities: [Inherited] } })).toThrow(
        /public\.InheritedDraft is declared pr-only/
      );
    });

    it('syncOverrides 给只在本机的实体配上远端：拒绝创建', () => {
      const db = database({
        entities: [Local],
        syncOverrides: [
          {
            entity: Local,
            sync: { type: SyncType.Full, local: { adapter: 'memory' }, remote: { adapter: 'supabase' } }
          }
        ]
      });
      expect(() => new AiaoRxPluginTeam(db, { supabase, prOnly: { entities: [Local] } })).toThrow(
        /public\.LocalDraft is declared pr-only/
      );
    });

    it('装饰器配了远端、本实例覆盖成只在本机：放行', () => {
      const db = database({
        entities: [Synced],
        syncOverrides: [{ entity: Synced, sync: { type: SyncType.None, local: { adapter: 'memory' } } }]
      });
      const plugin = new AiaoRxPluginTeam(db, { supabase, prOnly: { entities: [Synced] } });
      expect(plugin.writeModeOf(Synced)).toBe('pr-only');
    });
  });

  it('写入模式与 PR 会话：没配命令入口时拿不到会话', () => {
    const plugin = new AiaoRxPluginTeam(rx, { supabase, prOnly: { entities: [Local], trunk: 'trunk' } });
    expect(plugin.writeModeOf(Local)).toBe('pr-only');
    expect(plugin.writeModeOf(Synced)).toBe('direct');
    expect(plugin.trunk).toBe('trunk');
    expect(plugin.pulls).toBeNull();
    expect(() => plugin.pull(prices, 'p')).toThrow(/data pull requests/);
    const commanded = new AiaoRxPluginTeam(rx, { supabase, commands: { url: 'https://commands.test' } });
    expect(commanded.pull(prices, 'p')).toBeInstanceOf(TeamPullSession);
    expect(commanded.trunk).toBe('main');
  });

  it('推送到受保护的主干：只放行「主干还不存在、只有一个空的根」，其余在发出之前就拒绝', async () => {
    const upload = vi.fn();
    const exported = { commits: [rootCommit('root')] };
    const sync = new TeamCommitSync({
      client: { upload, download: vi.fn() },
      partition: prices,
      workingTree: {
        status: vi.fn(),
        importCommits: vi.fn(),
        exportCommits: vi.fn(async () => exported)
      } as unknown as ConstructorParameters<typeof TeamCommitSync>[0]['workingTree'],
      protectedRef: 'main'
    });
    upload.mockResolvedValue({ ok: true, receipt: { ref: 'main', head: 'root', revision: 1, created: 1 } });
    expect(await sync.push({ ref: 'main', expectedHead: null })).toMatchObject({ ok: true, head: 'root' });
    exported.commits = [taskCommit('t-1', 'root', author, [priceUnit('insert', 'p1', { sku: 'A' })])];
    const error = await rejection(sync.push({ ref: 'main', expectedHead: 'root' }));
    expect(error.details).toEqual({ problem: 'protected_ref', ref: 'main' });
    expect(upload).toHaveBeenCalledTimes(1);
    expect(await sync.push({ ref: 'tasks/t', expectedHead: null })).toMatchObject({ ok: true });
  });
});
