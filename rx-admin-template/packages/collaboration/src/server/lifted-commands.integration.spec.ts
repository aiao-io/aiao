import { computeCommitExchangeRecordFingerprint } from '@aiao/rx-plugin-working-tree/exchange';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { diffRecords } from '../changes.js';
import type { Commit, Records, SchemaManifest, Stage, Value } from '../model.js';
import { rolePresets } from '../roles.js';
import { parseSchemaManifest } from '../schema.js';
import { assetSchema } from '../schema.testing.js';
import {
  answerOf,
  assertCapturable,
  capturing,
  changesOf,
  golden,
  goldenContext,
  of,
  recordId,
  Session,
  snapshot,
  version,
  workbench,
  writeReceived,
  type BenchOptions,
  type GoldenContext,
  type StepRecord
} from './command-golden.testing.js';
import { CollaborationRepository } from './repository.js';
import { setTeamMember } from './team-members.testing.js';
import { teamRouteContext } from './team-route.testing.js';
import { startTestDatabase, type TestDatabase } from './test-database.testing.js';

/**
 * ADMIN-US-290 阶段 C 的判据（构建计划 S0 的 T1）：13 种上移命令的金样，阶段 C 改动任何东西之前经现行的命令入口录下。
 *
 * 阶段 C 把上传、变更请求的生命周期、预览、审核、撤销阻塞意见、合并、批准并合并、一键合并、自动合并、主干保护与数据模式交给平台引擎
 * 执行，命令入口与读取视图的形状不变（AC#5～AC#11）。这份金样记下现行引擎对每个场景的回答，阶段 C 之后同一组场景经新的执行路径必须给出
 * 同样的回答；有意的差异（构建计划 F3 的合并单元与事务标识等）在核对处逐项写明，不重录金样。
 *
 * 金样的场景碰不到、由负责人在 Admin D-45 定下的差异：一，原分支压缩合并之后另存出的分支，推送与合并以 `ancestry` 拒绝并写明出路
 * （`admin-commands.integration.spec.ts`「阶段 C 收尾」）；二，合并结果与反向补丁把之前没有的字段写成 `null`、修改单元里只在反向补丁出现
 * 的字段保留，写明为存储差异（业务表的列本来如此，回放把 `null` 与没有同等看待）；三，只含空白的文本两边都算缺失（平台清单带
 * `blankText: 'empty'`，`team-schema.spec.ts`）。
 *
 * 每一步录下：命令入口的响应（HTTP 状态与正文，拒绝时是 `{error, message, details}`），修订号、审计条数与回执条数的增量，写进审计的
 * 事件，写进通知表的通知，广播（阶段 E1 起在团队频道上，按 `team-broadcast.testing.ts` 解码回金样的形状），以及工作台各投影（`admin_workspaces`、`admin_tasks`、`admin_prs`、`admin_candidates`、
 * `admin_reviews`、`admin_commits`、主干记录 `admin_shared_records()`）与 `admin_changes`、`published_catalog_items` 的变化。标识、
 * 时刻与序号换成占位（`command-golden.testing.ts`）。空的项不录：拒绝的一步只剩响应，即什么都没写。
 *
 * 拒绝矩阵（AC#7～AC#9，构建计划 [G2]）：每个前置条件各一步，另取多个原因同时成立的组合，钉住现行引擎先报哪一个（所有者 × 已合并 ×
 * 已归档 × 分叉 × 配额 × 版本链的毛病；合并条件两两成对）。组合取的是两条执行路径先后可能不同的那些（构建计划 F5、F6），不是全排列。
 *
 * 重录：`ADMIN_CAPTURE_GOLDEN=1 pnpm nx run admin-collaboration:test-integration -- src/server/lifted-commands.integration.spec.ts`，
 * 只在阶段 C 之前的存储上允许（`assertCapturable()`）。
 */
const goldenFile = new URL('./lifted-commands.golden.json', import.meta.url);

let db: TestDatabase;
let context: GoldenContext;

/** 一个场景：标识前缀、标题、工作台的选项与各步。 */
interface Scenario {
  readonly slug: string;
  readonly title: string;
  readonly bench?: Omit<BenchOptions, 'slug'>;
  readonly run: (s: Session) => Promise<void>;
}

/** 产品的数据模式清单（含 planning 与 catalog）：公开商品的场景要它。 */
const productSchema: SchemaManifest = parseSchemaManifest(
  JSON.parse(readFileSync(new URL('../../../../schema/collaboration-schema.json', import.meta.url), 'utf8'))
);

/** 常用的一组人：两名编辑者、两名审核者、两名合并者、一名查看者与一名非成员。 */
const crew: NonNullable<BenchOptions['people']> = [
  ['editor', 'editor'],
  ['editor2', 'editor'],
  ['reviewer', 'reviewer'],
  ['reviewer2', 'reviewer'],
  ['merger', 'merger'],
  ['merger2', 'merger'],
  ['viewer', 'viewer'],
  ['outsider', null]
];

/** 一条分类记录（确定的记录标识，占位 `<rec:名字>`）。 */
function category(s: Session, name: string, label = name, description?: string): Records {
  const id = recordId(s.bench, name);
  s.bench.labels.set(id, `<rec:${name}>`);
  const fields: Record<string, Value> = description === undefined ? { name: label } : { name: label, description };
  return { [id]: { entity: 'AssetCategory', fields } };
}
/** 多份记录合成一份。 */
const join = (...parts: Records[]): Records => Object.assign({}, ...parts) as Records;

/** 分支的选项：起点（缺省为主干头）与改动之前的记录（缺省为空，即新增）。 */
interface BranchOptions {
  readonly parent?: string;
  readonly before?: Records;
}
/**
 * 建分支（`task`）并推送一个版本（不录）：返回分支标识。
 *
 * @param s - 会话
 * @param who - 所有者
 * @param name - 分支名（标识是 `<slug>-<name>`）
 * @param after - 改动之后的记录
 */
async function branch(s: Session, who: string, name: string, after: Records, options: BranchOptions = {}) {
  const taskId = s.id(name);
  const parent = options.parent ?? (await s.shared());
  await s.silent(who, { type: 'task', id: taskId, name, expectedHead: parent });
  const commit = version(
    s.bench,
    `${name}-1`,
    parent,
    of(s.bench, who),
    changesOf(s.bench, options.before ?? {}, after)
  );
  await s.silent(who, { type: 'upload', register: null, taskId, expectedHead: parent, commits: [commit] });
  return taskId;
}
/** 在分支上再推送一个版本（不录），返回新的头。 */
async function push(s: Session, who: string, taskId: string, id: string, before: Records, after: Records) {
  const parent = await s.head(taskId);
  const commit = version(s.bench, id, parent, of(s.bench, who), changesOf(s.bench, before, after));
  await s.silent(who, { type: 'upload', register: null, taskId, expectedHead: parent, commits: [commit] });
  return commit.commitId;
}
/** 送审（不录），返回变更请求标识。 */
async function submit(s: Session, who: string, taskId: string, name: string) {
  const id = s.id(name);
  await s.silent(who, {
    type: 'submit',
    id,
    taskId,
    title: name,
    description: '',
    expectedSource: await s.head(taskId)
  });
  return id;
}
/** 所有者一键合并到主干（不录，主干保护要是无需审核）。 */
async function land(s: Session, who: string, name: string, after: Records, before: Records = {}) {
  const taskId = await branch(s, who, name, after, { before });
  await s.silent(who, {
    type: 'merge_branch',
    taskId,
    title: name,
    description: '',
    expectedSource: await s.head(taskId)
  });
  return taskId;
}
/** 批准当前预览的命令字段（审核者的修订号现读）。 */
async function approval(s: Session, prId: string, reviewer: string) {
  const preview = await s.preview(prId);
  return {
    type: 'review',
    prId,
    candidateId: preview.id,
    expectedSource: preview.source,
    decision: 'approve',
    reason: '',
    expectedRevision: await s.reviewRevision(prId, reviewer)
  };
}
/** 合并当前预览的命令字段。 */
async function merging(s: Session, prId: string) {
  const preview = await s.preview(prId);
  return {
    type: 'merge',
    prId,
    candidateId: preview.id,
    expectedSource: preview.source,
    expectedTarget: preview.target
  };
}
/** 改主干保护（不录）。 */
async function protect(s: Session, stages: Stage[], keepApprovals?: boolean) {
  await s.silent('admin', {
    type: 'policy',
    stages,
    expectedVersion: await s.policyVersion(),
    ...(keepApprovals === undefined ? {} : { keepApprovals })
  });
}
/** 默认的「需要审核」阶段（与 `protection.ts` 的规范形态相同）。 */
const reviewStage: Stage = { id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] };
/** 一个阶段。 */
const stage = (id: string, minimum: number, reviewers: string[] = [], after: string[] = []): Stage => ({
  id,
  name: id.toUpperCase(),
  minimum,
  reviewers,
  after
});

/** 一个版本（另给标识与父，测版本链的毛病时用）。 */
function commitOf(s: Session, id: string, parent: string, who: string, after: Records, before: Records = {}): Commit {
  return version(s.bench, id, parent, of(s.bench, who), changesOf(s.bench, before, after));
}

