/**
 * 接替留痕的服务端部分（ADMIN-US-257 步骤三，AC#2～AC#5 的服务端断言）：生成合并预览时按来源分支的原起点算出「覆盖了主干的更新」并随预览
 * 保存；接替登记在同一事务里算出覆盖处数与「与更新前相比」的三类不一致，写一行只追加的比对，处数进审计；客户端带上自己的原起点或比对结果
 * 被 `parseCommand()` 按多余属性拒绝。在内存引擎上跑完整的命令流程（加载、规划、预读、执行与写回）。
 */
import { describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { CollaborationError, type Command, type Identity, type Records, type Workspace } from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { parseCommand } from './input.js';
import { MemoryWorkspace } from './memory.testing.js';

const person = (id: string): Identity => ({ id, email: `${id}@example.test`, verified: true });
const admin = person('admin');
const owner = person('owner');
let serial = 0;
const fresh = (prefix: string) => `${prefix}-${++serial}`;
const env = () => ({ now: 1000, id: () => fresh('generated') });

async function create() {
  const workspace = MemoryWorkspace.create(
    {
      teamId: 'team',
      appId: 'assets',
      name: 'Team',
      bootstrapKey: 'seed',
      admin,
      schema: assetSchema,
      protection: 'none'
    },
    env()
  );
  const act = (command: Record<string, unknown>, actor: Identity = owner) =>
    workspace.run(actor, { ...command, operationId: fresh('operation') } as Command, env());
  await act(
    {
      type: 'invite',
      id: 'invite-owner',
      email: owner.email,
      permissions: rolePresets.merger,
      tokenHash: 'invite-owner',
      expiresAt: 5000,
      expectedVersion: 0
    },
    admin
  );
  await act({ type: 'accept_invite', id: 'invite-owner', tokenHash: 'invite-owner' });
  const state: Workspace = workspace.state;
  const contentOf = async (id: string) => (await workspace.commit(admin, id)).records;
  /** 建在 `parent` 上的一个版本：`parent` 时的内容改成 `next(before)`。 */
  const version = async (id: string, parent: string, next: (before: Records) => Records, by: Identity = owner) => {
    const before = await contentOf(parent);
    return taskCommit({ id, parent, authorId: by.id, message: id, changes: diffAssets(before, next(before)) });
  };
  /** 管理员经一条分支把 `next(before)` 一键合并进主干，返回新的主干头。 */
  const advance = async (name: string, next: (before: Records) => Records) => {
    const head = state.head;
    await act({ type: 'task', id: name, name, expectedHead: head }, admin);
    const commit = await version(`${name}-1`, head, next, admin);
    await act({ type: 'upload', register: null, taskId: name, expectedHead: head, commits: [commit] }, admin);
    await act(
      { type: 'merge_branch', taskId: name, title: name, description: '', expectedSource: commit.commitId },
      admin
    );
    return state.head;
  };
  return { workspace, state, act, version, advance };
}

const named = (id: string, name: string): Records => ({ [id]: { entity: 'AssetCategory', fields: { name } } });

describe('接替留痕（ADMIN-US-257 步骤三）', () => {
  /**
   * 主干上有分类「办公」；所有者在这一刻建分支「调价」，把它改名为「我的」并新增「仅分支」；之后主干把「办公」改名为「主干的」。返回分支起点与
   * 改名的主干版本。
   */
  async function diverged(bench: Awaited<ReturnType<typeof create>>) {
    const { state, act, version, advance } = bench;
    await advance('seed', before => ({ ...before, ...named('cat', '办公') }));
    const start = state.head;
    await act({ type: 'task', id: 'tiaojia', name: '调价', expectedHead: start });
    const mine = await version('tiaojia-1', start, before => ({
      ...before,
      ...named('cat', '我的'),
      ...named('only', '仅分支')
    }));
    await act({ type: 'upload', register: null, taskId: 'tiaojia', expectedHead: start, commits: [mine] });
    const renamed = await advance('rename', before => ({ ...before, ...named('cat', '主干的') }));
    return { start, renamed };
  }

  it('更新时保留自己的值：接替记一处覆盖、与更新前一致（冲突位置算作者的裁决）；送审生成的合并预览标出这处覆盖，写明原起点的值、被覆盖的主干值与改它的主干版本；处数进审计', async () => {
    const bench = await create();
    const { state, act, version } = bench;
    const { start, renamed } = await diverged(bench);
    const replay = await version('next-1', renamed, before => ({
      ...before,
      ...named('cat', '我的'),
      ...named('only', '仅分支')
    }));
    const result = await act({
      type: 'succeed',
      id: 'next',
      taskId: 'tiaojia',
      expectedHead: state.tasks['tiaojia'].head,
      base: renamed,
      commits: [replay]
    });
    expect(result).toMatchObject({
      taskId: 'next',
      previousBase: start,
      originBase: start,
      overrides: 1,
      mismatches: 0
    });
    expect(state.comparisons?.['next']).toMatchObject({
      taskId: 'next',
      fromId: 'tiaojia',
      prId: null,
      previousBase: start,
      base: renamed,
      overrides: 1,
      counts: { added: 0, missing: 0, changed: 0 },
      marks: [],
      actorId: owner.id
    });
    expect(state.audit.at(-1)).toMatchObject({ action: 'succeed' });
    expect(JSON.stringify(state.audit.at(-1))).toContain('"overrides":1');
    // 审计逐处写明覆盖的位置与写入时的记录名称（ADMIN-US-259 AC#2），不含被覆盖的取值
    const audited = state.audit.at(-1)!.details['result'] as Record<string, unknown>;
    expect(audited['overridden']).toEqual([
      { recordId: 'cat', entity: 'AssetCategory', field: 'name', title: '我的', value: null }
    ]);
    expect(JSON.stringify(audited)).not.toContain('主干的');

    await act({
      type: 'submit',
      id: 'pr',
      taskId: 'next',
      title: '调价',
      description: '',
      expectedSource: replay.commitId
    });
    const candidate = state.candidates[state.prs['pr'].candidateId!];
    expect(candidate.overrides).toEqual([
      {
        recordId: 'cat',
        entity: 'AssetCategory',
        field: 'name',
        origin: '办公',
        main: '主干的',
        version: { id: renamed, message: expect.stringContaining('rename'), authorId: admin.id }
      }
    ]);
  });

  it('与更新前相比：漏掉原分支的一处修改记「消失」、多出一处记「更新时新增」、没有冲突的字段换了值记「取值不同」，明细写明更新前的值', async () => {
    const bench = await create();
    const { state, act, version } = bench;
    const { renamed } = await diverged(bench);
    const replay = await version('next-1', renamed, before => ({
      ...before,
      ...named('cat', '我的'),
      ...named('extra', '更新时新增')
    }));
    const result = await act({
      type: 'succeed',
      id: 'next',
      taskId: 'tiaojia',
      expectedHead: state.tasks['tiaojia'].head,
      base: renamed,
      commits: [replay]
    });
    expect(result).toMatchObject({ mismatches: 2 });
    const comparison = state.comparisons?.['next'];
    expect(comparison?.counts).toEqual({ added: 1, missing: 1, changed: 0 });
    expect(comparison?.marks.map(mark => [mark.kind, mark.recordId, mark.field])).toEqual([
      ['added', 'extra', null],
      ['missing', 'only', null]
    ]);
  });

  it('更新前合并预览上的讨论（AC#6）：评论仍锚定原预览、能读回当时的值；已解决的必须处理讨论因结果变了在新预览上重新打开；新评论锚定新预览', async () => {
    const bench = await create();
    const { state, act, version, advance, workspace } = bench;
    await advance('seed', before => ({ ...before, ...named('cat', '办公') }));
    const start = state.head;
    await act({ type: 'task', id: 'tiaojia', name: '调价', expectedHead: start });
    const mine = await version('tiaojia-1', start, before => ({
      ...before,
      ...named('cat', '我的'),
      ...named('only', '仅分支')
    }));
    await act({ type: 'upload', register: null, taskId: 'tiaojia', expectedHead: start, commits: [mine] });
    await act({
      type: 'submit',
      id: 'pr',
      taskId: 'tiaojia',
      title: '调价',
      description: '',
      expectedSource: mine.commitId
    });
    const before = state.prs['pr'].candidateId!;
    const thread = (id: string, candidateId: string, required: boolean) =>
      act(
        {
          type: 'thread',
          id,
          prId: 'pr',
          candidateId,
          recordId: 'cat',
          field: 'name',
          body: id,
          required,
          mentions: []
        },
        admin
      );
    await thread('comment', before, false);
    await thread('required', before, true);
    await act({ type: 'resolve_thread', threadId: 'required', resolved: true, expectedRevision: 0 }, admin);
    // 主干把同一字段改成别的值；作者更新时选主干的，接替分支不再改这个字段
    const renamed = await advance('rename', current => ({ ...current, ...named('cat', '主干的') }));
    const replay = await version('next-1', renamed, current => ({ ...current, ...named('only', '仅分支') }));
    await act({
      type: 'succeed',
      id: 'next',
      taskId: 'tiaojia',
      expectedHead: mine.commitId,
      base: renamed,
      commits: [replay]
    });
    const regenerated = await act({
      type: 'candidate',
      prId: 'pr',
      expectedRevision: state.prs['pr'].revision,
      resolutions: []
    });
    const after = state.prs['pr'].candidateId!;
    expect(after).not.toBe(before);
    expect(regenerated).toMatchObject({ reopenedThreads: ['required'] });
    expect(state.threads['required']).toMatchObject({ resolved: false, candidateId: before });
    // 两条讨论仍锚定更新前的预览，读得回当时的值
    expect(state.threads['comment']).toMatchObject({ candidateId: before, recordId: 'cat', field: 'name' });
    const anchored = await workspace.candidate(admin, before);
    expect(anchored.records['cat'].fields['name']).toBe('我的');
    expect((await workspace.candidate(admin, after)).records['cat'].fields['name']).toBe('主干的');
    await thread('fresh', after, false);
    expect(state.threads['fresh']).toMatchObject({ candidateId: after });
  });

  it('从未更新过的分支送审：合并预览没有覆盖标注，也不读主干那一段', async () => {
    const bench = await create();
    const { state, act } = bench;
    await diverged(bench);
    await act({
      type: 'submit',
      id: 'pr',
      taskId: 'tiaojia',
      title: '调价',
      description: '',
      expectedSource: state.tasks['tiaojia'].head
    });
    expect(state.candidates[state.prs['pr'].candidateId!].overrides).toEqual([]);
  });

  it('接替登记里带上自己声明的原起点或比对结果：按多余属性以 invalid 拒绝', () => {
    const base = {
      type: 'succeed',
      operationId: 'op',
      id: 'n',
      taskId: 't',
      expectedHead: 'h',
      base: 'b',
      commits: []
    };
    expect(() => parseCommand(base)).not.toThrow();
    for (const extra of [{ originBase: 'x' }, { comparison: { added: 0 } }, { overrides: [] }]) {
      const error = (() => {
        try {
          parseCommand({ ...base, ...extra });
        } catch (caught) {
          return caught;
        }
        return null;
      })();
      expect(error).toBeInstanceOf(CollaborationError);
      expect((error as CollaborationError).code).toBe('invalid');
    }
  });
});
