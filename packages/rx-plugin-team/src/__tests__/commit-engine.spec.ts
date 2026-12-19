import { TeamCommitError, teamCommitReceiptRetentionMs, type TeamCommitPartition } from '../commit-protocol.js';
import { parseTeamCommitUpload, uploadTeamCommits } from '../server/commit-engine.js';
import type { TeamCommitDatabase, TeamCommitStore } from '../server/commit-store.js';
import {
  acme,
  alice,
  bob,
  carol,
  chainOf,
  noteCommit,
  overriding,
  rootCommit,
  sealed,
  uploadBody
} from './commit-fixtures.js';
import { MemoryCommitDatabase } from './memory-commit-database.js';

const now = Date.parse('2026-12-18T12:00:00.000Z');

/** 解析请求体并上传。 */
const upload = (database: MemoryCommitDatabase, userId: string, body: unknown, at = now, partition = acme) =>
  uploadTeamCommits(database, userId, parseTeamCommitUpload(partition, body), { now: at });

/** 断言抛出 {@link TeamCommitError} 并交出它。 */
async function rejection(work: Promise<unknown>): Promise<TeamCommitError> {
  const error: unknown = await work.then(
    () => undefined,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(TeamCommitError);
  return error as TeamCommitError;
}
/** 断言解析抛出 {@link TeamCommitError} 并交出它。 */
function parseFailure(body: unknown, partition: TeamCommitPartition = acme): TeamCommitError {
  let error: unknown;
  try {
    parseTeamCommitUpload(partition, body);
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(TeamCommitError);
  return error as TeamCommitError;
}

/**
 * 与原请求重叠的重试看到的存储：锁住引用之前读的回执是原请求提交之前的（读不到），锁到引用时原请求已经提交——
 * 读已提交级别下，等锁之后的语句才看得到原请求写下的回执与新头。
 */
function lockedBeforeCommit(store: TeamCommitStore): TeamCommitStore {
  let locked = false;
  return overriding(store, {
    lockRef: (partition, ref) => {
      locked = true;
      return store.lockRef(partition, ref);
    },
    readReceipt: async (partition, operationId, notBefore) =>
      locked ? store.readReceipt(partition, operationId, notBefore) : null
  });
}

/** 已经有 `tasks/x: root → c1 → c2`（alice 上传）的库。 */
async function seeded() {
  const database = new MemoryCommitDatabase().allow('acme', alice).allow('acme', bob);
  const [c1, c2] = chainOf('root', alice, 2, 'c');
  await upload(database, alice, uploadBody('tasks/x', null, [rootCommit(), c1, c2]));
  return { database, c1, c2 };
}

describe('parseTeamCommitUpload：先判请求与批次，不碰存储', () => {
  it('合规的请求：记录按平台规则严格解析，时间还原成 Date', () => {
    const commits = [rootCommit(), noteCommit('c1', 'root', alice)];
    const command = parseTeamCommitUpload(acme, uploadBody('tasks/x', null, commits, 'op-1'));
    expect(command).toEqual({ partition: acme, operationId: 'op-1', ref: 'tasks/x', expectedHead: null, commits });
    expect(command.commits[1].createdAt).toBeInstanceOf(Date);
  });

  it.each([
    ['请求不是对象', null, 'body'],
    ['少了字段', { operationId: 'op', ref: 'main', commits: [] }, 'expectedHead'],
    ['多了字段', { ...uploadBody('main', null, [rootCommit()]), force: true }, 'force'],
    ['操作 ID 不合规', uploadBody('main', null, [rootCommit()], 'op id'), 'operationId'],
    ['引用名不合规', uploadBody('../main', null, [rootCommit()]), 'ref'],
    ['预期头不是字符串', { ...uploadBody('main', null, [rootCommit()]), expectedHead: 7 }, 'expectedHead'],
    ['提交不是数组', { ...uploadBody('main', null, [rootCommit()]), commits: {} }, 'commits']
  ])('%s：invalid', (_name, body, field) => {
    const error = parseFailure(body);
    expect(error.code).toBe('invalid');
    expect(error.details).toEqual({ problem: 'invalid_request', field });
  });

  it('分区标识不合规：invalid', () => {
    const error = parseFailure(uploadBody('main', null, [rootCommit()]), { teamId: 'acme:x', appId: 'notes' });
    expect(error.details).toEqual({ problem: 'invalid_request', field: 'partition' });
  });

  it('超过 100 个提交：limit', () => {
    const commits = [rootCommit(), ...chainOf('root', alice, 100, 'c')];
    expect(parseFailure(uploadBody('main', null, commits)).code).toBe('limit');
  });

  it('记录的 JSON 形状不对：invalid，带平台的问题枚举与位置', () => {
    const body = uploadBody('main', null, [rootCommit()]);
    const error = parseFailure({ ...body, commits: [{ ...body.commits[0], extra: 1 }] });
    expect(error.code).toBe('invalid');
    expect(error.details).toEqual({ problem: 'unknown_field', path: '$.extra', commitId: 'root' });
  });

  it('批次形状不对（父排在子后面）：invalid，带平台的批次问题', () => {
    const [c1, c2] = chainOf('root', alice, 2, 'c');
    const error = parseFailure(uploadBody('main', 'root', [c2, c1]));
    expect(error.details).toEqual({ problem: 'not_topological', commitId: 'c2' });
    expect(parseFailure(uploadBody('main', 'root', [])).details).toEqual({ problem: 'empty_batch', commitId: null });
  });

  it('AC#4 指纹与内容不符：invalid', () => {
    const forged = {
      ...noteCommit('c1', 'root', alice),
      contentFingerprint: noteCommit('c9', 'root', alice).contentFingerprint
    };
    const error = parseFailure(uploadBody('main', 'root', [forged]));
    expect(error.code).toBe('invalid');
    expect(error.details).toEqual({ problem: 'fingerprint_mismatch', commitId: 'c1' });
  });

  it('合并提交不能上传：只由服务端写', () => {
    const merge = sealed({ ...noteCommit('m1', 'root', alice), kind: 'merge', parentIds: ['root', 'side'] });
    expect(parseFailure(uploadBody('main', 'root', [merge])).details).toEqual({
      problem: 'merge_not_uploadable',
      commitId: 'm1'
    });
  });

  it('存不进数据库的值：字符串里的 NUL、过长的 ID、五位数年份', () => {
    const nul = sealed({ ...noteCommit('c1', 'root', alice), message: 'a\u0000b' });
    expect(parseFailure(uploadBody('main', 'root', [nul])).details).toEqual({
      problem: 'unstorable_value',
      commitId: 'c1'
    });
    const patched = noteCommit('c1', 'root', alice);
    const deep = sealed({ ...patched, units: [{ ...patched.units[0], patch: { title: { nested: ['x\u0000'] } } }] });
    expect(parseFailure(uploadBody('main', 'root', [deep])).details.problem).toBe('unstorable_value');
    const long = noteCommit('x'.repeat(129), 'root', alice);
    expect(parseFailure(uploadBody('main', 'root', [long], 'op-long')).details.problem).toBe('unstorable_value');
    const future = sealed({ ...noteCommit('c1', 'root', alice), createdAt: new Date('+010000-01-01T00:00:00.000Z') });
    expect(parseFailure(uploadBody('main', 'root', [future])).details).toEqual({
      problem: 'unstorable_created_at',
      commitId: 'c1'
    });
  });
});

describe('uploadTeamCommits：在一个事务里核对、写入并推进引用', () => {
  it('第一次上传整条历史：新建引用，提交按原样保存，回执带新头与修订号', async () => {
    const database = new MemoryCommitDatabase().allow('acme', alice);
    const commits = [rootCommit(), ...chainOf('root', alice, 2, 'c')];
    const receipt = await upload(database, alice, uploadBody('tasks/x', null, commits));
    expect(receipt).toEqual({ ref: 'tasks/x', head: 'c2', revision: 1, created: 3 });
    expect(database.commitIds(acme)).toEqual(['root', 'c1', 'c2']);
    expect(database.commit(acme, 'c2')).toEqual({ record: commits[2], uploadedBy: alice });
    expect(database.ref(acme, 'tasks/x')).toEqual({ head: 'c2', revision: 1, updatedBy: alice });
  });

  it('从当前头接着上传：修订号加一，只计新写入的提交', async () => {
    const { database } = await seeded();
    const receipt = await upload(database, bob, uploadBody('tasks/x', 'c2', chainOf('c2', bob, 1, 'b')));
    expect(receipt).toEqual({ ref: 'tasks/x', head: 'b1', revision: 2, created: 1 });
  });

  it('AC#2 同一操作 ID 重发返回原回执、不重复写；之后引用前进了也一样', async () => {
    const { database } = await seeded();
    const body = uploadBody('tasks/x', 'c2', chainOf('c2', alice, 1, 'a'), 'op-retry');
    const first = await upload(database, alice, body);
    await upload(database, bob, uploadBody('tasks/x', 'a1', chainOf('a1', bob, 1, 'b')));
    const count = database.commitIds(acme).length;
    expect(await upload(database, alice, body)).toEqual(first);
    expect(database.commitIds(acme)).toHaveLength(count);
  });

  it('AC#2 重叠的重试：原请求在重试等引用锁期间提交，重试拿到原回执，不按 diverged 拒绝', async () => {
    const { database } = await seeded();
    const body = uploadBody('tasks/x', 'c2', chainOf('c2', alice, 1, 'a'), 'op-overlap');
    const first = await upload(database, alice, body);
    const count = database.commitIds(acme).length;
    const overlapped: TeamCommitDatabase = {
      transaction: work => database.transaction(store => work(lockedBeforeCommit(store)))
    };
    const retry = await uploadTeamCommits(overlapped, alice, parseTeamCommitUpload(acme, body), { now });
    expect(retry).toEqual(first);
    expect(database.commitIds(acme)).toHaveLength(count);
  });

  it('AC#2 同一操作 ID 配不同内容或换了调用者：idempotency，什么都不写', async () => {
    const { database } = await seeded();
    await upload(database, alice, uploadBody('tasks/x', 'c2', chainOf('c2', alice, 1, 'a'), 'op-1'));
    const before = structuredClone(database.state);
    const other = await rejection(
      upload(database, alice, uploadBody('tasks/x', 'a1', chainOf('a1', alice, 1, 'z'), 'op-1'))
    );
    expect(other.code).toBe('idempotency');
    const stranger = await rejection(
      upload(database, bob, uploadBody('tasks/x', 'c2', chainOf('c2', alice, 1, 'a'), 'op-1'))
    );
    expect(stranger.code).toBe('idempotency');
    expect(database.state).toEqual(before);
  });

  it('回执过了保留期：同一 ID 按新请求处理，并顺手清理过期回执', async () => {
    const { database } = await seeded();
    const body = uploadBody('tasks/x', 'c2', chainOf('c2', alice, 1, 'a'), 'op-old');
    await upload(database, alice, body);
    const later = now + teamCommitReceiptRetentionMs + 1;
    const error = await rejection(upload(database, alice, body, later));
    expect(error.code).toBe('diverged');
    await upload(database, alice, uploadBody('tasks/x', 'a1', chainOf('a1', alice, 1, 'n')), later);
    expect(Object.keys(database.state.receipts)).toEqual(['acme|notes|op-tasks_x-a1-n1']);
  });

  it('AC#3 预期头不是当前头：diverged，带回当前头，什么都不写', async () => {
    const { database } = await seeded();
    await upload(database, bob, uploadBody('tasks/x', 'c2', chainOf('c2', bob, 1, 'b')));
    const before = structuredClone(database.state);
    const error = await rejection(upload(database, alice, uploadBody('tasks/x', 'c2', chainOf('c2', alice, 1, 'a'))));
    expect(error.code).toBe('diverged');
    expect(error.details).toEqual({ head: 'b1' });
    const fresh = await rejection(upload(database, alice, uploadBody('tasks/x', null, chainOf('c2', alice, 1, 'a'))));
    expect(fresh.details).toEqual({ head: 'b1' });
    expect(database.state).toEqual(before);
  });

  it('AC#3 另存为新分支：新引用接在服务端已有的提交上，提交身份原样保留', async () => {
    const { database } = await seeded();
    await upload(database, bob, uploadBody('tasks/x', 'c2', chainOf('c2', bob, 1, 'b')));
    const [a1] = chainOf('c2', alice, 1, 'a');
    const receipt = await upload(database, alice, uploadBody('tasks/x-2', null, [a1]));
    expect(receipt).toEqual({ ref: 'tasks/x-2', head: 'a1', revision: 1, created: 1 });
    expect(database.commit(acme, 'a1')?.record).toEqual(a1);
  });

  it('AC#4 新提交的作者不是调用者：forbidden，什么都不写', async () => {
    const { database } = await seeded();
    const before = structuredClone(database.state);
    const error = await rejection(upload(database, bob, uploadBody('tasks/x', 'c2', chainOf('c2', alice, 2, 'a'))));
    expect(error.code).toBe('forbidden');
    expect(error.details).toEqual({ commitId: 'a1' });
    expect(database.state).toEqual(before);
  });

  it('AC#6 不能往这个团队上传的调用者：forbidden，什么都不写', async () => {
    const { database } = await seeded();
    const before = structuredClone(database.state);
    const error = await rejection(upload(database, carol, uploadBody('tasks/x', 'c2', chainOf('c2', carol, 1, 'z'))));
    expect(error.code).toBe('forbidden');
    expect(database.state).toEqual(before);
  });

  it('父链接不上：新引用的第一个提交的父不在服务端、链首的父不是当前头', async () => {
    const { database } = await seeded();
    const orphan = await rejection(
      upload(database, alice, uploadBody('tasks/y', null, chainOf('nowhere', alice, 1, 'o')))
    );
    expect(orphan.code).toBe('ancestry');
    expect(orphan.details).toEqual({ commitId: 'o1', parentId: 'nowhere' });
    const skipped = await rejection(upload(database, alice, uploadBody('tasks/x', 'c2', chainOf('c1', alice, 1, 's'))));
    expect(skipped.details).toEqual({ commitId: 's1', parentId: 'c1' });
  });

  it('分区里已经有根：另一个根被拒；同一个根可以再用来建引用', async () => {
    const { database } = await seeded();
    const other = await rejection(upload(database, alice, uploadBody('tasks/y', null, [rootCommit('root-2')])));
    expect(other.code).toBe('ancestry');
    expect(other.details).toEqual({ commitId: 'root-2', root: 'root' });
    const parentless = await rejection(
      upload(database, alice, uploadBody('tasks/z', null, [noteCommit('p1', null, alice)]))
    );
    expect(parentless.details).toEqual({ commitId: 'p1', root: 'root' });
    expect(await upload(database, alice, uploadBody('tasks/y', null, [rootCommit()]))).toEqual({
      ref: 'tasks/y',
      head: 'root',
      revision: 1,
      created: 0
    });
  });

  it('批次里已有的提交按指纹判同一性：相同跳过不计数，不同以 conflict 拒绝', async () => {
    const { database, c1, c2 } = await seeded();
    const receipt = await upload(
      database,
      alice,
      uploadBody('tasks/y', null, [c1, c2, ...chainOf('c2', alice, 1, 'y')])
    );
    expect(receipt).toEqual({ ref: 'tasks/y', head: 'y1', revision: 1, created: 1 });
    const impostor = noteCommit('c1', 'root', alice, '另一份内容');
    const error = await rejection(upload(database, alice, uploadBody('tasks/z', null, [impostor])));
    expect(error.code).toBe('conflict');
    expect(error.details).toEqual({ commitId: 'c1' });
  });

  it('分区互不可见：另一个应用里同一个 ID 是另一个提交，引用与回执也各自一份', async () => {
    const { database } = await seeded();
    const crm = { teamId: 'acme', appId: 'crm' };
    const body = uploadBody('tasks/x', null, [rootCommit(), ...chainOf('root', alice, 1, 'c')]);
    expect(await upload(database, alice, body, now, crm)).toEqual({
      ref: 'tasks/x',
      head: 'c1',
      revision: 1,
      created: 2
    });
    expect(database.ref(acme, 'tasks/x')?.head).toBe('c2');
    expect(database.commitIds(crm)).toEqual(['root', 'c1']);
  });

  it('根只能开一条新引用，不能接在已有引用的头后面', async () => {
    const { database } = await seeded();
    const error = await rejection(upload(database, alice, uploadBody('tasks/x', 'c2', [rootCommit()])));
    expect(error.code).toBe('ancestry');
    expect(error.details).toEqual({ commitId: 'root', parentId: null });
  });

  it('系统根节点没有作者：不按作者核对', async () => {
    const database = new MemoryCommitDatabase().allow('acme', bob);
    expect((await upload(database, bob, uploadBody('main', null, [rootCommit()]))).created).toBe(1);
  });
});

describe('US-343 上传之后广播', () => {
  it('AC#1 上传成功：团队频道收到 changed（refs，带引用名，不带团队修订号），团队修订号不动', async () => {
    const { database } = await seeded();
    expect(database.state.events).toEqual([{ teamId: 'acme', revision: null, kinds: ['refs'], ids: ['tasks/x'] }]);
    await upload(database, alice, uploadBody('tasks/x-2', null, chainOf('c2', alice, 1, 'n')));
    expect(database.state.events.at(-1)).toEqual({
      teamId: 'acme',
      revision: null,
      kinds: ['refs'],
      ids: ['tasks/x-2']
    });
    expect(database.state.teams['acme'].revision).toBe(0);
  });

  it('AC#1 上传失败或重发同一操作 ID：不发', async () => {
    const { database } = await seeded();
    const body = uploadBody('tasks/x', 'c2', chainOf('c2', alice, 1, 'a'), 'op-again');
    await upload(database, alice, body);
    const sent = database.state.events.length;
    await upload(database, alice, body);
    expect(
      (await rejection(upload(database, alice, uploadBody('tasks/x', 'c2', chainOf('c2', alice, 1, 'z'))))).code
    ).toBe('diverged');
    expect(
      (await rejection(upload(database, carol, uploadBody('tasks/y', 'c2', chainOf('c2', carol, 1, 'y'))))).code
    ).toBe('forbidden');
    expect(database.state.events).toHaveLength(sent);
  });

  it('AC#1 写下回执之前失败：整笔回滚，事件也不留', async () => {
    const { database } = await seeded();
    const sent = database.state.events.length;
    database.failOn('writeReceipt');
    await expect(upload(database, alice, uploadBody('tasks/x', 'c2', chainOf('c2', alice, 1, 'f')))).rejects.toThrow(
      /injected failure/
    );
    expect(database.state.events).toHaveLength(sent);
  });

  it('AC#2 广播不锁团队行：上传的事务只锁成员行与引用（与之前相同），通知排在写引用之后、回执之前', async () => {
    const { database } = await seeded();
    const calls: string[] = [];
    const recorded: TeamCommitDatabase = {
      transaction: work =>
        database.transaction(store =>
          work(
            new Proxy(store, {
              get: (target, property, receiver) => {
                const value: unknown = Reflect.get(target, property, receiver);
                if (typeof value !== 'function') return value;
                return (...args: unknown[]) => {
                  calls.push(String(property));
                  return (value as (...items: unknown[]) => unknown).apply(target, args);
                };
              }
            })
          )
        )
    };
    await uploadTeamCommits(
      recorded,
      alice,
      parseTeamCommitUpload(acme, uploadBody('tasks/x', 'c2', chainOf('c2', alice, 1, 'l'))),
      { now }
    );
    expect(database.lockLog.at(-1)).toEqual([
      { lock: 'member', key: alice },
      { lock: 'ref', key: 'tasks/x' }
    ]);
    expect(calls.slice(calls.indexOf('writeRef'))).toEqual([
      'writeRef',
      'announceRef',
      'writeReceipt',
      'sweepReceipts'
    ]);
  });
});