/** 经审核合并进主干（不录）：`owner` 建分支并送审，`reviewer` 批准，`merger` 合并。主干保护要求审核的工作台用它推进主干。 */
async function reviewed(s: Session, owner: string, name: string, after: Records, before: Records = {}) {
  const taskId = await branch(s, owner, name, after, { before });
  const prId = await submit(s, owner, taskId, name);
  await s.silent('reviewer', await approval(s, prId, 'reviewer'));
  await s.silent('merger', await merging(s, prId));
  return { taskId, prId };
}
/** 推送一个版本的命令（`who` 是作者）。 */
function upload(s: Session, taskId: string, head: string, id: string, who: string, commits?: Commit[]) {
  return {
    type: 'upload',
    taskId,
    expectedHead: head,
    register: null,
    commits: commits ?? [commitOf(s, id, head, who, category(s, id))]
  };
}
/** 换了种类与父、重新算过指纹的版本（测「分支上的版本必须是普通版本」：平台的批次规则收合并种类的两个父）。 */
function withKind(commit: Commit, kind: Commit['kind'], parentIds: string[]): Commit {
  const draft = { ...commit, kind, parentIds };
  return { ...draft, contentFingerprint: computeCommitExchangeRecordFingerprint(draft) };
}
/** 分支的状态修订号之后的 Admin 专属命令（归档、删除，不录）。 */
async function retire(s: Session, who: string, taskId: string, type: 'archive_task' | 'delete_task') {
  await s.silent(who, { type, taskId, expectedRevision: await s.stateRevision(taskId) });
}
/** 接替一条分支（不录）：新起点是此刻的主干头，版本链给多少就是多少。 */
async function succeed(s: Session, who: string, taskId: string, name: string, commits: Commit[] = []) {
  const id = s.id(name);
  await s.silent(who, {
    type: 'succeed',
    id,
    taskId,
    expectedHead: await s.head(taskId),
    base: await s.shared(),
    commits
  });
  return id;
}
/** 变更请求的草稿（不录）。 */
async function draft(s: Session, who: string, taskId: string, name: string) {
  const id = s.id(name);
  await s.silent(who, { type: 'pr', id, taskId, title: name, description: '', target: 'shared' });
  return id;
}
/** 改变更请求的状态（不录）。 */
async function state(s: Session, who: string, prId: string, status: 'draft' | 'review' | 'closed') {
  await s.silent(who, { type: 'pr_state', prId, status, expectedRevision: (await s.pr(prId)).revision });
}
/** 退回修改（不录）。 */
async function sendBack(s: Session, reviewer: string, prId: string) {
  await s.silent(reviewer, { ...(await approval(s, prId, reviewer)), decision: 'request_changes', reason: 'fix it' });
}
/** 必须处理的讨论（不录）。 */
async function requiredThread(s: Session, who: string, prId: string, name: string) {
  await s.silent(who, {
    type: 'thread',
    id: s.id(name),
    prId,
    candidateId: null,
    recordId: null,
    field: null,
    body: 'must answer',
    required: true,
    mentions: []
  });
}
/** 很长的文本：录进金样时按长度与摘要显示（`<text:长度:摘要>`）。 */
const long = (length: number) => 'x'.repeat(length);

const uploadScenarios: Scenario[] = [
  {
    slug: 'init',
    title: 'initialise: the root, the shared ref, policy v1 and the bootstrap audit',
    bench: { people: [] },
    run: async s => {
      s.steps.push({ step: 'initialise', ...(await snapshot(s.context, s.bench)) } as unknown as StepRecord);
    }
  },
  {
    slug: 'up-reg',
    title: 'upload: the first push registers the branch; replays',
    bench: { people: crew },
    run: async s => {
      const base = await s.shared();
      const taskId = s.id('t');
      const first = commitOf(s, 't-1', base, 'editor', category(s, 'a'));
      await s.step('first push registers the branch', 'editor', {
        type: 'upload',
        taskId,
        expectedHead: base,
        register: { name: 'Registered', base },
        commits: [first]
      });
      const second = {
        ...upload(s, taskId, first.commitId, 't-2', 'editor'),
        operationId: s.id('push-2')
      };
      await s.step('second push', 'editor', second);
      await s.step('replay of the second push', 'editor', second);
      await s.step('the same operation id with other content', 'editor', {
        ...second,
        commits: [commitOf(s, 't-2b', first.commitId, 'editor', category(s, 'c'))]
      });
      await s.step('the same operation id from another member', 'editor2', second);
      await s.step('the first push replayed after the branch moved on', 'editor', {
        type: 'upload',
        operationId: `${s.bench.slug}-op1`,
        taskId,
        expectedHead: base,
        register: { name: 'Registered', base, originBase: null },
        commits: [first]
      });
    }
  },
  {
    slug: 'up-task',
    title: 'upload: push to a branch made by task',
    bench: { people: crew },
    run: async s => {
      const base = await s.shared();
      const taskId = s.id('t');
      await s.silent('editor', { type: 'task', id: taskId, name: 'Task', expectedHead: base });
      await s.step('push to a branch made by task', 'editor', upload(s, taskId, base, 't-1', 'editor'));
      const head = await s.head(taskId);
      const chain = [commitOf(s, 't-2', head, 'editor', category(s, 't-2'))];
      chain.push(commitOf(s, 't-3', chain[0].commitId, 'editor', category(s, 't-3')));
      await s.step('push two versions at once', 'editor', upload(s, taskId, head, '', 'editor', chain));
    }
  },
  {
    slug: 'up-review',
    title: 'upload during review regenerates the preview, notifies past reviewers and clears auto-merge',
    bench: { people: crew },
    run: async s => {
      const taskId = await branch(s, 'editor', 'b', category(s, 'a'));
      const prId = await submit(s, 'editor', taskId, 'pr');
      await s.silent('reviewer2', await approval(s, prId, 'reviewer2'));
      await s.silent('merger', {
        type: 'auto_merge',
        prId,
        enabled: true,
        expectedRevision: (await s.pr(prId)).revision
      });
      await sendBack(s, 'reviewer', prId);
      const head = await s.head(taskId);
      await s.step('push while the change request is in review', 'editor', upload(s, taskId, head, 'b-2', 'editor'));
    }
  },
  {
    slug: 'up-prs',
    title: 'upload bumps the revision of every change request of the branch, drafts and closed ones included',
    bench: { people: crew },
    run: async s => {
      const taskId = await branch(s, 'editor', 'b', category(s, 'a'));
      const closed = await draft(s, 'editor', taskId, 'closed');
      await state(s, 'editor', closed, 'closed');
      await draft(s, 'editor', taskId, 'draft');
      const head = await s.head(taskId);
      await s.step(
        'push to a branch with a draft and a closed change request',
        'editor',
        upload(s, taskId, head, 'b-2', 'editor')
      );
    }
  },
  {
    slug: 'up-refuse',
    title: 'upload refusals: ownership, branch state, divergence, registration, identity and the version chain (AC#7)',
    bench: { protection: 'none', people: [...crew, ['unverified', 'editor', false]] },
    run: async s => {
      const open = await branch(s, 'merger', 'open', category(s, 'open'));
      const merged = await land(s, 'merger', 'merged', category(s, 'merged'));
      const archived = await branch(s, 'merger', 'archived', category(s, 'archived'));
      await retire(s, 'merger', archived, 'archive_task');
      const deleted = await branch(s, 'merger', 'deleted', category(s, 'deleted'));
      await retire(s, 'merger', deleted, 'delete_task');
      const succeeded = await branch(s, 'merger', 'succeeded', category(s, 'succeeded'));
      await succeed(s, 'merger', succeeded, 'successor');
      const twin = s.id('twin');
      const openHead = await s.head(open);
      const twinCommit = commitOf(s, 'twin-1', openHead, 'merger', category(s, 'twin'));
      await s.silent('merger', {
        type: 'fork',
        id: twin,
        name: 'twin',
        taskId: open,
        expectedHead: openHead,
        commits: [twinCommit]
      });
      const head = (taskId: string) => s.head(taskId);
      await s.step('a colleague pushes an open branch', 'editor', upload(s, open, openHead, 'x1', 'editor'));
      await s.step('the owner pushes a merged branch', 'merger', upload(s, merged, await head(merged), 'x2', 'merger'));
      await s.step(
        'the owner pushes an archived branch',
        'merger',
        upload(s, archived, await head(archived), 'x3', 'merger')
      );
      await s.step(
        'the owner pushes a deleted branch',
        'merger',
        upload(s, deleted, await head(deleted), 'x4', 'merger')
      );
      await s.step(
        'the owner pushes a succeeded branch',
        'merger',
        upload(s, succeeded, await head(succeeded), 'x5', 'merger')
      );
      await s.step(
        'a colleague pushes a merged branch',
        'editor',
        upload(s, merged, await head(merged), 'x6', 'editor')
      );
      await s.step(
        'a colleague pushes an archived branch',
        'editor',
        upload(s, archived, await head(archived), 'x7', 'editor')
      );
      await s.step(
        'the owner pushes a merged branch with a stale head',
        'merger',
        upload(s, merged, openHead, 'x8', 'merger')
      );
      await s.step(
        'the owner pushes an archived branch with a stale head',
        'merger',
        upload(s, archived, openHead, 'x9', 'merger')
      );
      await s.step('the owner pushes with a stale head', 'merger', upload(s, open, await s.shared(), 'x10', 'merger'));
      const shared = await s.shared();
      const register = (name: string, base: string, originBase?: string) => ({
        name,
        base,
        ...(originBase === undefined ? {} : { originBase })
      });
      await s.step('a viewer registers a branch', 'viewer', {
        ...upload(s, s.id('viewer'), shared, 'x11', 'viewer'),
        register: register('viewer', shared)
      });
      await s.step('a non-member pushes', 'outsider', upload(s, open, openHead, 'x12', 'outsider'));
      await s.step(
        'a member with an unverified email pushes',
        'unverified',
        upload(s, open, openHead, 'x13', 'unverified')
      );
      await s.step('a push without a token', null, upload(s, open, openHead, 'x14', 'merger'));
      await s.step(
        'a push to an unknown branch without registration',
        'merger',
        upload(s, s.id('ghost'), shared, 'x15', 'merger')
      );
      await s.step('registering a branch on a colleague’s branch', 'editor', {
        ...upload(s, s.id('on-colleague'), openHead, 'x16', 'editor'),
        register: register('on colleague', openHead)
      });
      await s.step('registering with an origin base that is not on the trunk', 'editor', {
        ...upload(s, s.id('origin'), shared, 'x17', 'editor'),
        register: register('origin', shared, openHead)
      });
      await s.step('registering with an expected head other than the base', 'editor', {
        ...upload(s, s.id('mismatch'), openHead, 'x18', 'editor'),
        register: register('mismatch', shared)
      });
      await s.step('registering an existing branch with another base', 'merger', {
        ...upload(s, open, openHead, 'x19', 'merger'),
        register: register('open', shared)
      });
      await s.step('forking a colleague’s branch', 'editor', {
        type: 'fork',
        id: s.id('fork'),
        name: 'fork',
        taskId: open,
        expectedHead: openHead,
        commits: [commitOf(s, 'x20', openHead, 'editor', category(s, 'x20'))]
      });
      const good = commitOf(s, 'x21', openHead, 'merger', category(s, 'x21'));
      await s.step(
        'a version that is not a normal version',
        'merger',
        upload(s, open, openHead, '', 'merger', [withKind(good, 'merge', [openHead, await s.shared()])])
      );
      await s.step(
        'a batch whose versions do not chain',
        'merger',
        upload(s, open, openHead, '', 'merger', [good, commitOf(s, 'x22', openHead, 'merger', category(s, 'x22'))])
      );
      await s.step(
        'a version whose parent is not the branch head',
        'merger',
        upload(s, open, openHead, '', 'merger', [commitOf(s, 'x22b', await s.shared(), 'merger', category(s, 'x22b'))])
      );
      await s.step(
        'the same version id with other content',
        'merger',
        upload(s, open, openHead, '', 'merger', [
          version(s.bench, 'twin-1', openHead, of(s.bench, 'merger'), changesOf(s.bench, {}, category(s, 'x23')))
        ])
      );
      await s.step(
        'a version written by someone else',
        'merger',
        upload(s, open, openHead, '', 'merger', [commitOf(s, 'x24', openHead, 'editor', category(s, 'x24'))])
      );
      await s.step('a version of another branch', 'merger', upload(s, open, openHead, '', 'merger', [twinCommit]));
      const ghost = diffRecords(
        {},
        { [recordId(s.bench, 'ghost')]: { entity: 'Ghost', fields: { name: 'g' } } },
        () => 'assets'
      );
      await s.step(
        'an entity the schema does not know',
        'merger',
        upload(s, open, openHead, '', 'merger', [version(s.bench, 'x25', openHead, of(s.bench, 'merger'), ghost)])
      );
      await s.step(
        'an update whose pre-image does not match',
        'merger',
        upload(s, open, openHead, '', 'merger', [
          commitOf(s, 'x26', openHead, 'merger', category(s, 'open', 'renamed'), category(s, 'open', 'not-the-name'))
        ])
      );
      await s.step('an empty batch', 'merger', upload(s, open, openHead, '', 'merger', []));
      const many: Commit[] = [];
      for (let index = 0, parent = openHead; index < 101; index++) {
        const next = commitOf(s, `many-${index}`, parent, 'merger', category(s, `many-${index}`));
        many.push(next);
        parent = next.commitId;
      }
      await s.step('101 versions in one push', 'merger', upload(s, open, openHead, '', 'merger', many));
    }
  },
  {
    slug: 'up-quota',
    title: 'upload over quota: refused before any version is written; quota against the other first errors (AC#7)',
    bench: { protection: 'none', people: crew },
    run: async s => {
      const a = await branch(s, 'merger', 'a', category(s, 'a'));
      await branch(s, 'merger2', 'b', category(s, 'b'));
      // 主干版本数配额 5：每名成员的分支份额是 1 个版本（20%），两名合并者各已推送一个
      await s.context.repository.setQuota({
        teamId: s.bench.teamId,
        appId: s.bench.appId,
        quota: { versions: 5, storage: null },
        runId: s.id('quota')
      });
      const head = await s.head(a);
      await s.step('a second version beyond the member share', 'merger', upload(s, a, head, 'q1', 'merger'));
      await s.step(
        'beyond the member share with a broken parent chain',
        'merger',
        upload(s, a, head, '', 'merger', [commitOf(s, 'q2', await s.shared(), 'merger', category(s, 'q2'))])
      );
      await s.step('beyond the member share on a colleague’s branch', 'merger2', upload(s, a, head, 'q3', 'merger2'));
      await s.step(
        'beyond the member share with a stale head',
        'merger',
        upload(s, a, await s.shared(), 'q4', 'merger')
      );
      await s.context.repository.setQuota({
        teamId: s.bench.teamId,
        appId: s.bench.appId,
        quota: { versions: null, storage: 300 },
        runId: s.id('storage')
      });
      const shared = await s.shared();
      await s.step('a push beyond the storage quota', 'editor', {
        ...upload(s, s.id('c'), shared, 'q5', 'editor'),
        register: { name: 'c', base: shared }
      });
    }
  }
];

