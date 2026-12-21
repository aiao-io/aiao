/**
 * 新预览的历史部分经平台的命令入口与 Admin 的命令扩展落到 Admin 的附表（ADMIN-US-290 阶段 E2，构建计划 T25）：接替过的分支「覆盖了主干的
 * 更新」的标注写进 `candidate_meta`，锚定的记录变了的已解决必须处理讨论在新预览上重新打开（讨论行的解决标记清掉、修订号加一），与一键合并有
 * 冲突、检查不通过时的详情（记录、字段、实体与来源一侧的显示名）。两条命令路径（上移命令走平台的入口，Admin 专属命令走 Admin 的入口）都在真的
 * PostgreSQL 上。算法本身的单测在 `team-extension.spec.ts`；这里钉住「命令入口的结果、附表与讨论行」。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Records, Value } from '../model.js';
import {
  changesOf,
  goldenContext,
  of,
  recordId,
  send,
  Session,
  version,
  workbench,
  type BenchOptions,
  type GoldenContext
} from './command-golden.testing.js';
import { CollaborationRepository } from './repository.js';
import { teamRouteContext } from './team-route.testing.js';
import { startTestDatabase, type TestDatabase } from './test-database.testing.js';

let db: TestDatabase;
let context: GoldenContext;

const crew: NonNullable<BenchOptions['people']> = [
  ['merger', 'merger'],
  ['merger2', 'merger'],
  ['reviewer', 'reviewer']
];

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-team-history' });
  context = teamRouteContext(goldenContext(db, new CollaborationRepository(db.pool)));
}, 120_000);

afterAll(async () => {
  await db?.stop();
});

/** 一条分类记录。 */
function category(s: Session, name: string, label: string): Records {
  const fields: Record<string, Value> = { name: label };
  return { [recordId(s.bench, name)]: { entity: 'AssetCategory', fields } };
}
const join = (...parts: Records[]): Records => Object.assign({}, ...parts) as Records;

/** 建分支并推送一个版本（不录），返回分支标识。 */
async function branch(s: Session, who: string, name: string, before: Records, after: Records) {
  const taskId = s.id(name);
  const parent = await s.shared();
  await s.silent(who, { type: 'task', id: taskId, name, expectedHead: parent });
  const commit = version(s.bench, `${name}-1`, parent, of(s.bench, who), changesOf(s.bench, before, after));
  await s.silent(who, { type: 'upload', register: null, taskId, expectedHead: parent, commits: [commit] });
  return taskId;
}

