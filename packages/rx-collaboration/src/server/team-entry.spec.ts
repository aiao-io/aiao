/**
 * 十三种走平台的命令经平台的命令入口各走一遍（ADMIN-US-290 阶段 E2，构建计划 X4、X9、X11、X20、X27、X28、§3.2，T19～T21 接上真的钩子）：
 * 入口是平台的内存命令入口，挂着真正的常设扩展，请求由共用的翻译层翻出来，铺垫也全用同样的命令。每条命令核对 Admin 的结果、附表、审计、
 * 通知、版本行与广播，再原样重发一次：交回同一份回执，什么都不再写。另外核对取锁的先后、并发改了修订号、部署注入的检查与不带 Admin 说明的
 * 请求。
 */
import type { TeamPull, TeamPullView, TeamSubmitResult, TeamWithExtension } from '@aiao/rx-plugin-team';
import {
  deployTeamSchema,
  teamExtensionOutputLimit,
  type TeamCommitPartition,
  type TeamServerExtension
} from '@aiao/rx-plugin-team/server';
import { serializeCommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { describe, expect, it } from 'vitest';
import type { RecordCheck } from '../checks.js';
import { twinSchema } from '../client/team-entities.testing.js';
import { withFingerprint } from '../commit.js';
import { CollaborationError, type Commit, type Resolution, type Stage, type Thread } from '../model.js';
import { taskRef, teamRequestOf, type TeamCommandRequest } from '../team-commands/request.js';
import { adminResultOf } from '../team-commands/result.js';
import { category, directPolicy, headOf, registerBranch, reviewPolicy, submitBranch } from './admin-desk.testing.js';
import { parseTeamCommand } from './input.js';
import { commitBytes, defaultQuota } from './quota.js';
import { RetryCommand } from './store.js';
import { adminKey, type AdminAppStore } from './team-app-store.js';
import { adminEntry, type AdminEntryOptions } from './team-entry.testing.js';
import { adminErrorOf, teamProblemTable } from './team-errors.js';
import { adminTeamRules } from './team-extension.js';
import { writeInSteps } from './team-finish-writes.js';
import { storedListLimit, type FinishedCommand } from './team-finish.js';
import { completeResult } from './team-finish.testing.js';
import { teamSchemaOf } from './team-schema.js';
import { deskMembers, deskPartition, teamRejection, trunkRef, type TeamUnit } from './team-server.testing.js';
import { sideDataExtension } from './team-side-data.testing.js';

const { owner, reviewer, second, merger, admin } = deskMembers;
const key = (...rest: readonly (string | number)[]) => adminKey(deskPartition, ...rest);

// ———————————————————————————————————————— 驾驶 ————————————————————————————————————————

/** 会等别人的行锁的写，按取锁的先后（X28）排；只新增的行没有人等，不在其中。 */
const lockRanks: Readonly<Record<string, number>> = {
  'task(share)': 0,
  createPullMeta: 1,
  bumpPullMeta: 1,
  casPullRevision: 1,
  addSubscriber: 1,
  removeSubscriber: 1,
  addVersionAuthor: 2,
  reopenThreads: 3,
  'addUsage(member)': 4,
  'addUsage(workspace)': 5,
  bumpVersion: 6
};
/** 取锁的先后对得上 {@link lockRanks}。 */
const inLockOrder = (writes: readonly string[]) => {
  const ranks = writes.flatMap(name => lockRanks[name] ?? []);
  expect(ranks, writes.join(' → ')).toEqual(ranks.toSorted((a, b) => a - b));
};
/** 用量写的是写入者的份额还是版本行：版本行的两项都是零时不碰它。 */
const usageLock = ([, usage]: readonly unknown[]) => {
  const { versions, storage } = usage as { readonly versions: number; readonly storage: number };
  return versions === 0 && storage === 0 ? 'addUsage(member)' : 'addUsage(workspace)';
};

/** 一次命令的 `afterCommand`：调了存储的哪些方法、因为什么失败，以及守卫判过之后、写之前别的命令先提交的东西。 */
interface Watched {
  writes: string[];
  failure: unknown;
  /** 先写进来的另一条命令 */
  race: ((app: AdminAppStore) => Promise<void>) | null;
  /** 分支名下先多出来的变更请求 */
  late: readonly string[];
  /** 等到 `pull_meta` 之后才看得到已进入审核中的草稿 */
  promoted: readonly string[];
  /** 共享锁住来源分支之后，守卫读到的头换成这个，与存着的对不上；不变为 `null` */
  moved: string | null;
}
/** 什么都还没发生。 */
const quiet = (): Watched => ({ writes: [], failure: null, race: null, late: [], promoted: [], moved: null });
/** 等到 `pull_meta` 之后重读这条分支：名下多出 `late`，`promoted` 里的草稿已在审核中。 */
const lateLoader = (app: AdminAppStore, watched: Watched) => (partition: TeamCommitPartition) => {
  const loader = app.loader(partition);
  const taskPrs = loader.taskPrs.bind(loader);
  loader.taskPrs = async taskIds => {
    await taskPrs(taskIds);
    if (!watched.writes.includes('bumpPullMeta')) return;
    const { prs } = loader.state;
    for (const id of watched.late) prs[id] = { ...Object.values(prs)[0], id };
    for (const id of watched.promoted) prs[id].status = 'review';
  };
  return loader;
};
/** 写新建变更请求的附表时，来源分支的头已经不是守卫读到的那个：预期的换成 `moved`。 */
const movedSource =
  (app: AdminAppStore, watched: Watched): AdminAppStore['createPullMeta'] =>
  (partition, pullId, meta, source) => {
    watched.writes.push('createPullMeta');
    return app.createPullMeta(partition, pullId, meta, { ...source, head: watched.moved ?? source.head });
  };
/** 一次调用在 `writes` 里的名字：共享锁住分支、用量写的是哪一行各另有说法。 */
const nameOf = (name: string, args: readonly unknown[]) =>
  name === 'holdBranch' ? 'task(share)'
  : name === 'addUsage' ? usageLock(args)
  : name;
/** 扩展原样，另把 `afterCommand` 里的写按先后记下来；收尾的 `writeFinish()` 拆成它的定义 {@link writeInSteps}，里面的每一样照样记着。 */
const watching =
  (watched: Watched) =>
  (extension: TeamServerExtension<AdminAppStore>): TeamServerExtension<AdminAppStore> => ({
    ...extension,
    afterCommand: async (context, event) => {
      await watched.race?.(context.app);
      const app = new Proxy(context.app, {
        get: (target, name, recording: AdminAppStore) => {
          if (name === 'writeFinish')
            return (...args: Parameters<AdminAppStore['writeFinish']>) => writeInSteps(recording, ...args);
          if (name === 'loader') return lateLoader(target, watched);
          if (name === 'createPullMeta') return movedSource(target, watched);
          const value: unknown = Reflect.get(target, name, target);
          if (typeof value !== 'function') return value;
          return (...args: unknown[]) => {
            watched.writes.push(nameOf(String(name), args));
            return Reflect.apply(value, target, args) as unknown;
          };
        }
      });
      const done = Promise.resolve(extension.afterCommand?.({ ...context, app }, event));
      done.catch((error: unknown) => (watched.failure = error));
      return done;
    }
  });

type Fields<T extends FinishedCommand['type']> = Omit<Extract<FinishedCommand, { type: T }>, 'operationId' | 'type'>;
let operations = 0;
/** 一条命令，操作 ID 每次是新的。 */
const command = <T extends FinishedCommand['type']>(type: T, fields: Fields<T>) =>
  ({ type, operationId: `admin-${type}-${++operations}`, ...fields }) as unknown as FinishedCommand;

/** 一条命令写下的东西。 */
type Ran = Awaited<ReturnType<Awaited<ReturnType<typeof stage>>['run']>>;

/** 装了常设扩展的命令入口，与核对每条命令都成立的几样的 `run`。 */
async function stage(options: Omit<AdminEntryOptions, 'mount'> = {}) {
  const watched = quiet();
  const entry = await adminEntry({ ...options, mount: watching(watched) });
  const { desk, state, translate, deliver, receipt } = entry;

  /** 发一条命令，核对：版本行恰好加一、只广播一次、取锁的先后；重发交回同一份、什么都不写；按幂等键查得到同一份回执。 */
  const run = async (userId: string, sent: FinishedCommand) => {
    const notices = state().notifications[key()]?.length ?? 0;
    const audited = state().audit[key()]?.length ?? 0;
    const version = state().version[key()] ?? { revision: 0, auditCount: 0 };
    const request = await translate(userId, sent);
    watched.writes = [];
    const answer = await deliver(userId, request);
    const { writes } = watched;
    const audit = (state().audit[key()] ?? []).slice(audited).map(entry_ => entry_.event);
    expect(state().version[key()]).toEqual({
      revision: version.revision + 1,
      auditCount: version.auditCount + audit.length
    });
    expect(state().broadcasts[key()]).toHaveLength(version.revision + 1);
    expect(state().receipts).toEqual({});
    inLockOrder(writes);
    expect(writes.at(-1)).toBe('bumpVersion');
    const fingerprint = (request.body['meta'] as { admin: { fingerprint: string } }).admin.fingerprint;
    expect(answer.extension).toEqual({ admin: expect.any(Object), fingerprint });

    const after = structuredClone(desk.database.state);
    expect(await deliver(userId, request)).toEqual(answer);
    expect((await receipt(userId, request)).extension).toEqual(answer.extension);
    expect(desk.database.state).toEqual(after);
    expect(watched.writes).toBe(writes);

    const [{ revision, ...signal }] = state().broadcasts[key()].slice(-1);
    expect(revision).toBe(version.revision + 1);
    const rows = (state().notifications[key()] ?? []).slice(notices);
    return {
      result: completeResult(adminResultOf(sent.type, answer), audit),
      notices: rows.map(({ kind, userId: to }) => [kind, to]),
      audit: audit.map(({ actorId, action, operationId }) => [action, actorId, operationId]),
      details: audit.map(event => event.details as unknown as Record<string, unknown>),
      signal
    };
  };

  const pullMeta = (pullId = 'pr-a') => state().pullMeta[key(pullId)];
  /** 当前预览，与合并要写明的几个标识。 */
  const previewOf = async (pullId = 'pr-a') => {
    const { candidate } = await desk.get<TeamPullView>(admin, `pulls/${pullId}`);
    if (candidate === null) throw new Error(`${pullId} has no preview`);
    return { candidateId: candidate.candidateId, expectedSource: candidate.source, expectedTarget: candidate.target };
  };
  /** 推送：分支还没有时登记它（起点是主干头）。 */
  const upload = (userId: string, branch: string, units: readonly TeamUnit[]) => {
    const head = desk.head(taskRef(branch));
    const expectedHead = head ?? headOf(desk, trunkRef);
    const commit = serializeCommitExchangeRecord(desk.draft(userId, branch, expectedHead, units)) as Commit;
    const register = head === null ? { name: branch, base: expectedHead, originBase: null } : null;
    return command('upload', { taskId: branch, expectedHead, commits: [commit], register });
  };
  const submit = (branch: string, id = `pr-${branch}`) =>
    command('submit', {
      id,
      taskId: branch,
      title: branch,
      description: '',
      expectedSource: headOf(desk, taskRef(branch))
    });
  /** 登记一条分支并送审，变更请求是 `pr-<分支>`。 */
  const submitted = async (userId: string, branch: string, units: readonly TeamUnit[]) => {
    await run(userId, upload(userId, branch, units));
    return run(userId, submit(branch));
  };
  const review = async (decision: 'approve' | 'request_changes', expectedRevision = 0) => {
    const { candidateId, expectedSource } = await previewOf();
    const fields = { prId: 'pr-a', candidateId, expectedSource, decision, reason: '看过了', expectedRevision };
    return command('review', fields);
  };
  /** 经批准并合并把一条新分支合进主干。 */
  const land = async (branch: string, units: readonly TeamUnit[]) => {
    await submitted(owner, branch, units);
    const preview = await previewOf(`pr-${branch}`);
    const fields = { prId: `pr-${branch}`, ...preview, reason: '', expectedRevision: 0 };
    return run(merger, command('approve_merge', fields));
  };
  return { ...entry, watched, run, pullMeta, previewOf, upload, submit, submitted, review, land };
}
type Stage_ = Awaited<ReturnType<typeof stage>>;

const office = category('insert', 'cat', { name: '办公' });
const rename = (after: string, before: string) => category('update', 'cat', { name: after }, { name: before });
/** 一条审计：动作、执行者。 */
const actions = ({ audit }: Ran) => audit.map(([action, actorId]) => [action, actorId]);

/** 送审一条与主干在同一处字段冲突的变更请求 `pr-a`。 */
async function conflicted(at: Stage_) {
  await at.land('seed', [office]);
  await at.run(owner, at.upload(owner, 'a', [rename('我的', '办公')]));
  await at.land('trunk', [rename('主干的', '办公')]);
  return at.run(owner, at.submit('a'));
}

// ———————————————————————————————————————— 十三种命令 ————————————————————————————————————————

describe('推送', () => {
  it('首次推送：登记分支、记版本作者，写入者的份额与工作台的存储各加一次', async () => {
    const at = await stage();
    const sent = at.upload(owner, 'a', [office]);
    const ran = await at.run(owner, sent);
    expect(ran.result).toEqual({ taskId: 'a', head: headOf(at.desk, 'tasks/a'), preview: null });
    expect(at.state().tasks[key('a')]).toMatchObject({
      name: 'a',
      ownerId: owner,
      base: at.root,
      originBase: null,
      pastOwners: [owner],
      versionAuthors: [owner]
    });
    const bytes = commitBytes((sent as Extract<FinishedCommand, { type: 'upload' }>).commits[0]);
    expect(at.state().memberUsage[key(owner)]).toEqual({ versions: 1, bytes });
    expect(at.state().workbenches[key()].usage).toEqual({ versions: 0, storage: bytes });
    expect(ran.audit).toEqual([['upload', owner, sent.operationId]]);
    expect(ran.notices).toEqual([]);
    expect(ran.signal).toEqual({ kinds: ['tasks', 'audit'], prIds: [], noticeUserIds: [] });
  });

  it('登记分支时命令的预期头不是声明的起点：先于版本链以 diverged 拒绝，带回起点，什么都不写', async () => {
    const at = await stage();
    await at.run(owner, at.upload(owner, 'a', [office]));
    const head = headOf(at.desk, 'tasks/a');
    const commit = serializeCommitExchangeRecord(at.desk.draft(owner, 'b', head, [office])) as Commit;
    const register = { name: 'b', base: at.root, originBase: null };
    const sent = command('upload', { taskId: 'b', expectedHead: head, commits: [commit], register });
    const before = structuredClone(at.desk.database.state);
    const refused = await teamRejection(at.deliver(owner, await at.translate(owner, sent)));
    expect({ message: refused.message, details: refused.details }).toEqual({
      message: '此分支已分叉，请另存为新分支',
      details: { problem: 'ext:diverged', remoteHead: at.root }
    });
    expect(at.desk.database.state).toEqual(before);
  });

  it('审核中推送：修订号加一、换成重算的预览，锚定的讨论重新打开；关掉的那一条也清掉预览；清掉自动合并并通知两位', async () => {
    const at = await stage({ policy: { ...reviewPolicy, stages: [{ ...reviewPolicy.stages[0], minimum: 2 }] } });
    await at.run(owner, at.upload(owner, 'a', [office]));
    await at.run(owner, at.submit('a', 'pr-old'));
    await at.run(owner, command('pr_state', { prId: 'pr-old', status: 'closed', expectedRevision: 0 }));
    await at.run(owner, at.submit('a'));
    const first = await at.previewOf();
    await at.run(second, await at.review('approve'));
    await at.run(merger, command('auto_merge', { prId: 'pr-a', enabled: true, expectedRevision: 0 }));
    const thread: Thread = {
      id: 'th-1',
      prId: 'pr-a',
      candidateId: first.candidateId,
      recordId: 'cat',
      field: 'name',
      required: true,
      resolved: true,
      resolvedCandidateId: first.candidateId,
      revision: 3,
      comments: []
    };
    at.state().threads[key('th-1')] = thread;
    const ran = await at.run(owner, at.upload(owner, 'a', [rename('办公二', '办公')]));
    const { candidateId } = await at.previewOf();
    expect(candidateId).not.toBe(first.candidateId);
    expect(ran.result).toEqual({
      taskId: 'a',
      head: headOf(at.desk, 'tasks/a'),
      preview: { prId: 'pr-a', candidateId, conflictCount: 0, checkCount: 0, reopenedThreads: ['th-1'] },
      autoMergeCleared: { prId: 'pr-a', by: merger, reason: 'source-updated' }
    });
    expect(at.pullMeta()).toEqual({ revision: 2, candidateId, subscribers: [owner, second] });
    expect(at.pullMeta('pr-old')).toEqual({ revision: 2, candidateId: null, subscribers: [owner] });
    expect(at.state().candidateMeta[key(candidateId)].changes).toMatchObject([{ patch: { name: '办公二' } }]);
    expect(at.state().threads[key('th-1')]).toEqual({ ...thread, resolved: false, revision: 4 });
    expect(ran.notices.toSorted()).toEqual([
      ['auto-merge-lapsed', merger],
      ['new-version', second]
    ]);
    expect(actions(ran)).toEqual([['upload', owner]]);
    expect(ran.signal).toMatchObject({ prIds: ['pr-a', 'pr-old'], noticeUserIds: [merger, second].toSorted() });
  });
});

describe('变更请求', () => {
  it('建草稿，再送审这条草稿：附表从修订号 0 起，送审加一并换上预览', async () => {
    const at = await stage();
    await at.run(owner, at.upload(owner, 'a', [office]));
    const head = headOf(at.desk, 'tasks/a');
    const draft = command('pr', { id: 'pr-a', taskId: 'a', title: '草稿', description: '', target: 'shared' });
    const made = await at.run(owner, draft);
    expect(made.result).toEqual({ prId: 'pr-a', head });
    expect(at.pullMeta()).toEqual({ revision: 0, candidateId: null, subscribers: [owner] });
    expect(actions(made)).toEqual([['pr', owner]]);
    expect(made.signal).toEqual({ kinds: ['prs', 'audit'], prIds: ['pr-a'], noticeUserIds: [] });

    const ran = await at.run(owner, at.submit('a'));
    const { candidateId } = await at.previewOf();
    expect(ran.result).toEqual({
      prId: 'pr-a',
      revision: 1,
      head,
      candidateId,
      conflictCount: 0,
      checkCount: 0,
      reopenedThreads: []
    });
    expect(at.pullMeta()).toEqual({ revision: 1, candidateId, subscribers: [owner] });
    expect(actions(ran)).toEqual([['submit', owner]]);
    const asked = [reviewer, second, merger, admin].map(userId => ['review-requested', userId]);
    expect(ran.notices.toSorted()).toEqual(asked.toSorted());
  });

  it('一步送审：建出来就带着预览，修订号 0；附表里是 Admin 形状的变更', async () => {
    const at = await stage();
    const ran = await at.submitted(owner, 'a', [office]);
    const { candidateId } = await at.previewOf();
    expect(ran.result).toMatchObject({ prId: 'pr-a', revision: 0, candidateId, conflictCount: 0, checkCount: 0 });
    expect(at.pullMeta()).toEqual({ revision: 0, candidateId, subscribers: [owner] });
    expect(at.state().candidateMeta[key(candidateId)]).toEqual({
      resolutions: [],
      conflicts: [],
      checks: [],
      changes: [
        {
          namespace: 'assets',
          entity: 'AssetCategory',
          entityId: 'cat',
          operation: 'insert',
          patch: { name: '办公' },
          inversePatch: null
        }
      ],
      overrides: []
    });
    expect(actions(ran)).toEqual([['submit', owner]]);
  });

  it('改状态：撤回、关闭、再关闭一次与重新送审，修订号每次加一、预览跟着清掉或换新', async () => {
    const at = await stage();
    await at.submitted(owner, 'a', [office]);
    for (const [index, status] of (['draft', 'draft', 'closed', 'closed', 'review'] as const).entries()) {
      const ran = await at.run(owner, command('pr_state', { prId: 'pr-a', status, expectedRevision: index }));
      const { candidateId } = at.pullMeta();
      expect(ran.result).toMatchObject({ prId: 'pr-a', revision: index + 1 });
      expect(at.pullMeta().revision).toBe(index + 1);
      expect(candidateId).toBe(status === 'review' ? (await at.previewOf()).candidateId : null);
      expect(actions(ran)).toEqual([['pr_state', owner]]);
      expect(ran.signal.prIds).toEqual(['pr-a']);
    }
  });

  it('生成预览：冲突选择存成 Admin 的形状，下一次改选也认得它的位置', async () => {
    const at = await stage();
    expect((await conflicted(at)).result).toMatchObject({ conflictCount: 1 });
    const generate = (resolutions: Resolution[], expectedRevision: number) =>
      at.run(owner, command('candidate', { prId: 'pr-a', expectedRevision, resolutions }));
    const mine: Resolution = { key: 'cat/name', choice: 'source' };
    const ran = await generate([mine], 0);
    const { candidateId } = await at.previewOf();
    expect(ran.result).toEqual({ candidateId, revision: 1, reopenedThreads: [] });
    expect(at.pullMeta()).toMatchObject({ revision: 1, candidateId });
    expect(at.state().candidateMeta[key(candidateId)]).toMatchObject({ resolutions: [mine], conflicts: [] });
    expect(ran.details[0]).toMatchObject({ resolutionCount: 1 });
    expect(ran.notices).toEqual([]);
    expect(ran.signal).toEqual({ kinds: ['prs', 'details', 'audit'], prIds: ['pr-a'], noticeUserIds: [] });
    const typed: Resolution = { key: 'cat/name', choice: 'custom', value: '手填' };
    await generate([typed], 1);
    const latest = await at.previewOf();
    expect(at.state().candidateMeta[key(latest.candidateId)].resolutions).toEqual([typed]);
  });

  it('接替过的分支：预览带着「覆盖了主干的更新」', async () => {
    const at = await stage();
    await at.land('seed', [office]);
    const originBase = headOf(at.desk, trunkRef);
    await at.land('trunk', [rename('主干的', '办公')]);
    const base = headOf(at.desk, trunkRef);
    const commit = serializeCommitExchangeRecord(at.desk.draft(owner, 'a', base, [rename('我的', '主干的')])) as Commit;
    const register = { name: 'a', base, originBase };
    await at.run(owner, command('upload', { taskId: 'a', expectedHead: base, commits: [commit], register }));
    await at.run(owner, at.submit('a'));
    const { candidateId } = await at.previewOf();
    expect(at.state().candidateMeta[key(candidateId)].overrides).toEqual([
      expect.objectContaining({ recordId: 'cat', field: 'name', origin: '办公', main: '主干的' })
    ]);
  });

  it('开关自动合并：修订号各加一，关闭时交回的是开启的那一位，通知他', async () => {
    const at = await stage();
    await at.submitted(owner, 'a', [office]);
    const { candidateId } = at.pullMeta();
    const flip = (enabled: boolean, expectedRevision: number) =>
      command('auto_merge', { prId: 'pr-a', enabled, expectedRevision });
    const on = await at.run(merger, flip(true, 0));
    expect(on.result).toEqual({ prId: 'pr-a', enabled: true, by: merger, revision: 1 });
    const off = await at.run(admin, flip(false, 1));
    expect(off.result).toEqual({ prId: 'pr-a', enabled: false, by: merger, revision: 2 });
    expect(at.pullMeta()).toMatchObject({ revision: 2, candidateId });
    expect(off.notices).toContainEqual(['auto-merge-lapsed', merger]);
    expect([...actions(on), ...actions(off)]).toEqual([
      ['auto_merge', merger],
      ['auto_merge', admin]
    ]);
  });
});

describe('审核与合并', () => {
  it('退回修改，再由管理员撤销：各写一条审核的附表，变更请求的修订号不动', async () => {
    const at = await stage();
    await at.submitted(owner, 'a', [office]);
    const returned = await at.run(reviewer, await at.review('request_changes'));
    const [first] = Object.values(at.state().reviewMeta);
    expect(returned.result).toEqual({ reviewId: first.id, revision: 1 });
    expect(first).toMatchObject({ source: headOf(at.desk, 'tasks/a'), revision: 1 });
    expect(returned.notices).toEqual([['returned', owner]]);
    expect(at.pullMeta()).toMatchObject({ revision: 0, subscribers: [owner, reviewer] });
    const dismissed = await at.run(
      admin,
      command('dismiss', { prId: 'pr-a', reviewerId: reviewer, reason: '误会', expectedRevision: 1 })
    );
    const metas = Object.values(at.state().reviewMeta);
    expect(metas).toHaveLength(2);
    expect(dismissed.result).toEqual({ reviewId: metas[1].id });
    expect(metas[1]).toMatchObject({ source: null, revision: 2 });
    expect([...actions(returned), ...actions(dismissed)]).toEqual([
      ['review', reviewer],
      ['dismiss', admin]
    ]);
  });

  it('批准之后合并：变更日志、主干的版本数与修订号；作者收到「已合并」', async () => {
    const at = await stage();
    await at.submitted(owner, 'a', [office]);
    const approved = await at.run(reviewer, await at.review('approve'));
    const [entry] = Object.values(at.state().reviewMeta);
    expect(approved.result).toEqual({ reviewId: entry.id, revision: 1 });
    const { storage } = at.state().workbenches[key()].usage;
    const preview = await at.previewOf();
    const ran = await at.run(merger, command('merge', { prId: 'pr-a', ...preview }));
    const head = headOf(at.desk, trunkRef);
    expect(ran.result).toEqual({
      head,
      prId: 'pr-a',
      taskId: 'a',
      candidateId: preview.candidateId,
      source: preview.expectedSource,
      policy: { version: 1, stages: reviewPolicy.stages },
      approvals: [entry.id],
      mergedBy: merger
    });
    expect(at.state().changes[key()]).toEqual([
      { head, records: [{ id: 'cat', before: null, after: { entity: 'AssetCategory', fields: { name: '办公' } } }] }
    ]);
    const { usage } = at.state().workbenches[key()];
    expect(usage.versions).toBe(1);
    expect(usage.storage).toBeGreaterThan(storage);
    expect(at.pullMeta()).toMatchObject({ revision: 1, candidateId: preview.candidateId });
    expect(ran.notices).toEqual([
      ['merged', owner],
      ['change-request', reviewer]
    ]);
    expect(actions(ran)).toEqual([['merge', merger]]);
    expect(ran.signal).toMatchObject({ kinds: ['prs', 'shared', 'notices', 'audit'], prIds: ['pr-a'] });
  });

  it('批准并合并：两条审计、同一个操作 ID，合并人是调用者', async () => {
    const at = await stage();
    const ran = await at.land('a', [office]);
    const [entry] = Object.values(at.state().reviewMeta);
    expect(ran.result).toMatchObject({
      head: headOf(at.desk, trunkRef),
      reviewId: entry.id,
      revision: 1,
      approvals: [entry.id],
      mergedBy: merger,
      trigger: 'approve_merge'
    });
    expect(actions(ran)).toEqual([
      ['review', merger],
      ['merge', merger]
    ]);
    expect(new Set(ran.audit.map(([, , operationId]) => operationId)).size).toBe(1);
    expect(at.pullMeta()).toMatchObject({ revision: 1 });
    expect(at.state().changes[key()]).toHaveLength(1);
  });

  it('最后一个批准触发自动合并：结果带合并的那一份，合并人是开启者', async () => {
    const at = await stage();
    await at.submitted(owner, 'a', [office]);
    await at.run(merger, command('auto_merge', { prId: 'pr-a', enabled: true, expectedRevision: 0 }));
    const ran = await at.run(reviewer, await at.review('approve'));
    expect(ran.result).toMatchObject({
      revision: 1,
      autoMerged: { head: headOf(at.desk, trunkRef), prId: 'pr-a', mergedBy: merger, trigger: 'auto_merge' }
    });
    expect(actions(ran)).toEqual([
      ['review', reviewer],
      ['merge', reviewer]
    ]);
    expect(at.pullMeta().revision).toBe(2);
    expect(at.state().workbenches[key()].usage.versions).toBe(1);
  });

  it('一键合并：标识由平台生成，附表在合并的同一步里补齐', async () => {
    const at = await stage({ policy: directPolicy });
    await at.run(merger, at.upload(merger, 'a', [office]));
    const expectedSource = headOf(at.desk, 'tasks/a');
    const ran = await at.run(
      merger,
      command('merge_branch', { taskId: 'a', title: '办公', description: '', expectedSource })
    );
    const [[pullKey, meta]] = Object.entries(at.state().pullMeta);
    const prId = pullKey.split('|')[2];
    expect(ran.result).toEqual({
      head: headOf(at.desk, trunkRef),
      prId,
      taskId: 'a',
      candidateId: meta.candidateId,
      source: expectedSource,
      policy: { version: 1, stages: [] }
    });
    expect(meta).toMatchObject({ revision: 1, subscribers: [merger] });
    expect(at.state().candidateMeta[key(meta.candidateId ?? '')].changes).toHaveLength(1);
    expect(at.state().changes[key()]).toHaveLength(1);
    expect(actions(ran)).toEqual([['merge_branch', merger]]);
  });
});

describe('主干保护与数据模式', () => {
  it('改主干保护：版本加一，人人收到通知；全文在审计里', async () => {
    const at = await stage();
    const stages: Stage[] = ['a', 'b'].map(id => ({ id, name: id, minimum: 1, reviewers: [], after: [] }));
    const ran = await at.run(admin, command('policy', { stages, expectedVersion: 1 }));
    expect(ran.result).toEqual({
      policyVersion: 2,
      previousVersion: 1,
      previousStages: reviewPolicy.stages,
      from: 'review',
      to: 'staged'
    });
    expect(ran.notices.map(([kind]) => kind)).toEqual(Array(5).fill('protection'));
    expect(actions(ran)).toEqual([['policy', admin]]);
    expect(ran.signal).toMatchObject({ kinds: ['policy', 'notices', 'audit'], prIds: [] });
  });

  it('会话里登记数据模式：翻译就拒绝；绕过翻译直接发给平台的也拒绝，什么都不写', async () => {
    const at = await stage();
    const schema = { type: 'schema', operationId: 'admin-schema', schema: {}, expectedVersion: 1 };
    await expect(teamRequestOf(schema as unknown as FinishedCommand, {})).rejects.toBeInstanceOf(CollaborationError);
    const before = structuredClone(at.desk.database.state);
    const { schema: deployed } = before.workbenches[key()];
    const error = await teamRejection(
      at.desk.post(admin, 'workbench/schema', { expectedRevision: 1, schema: { ...deployed, version: 2 } })
    );
    expect(error.code).toBe('forbidden');
    expect(at.desk.database.state).toEqual(before);
  });
});

// ———————————————————————————————————————— 入口要求的说明 ————————————————————————————————————————

describe('没有写明 Admin 操作的请求（X6）：谁都能直接调平台的入口', () => {
  const refused = async (at: Stage_, userId: string, path: string, body: Record<string, unknown>) => {
    const before = structuredClone(at.desk.database.state);
    const { code, details } = await teamRejection(at.desk.post(userId, path, body));
    expect(at.desk.database.state).toEqual(before);
    return [code, details['problem']];
  };
  const bare = ({ body }: TeamCommandRequest) =>
    Object.fromEntries(Object.entries(body).filter(([name]) => name !== 'meta'));

  it('推送、送审与改主干保护都拒绝，什么都不写；推送的说明写错了也一样', async () => {
    const at = await stage();
    const upload = await at.translate(owner, at.upload(owner, 'a', [office]));
    const { register, admin: declared } = upload.body['meta'] as Record<string, object>;
    const invalid = ['invalid', 'ext:admin_meta'];
    expect(await refused(at, owner, upload.path, bare(upload))).toEqual(invalid);
    for (const wrong of [
      undefined,
      { ...declared, type: 'pr' },
      { ...declared, fingerprint: 'short' },
      { ...declared, revision: 1 },
      { ...declared, expectedHead: null },
      { type: 'upload' }
    ]) {
      const meta = { register, ...(wrong === undefined ? {} : { admin: wrong }) };
      expect(await refused(at, owner, upload.path, { ...upload.body, meta })).toEqual(invalid);
    }
    // 命令的预期头只在登记分支、请求体的预期头是 null 时另写
    const meta = { register, admin: { ...declared, expectedHead: 'elsewhere' } };
    for (const twice of [
      { ...upload.body, meta: { admin: meta.admin } },
      { ...upload.body, expectedHead: at.root, meta }
    ])
      expect(await refused(at, owner, upload.path, twice)).toEqual(invalid);
    await at.deliver(owner, upload);
    const submit = await at.translate(owner, at.submit('a'));
    expect(await refused(at, owner, submit.path, bare(submit))).toEqual(invalid);
    const policy = await at.translate(admin, command('policy', { stages: [], expectedVersion: 1 }));
    expect(await refused(at, admin, policy.path, bare(policy))).toEqual(invalid);
  });

  it('推送的登记信息与分支标识照命令入口的字段规则核对', async () => {
    const at = await stage();
    const { path, body } = await at.translate(owner, at.upload(owner, 'a', [office]));
    const meta = body['meta'] as { readonly register: object };
    for (const register of [
      { ...meta.register, name: ' ' },
      { ...meta.register, name: 'x'.repeat(10_001) },
      { ...meta.register, extra: 1 },
      { ...meta.register, originBase: 'a b' }
    ])
      expect(await refused(at, owner, path, { ...body, meta: { ...meta, register } })).toEqual([
        'invalid',
        'ext:invalid'
      ]);
    for (const ref of ['heads/a', 'tasks/constructor'])
      expect(await refused(at, owner, path, { ...body, ref }), ref).toEqual(['invalid', 'ext:invalid']);
  });

  const thrownBy = (run: () => unknown): CollaborationError => {
    try {
      run();
    } catch (error) {
      if (error instanceof CollaborationError) return error;
      throw error;
    }
    throw new Error('expected a refusal');
  };
  /** 只有一个版本的首次推送，版本改过之后重算内容指纹再发；交回平台的拒绝与 Admin 命令入口对同一条命令的拒绝，拒绝了什么都不写。 */
  const altered = async (change: (commit: Commit) => Commit) => {
    const at = await stage();
    const sent = at.upload(owner, 'a', [office]) as Extract<FinishedCommand, { type: 'upload' }>;
    const bad = { ...sent, commits: [withFingerprint(change(sent.commits[0]))] };
    const request = await at.translate(owner, bad);
    const before = structuredClone(at.desk.database.state);
    const error = await teamRejection(at.deliver(owner, request));
    expect(at.desk.database.state).toEqual(before);
    return {
      error,
      answered: adminErrorOf(error, { command: 'upload' }),
      entry: thrownBy(() => parseTeamCommand(bad))
    };
  };
  const said = ({ code, message, details }: CollaborationError) => ({ code, message, details });
  /** 只改唯一那个单元的几列。 */
  const unitWith = (fields: Partial<Commit['units'][number]>) => (commit: Commit) => ({
    ...commit,
    units: [{ ...commit.units[0], ...fields }]
  });

  it.each<[string, (commit: Commit) => Commit, code: string, message: string]>([
    ['一万零一个字符的取值', unitWith({ patch: { name: 'x'.repeat(10_001) } }), 'limit', '字段内容过长'],
    ['对象取值', unitWith({ patch: { name: { a: 1 } } as never }), 'invalid', '字段值格式错误'],
    ['数组取值', unitWith({ patch: { name: ['a'] } as never }), 'invalid', '字段值格式错误'],
    ['字段名的字符集', unitWith({ patch: { 'bad field': 1 } }), 'invalid', '字段不受支持'],
    ['记录标识带斜杠', unitWith({ entityId: 'a/b' }), 'invalid', '记录标识格式错误'],
    ['记录标识是保留的键 __proto__', unitWith({ entityId: '__proto__' }), 'invalid', '记录标识格式错误'],
    ['记录标识是保留的键 constructor', unitWith({ entityId: 'constructor' }), 'invalid', '记录标识格式错误'],
    ['记录标识超过 128 个字符', unitWith({ entityId: 'r'.repeat(129) }), 'invalid', '记录标识格式错误'],
    ['单元标识的字符集', unitWith({ unitId: 'u 1' }), 'invalid', '变更格式错误'],
    ['说明超过一万个字符', commit => ({ ...commit, message: 'm'.repeat(10_001) }), 'invalid', '请求字段不合法'],
    ['版本标识的字符集', commit => ({ ...commit, commitId: 'x:y' }), 'invalid', '请求字段不合法'],
    [
      '一个版本一万零一项变更',
      commit => ({
        ...commit,
        units: Array.from({ length: 10_001 }, (_, index) => ({
          ...commit.units[0],
          unitId: `u${index}`,
          entityId: `r${index}`
        }))
      }),
      'limit',
      '单个版本最多包含 10000 项变更'
    ]
  ])('推送的版本照命令入口的同一份规则核对：%s', async (_name, change, code, message) => {
    const { error, answered, entry } = await altered(change);
    expect(error.details['problem']).toBe(`ext:${code}`);
    expect(answered).toMatchObject({ code, message });
    expect(said(answered)).toEqual(said(entry));
  });

  it('正好一万个字符的取值与说明照收', async () => {
    const at = await stage();
    const sent = at.upload(owner, 'a', [category('insert', 'cat', { name: 'x'.repeat(10_000) })]);
    const [commit] = (sent as Extract<FinishedCommand, { type: 'upload' }>).commits;
    const commits = [withFingerprint({ ...commit, message: 'm'.repeat(10_000) })];
    const ran = await at.run(owner, { ...sent, commits } as FinishedCommand);
    expect(ran.result).toMatchObject({ head: commit.commitId });
  });

  it.each<[string, (commit: Commit) => Commit, problem: string]>([
    ['存不下的 U+0000', unitWith({ patch: { name: 'a\u0000b' } }), 'unstorable_value'],
    ['超过 128 个字符的版本标识', commit => ({ ...commit, commitId: 'c'.repeat(129) }), 'unstorable_value'],
    ['不是四位的年份', commit => ({ ...commit, createdAt: '+010000-01-01T00:00:00.000Z' }), 'unstorable_created_at']
  ])('平台的解析先于扩展拒绝的几种：%s', async (_name, change, problem) => {
    const { error, answered, entry } = await altered(change);
    expect(error.details['problem']).toBe(problem);
    expect(teamProblemTable[problem].reach).toBe('reachable');
    expect(answered).toMatchObject({ code: entry.code, message: '请求字段不合法' });
  });

  it('改标题、转草稿、关闭、重开与改指来源：Admin 从不直接发，一律拒绝', async () => {
    const at = await stage();
    await at.submitted(owner, 'a', [office]);
    const { pull } = await at.desk.get<TeamPullView>(owner, 'pulls/pr-a');
    const expectedRevision = pull.revision;
    for (const [action, fields] of [
      ['edit', { title: '新标题' }],
      ['draft', { draft: true }],
      ['close', {}],
      ['reopen', {}],
      ['retarget', { sourceRef: 'tasks/b' }]
    ] as const)
      expect(await refused(at, owner, `pulls/pr-a/${action}`, { expectedRevision, ...fields }), action).toEqual([
        'forbidden',
        'ext:admin_path'
      ]);
  });
});

// ———————————————————————————————————————— 不写明 Admin 操作的平台调用 ————————————————————————————————————————

describe('只写附表的那一份（X5）：自己做守卫与收尾的平台调用用它', () => {
  /** 挂着铺垫用的扩展（`sideDataExtension()`）的命令入口。 */
  const sideDesk = async () => {
    const watched = quiet();
    const entry = await adminEntry({ mount: () => watching(watched)(sideDataExtension({ quota: defaultQuota })) });
    return { ...entry, watched };
  };
  /** 收尾写的几张表此刻都是空的。 */
  const unfinished = ({ state }: Pick<Stage_, 'state'>) => {
    const { audit, notifications, version, broadcasts, receipts } = state();
    expect({ audit, notifications, version, broadcasts, receipts }).toEqual({
      audit: {},
      notifications: {},
      version: {},
      broadcasts: {},
      receipts: {}
    });
  };

  it('没有守卫、不要 meta.admin、不收尾：附表与用量照写，先后相同，结果不带 Admin 的那一份', async () => {
    const { desk, state, watched, ...entry } = await sideDesk();
    await registerBranch(desk, owner, 'a', [office]);
    inLockOrder(watched.writes);
    const submitted: TeamWithExtension<TeamSubmitResult> = await submitBranch(desk, owner, 'a');
    expect(submitted.extension).toBeUndefined();
    const { candidate } = submitted;
    expect(state().pullMeta[key('pr-a')]).toEqual({
      revision: 0,
      candidateId: candidate.candidateId,
      subscribers: [owner]
    });
    watched.writes = [];
    await desk.post(merger, 'pulls/pr-a/approve-merge', {
      candidateId: candidate.candidateId,
      expectedRevision: 0,
      expectedSourceHead: candidate.source,
      expectedTargetHead: candidate.target
    });
    inLockOrder(watched.writes);
    expect(watched.writes.at(-1)).toBe('addUsage(workspace)');
    expect(state().workbenches[key()].usage.versions).toBe(1);
    expect(state().changes[key()]).toHaveLength(1);
    unfinished({ ...entry, state });
  });

  it('改指来源（接替登记的那一步）：修订号加一、清掉预览，订阅者不动；挂在命令入口上的那一份拒绝它', async () => {
    const at = await sideDesk();
    await registerBranch(at.desk, owner, 'a', [office]);
    await submitBranch(at.desk, owner, 'a');
    await registerBranch(at.desk, owner, 'b', [category('insert', 'dog', { name: '宠物' })]);
    const { pull } = await at.desk.get<TeamPullView>(owner, 'pulls/pr-a');
    const moved = await at.desk.post<TeamPull>(owner, 'pulls/pr-a/retarget', {
      sourceRef: 'tasks/b',
      expectedRevision: pull.revision
    });
    expect(moved.sourceRef).toBe('tasks/b');
    expect(at.state().pullMeta[key('pr-a')]).toEqual({ revision: 1, candidateId: null, subscribers: [owner] });
    unfinished(at);
  });

  it('部署登记数据模式不经扩展的钩子，推送主干的根不是 Admin 的命令：挂着整条命令的那一份也照样通过，什么都不写', async () => {
    const at = await stage();
    // 建工作台时已经登记过一版、推送过主干的根
    unfinished(at);
    const { schema } = at.desk.database.state.workbenches[key()];
    const { changed } = await deployTeamSchema({
      database: at.desk.database,
      partition: deskPartition,
      deployId: 'deploy:test',
      schema: { ...schema, version: schema.version + 1 },
      trunk: trunkRef
    });
    expect(changed).toBe(true);
    unfinished(at);
  });

  it('命令绕过了守卫却走到收尾：按内部错误整笔回滚，不猜它是哪一种命令', async () => {
    const at = await adminEntry({
      mount: ({ afterCommand }) => ({
        ...adminTeamRules({ quota: defaultQuota }),
        ...(afterCommand === undefined ? {} : { afterCommand })
      })
    });
    const before = structuredClone(at.desk.database.state);
    expect((await teamRejection(registerBranch(at.desk, owner, 'a', [office]))).code).toBe('internal');
    const policy = await at.translate(admin, command('policy', { stages: [], expectedVersion: 1 }));
    expect((await teamRejection(at.deliver(admin, policy))).code).toBe('internal');
    expect(at.desk.database.state).toEqual(before);
  });
});

// ———————————————————————————————————————— 并发 ————————————————————————————————————————

describe('守卫判过之后、写之前另一条命令先提交', () => {
  it('推送先给修订号加了一：按 Admin 编号核对的命令以 stale 拒绝，带此刻的修订号，整笔不留', async () => {
    const at = await stage();
    await at.submitted(owner, 'a', [office]);
    const before = structuredClone(at.desk.database.state);
    at.watched.race = app => app.bumpPullMeta(deskPartition, ['pr-a'], { candidateId: null });
    for (const [userId, sent] of [
      [owner, command('pr_state', { prId: 'pr-a', status: 'draft', expectedRevision: 0 })],
      [owner, command('candidate', { prId: 'pr-a', expectedRevision: 0, resolutions: [] })],
      [merger, command('auto_merge', { prId: 'pr-a', enabled: true, expectedRevision: 0 })]
    ] as const) {
      const error = await teamRejection(at.run(userId, sent));
      expect(error.code).toBe('stale');
      expect(error.message).toBe('版本已变化，请刷新后重试');
      expect(error.details).toEqual({ current: 1, problem: 'ext:stale' });
      expect(at.desk.database.state).toEqual(before);
    }
  });

  it('订阅先提交：订阅者不丢，修订号照常加一', async () => {
    const at = await stage();
    await at.submitted(owner, 'a', [office]);
    at.watched.race = app => app.addSubscriber(deskPartition, 'pr-a', second);
    await at.run(owner, command('pr_state', { prId: 'pr-a', status: 'draft', expectedRevision: 0 }));
    expect(at.pullMeta()).toEqual({ revision: 1, candidateId: null, subscribers: [owner, second] });
  });

  it('推送期间分支上多了一条变更请求：整笔重来，不按漏了它的状态收尾', async () => {
    const at = await stage();
    await at.submitted(owner, 'a', [office]);
    const before = structuredClone(at.desk.database.state);
    at.watched.late = ['pr-late'];
    await expect(at.run(owner, at.upload(owner, 'a', [rename('办公二', '办公')]))).rejects.toBeInstanceOf(Error);
    expect(at.watched.failure).toBeInstanceOf(RetryCommand);
    expect(at.desk.database.state).toEqual(before);
  });

  it('推送期间草稿进入了审核中：等到 pull_meta 之后才看得到，整笔重来，不留下一条没有当前预览的审核', async () => {
    const at = await stage();
    await at.run(owner, at.upload(owner, 'a', [office]));
    await at.run(owner, command('pr', { id: 'pr-a', taskId: 'a', title: 'a', description: '', target: 'shared' }));
    const before = structuredClone(at.desk.database.state);
    at.watched.promoted = ['pr-a'];
    await expect(at.run(owner, at.upload(owner, 'a', [rename('办公二', '办公')]))).rejects.toBeInstanceOf(Error);
    expect(at.watched.failure).toBeInstanceOf(RetryCommand);
    expect(at.desk.database.state).toEqual(before);
  });

  it('新建变更请求的命令写附表之前共享锁住来源分支：其间推送先提交，整笔重来，不留下按旧的分支头生成的预览', async () => {
    const at = await stage();
    await at.run(owner, at.upload(owner, 'a', [office]));
    const before = structuredClone(at.desk.database.state);
    const expectedSource = headOf(at.desk, 'tasks/a');
    const named = { id: 'pr-a', taskId: 'a', title: 'a', description: '' } as const;
    const orders = [command('submit', { ...named, expectedSource }), command('pr', { ...named, target: 'shared' })];
    at.watched.moved = 'moved';
    for (const sent of orders) {
      at.watched.failure = null;
      await expect(at.run(owner, sent)).rejects.toBeInstanceOf(Error);
      expect(at.watched.failure).toBeInstanceOf(RetryCommand);
      expect(at.desk.database.state).toEqual(before);
    }
    at.watched.moved = null;
    await at.run(owner, orders[0]);
    const { writes } = at.watched;
    expect(writes.indexOf('task(share)')).toBe(writes.findIndex(name => Object.hasOwn(lockRanks, name)));
  });
});

// ———————————————————————————————————————— 特殊业务检查 ————————————————————————————————————————

describe('部署注入的特殊业务检查（X11）', () => {
  const message = '分类要写说明';
  /** 新增 {@link office} 时查出的那一处。 */
  const found = { recordId: 'cat', field: 'description', message };
  /** 新增的分类要有说明；也核对拿到的正是这次改动的记录与清单。 */
  const described: RecordCheck = ({ schema, changed }) => {
    expect(schema.schemaVersion).toBe(1);
    return changed.flatMap(({ id, after }) =>
      after !== undefined && after.fields['description'] === undefined ?
        [{ recordId: id, field: 'description', message }]
      : []
    );
  };

  it('追加在清单规则之后，存进预览；拦着合并', async () => {
    const at = await stage({ checks: described });
    const ran = await at.submitted(owner, 'a', [
      category('insert', 'one', { name: '同名' }),
      category('insert', 'two', { name: '同名', description: '有' })
    ]);
    const { candidateId } = await at.previewOf();
    const { checks } = at.state().candidateMeta[key(candidateId)];
    expect(checks.map(({ recordId, field }) => `${recordId}/${field}`)).toEqual(['two/name', 'one/description']);
    expect(checks.at(-1)).toEqual({ recordId: 'one', field: 'description', message });
    expect(ran.result).toMatchObject({ checkCount: 2 });
  });

  it('一键合并在平台的一步里生成预览随即合并：还没有附表，照样按同一份检查拦住，什么都不写', async () => {
    const at = await stage({ policy: directPolicy, checks: described });
    await at.run(merger, at.upload(merger, 'a', [office]));
    const before = structuredClone(at.desk.database.state);
    const expectedSource = headOf(at.desk, 'tasks/a');
    const sent = command('merge_branch', { taskId: 'a', title: '办公', description: '', expectedSource });
    const error = await teamRejection(at.run(merger, sent));
    expect(error.code).toBe('blocked');
    expect(error.details['extension']).toEqual([{ reason: 'ext:checks', details: { count: 1, checks: [found] } }]);
    expect(at.desk.database.state).toEqual(before);
  });

  it('预览生成之后部署换了检查：合并之前重算，存进预览的通过不作数；换回来照常合并', async () => {
    let strict = false;
    const at = await stage({ policy: directPolicy, checks: input => (strict ? described(input) : []) });
    await at.submitted(owner, 'a', [office]);
    const preview = await at.previewOf();
    expect(at.state().candidateMeta[key(preview.candidateId)].checks).toEqual([]);
    const before = structuredClone(at.desk.database.state);
    strict = true;
    const error = await teamRejection(at.run(merger, command('merge', { prId: 'pr-a', ...preview })));
    expect(error.code).toBe('blocked');
    expect(error.details['extension']).toEqual([{ reason: 'ext:checks', details: { count: 1, checks: [found] } }]);
    expect(at.desk.database.state).toEqual(before);
    strict = false;
    expect((await at.run(merger, command('merge', { prId: 'pr-a', ...preview }))).result).toMatchObject({
      candidateId: preview.candidateId
    });
  });
});

// ———————————————————————————————————————— 一对一关联 ————————————————————————————————————————

describe('一对一关联的外键在清单里没有标唯一，由 Admin 的检查拦（ADMIN-US-221）', () => {
  const asset = (entityId: string, twinId: string | null): TeamUnit => ({
    ...category('insert', entityId, { name: entityId, categoryId: 'cat', twinId }),
    entity: 'Asset'
  });
  const found = { recordId: 'y', field: 'twinId', message: '取值必须唯一' };
  /** 已登记的清单里有一对一关联的工作台，`pr-a` 里两条资产关联同一条。 */
  const twins = async () => {
    const at = await stage({ policy: directPolicy });
    const workbenches = at.desk.database.state.workbenches;
    workbenches[key()] = { ...workbenches[key()], schema: teamSchemaOf(twinSchema) };
    at.state().schemas[key(1)] = twinSchema;
    await at.submitted(owner, 'a', [office, asset('spare', null), asset('x', 'spare'), asset('y', 'spare')]);
    return { at, preview: await at.previewOf() };
  };
  const refusal = async (at: Stage_, preview: Awaited<ReturnType<Stage_['previewOf']>>) => {
    const before = structuredClone(at.desk.database.state);
    const error = await teamRejection(at.run(merger, command('merge', { prId: 'pr-a', ...preview })));
    expect(at.desk.database.state).toEqual(before);
    return { code: error.code, details: error.details };
  };

  it('两条记录关联同一条：写进合并预览，合并被拒，什么都不写', async () => {
    const { at, preview } = await twins();
    expect(at.state().candidateMeta[key(preview.candidateId)].checks).toEqual([found]);
    expect(await refusal(at, preview)).toMatchObject({
      code: 'blocked',
      details: { problem: 'ext:checks', checks: [found] }
    });
  });

  it('升级之前生成、还是当前的预览存着「通过」：不作数，合并之前重算；重新生成的预览写明原因', async () => {
    const { at, preview } = await twins();
    const meta = at.state().candidateMeta;
    meta[key(preview.candidateId)] = { ...meta[key(preview.candidateId)], checks: [] };
    expect(await refusal(at, preview)).toMatchObject({
      code: 'blocked',
      details: { extension: [{ reason: 'ext:checks', details: { count: 1, checks: [found] } }] }
    });
    // 重新生成一次预览就写明是哪条记录，不会停在旧的「通过」上
    await at.run(
      owner,
      command('candidate', { prId: 'pr-a', expectedRevision: at.pullMeta()!.revision, resolutions: [] })
    );
    const again = await at.previewOf();
    expect(at.state().candidateMeta[key(again.candidateId)].checks).toEqual([found]);
  });
});

// ———————————————————————————————————————— 体积 ————————————————————————————————————————

describe('随历史增长的列表：平台随回执存的结果与合并的拦截项都至多 64 KiB', () => {
  /** 讨论与审核没有条数上限；标识取命令入口收的最长的 128 个字符。 */
  const many = 5000;
  const longId = (prefix: string, index: number) => `${prefix}-${index}-`.padEnd(128, 'x');
  const threadIds = Array.from({ length: many }, (_, index) => longId('th', index));
  /** 在 `pr-a` 当前预览的 `cat` 上各留一条必须处理的讨论。 */
  const discuss = (at: Stage_, resolved: boolean) => {
    const { candidateId } = at.pullMeta();
    const thread = { prId: 'pr-a', candidateId, recordId: 'cat', field: 'name', required: true, resolved };
    for (const id of threadIds)
      at.state().threads[key(id)] = { id, ...thread, resolvedCandidateId: null, revision: 0, comments: [] };
  };
  const sizeOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
  const kept = { reopenedThreads: threadIds.slice(0, 100), omitted: { reopenedThreads: many - 100 } };

  it('推送与重新生成预览让五千条讨论重新打开：结果只带前一百条，写明还有几条；全部都重新打开，全文在审计里', async () => {
    const at = await stage();
    await at.submitted(owner, 'a', [office]);
    discuss(at, true);
    const pushed = await at.run(owner, at.upload(owner, 'a', [rename('办公二', '办公')]));
    expect(pushed.result['preview']).toEqual({
      prId: 'pr-a',
      candidateId: at.pullMeta().candidateId,
      conflictCount: 0,
      checkCount: 0,
      ...kept
    });
    expect(pushed.details[0]['result']).toMatchObject({ preview: { reopenedThreads: threadIds } });
    expect(Object.values(at.state().threads).filter(thread => !thread.resolved)).toHaveLength(many);

    const { candidateId } = at.pullMeta();
    for (const thread of Object.values(at.state().threads)) Object.assign(thread, { resolved: true, candidateId });
    // 预览换了、锚定的取值没变：这一次一条都不重新打开，结果照旧是完整的
    const again = await at.run(owner, command('candidate', { prId: 'pr-a', expectedRevision: 1, resolutions: [] }));
    expect(again.result).toMatchObject({ revision: 2, reopenedThreads: [] });
    expect(again.result).not.toHaveProperty('omitted');
  });

  /** 主干保护收得下的最多批准：二十个阶段，各要一百人。 */
  const stages = Array.from({ length: 20 }, (_, index) => ({
    ...reviewPolicy.stages[0],
    id: `s${index}`,
    minimum: 100
  }));
  /** `pr-a` 上已有五千条审核：`crowd` 轮流对当前预览给出同一个结论，每人只有最后一次计入。 */
  const reviewed = async (at: Stage_, crowd: readonly string[], verdict: 'approve' | 'request_changes') => {
    const { database } = at.desk;
    const member = database.state.members[`${deskPartition.teamId}|${reviewer}`];
    for (const userId of crowd) {
      database.state.members[`${deskPartition.teamId}|${userId}`] = { ...member, userId };
      at.state().members[key(userId)] = { ...at.state().members[key(reviewer)], id: userId };
    }
    const { candidateId, expectedSource } = await at.previewOf();
    const reviews = Array.from({ length: many }, (_, index) => ({
      seq: index + 1,
      reviewerId: crowd[index % crowd.length],
      verdict,
      candidateId,
      generation: member.generation,
      dismissedReviewerId: null,
      reason: '',
      createdAt: new Date(index).toISOString()
    }));
    database.state.reviews[key('pr-a')] = reviews;
    database.state.sequence = many;
    const metas = reviews.map(({ seq }) => ({ id: longId('review', seq), source: expectedSource, stageId: '' }));
    for (const [index, meta] of metas.entries())
      at.state().reviewMeta[key('pr-a', index + 1)] = { ...meta, revision: Math.floor(index / crowd.length) + 1 };
    return metas.map(({ id }) => id);
  };

  it('合并一条有五千条审核、两千人批准的变更请求，手动合并与最后一个批准触发的都一样：只带前一百条，全文在审计里', async () => {
    const crowd = Array.from({ length: 2000 }, (_, index) => `reviewer-${index}`);
    const ready = async () => {
      const at = await stage({ policy: { ...reviewPolicy, stages, keepApprovals: true } });
      await at.submitted(owner, 'a', [office]);
      return at;
    };
    const check = (merged: unknown, audited: unknown, ids: readonly string[], approvals: number) => {
      const short = merged as Record<string, unknown[]>;
      const full = audited as Record<string, unknown[]>;
      expect(short['approvals']).toEqual(ids.slice(0, 100));
      expect(short['omitted']).toEqual({ approvals: approvals - 100, approvalPreviews: 1900 });
      expect(full['approvals']).toHaveLength(approvals);
      expect(full['approvalPreviews']).toHaveLength(2000);
      expect(full['approvalPreviews'].slice(0, 100)).toEqual(short['approvalPreviews']);
      expect(sizeOf(full)).toBeGreaterThan(teamExtensionOutputLimit);
    };
    const manual = await ready();
    const ids = await reviewed(manual, crowd, 'approve');
    const merge = command('merge', { prId: 'pr-a', ...(await manual.previewOf()) });
    const merged = await manual.run(merger, merge);
    check(merged.result, merged.details[0]['result'], ids, many);

    const automatic = await ready();
    await automatic.run(merger, command('auto_merge', { prId: 'pr-a', enabled: true, expectedRevision: 0 }));
    await reviewed(automatic, crowd.slice(1), 'approve');
    const last = await automatic.run(reviewer, await automatic.review('approve'));
    check(last.result['autoMerged'], last.details[1]['result'], ids, many + 1);
  });

  it('五千条必须处理的讨论没解决、五千人要求修改：变更请求照常读得到，拦截项各带前一百条并写明还有几条；合并照样拒绝', async () => {
    const at = await stage();
    await at.submitted(owner, 'a', [office]);
    discuss(at, false);
    const crowd = Array.from({ length: many }, (_, index) => longId('reviewer', index));
    await reviewed(at, crowd, 'request_changes');
    const { extensionBlockers } = await at.desk.get<TeamPullView>(merger, 'pulls/pr-a');
    const detailsOf = (name: string) => extensionBlockers.find(({ reason }) => reason === name)?.details;
    expect(detailsOf('ext:required_thread')).toEqual({ threads: threadIds.slice(0, 100), omitted: many - 100 });
    const sentBack = detailsOf('ext:sent_back') as { reviews: unknown[]; omitted: number };
    expect(sentBack.reviews).toHaveLength(100);
    expect(sentBack.omitted).toBe(many - 100);
    const preview = await at.previewOf();
    await teamRejection(at.run(merger, command('merge', { prId: 'pr-a', ...preview })));
    expect(at.desk.database.state.pulls[key('pr-a')].state).toBe('open');
  });

  it('检查逐处写明时也有上限：至多二十处、过长的文本截短，条数照实；与写满的讨论、退回修改合在一起仍读得到', async () => {
    const long = (prefix: string, index: number) => `${prefix}${index}`.padEnd(5000, '长');
    const checks: RecordCheck = () =>
      Array.from({ length: 50 }, (_, index) => ({
        recordId: index === 0 ? 'cat' : long('记录', index),
        field: index === 0 ? 'name' : long('字段', index),
        message: index === 0 ? '名称不合规' : long('说明', index)
      }));
    const at = await stage({ checks });
    await at.submitted(owner, 'a', [office]);
    discuss(at, false);
    await reviewed(
      at,
      Array.from({ length: many }, (_, index) => longId('reviewer', index)),
      'request_changes'
    );
    const { extensionBlockers } = await at.desk.get<TeamPullView>(merger, 'pulls/pr-a');
    expect(sizeOf(extensionBlockers)).toBeLessThan(65_536);
    const { details } = extensionBlockers.find(({ reason }) => reason === 'ext:checks')!;
    const listed = details['checks'] as Record<'recordId' | 'field' | 'message', string>[];
    expect(details['count']).toBe(50);
    expect(listed.length).toBeGreaterThanOrEqual(5);
    expect(listed.length).toBeLessThanOrEqual(20);
    expect(listed[0]).toEqual({ recordId: 'cat', field: 'name', message: '名称不合规' });
    expect(listed[1].message).toBe(`${long('说明', 1).slice(0, 199)}…`);
    expect(at.state().candidateMeta[key((await at.previewOf()).candidateId)].checks).toHaveLength(50);
  });

  it('短的检查有五十处时列出前二十处', async () => {
    const all = Array.from({ length: 50 }, (_, index) => ({ recordId: `r${index}`, field: 'name', message: '不合规' }));
    const at = await stage({ checks: () => all });
    await at.submitted(owner, 'a', [office]);
    const { extensionBlockers } = await at.desk.get<TeamPullView>(merger, 'pulls/pr-a');
    expect(extensionBlockers).toEqual([{ reason: 'ext:checks', details: { count: 50, checks: all.slice(0, 20) } }]);
  });

  it('一百条的上限按最长的标识算过：合并的结果最大的那一种放得进 64 KiB', () => {
    const id = longId('id', 0);
    const lists = {
      approvals: Array.from({ length: storedListLimit }, () => id),
      approvalPreviews: Array.from({ length: storedListLimit }, () => ({
        reviewId: id,
        originalCandidateId: id,
        mergedCandidateId: id
      }))
    };
    // 其余各项是个数固定的标识、数字与开关，4 KiB 绰绰有余
    expect(sizeOf(lists) + 4096).toBeLessThan(teamExtensionOutputLimit);
  });
});