const pullScenarios: Scenario[] = [
  {
    slug: 'pr',
    title: 'pr: a draft change request and its refusals',
    bench: { protection: 'none', people: crew },
    run: async s => {
      const open = await branch(s, 'merger', 'open', category(s, 'open'));
      const other = await branch(s, 'merger', 'other', category(s, 'other'));
      const pr = (taskId: string, name: string) => ({
        type: 'pr',
        id: s.id(name),
        taskId,
        title: name,
        description: 'why',
        target: 'shared'
      });
      await s.step('a draft change request', 'merger', pr(open, 'pr'));
      await s.step('a second change request on a branch with an open one', 'merger', pr(open, 'pr2'));
      await s.step('a change request id that is taken', 'merger', pr(other, 'pr'));
      await s.step('a colleague opens a change request on my branch', 'editor', pr(other, 'pr3'));
      await s.step('a viewer opens a change request', 'viewer', pr(other, 'pr4'));
      const empty = s.id('empty');
      await s.silent('merger', { type: 'task', id: empty, name: 'empty', expectedHead: await s.shared() });
      await s.step('a change request on a branch with no versions', 'merger', pr(empty, 'pr5'));
      const merged = await land(s, 'merger', 'merged', category(s, 'merged'));
      await s.step('a change request on a merged branch', 'merger', pr(merged, 'pr6'));
      const archived = await branch(s, 'merger', 'archived', category(s, 'archived'));
      await retire(s, 'merger', archived, 'archive_task');
      await s.step('a change request on an archived branch', 'merger', pr(archived, 'pr7'));
      const succeeded = await branch(s, 'merger', 'succeeded', category(s, 'succeeded'));
      await succeed(s, 'merger', succeeded, 'successor');
      await s.step('a change request on a succeeded branch', 'merger', pr(succeeded, 'pr8'));
      await s.step('a change request on an unknown branch', 'merger', pr(s.id('ghost'), 'pr9'));
    }
  },
  {
    slug: 'submit',
    title: 'submit: a new change request, promoting a draft, and the refusals',
    bench: { people: crew },
    run: async s => {
      const submitting = async (taskId: string, name: string, expectedSource?: string) => ({
        type: 'submit',
        id: s.id(name),
        taskId,
        title: name,
        description: 'why',
        expectedSource: expectedSource ?? (await s.head(taskId))
      });
      const a = await branch(s, 'editor', 'a', category(s, 'a'));
      const first = { ...(await submitting(a, 'pr-a')), operationId: s.id('submit-a') };
      await s.step('submit a new change request', 'editor', first);
      await s.step('replay of the submit', 'editor', first);
      await s.step('submit the same branch again with another id', 'editor', await submitting(a, 'pr-a2'));
      const b = await branch(s, 'editor', 'b', category(s, 'b'));
      const promoted = await draft(s, 'editor', b, 'pr-b');
      await s.step('submit promotes the open draft', 'editor', {
        ...(await submitting(b, 'pr-b')),
        id: promoted,
        title: 'promoted'
      });
      const c = await branch(s, 'editor', 'c', category(s, 'c'));
      await draft(s, 'editor', c, 'pr-c');
      await s.step('submit with another id while a draft is open', 'editor', await submitting(c, 'pr-c2'));
      const d = await branch(s, 'editor', 'd', category(s, 'd'));
      await s.step('submit with a stale expected source', 'editor', await submitting(d, 'pr-d', await s.shared()));
      await s.step('a colleague submits my branch', 'editor2', await submitting(d, 'pr-d2'));
      await s.step('a viewer submits', 'viewer', await submitting(d, 'pr-d3'));
      const empty = s.id('empty');
      await s.silent('editor', { type: 'task', id: empty, name: 'empty', expectedHead: await s.shared() });
      await s.step('submit a branch with no versions', 'editor', await submitting(empty, 'pr-e'));
      const { taskId: merged } = await reviewed(s, 'editor', 'merged', category(s, 'merged'));
      await s.step('submit a merged branch', 'editor', await submitting(merged, 'pr-f'));
      const archived = await branch(s, 'editor', 'archived', category(s, 'archived'));
      await retire(s, 'editor', archived, 'archive_task');
      await s.step('submit an archived branch', 'editor', await submitting(archived, 'pr-g'));
    }
  },
  {
    slug: 'submit-none',
    title: 'submit when no review is required asks the mergers to merge',
    bench: { protection: 'none', people: crew },
    run: async s => {
      const a = await branch(s, 'editor', 'a', category(s, 'a'));
      await s.step('submit when no review is required', 'editor', {
        type: 'submit',
        id: s.id('pr'),
        taskId: a,
        title: 'A',
        description: '',
        expectedSource: await s.head(a)
      });
    }
  },
  {
    slug: 'limits',
    title: 'text limits the platform must accept: titles, descriptions and reasons up to 10000 characters (C20, D-44)',
    bench: { people: [...crew, ['manager', ['read', 'comment', 'review', 'manage']]] },
    run: async s => {
      const a = await branch(s, 'editor', 'a', category(s, 'a'));
      const sending = async (taskId: string, name: string, title: string, description = '') => ({
        type: 'submit',
        id: s.id(name),
        taskId,
        title,
        description,
        expectedSource: await s.head(taskId)
      });
      await s.step('a title of 9994 characters', 'editor', await sending(a, 'pr-a', long(9994)));
      const b = await branch(s, 'editor', 'b', category(s, 'b'));
      await s.step('a title of 9995 characters', 'editor', await sending(b, 'pr-b', long(9995)));
      await s.step('a description of 10000 characters', 'editor', await sending(b, 'pr-b2', 'B', long(10000)));
      const prId = s.id('pr-a');
      await s.step('request changes with a reason of 10000 characters', 'reviewer', {
        ...(await approval(s, prId, 'reviewer')),
        decision: 'request_changes',
        reason: long(10000)
      });
      await s.step('dismiss with a reason of 10000 characters', 'manager', {
        type: 'dismiss',
        prId,
        reviewerId: of(s.bench, 'reviewer').id,
        reason: long(10000),
        expectedRevision: await s.reviewRevision(prId, 'reviewer')
      });
    }
  },
  {
    slug: 'mb',
    title: 'merge_branch: one-step merge into the trunk and its refusals',
    bench: { protection: 'none', people: crew },
    run: async s => {
      const seed = join(category(s, 'x'), category(s, 'y'));
      await land(s, 'admin', 'seed', seed);
      const oneStep = async (taskId: string, title: string, expectedSource?: string) => ({
        type: 'merge_branch',
        taskId,
        title,
        description: 'why',
        expectedSource: expectedSource ?? (await s.head(taskId))
      });
      const a = await branch(s, 'merger', 'a', category(s, 'a'));
      await s.step('one-step merge into the trunk', 'merger', await oneStep(a, 'A'));
      const zero = await branch(s, 'merger', 'zero', category(s, 'z'));
      await push(s, 'merger', zero, 'zero-2', category(s, 'z'), {});
      await s.step('one-step merge of a branch whose changes cancel out', 'merger', await oneStep(zero, 'zero'));
      const e = await branch(s, 'editor', 'e', category(s, 'e'));
      await s.step('one-step merge without merge permission', 'editor', await oneStep(e, 'E'));
      const c = await branch(s, 'merger', 'c', category(s, 'c'));
      await s.step('one-step merge of a colleague’s branch', 'admin', await oneStep(c, 'C'));
      await s.step('one-step merge with a stale expected source', 'merger', await oneStep(c, 'C', await s.shared()));
      const trunkX = category(s, 'x');
      const k = await branch(s, 'merger', 'k', category(s, 'x', 'x-branch'), { before: trunkX });
      await land(s, 'admin', 'k-trunk', category(s, 'x', 'x-trunk'), trunkX);
      await s.step('one-step merge that conflicts with the trunk', 'merger', await oneStep(k, 'K'));
      const dup = await branch(s, 'merger', 'dup', category(s, 'dup', 'y'));
      await s.step('one-step merge whose result fails the checks', 'merger', await oneStep(dup, 'dup'));
      const sb = await branch(s, 'merger', 'sb', category(s, 'sb'));
      const sbPr = await submit(s, 'merger', sb, 'sb-pr');
      await sendBack(s, 'reviewer', sbPr);
      await state(s, 'merger', sbPr, 'closed');
      await s.step(
        'one-step merge of a branch sent back on an earlier change request',
        'merger',
        await oneStep(sb, 'sb')
      );
      const th = await branch(s, 'merger', 'th', category(s, 'th'));
      const thPr = await submit(s, 'merger', th, 'th-pr');
      await requiredThread(s, 'reviewer', thPr, 'th-thread');
      await state(s, 'merger', thPr, 'closed');
      await s.step('one-step merge with an unresolved required thread', 'merger', await oneStep(th, 'th'));
      await s.step('one-step merge of an already merged branch', 'merger', await oneStep(a, 'A again'));
      const empty = s.id('empty');
      await s.silent('merger', { type: 'task', id: empty, name: 'empty', expectedHead: await s.shared() });
      await s.step('one-step merge of a branch with no versions', 'merger', await oneStep(empty, 'empty'));
      const op = await branch(s, 'merger', 'op', category(s, 'op'));
      await submit(s, 'merger', op, 'op-pr');
      await s.step('one-step merge while the branch has an open change request', 'merger', await oneStep(op, 'op'));
    }
  },
  {
    slug: 'mb-review',
    title: 'merge_branch when the trunk requires review',
    bench: { people: crew },
    run: async s => {
      const a = await branch(s, 'merger', 'a', category(s, 'a'));
      await s.step('one-step merge when review is required', 'merger', {
        type: 'merge_branch',
        taskId: a,
        title: 'A',
        description: '',
        expectedSource: await s.head(a)
      });
    }
  },
  {
    slug: 'state',
    title: 'pr_state: every transition, auto-merge cleared on withdraw and close, and the refusals',
    bench: { people: crew },
    run: async s => {
      const changing = async (name: string, who: string, prId: string, status: string, expectedRevision?: number) =>
        s.step(name, who, {
          type: 'pr_state',
          prId,
          status,
          expectedRevision: expectedRevision ?? (await s.pr(prId)).revision
        });
      const autoMerge = async (prId: string) =>
        s.silent('merger', { type: 'auto_merge', prId, enabled: true, expectedRevision: (await s.pr(prId)).revision });
      const a = await branch(s, 'editor', 'a', category(s, 'a'));
      const prA = await submit(s, 'editor', a, 'pr-a');
      await autoMerge(prA);
      await changing('withdraw: review to draft, auto-merge cleared', 'editor', prA, 'draft');
      await changing('ask for review again: draft to review', 'editor', prA, 'review');
      await autoMerge(prA);
      await changing('close: review to closed, auto-merge cleared', 'editor', prA, 'closed');
      await changing('reopen: closed to review', 'editor', prA, 'review');
      await state(s, 'editor', prA, 'closed');
      await changing('reopen as a draft: closed to draft', 'editor', prA, 'draft');
      await changing('close a draft: draft to closed', 'editor', prA, 'closed');
      const b = await branch(s, 'editor', 'b', category(s, 'b'));
      const prB = await submit(s, 'editor', b, 'pr-b');
      await changing('a merger closes a colleague’s change request', 'merger', prB, 'closed');
      const c = await branch(s, 'editor', 'c', category(s, 'c'));
      const prC = await submit(s, 'editor', c, 'pr-c');
      await changing('review to review', 'editor', prC, 'review');
      await changing('a stale revision', 'editor', prC, 'draft', 5);
      await changing('a colleague changes the state', 'editor2', prC, 'draft');
      await changing('a reviewer changes the state', 'reviewer', prC, 'draft');
      const d = await branch(s, 'editor', 'd', category(s, 'd'));
      const prD = await submit(s, 'editor', d, 'pr-d');
      await state(s, 'editor', prD, 'closed');
      await draft(s, 'editor', d, 'pr-d2');
      await changing('reopen while the branch has another open change request', 'editor', prD, 'review');
      const e = await branch(s, 'editor', 'e', category(s, 'e'));
      const prE = await submit(s, 'editor', e, 'pr-e');
      await state(s, 'editor', prE, 'closed');
      await retire(s, 'editor', e, 'archive_task');
      await changing('reopen on an archived branch', 'editor', prE, 'review');
      const { prId: prF } = await reviewed(s, 'editor', 'f', category(s, 'f'));
      await changing('reopen a merged change request', 'editor', prF, 'review');
      const g = await branch(s, 'editor', 'g', category(s, 'g'));
      const prG1 = await submit(s, 'editor', g, 'pr-g1');
      await state(s, 'editor', prG1, 'closed');
      const prG2 = await submit(s, 'editor', g, 'pr-g2');
      await s.silent('reviewer', await approval(s, prG2, 'reviewer'));
      await s.silent('merger', await merging(s, prG2));
      await changing('reopen on a branch merged by another change request', 'editor', prG1, 'review');
      await changing('an unknown change request', 'editor', s.id('ghost'), 'review', 0);
    }
  },
  {
    slug: 'cand',
    title: 'candidate: resolutions, custom values, reviewer refresh and the refusals',
    bench: { protection: 'none', people: crew },
    run: async s => {
      const x = category(s, 'x');
      const y = category(s, 'y');
      const w = category(s, 'w');
      await land(s, 'admin', 'seed', join(x, y, w));
      const generating = async (who: string, prId: string, resolutions: unknown[] = [], expectedRevision?: number) => ({
        type: 'candidate',
        prId,
        expectedRevision: expectedRevision ?? (await s.pr(prId)).revision,
        resolutions
      });
      const xId = recordId(s.bench, 'x');
      const yId = recordId(s.bench, 'y');
      const wId = recordId(s.bench, 'w');
      // 整条记录的冲突：分支删掉 y，主干改了 y
      const rc = await branch(s, 'editor', 'rc', {}, { before: y });
      await land(s, 'admin', 'rc-trunk', category(s, 'y', 'y2'), y);
      const rcPr = await submit(s, 'editor', rc, 'rc-pr');
      await s.step(
        'resolve a record conflict with the source side',
        'editor',
        await generating('editor', rcPr, [{ key: `${yId}/$record`, choice: 'source' }])
      );
      // 字段冲突：分支与主干各改 x 的名字
      const fc = await branch(s, 'editor', 'fc', category(s, 'x', 'x-branch'), { before: x });
      await land(s, 'admin', 'fc-trunk', category(s, 'x', 'x-trunk'), x);
      const fcPr = await submit(s, 'editor', fc, 'fc-pr');
      await s.step(
        'a merger resolves a field conflict with a custom value',
        'merger',
        await generating('merger', fcPr, [{ key: `${xId}/name`, choice: 'custom', value: 'x-custom' }])
      );
      await s.step('the author of the custom value approves', 'merger', await approval(s, fcPr, 'merger'));
      await s.step(
        'a reviewer sends resolutions',
        'reviewer',
        await generating('reviewer', fcPr, [{ key: `${xId}/name`, choice: 'target' }])
      );
      await s.step('a candidate with a stale revision', 'editor', await generating('editor', fcPr, [], 0));
      await s.step(
        'a resolution key whose field is not an identifier',
        'editor',
        await generating('editor', fcPr, [{ key: `${xId}/1name`, choice: 'source' }])
      );
      await s.step(
        'a resolution for a key that is not in conflict',
        'editor',
        await generating('editor', fcPr, [{ key: `${wId}/name`, choice: 'source' }])
      );
      // 只有审核权的成员刷新
      const rf = await branch(s, 'editor', 'rf', category(s, 'r'));
      const rfPr = await submit(s, 'editor', rf, 'rf-pr');
      await s.step('a reviewer refreshes a current preview', 'reviewer', await generating('reviewer', rfPr));
      await land(s, 'admin', 'rf-trunk', category(s, 't'));
      const stale = (await s.pr(rfPr)).revision;
      await s.step('a reviewer refreshes a stale preview', 'reviewer', await generating('reviewer', rfPr));
      await land(s, 'admin', 'rf-trunk2', category(s, 't2'));
      await s.step(
        'a second reviewer refreshes with the old revision',
        'reviewer2',
        await generating('reviewer2', rfPr, [], stale)
      );
      const wTrunk = category(s, 'w', 'w-trunk');
      const rk = await branch(s, 'editor', 'rk', category(s, 'w', 'w-branch'), { before: w });
      const rkPr = await submit(s, 'editor', rk, 'rk-pr');
      await land(s, 'admin', 'rk-trunk', wTrunk, w);
      await s.step('a reviewer refresh that would leave conflicts', 'reviewer', await generating('reviewer', rkPr));
      await s.step('the owner regenerates with conflicts', 'editor', await generating('editor', rkPr));
      await s.step('a viewer generates a preview', 'viewer', await generating('viewer', rkPr));
      await state(s, 'editor', rkPr, 'closed');
      await s.step('a candidate on a closed change request', 'editor', await generating('editor', rkPr));
      const sc = await branch(s, 'editor', 'sc', category(s, 's'));
      const scPr = await submit(s, 'editor', sc, 'sc-pr');
      await succeed(s, 'editor', sc, 'sc2');
      await s.step('a candidate on a successor branch with no versions', 'editor', await generating('editor', scPr));
      const dr = await branch(s, 'editor', 'dr', category(s, 'dr'));
      const drPr = await draft(s, 'editor', dr, 'dr-pr');
      await s.step('a reviewer refresh on a draft', 'reviewer', await generating('reviewer', drPr));
      await s.step('the owner generates a preview of a draft', 'editor', await generating('editor', drPr));
    }
  }
];