/** 一键合并一条分支的修改进主干（不录）。 */
async function land(s: Session, who: string, name: string, before: Records, after: Records) {
  const taskId = await branch(s, who, name, before, after);
  await s.silent(who, {
    type: 'merge_branch',
    taskId,
    title: name,
    description: '',
    expectedSource: await s.head(taskId)
  });
  return taskId;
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

describe('新预览的历史部分经平台的命令入口落到附表（T25）', () => {
  it('接替之后送审：预览的覆盖标注写进 candidate_meta，写明原起点的值、被覆盖的主干值与改它的主干版本', async () => {
    const bench = await workbench(context, { slug: 'hist-over', protection: 'none', people: crew });
    const s = new Session(context, bench);
    const seed = category(s, 'cat', '办公');
    await land(s, 'merger', 'seed', {}, seed);
    const mine = await branch(
      s,
      'merger',
      'mine',
      seed,
      join(category(s, 'cat', '我的'), category(s, 'only', '仅分支'))
    );
    await land(s, 'merger2', 'rename', seed, category(s, 'cat', '主干的'));
    const renamed = await s.shared();
    const replay = version(
      s.bench,
      'next-1',
      renamed,
      of(s.bench, 'merger'),
      changesOf(s.bench, category(s, 'cat', '主干的'), join(category(s, 'cat', '我的'), category(s, 'only', '仅分支')))
    );
    const next = s.id('next');
    await s.silent('merger', {
      type: 'succeed',
      id: next,
      taskId: mine,
      expectedHead: await s.head(mine),
      base: renamed,
      commits: [replay]
    });
    const prId = await submit(s, 'merger', next, 'pr-next');
    const candidateId = (await s.pr(prId)).candidateId;
    const { rows } = await db.pool.query<{ overrides: unknown }>(
      'SELECT overrides FROM admin_private.candidate_meta WHERE team_id = $1 AND app_id = $2 AND candidate_id = $3',
      [bench.teamId, bench.appId, candidateId]
    );
    expect(rows).toEqual([
      {
        overrides: [
          {
            recordId: recordId(bench, 'cat'),
            entity: 'AssetCategory',
            field: 'name',
            origin: '办公',
            main: '主干的',
            version: { id: renamed, message: 'Merge rename', authorId: of(bench, 'merger2').id }
          }
        ]
      }
    ]);
  });

  it('重新生成预览：锚定的记录变了的已解决必须处理讨论重新打开（结果、讨论行的解决标记与修订号），没变的不动', async () => {
    const bench = await workbench(context, { slug: 'hist-reopen', protection: 'none', people: crew });
    const s = new Session(context, bench);
    const seed = category(s, 'cat', '办公');
    await land(s, 'merger', 'seed', {}, seed);
    const mine = await branch(
      s,
      'merger',
      'mine',
      seed,
      join(category(s, 'cat', '我的'), category(s, 'only', '仅分支'))
    );
    const prId = await submit(s, 'merger', mine, 'pr-mine');
    const before = (await s.pr(prId)).candidateId;
    const thread = async (name: string, record: string) => {
      const id = s.id(name);
      await s.silent('admin', {
        type: 'thread',
        id,
        prId,
        candidateId: before,
        recordId: recordId(bench, record),
        field: 'name',
        body: name,
        required: true,
        mentions: []
      });
      await s.silent('admin', { type: 'resolve_thread', threadId: id, resolved: true, expectedRevision: 0 });
      return id;
    };
    const changed = await thread('on-cat', 'cat');
    const unchanged = await thread('on-only', 'only');
    await land(s, 'merger2', 'rename', seed, category(s, 'cat', '主干的'));
    const result = await s.silent('merger', {
      type: 'candidate',
      prId,
      expectedRevision: (await s.pr(prId)).revision,
      resolutions: [{ key: `${recordId(bench, 'cat')}/name`, choice: 'target' }]
    });
    expect(result['reopenedThreads']).toEqual([changed]);
    const { rows } = await db.pool.query<{ id: string; resolved: boolean; revision: number }>(
      'SELECT id, resolved, revision FROM admin_private.threads WHERE team_id = $1 AND app_id = $2 ORDER BY id',
      [bench.teamId, bench.appId]
    );
    expect(rows).toEqual(
      [
        { id: changed, resolved: false, revision: 2 },
        { id: unchanged, resolved: true, revision: 1 }
      ].sort((a, b) => (a.id < b.id ? -1 : 1))
    );
  });

  it('一键合并有冲突与检查不通过：命令入口按平台的预览拒绝，详情写明位置（记录、字段、实体与来源一侧的显示名）', async () => {
    const bench = await workbench(context, { slug: 'hist-refuse', protection: 'none', people: crew });
    const s = new Session(context, bench);
    const seed = category(s, 'cat', '办公');
    await land(s, 'merger', 'seed', {}, seed);
    const mine = await branch(s, 'merger', 'mine', seed, category(s, 'cat', '我的'));
    await land(s, 'merger2', 'rename', seed, category(s, 'cat', '主干的'));
    const conflicted = await send(context, bench, of(bench, 'merger'), {
      operationId: s.operation(),
      type: 'merge_branch',
      taskId: mine,
      title: 'mine',
      description: '',
      expectedSource: await s.head(mine)
    });
    expect(conflicted.status).toBe(409);
    expect(conflicted.body).toMatchObject({
      error: 'conflict',
      details: {
        conflictCount: 1,
        conflicts: [{ recordId: recordId(bench, 'cat'), field: 'name', entity: 'AssetCategory', title: '我的' }]
      }
    });
    const duplicate = await branch(s, 'merger', 'dup', {}, category(s, 'dup', '主干的'));
    const failed = await send(context, bench, of(bench, 'merger'), {
      operationId: s.operation(),
      type: 'merge_branch',
      taskId: duplicate,
      title: 'dup',
      description: '',
      expectedSource: await s.head(duplicate)
    });
    expect(failed.status).toBe(409);
    // 重名的两条记录里 Admin 的检查报哪一条由检查规则定（同引擎），这里只钉住详情的形状与来源一侧的显示名
    expect(failed.body).toMatchObject({
      error: 'checks',
      details: {
        checkCount: 1,
        checks: [{ field: 'name', message: '名称必须唯一', entity: 'AssetCategory', title: '主干的' }]
      }
    });
    const [flagged] = (failed.body['details'] as { checks: { recordId: string }[] }).checks;
    expect([recordId(bench, 'cat'), recordId(bench, 'dup')]).toContain(flagged.recordId);
  });
});