const reviewScenarios: Scenario[] = [
  {
    slug: 'review',
    title: 'review: parallel stages, the stage a reviewer waits for, and the refusals (AC#8)',
    bench: {
      people: [
        ['editor', 'editor'],
        ['r1', 'reviewer'],
        ['r2', 'reviewer'],
        ['r3', 'reviewer'],
        ['unlisted', 'reviewer'],
        ['merger', 'merger']
      ]
    },
    run: async s => {
      const id = (name: string) => of(s.bench, name).id;
      await protect(s, [stage('a', 1, [id('r1')]), stage('b', 1, [id('r2')]), stage('c', 1, [id('r3')], ['a', 'b'])]);
      const p = await branch(s, 'editor', 'p', category(s, 'p'));
      const prP = await submit(s, 'editor', p, 'pr-p');
      await s.step('the final-stage reviewer approves before the parallel stages', 'r3', await approval(s, prP, 'r3'));
      await s.step('parallel stage A approves', 'r1', await approval(s, prP, 'r1'));
      await s.step('parallel stage B approves; the final stage can review now', 'r2', await approval(s, prP, 'r2'));
      await s.step('the final stage approves', 'r3', await approval(s, prP, 'r3'));
      const oldPreview = await s.preview(prP);
      const q = await branch(s, 'editor', 'q', category(s, 'q'));
      const prQ = await submit(s, 'editor', q, 'pr-q');
      const current = await approval(s, prQ, 'r1');
      await s.step('approval with a stale expected source', 'r1', { ...current, expectedSource: await s.shared() });
      await s.step('approval with a stale reviewer revision', 'r1', { ...current, expectedRevision: 5 });
      await s.step('a reviewer outside every stage', 'unlisted', await approval(s, prQ, 'unlisted'));
      await s.step('approval without a preview id', 'r1', { ...current, candidateId: null });
      await s.step('approval of a preview that is not the current one', 'r1', {
        ...current,
        candidateId: oldPreview.id
      });
      await s.step('request changes without a reason', 'r2', {
        ...(await approval(s, prQ, 'r2')),
        decision: 'request_changes',
        reason: ' '
      });
      await s.step('request changes', 'r2', {
        ...(await approval(s, prQ, 'r2')),
        decision: 'request_changes',
        reason: 'not yet'
      });
      const m = await branch(s, 'merger', 'm', category(s, 'm'));
      const prM = await submit(s, 'merger', m, 'pr-m');
      await s.step('the author reviews', 'merger', await approval(s, prM, 'merger'));
      const dr = await branch(s, 'editor', 'dr', category(s, 'dr'));
      const prDr = await draft(s, 'editor', dr, 'pr-dr');
      await s.step('review a draft', 'r1', {
        type: 'review',
        prId: prDr,
        candidateId: null,
        expectedSource: await s.head(dr),
        decision: 'request_changes',
        reason: 'draft',
        expectedRevision: 0
      });
      await state(s, 'editor', prQ, 'closed');
      await s.step('review a closed change request', 'r1', {
        type: 'review',
        prId: prQ,
        candidateId: null,
        expectedSource: await s.head(q),
        decision: 'request_changes',
        reason: 'closed',
        expectedRevision: 0
      });
    }
  },
  {
    slug: 'review-excluded',
    title: 'review exclusions: past owners and version authors of the branch (C05)',
    bench: {
      people: [
        ['owner1', 'merger'],
        ['owner2', 'merger'],
        ['reviewer', 'reviewer'],
        ['merger', 'merger']
      ]
    },
    run: async s => {
      const x = await branch(s, 'owner1', 'x', category(s, 'x'));
      await s.silent('owner1', {
        type: 'transfer_task',
        taskId: x,
        toId: of(s.bench, 'owner2').id,
        expectedRevision: await s.stateRevision(x)
      });
      await s.silent('owner2', {
        type: 'answer_transfer',
        taskId: x,
        accept: true,
        expectedRevision: await s.stateRevision(x)
      });
      const prX = await submit(s, 'owner2', x, 'pr-x');
      await s.step('a past owner reviews', 'owner1', await approval(s, prX, 'owner1'));
      const v = await branch(s, 'owner1', 'v', category(s, 'v'));
      await s.silent('owner1', {
        type: 'transfer_task',
        taskId: v,
        toId: of(s.bench, 'owner2').id,
        expectedRevision: await s.stateRevision(v)
      });
      await s.silent('owner2', {
        type: 'answer_transfer',
        taskId: v,
        accept: true,
        expectedRevision: await s.stateRevision(v)
      });
      const vHead = await s.head(v);
      const vf = s.id('vf');
      await s.silent('owner2', {
        type: 'fork',
        id: vf,
        name: 'vf',
        taskId: v,
        expectedHead: vHead,
        commits: [commitOf(s, 'vf-1', vHead, 'owner2', category(s, 'vf'))]
      });
      const prVf = await submit(s, 'owner2', vf, 'pr-vf');
      await s.step('a version author of the forked branch reviews', 'owner1', await approval(s, prVf, 'owner1'));
      await s.step('the reviewer approves', 'reviewer', await approval(s, prVf, 'reviewer'));
    }
  },
  {
    slug: 'dismiss',
    title: 'dismiss: branch-wide on a closed change request, and the refusals (C05)',
    bench: { people: [...crew, ['manager', ['read', 'comment', 'review', 'manage']]] },
    run: async s => {
      const d = await branch(s, 'editor', 'd', category(s, 'd'));
      const pr1 = await submit(s, 'editor', d, 'pr-1');
      await sendBack(s, 'reviewer', pr1);
      await state(s, 'editor', pr1, 'closed');
      await submit(s, 'editor', d, 'pr-2');
      const dismissing = async (reviewer: string, reason = 'resolved offline', expectedRevision?: number) => ({
        type: 'dismiss',
        prId: pr1,
        reviewerId: of(s.bench, reviewer).id,
        reason,
        expectedRevision: expectedRevision ?? (await s.reviewRevision(pr1, reviewer))
      });
      await s.step('dismiss without a reason', 'admin', await dismissing('reviewer', ' '));
      await s.step('dismiss by a member without manage', 'merger', await dismissing('reviewer'));
      await s.step('dismiss with a stale revision', 'admin', await dismissing('reviewer', 'late', 0));
      await s.step('dismiss a reviewer who has no block', 'admin', await dismissing('reviewer2'));
      await s.step(
        'dismiss on the closed change request clears the block of the branch',
        'manager',
        await dismissing('reviewer')
      );
      const ad = await branch(s, 'admin', 'ad', category(s, 'ad'));
      const adPr = await submit(s, 'admin', ad, 'ad-pr');
      await sendBack(s, 'reviewer', adPr);
      await s.step('the author with manage dismisses', 'admin', {
        type: 'dismiss',
        prId: adPr,
        reviewerId: of(s.bench, 'reviewer').id,
        reason: 'mine',
        expectedRevision: await s.reviewRevision(adPr, 'reviewer')
      });
    }
  }
];

const mergeScenarios: Scenario[] = [
  {
    slug: 'merge',
    title: 'merge: each merge condition refused in order, pairs of conditions, and the merge (AC#6, AC#9)',
    bench: { people: crew },
    run: async s => {
      const x = category(s, 'x');
      const y = category(s, 'y');
      await reviewed(s, 'admin', 'seed', join(x, y));
      const d = await branch(s, 'editor', 'd', category(s, 'd'));
      const prD = await draft(s, 'editor', d, 'pr-d');
      await s.step('merge a draft', 'merger', {
        type: 'merge',
        prId: prD,
        candidateId: s.id('nothing'),
        expectedSource: await s.head(d),
        expectedTarget: await s.shared()
      });
      const a = await branch(s, 'editor', 'a', category(s, 'a'));
      const prA = await submit(s, 'editor', a, 'pr-a');
      await s.silent('reviewer', await approval(s, prA, 'reviewer'));
      const aMerge = await merging(s, prA);
      await s.step('merge with a preview id that is not the current one', 'merger', {
        ...aMerge,
        candidateId: s.id('nothing')
      });
      await reviewed(s, 'admin', 'move', category(s, 'move'));
      await s.step('merge after the trunk moved', 'merger', aMerge);
      const k = await branch(s, 'editor', 'k', category(s, 'x', 'x-branch'), { before: x });
      await reviewed(s, 'admin', 'k-trunk', category(s, 'x', 'x-trunk'), x);
      const prK = await submit(s, 'editor', k, 'pr-k');
      const kMerge = await merging(s, prK);
      await s.step('merge with conflicts', 'merger', kMerge);
      await s.step('merge with conflicts and a stale expected source', 'merger', {
        ...kMerge,
        expectedSource: await s.shared()
      });
      const c = await branch(s, 'editor', 'c', category(s, 'c', 'y'));
      const prC = await submit(s, 'editor', c, 'pr-c');
      const cMerge = await merging(s, prC);
      await s.step('merge with failed checks', 'merger', cMerge);
      await s.step('merge with failed checks and a stale expected source', 'merger', {
        ...cMerge,
        expectedSource: await s.shared()
      });
      const q = category(s, 'q');
      const e = await branch(s, 'editor', 'e', q);
      await reviewed(s, 'admin', 'e-trunk', q);
      const prE = await submit(s, 'editor', e, 'pr-e');
      await s.step('merge with no changes (and no approvals)', 'merger', await merging(s, prE));
      const sb = await branch(s, 'editor', 'sb', category(s, 'sb'));
      const sb1 = await submit(s, 'editor', sb, 'sb-1');
      await sendBack(s, 'reviewer', sb1);
      await state(s, 'editor', sb1, 'closed');
      const sb2 = await submit(s, 'editor', sb, 'sb-2');
      await s.silent('reviewer2', await approval(s, sb2, 'reviewer2'));
      await s.step('merge sent back on an earlier change request of the branch', 'merger', await merging(s, sb2));
      const sc = await branch(s, 'editor', 'sc', category(s, 'sc'));
      const sc1 = await submit(s, 'editor', sc, 'sc-1');
      await sendBack(s, 'reviewer', sc1);
      await state(s, 'editor', sc1, 'closed');
      await reviewed(s, 'admin', 'sc-move', category(s, 'sc-move'));
      const replayed = commitOf(s, 'sc2-1', await s.shared(), 'editor', category(s, 'sc'));
      const sc2 = await succeed(s, 'editor', sc, 'sc2', [replayed]);
      const sc2Pr = await submit(s, 'editor', sc2, 'sc2-pr');
      await s.silent('reviewer2', await approval(s, sc2Pr, 'reviewer2'));
      await s.step('merge sent back on the succession chain', 'merger', await merging(s, sc2Pr));
      const th = await branch(s, 'editor', 'th', category(s, 'th'));
      const thPr = await submit(s, 'editor', th, 'th-pr');
      await requiredThread(s, 'reviewer', thPr, 'th-thread');
      await s.silent('reviewer2', await approval(s, thPr, 'reviewer2'));
      await s.step('merge with an unresolved required thread', 'merger', await merging(s, thPr));
      const tb = await branch(s, 'editor', 'tb', category(s, 'tb'));
      const tbPr = await submit(s, 'editor', tb, 'tb-pr');
      await requiredThread(s, 'reviewer', tbPr, 'tb-thread');
      await sendBack(s, 'reviewer2', tbPr);
      await s.step('merge with a required thread and a block', 'merger', await merging(s, tbPr));
      const n = await branch(s, 'editor', 'n', category(s, 'n'));
      const prN = await submit(s, 'editor', n, 'pr-n');
      await s.step('merge without approvals', 'merger', await merging(s, prN));
      await s.silent('reviewer', await approval(s, prN, 'reviewer'));
      const nMerge = await merging(s, prN);
      await s.step('merge by a member without merge permission', 'editor', nMerge);
      await s.step('merge with a stale expected target', 'merger', {
        ...nMerge,
        expectedTarget: of(s.bench, 'admin').id
      });
      const merged = { ...nMerge, operationId: s.id('merge-n') };
      await s.step('merge', 'merger', merged);
      await s.step('replay of the merge', 'merger', merged);
      await s.step('merge an already merged change request', 'merger', nMerge);
    }
  },
  {
    slug: 'keep',
    title:
      'kept approvals carry over a clean trunk advance; without them the merge needs a new approval (ADMIN-US-264)',
    bench: { people: crew },
    run: async s => {
      await protect(s, [reviewStage], true);
      const a = await branch(s, 'editor', 'a', category(s, 'a'));
      const prA = await submit(s, 'editor', a, 'pr-a');
      await s.silent('reviewer', await approval(s, prA, 'reviewer'));
      await reviewed(s, 'admin', 'move', category(s, 'move'));
      const refresh = async (prId: string) => ({
        type: 'candidate',
        prId,
        expectedRevision: (await s.pr(prId)).revision,
        resolutions: []
      });
      await s.step('the owner refreshes after a clean trunk advance', 'editor', await refresh(prA));
      await s.step('merge on the kept approval', 'merger', await merging(s, prA));
      await protect(s, [reviewStage], false);
      const b = await branch(s, 'editor', 'b', category(s, 'b'));
      const prB = await submit(s, 'editor', b, 'pr-b');
      await s.silent('reviewer', await approval(s, prB, 'reviewer'));
      await reviewed(s, 'admin', 'move2', category(s, 'move2'));
      await s.step('the owner refreshes without kept approvals', 'editor', await refresh(prB));
      await s.step('merge needs a new approval', 'merger', await merging(s, prB));
    }
  },
  {
    slug: 'quota-near',
    title: 'a merge that brings the trunk versions to 80% of the quota notifies the managers',
    bench: { protection: 'none', people: crew },
    run: async s => {
      await s.context.repository.setQuota({
        teamId: s.bench.teamId,
        appId: s.bench.appId,
        quota: { versions: 2, storage: null },
        runId: s.id('quota')
      });
      await land(s, 'merger', 'a', category(s, 'a'));
      const b = await branch(s, 'merger2', 'b', category(s, 'b'));
      await s.step('the merge reaching 80% of the trunk versions', 'merger2', {
        type: 'merge_branch',
        taskId: b,
        title: 'B',
        description: '',
        expectedSource: await s.head(b)
      });
    }
  },
  {
    slug: 'am',
    title: 'approve_merge: approve and merge in one step, and the refusals (AC#8)',
    bench: { people: crew },
    run: async s => {
      const approveMerge = async (prId: string, who: string) => {
        const preview = await s.preview(prId);
        return {
          type: 'approve_merge',
          prId,
          candidateId: preview.id,
          expectedSource: preview.source,
          expectedTarget: preview.target,
          reason: 'ship it',
          expectedRevision: await s.reviewRevision(prId, who)
        };
      };
      const a = await branch(s, 'editor', 'a', category(s, 'a'));
      const prA = await submit(s, 'editor', a, 'pr-a');
      await s.step('approve and merge without merge permission', 'reviewer', await approveMerge(prA, 'reviewer'));
      await s.step('approve and merge with a stale expected target', 'merger', {
        ...(await approveMerge(prA, 'merger')),
        expectedTarget: of(s.bench, 'admin').id
      });
      await s.step('approve and merge', 'merger', await approveMerge(prA, 'merger'));
      const m = await branch(s, 'merger', 'm', category(s, 'm'));
      const prM = await submit(s, 'merger', m, 'pr-m');
      await s.step('approve and merge by the author', 'merger', await approveMerge(prM, 'merger'));
      await protect(s, [stage('a', 1), stage('b', 1)]);
      const t = await branch(s, 'editor', 't', category(s, 't'));
      const prT = await submit(s, 'editor', t, 'pr-t');
      await s.step('approve and merge while another stage is missing', 'merger', await approveMerge(prT, 'merger'));
    }
  },
  {
    slug: 'auto',
    title: 'auto_merge: on, off, merge on the last approval, lapse when the enabler lost merge permission (AC#8)',
    bench: { people: crew },
    run: async s => {
      const toggling = async (prId: string, enabled: boolean, expectedRevision?: number) => ({
        type: 'auto_merge',
        prId,
        enabled,
        expectedRevision: expectedRevision ?? (await s.pr(prId)).revision
      });
      const a = await branch(s, 'editor', 'a', category(s, 'a'));
      const prA = await submit(s, 'editor', a, 'pr-a');
      await s.step('enable auto-merge', 'merger', await toggling(prA, true));
      await s.step('enable it again', 'merger', await toggling(prA, true));
      await s.step('another merger disables it', 'merger2', await toggling(prA, false));
      await s.step('disable it when it is off', 'merger', await toggling(prA, false));
      await s.step('enable it with a stale revision', 'merger', await toggling(prA, true, 0));
      await s.step('enable it without merge permission', 'editor', await toggling(prA, true));
      const d = await branch(s, 'editor', 'd', category(s, 'd'));
      const prD = await draft(s, 'editor', d, 'pr-d');
      await s.step('enable it on a draft', 'merger', await toggling(prD, true));
      await state(s, 'editor', prD, 'closed');
      await s.step('enable it on a closed change request', 'merger', await toggling(prD, true));
      const b = await branch(s, 'editor', 'b', category(s, 'b'));
      const prB = await submit(s, 'editor', b, 'pr-b');
      await s.silent('merger', await toggling(prB, true));
      await s.step('the last approval merges', 'reviewer', await approval(s, prB, 'reviewer'));
      const c = await branch(s, 'editor', 'c', category(s, 'c'));
      const prC = await submit(s, 'editor', c, 'pr-c');
      await s.silent('merger', await toggling(prC, true));
      await setTeamMember(
        s.context.db.pool,
        s.bench.teamId,
        of(s.bench, 'admin'),
        of(s.bench, 'merger').id,
        rolePresets.editor
      );
      await s.step(
        'the last approval after the enabler lost merge permission',
        'reviewer',
        await approval(s, prC, 'reviewer')
      );
    }
  },
  {
    slug: 'auto-none',
    title: 'auto_merge when no review is required',
    bench: { protection: 'none', people: crew },
    run: async s => {
      const a = await branch(s, 'editor', 'a', category(s, 'a'));
      const prA = await submit(s, 'editor', a, 'pr-a');
      await s.step('enable auto-merge when no review is required', 'merger', {
        type: 'auto_merge',
        prId: prA,
        enabled: true,
        expectedRevision: (await s.pr(prA)).revision
      });
    }
  },
  {
    slug: 'lineage',
    title: 'a branch with more than 100 origin branches cannot be merged (lineage limit)',
    bench: { protection: 'none', people: crew },
    run: async s => {
      let previous = await branch(s, 'merger', 'f0', category(s, 'f0'));
      for (let index = 1; index <= 101; index++) {
        const head = await s.head(previous);
        const id = s.id(`f${index}`);
        await s.silent('merger', {
          type: 'fork',
          id,
          name: `f${index}`,
          taskId: previous,
          expectedHead: head,
          commits: [commitOf(s, `f${index}-1`, head, 'merger', category(s, `f${index}`))]
        });
        previous = id;
      }
      await s.step('one-step merge of a branch with 101 origin branches', 'merger', {
        type: 'merge_branch',
        taskId: previous,
        title: 'deep',
        description: '',
        expectedSource: await s.head(previous)
      });
      const prDeep = await submit(s, 'merger', previous, 'pr-deep');
      await s.step('merge a change request on a branch with 101 origin branches', 'merger', await merging(s, prDeep));
    }
  }
];

/** 资产清单换一个编号（内容不变）。 */
const renumbered = (schemaVersion: number): SchemaManifest => parseSchemaManifest({ ...assetSchema, schemaVersion });
/** 资产清单换一个编号，并改动一个实体的字段（`edit` 改 AssetCategory 的 `description` 字段）。 */
function editedSchema(schemaVersion: number, edit: (field: Record<string, unknown>) => void): SchemaManifest {
  const manifest = structuredClone({ ...assetSchema, schemaVersion }) as unknown as {
    entities: { entity: string; fields: Record<string, unknown>[] }[];
  };
  const entity = manifest.entities.find(item => item.entity === 'AssetCategory');
  const field = entity?.fields.find(item => item['field'] === 'description');
  if (!field) throw new Error('AssetCategory has no description field');
  edit(field);
  return parseSchemaManifest(manifest);
}

const governanceScenarios: Scenario[] = [
  {
    slug: 'policy',
    title: 'policy: protection levels, kept approvals and the stage rules (C10)',
    bench: { protection: 'none', people: crew },
    run: async s => {
      const id = (name: string) => of(s.bench, name).id;
      const setting = async (stages: Stage[], keepApprovals?: boolean, expectedVersion?: number) => ({
        type: 'policy',
        stages,
        expectedVersion: expectedVersion ?? (await s.policyVersion()),
        ...(keepApprovals === undefined ? {} : { keepApprovals })
      });
      await s.step('require review: none to review', 'admin', await setting([reviewStage]));
      await s.step(
        'staged review with kept approvals',
        'admin',
        await setting([stage('a', 1, [id('reviewer')]), stage('b', 1, [], ['a'])], true)
      );
      await s.step(
        'staged again without saying whether approvals are kept',
        'admin',
        await setting([stage('a', 2), stage('b', 1)])
      );
      await s.step('turn kept approvals off', 'admin', await setting([stage('a', 2), stage('b', 1)], false));
      await s.step('back to no review', 'admin', await setting([]));
      await s.step('kept approvals with no stages', 'admin', await setting([], true));
      await s.step('a stale expected version', 'admin', await setting([reviewStage], undefined, 1));
      await s.step('a member without manage', 'merger', await setting([reviewStage]));
      await s.step('duplicate stage ids', 'admin', await setting([stage('a', 1), stage('a', 1)]));
      await s.step('a stage with minimum 0', 'admin', await setting([stage('a', 0)]));
      await s.step('a stage with minimum 101', 'admin', await setting([stage('a', 101)]));
      await s.step(
        'a prerequisite listed after its stage',
        'admin',
        await setting([stage('a', 1, [], ['b']), stage('b', 1)])
      );
      await s.step('a designated reviewer without review', 'admin', await setting([stage('a', 1, [id('editor')])]));
      await s.step(
        'a designated reviewer who is not a member',
        'admin',
        await setting([stage('a', 1, [id('outsider')])])
      );
      await s.step(
        'two stages with the same name and distinct ids',
        'admin',
        await setting([
          { ...stage('a', 1), name: 'Same' },
          { ...stage('b', 1), name: 'Same' }
        ])
      );
      await s.step(
        'a stage name of 10000 characters',
        'admin',
        await setting([{ ...stage('a', 1), name: long(10000) }])
      );
      await s.step(
        'more than 20 stages',
        'admin',
        await setting(Array.from({ length: 21 }, (_, index) => stage(`s${index}`, 1)))
      );
    }
  },
  {
    slug: 'schema',
    title: 'schema: refused in member sessions; deploy registration is idempotent and checks the trunk (AC#10)',
    bench: { protection: 'none', people: crew },
    run: async s => {
      await land(s, 'admin', 'seed', category(s, 'plain'));
      const sending = (schema: unknown, expectedVersion = 1) => ({ type: 'schema', schema, expectedVersion });
      await s.step('the admin registers a schema in a session', 'admin', sending(renumbered(2)));
      await s.step('a viewer registers a schema in a session', 'viewer', sending(renumbered(2)));
      await s.step('a non-member registers a schema', 'outsider', sending(renumbered(2)));
      await s.step('an invalid manifest', 'admin', sending({ schemaVersion: 2 }));
      const deploy = (name: string, schema: SchemaManifest, releaseId: string, dryRun = false) =>
        s.work(name, `<deploy:${releaseId}>`, 'schema', () =>
          answerOf(() =>
            s.context.repository.registerSchema({
              teamId: s.bench.teamId,
              appId: s.bench.appId,
              schema,
              releaseId: s.id(releaseId),
              dryRun
            })
          )
        );
      await deploy('deploy: the same version and content', assetSchema, 'r1');
      await deploy('deploy: dry run of a new version', renumbered(2), 'r2', true);
      await deploy('deploy: a new version', renumbered(2), 'r2');
      await deploy('deploy: rerun of the same release', renumbered(2), 'r2');
      await deploy(
        'deploy: the same version with other content',
        editedSchema(2, field => {
          field['displayName'] = '备注';
        }),
        'r3'
      );
      await deploy(
        'deploy: a version the trunk does not fit',
        editedSchema(3, field => {
          field['required'] = true;
          field['nullable'] = false;
        }),
        'r4'
      );
    }
  },
  {
    slug: 'catalog',
    title:
      'catalog: a merge publishes public products in the merge transaction; bad ids and prices are readable refusals (AC#11)',
    bench: { protection: 'none', teamId: '0-lifted-catalog', schema: productSchema, people: crew },
    run: async s => {
      const item = (name: string, fields: Record<string, string | number>, id = recordId(s.bench, name)): Records => {
        s.bench.labels.set(id, `<rec:${name}>`);
        return { [id]: { entity: 'CatalogItem', fields } };
      };
      const lamp = item('lamp', { name: '台灯', category: '家居', price: 99, cost: 40, visibility: 'public' });
      const sample = item('sample', { name: '样品', category: '家居', price: 10, cost: 3, visibility: 'internal' });
      const oneStep = async (taskId: string, title: string) => ({
        type: 'merge_branch',
        taskId,
        title,
        description: '',
        expectedSource: await s.head(taskId)
      });
      const pub = await branch(s, 'admin', 'pub', join(lamp, sample));
      await s.step('a merge publishes a public product', 'admin', await oneStep(pub, 'publish'));
      const upper = recordId(s.bench, 'upper').toUpperCase();
      const bad = await branch(
        s,
        'admin',
        'bad',
        item('upper', { name: '坏标识', category: '杂货', price: 1, visibility: 'public' }, upper)
      );
      await s.step('a merge of a product whose id is not a lowercase UUID', 'admin', await oneStep(bad, 'bad id'));
      const dear = await branch(
        s,
        'admin',
        'dear',
        item('dear', { name: '天价', category: '杂货', price: 1e11, visibility: 'public' })
      );
      await s.step('a merge of a product whose price is out of range', 'admin', await oneStep(dear, 'dear'));
      const hide = await branch(
        s,
        'admin',
        'hide',
        item('lamp', { name: '台灯', category: '家居', price: 99, cost: 40, visibility: 'internal' }),
        {
          before: lamp
        }
      );
      await s.step('a merge that makes a product internal unpublishes it', 'admin', await oneStep(hide, 'hide'));
    }
  }
];

/**
 * 阶段 C 与金样之间有意的差异（构建计划 §15「Engine parity drift」：逐项写明，不重录金样）。每一项给出场景、步骤、录下的位置、金样里的
 * 值与阶段 C 的值；核对时先确认金样在那个位置确实是旧值、新值确实不同，再换成新值整体比对，录下的东西与改过的金样必须完全相同。
 */
interface GoldenDelta {
  /** 场景的标识前缀 */
  readonly scenario: string;
  /** 步骤名（场景里唯一） */
  readonly step: string;
  /** 录下的那一步里的位置 */
  readonly path: readonly (string | number)[];
  readonly golden: unknown;
  readonly now: unknown;
  /** 为什么（引用构建计划或决策） */
  readonly why: string;
}

/** 平台的合并单元各有标识、多于一个单元时共用一个事务标识（构建计划 F3、C13）：每个单元的 `transactionId` 比 Admin 的 `null` 多 34 字节。 */
const transactionIdBytes = JSON.stringify(randomUUID()).length - JSON.stringify(null).length;

/** 合并让存储用量多出的字节（{@link transactionIdBytes}）：按平台实际存下的合并版本累加，金样里是 Admin 形状的合并版本。 */
const f3Storage = (scenario: string, step: string, golden: string, now: string): GoldenDelta => ({
  scenario,
  step,
  path: ['rows', 'admin_workspaces', 'changed', 0, 'set', 'storage_bytes'],
  golden,
  now,
  why: 'F3/C13: platform merge commits give each unit its own unitId and one shared transactionId when there is more than one unit; storage counts the bytes the platform stores'
});

/** 阶段 C 的全部差异项。 */
const goldenDeltas: readonly GoldenDelta[] = [
  f3Storage('mb', 'one-step merge into the trunk', '1396', '1464'),
  f3Storage('merge', 'merge', '5566', '5634'),
  f3Storage('catalog', 'a merge publishes a public product', '1210', '1278'),
  f3Storage('catalog', 'a merge that makes a product internal unpublishes it', '2319', '2387')
];

/**
 * 金样换上差异项（见 {@link GoldenDelta}）：场景与步骤必须找得到且唯一，金样在那个位置必须是旧值，新旧值必须不同。
 *
 * @param expected - 金样
 * @returns 换过之后的金样（副本）
 */
function withDeltas(expected: Record<string, StepRecord[]>): Record<string, StepRecord[]> {
  const copy = structuredClone(expected);
  for (const delta of goldenDeltas) {
    const keys = Object.keys(copy).filter(key => key.startsWith(`${delta.scenario}: `));
    expect(keys, `delta scenario ${delta.scenario}`).toHaveLength(1);
    const steps = copy[keys[0]].filter(item => item.step === delta.step);
    expect(steps, `delta step ${delta.scenario}/${delta.step}`).toHaveLength(1);
    const parent = delta.path
      .slice(0, -1)
      .reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], steps[0]);
    const last = delta.path.at(-1) as string;
    const holder = parent as Record<string, unknown>;
    expect(holder[last], `golden value of ${delta.scenario}/${delta.step}`).toEqual(delta.golden);
    expect(delta.now).not.toEqual(delta.golden);
    holder[last] = delta.now;
  }
  return copy;
}

/**
 * F3 的存储差异确有其事：差异项多出的字节都是 {@link transactionIdBytes} 的整数倍，且每个差异项所在的工作台主干上确有多个单元共用一个
 * 事务标识、各单元标识不同的合并版本。
 */
async function assertF3Storage(): Promise<void> {
  for (const delta of goldenDeltas) {
    expect((Number(delta.now) - Number(delta.golden)) % transactionIdBytes).toBe(0);
    const { rows } = await db.pool.query<{ units: string; units_ids: string; transactions: string; nulls: string }>(
      `SELECT count(*) AS units, count(DISTINCT c.unit_id) AS units_ids, count(DISTINCT c.transaction_id) AS transactions,
         count(*) FILTER (WHERE c.transaction_id IS NULL) AS nulls
       FROM rx_team.commit_changes c
       JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id
       WHERE t.candidate_id IS NOT NULL AND c.team_id = (SELECT team_id FROM admin_private.workspaces WHERE name = $1)
       GROUP BY c.commit_id HAVING count(*) > 1`,
      [`Golden ${delta.scenario}`]
    );
    expect(rows.length, `multi-unit merges in ${delta.scenario}`).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.units_ids).toBe(row.units);
      expect([row.transactions, row.nulls]).toEqual(['1', '0']);
    }
  }
}

/**
 * 阶段 E2 经平台命令入口执行时与金样写明的差异（ADMIN-US-290 阶段 E2，`ADMIN_LIFTED_ROUTE=platform`），其余逐项相同：
 * - 结果里变更请求的修订号是平台 PR 的修订号（客户端以它作下一条命令的预期修订号）：送审、改状态、生成预览与开关自动合并的 `body.revision`；
 * - 平台在 Admin 的钩子之前就拒绝的几种绕过界面的请求，按平台的先后与说法：已合并的分支先报终态（同事推送、带过期的头推送）；邮箱未验证的
 *   成员与非成员同样报没有权限；首次推送的预期头不是起点报父链不连续（客户端首次推送照平台的写法不带预期头）；批次的形状（不是普通版本、
 *   不连成链、空批次、超过 100 个）报平台的说法；批准不带合并预览、撤销不带理由报字段不合法；
 * - 审核不再核对客户端看到的来源头（平台的审核请求不带它，平台核对批准的合并预览仍是当前的）：带过期来源头的批准被接受，同一场景随后几步
 *   的审核修订号与标识随之顺延。
 */
const platformRevisionCommands = new Set(['submit', 'pr_state', 'candidate', 'auto_merge']);
const platformDeltas: readonly { readonly scenario: string; readonly step: string }[] = [
  { scenario: 'up-refuse', step: 'a colleague pushes a merged branch' },
  { scenario: 'up-refuse', step: 'the owner pushes a merged branch with a stale head' },
  { scenario: 'up-refuse', step: 'a member with an unverified email pushes' },
  { scenario: 'up-refuse', step: 'registering with an expected head other than the base' },
  { scenario: 'up-refuse', step: 'a version that is not a normal version' },
  { scenario: 'up-refuse', step: 'a batch whose versions do not chain' },
  { scenario: 'up-refuse', step: 'an empty batch' },
  { scenario: 'up-refuse', step: '101 versions in one push' },
  { scenario: 'review', step: 'approval with a stale expected source' },
  { scenario: 'review', step: 'approval with a stale reviewer revision' },
  { scenario: 'review', step: 'approval without a preview id' },
  { scenario: 'review', step: 'request changes' },
  { scenario: 'dismiss', step: 'dismiss without a reason' }
];

/** 平台路线下金样换上写明的差异：写明的步骤取这一次录下的，变更请求的修订号取平台的。 */
function withPlatformDeltas(
  expected: Record<string, StepRecord[]>,
  recorded: Record<string, StepRecord[]>
): Record<string, StepRecord[]> {
  const copy = structuredClone(expected);
  for (const delta of platformDeltas) {
    const key = Object.keys(copy).find(item => item.startsWith(`${delta.scenario}: `));
    const index = key === undefined ? -1 : copy[key].findIndex(item => item.step === delta.step);
    expect(index, `platform delta ${delta.scenario}/${delta.step}`).toBeGreaterThanOrEqual(0);
    copy[key!][index] = recorded[key!][index];
  }
  for (const [key, steps] of Object.entries(copy))
    steps.forEach((step, index) => {
      const body = step.body as Record<string, unknown> | undefined;
      const got = recorded[key]?.[index]?.body as Record<string, unknown> | undefined;
      if (platformRevisionCommands.has(step.command) && body?.['revision'] !== undefined && got !== undefined)
        body['revision'] = got['revision'];
    });
  return copy;
}

/** 全部场景，按录制顺序。 */
const scenarios: readonly Scenario[] = [
  ...uploadScenarios,
  ...pullScenarios,
  ...reviewScenarios,
  ...mergeScenarios,
  ...governanceScenarios
];

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-lifted-golden' });
  if (capturing) await assertCapturable(db.pool);
  const admin = goldenContext(db, new CollaborationRepository(db.pool));
  // ADMIN-US-290 阶段 E2：ADMIN_LIFTED_ROUTE=platform 时上移命令经平台的命令入口与 Admin 的命令扩展执行（team-route.testing.ts）
  context = process.env['ADMIN_LIFTED_ROUTE'] === 'platform' ? teamRouteContext(admin) : admin;
}, 120_000);

afterAll(async () => {
  await db?.stop();
});

describe('13 种上移命令的金样（ADMIN-US-290 阶段 C，构建计划 S0 的 T1）', () => {
  it('经命令入口录下的回答与金样相同', { timeout: 900_000 }, async () => {
    const recorded: Record<string, StepRecord[]> = {};
    for (const scenario of scenarios) {
      const bench = await workbench(context, { slug: scenario.slug, ...scenario.bench });
      const session = new Session(context, bench);
      await scenario.run(session);
      recorded[`${scenario.slug}: ${scenario.title}`] = session.steps;
    }
    await writeReceived(recorded);
    const expected = await golden(goldenFile, recorded);
    const platform = process.env['ADMIN_LIFTED_ROUTE'] === 'platform';
    if (capturing) expect(recorded).toEqual(expected);
    else expect(recorded).toEqual(platform ? withPlatformDeltas(withDeltas(expected), recorded) : withDeltas(expected));
    if (!capturing) await assertF3Storage();
  });
});
