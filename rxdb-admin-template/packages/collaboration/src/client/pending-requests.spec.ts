import { describe, expect, it } from 'vitest';
import {
  branchCommands,
  commandName,
  declareUnrecorded,
  operationIdOf,
  pendingRecord,
  reconcilesBefore,
  recordsPending,
  uncertainItem,
  type PendingRequest
} from './pending-requests.js';
import { autoRetryWindowMs } from './task-ledger.js';

const now = Date.UTC(2026, 11, 2, 9, 0);
const request = (overrides: Partial<PendingRequest> = {}): PendingRequest => ({
  operationId: 'op-1',
  type: 'upload',
  branchId: 'branch-a',
  branchName: '甲',
  createdAt: now - 1000,
  command: null,
  range: { expectedHead: 'h0', head: 'h2' },
  code: 'unavailable',
  missing: false,
  ...overrides
});

describe('待确认请求（ADMIN-US-232）', () => {
  it('D-29：不停用任何命令；拉取与同一条分支的下一条云端命令发出之前核对的，是这条分支上带分支的写命令；别的分支、不带分支的记录与超过回执保留期的不参与核对（C13）', () => {
    const push = request();
    expect(reconcilesBefore(push, 'branch-a', now)).toBe(true);
    expect(reconcilesBefore(push, 'branch-b', now)).toBe(false);
    expect(reconcilesBefore(push, null, now)).toBe(false);
    const comment = request({ type: 'thread', branchId: null, command: { type: 'thread' }, range: null });
    expect(reconcilesBefore(comment, 'branch-a', now)).toBe(false);
    expect(reconcilesBefore(comment, null, now)).toBe(false);
    expect(reconcilesBefore(request({ createdAt: now - autoRetryWindowMs }), 'branch-a', now)).toBe(false);
    for (const type of ['upload', 'fork', 'merge', 'submit', 'merge_branch', 'succeed'])
      expect(reconcilesBefore(request({ type }), 'branch-a', now), type).toBe(true);
    expect(reconcilesBefore(request({ type: 'review', range: null }), 'branch-a', now)).toBe(false);
    expect(branchCommands).not.toContain('update');
    expect(branchCommands).not.toContain('discard-follow');
    expect(branchCommands).not.toContain('move-successor');
  });

  it('期限内的条目：说明还没收到结果，动作是确认结果与重试；D-29 起只作提示，带分支的推送与评论都不拦命令；技术详情有错误码、幂等键与版本标识', () => {
    const item = uncertainItem(request(), now);
    expect(item).toMatchObject({
      id: 'uncertain:op-1',
      kind: 'uncertain',
      branchId: 'branch-a',
      branchName: '甲',
      createdAt: now - 1000,
      terms: { v0: '推送' },
      blocks: false,
      relatesTo: null
    });
    expect(item.reason).toBe('{v0}还没收到结果：可能已生效，也可能没有送到。确认结果，或按原请求重试');
    expect(item.actions.map(action => action.id)).toEqual(['confirm', 'retry']);
    expect(item.details).toEqual([
      { label: '错误码', value: 'unavailable' },
      { label: '幂等键', value: 'op-1' },
      { label: '版本标识', value: 'h2' }
    ]);
    expect(operationIdOf(item)).toBe('op-1');
    const comment = uncertainItem(request({ type: 'thread', branchId: null, branchName: null, range: null }), now);
    expect(comment.blocks).toBe(false);
    expect(comment.details.map(detail => detail.label)).toEqual(['错误码', '幂等键']);
  });

  it('确认过、服务端没有收到时写明这一点，条目保留（AC#12）', () => {
    expect(uncertainItem(request({ missing: true }), now).reason).toBe('服务端没有收到这次{v0}：可以按原请求重试');
  });

  it('首次发出超过自动重试期限：动作改为重新发送与放弃，不自动重发；推送写明版本仍留在此设备，评论写明可能重复生效（AC#13）', () => {
    const old = now - autoRetryWindowMs;
    const push = uncertainItem(request({ createdAt: old }), now);
    expect(push.actions.map(action => action.id)).toEqual(['resend', 'abandon']);
    expect(push.reason).toContain('版本仍留在此设备');
    const comment = uncertainItem(request({ type: 'thread', branchId: null, createdAt: old, range: null }), now);
    expect(comment.reason).toContain('重新发送可能重复生效');
  });

  it('记下的记录：带版本的命令不存版本内容，只存其余字段与版本范围；其余命令存请求体（不含幂等键）', () => {
    const fork = pendingRecord(
      {
        type: 'fork',
        operationId: 'op-fork',
        id: 'new-branch',
        name: '保留本机',
        taskId: 'branch-a',
        expectedHead: 'h0',
        commits: [{ commitId: 'h1' }, { commitId: 'h2' }]
      } as never,
      { id: 'branch-a', name: '甲' },
      now,
      'uncertain'
    );
    expect(fork).toEqual({
      operationId: 'op-fork',
      type: 'fork',
      branchId: 'branch-a',
      branchName: '甲',
      createdAt: now,
      command: { type: 'fork', id: 'new-branch', name: '保留本机', taskId: 'branch-a', expectedHead: 'h0' },
      range: { expectedHead: 'h0', head: 'h2' },
      code: 'uncertain',
      missing: false
    });
    const comment = pendingRecord(
      { type: 'thread', operationId: 'op-c', prId: 'pr-1', body: '看一下' } as never,
      { id: null, name: null },
      now,
      'network'
    );
    expect(comment.command).toEqual({ type: 'thread', prId: 'pr-1', body: '看一下' });
    expect(comment.range).toBeNull();
    expect(comment.command).not.toHaveProperty('operationId');
    expect(fork.command).not.toHaveProperty('commits');
  });

  it('声明为不落盘的命令类型（请求体带明文令牌）不写记录；命令的说法有兜底的统称', () => {
    declareUnrecorded('fixture-token-command');
    expect(recordsPending('fixture-token-command')).toBe(false);
    expect(recordsPending('thread')).toBe(true);
    expect(commandName('merge')).toBe('合并');
    expect(commandName('something-new')).toBe('云端操作');
  });

  it('送审（ADMIN-US-262 AC#2）：D-29 起不拦命令，同分支的下一条云端命令发出之前按原幂等键核对它；不带版本，记下请求体以便按原请求重试', () => {
    const submit = request({
      type: 'submit',
      command: { type: 'submit', id: 'cr-1', taskId: 'branch-a', expectedSource: 'h2' },
      range: null
    });
    expect(reconcilesBefore(submit, 'branch-a', now)).toBe(true);
    expect(reconcilesBefore(submit, 'branch-b', now)).toBe(false);
    expect(uncertainItem(submit, now)).toMatchObject({ blocks: false, branchId: 'branch-a', terms: { v0: '送审' } });
    expect(commandName('submit')).toBe('送审');
    const record = pendingRecord(
      { type: 'submit', operationId: 'op-9', id: 'cr-1', taskId: 'branch-a', expectedSource: 'h2' } as never,
      { id: 'branch-a', name: '甲' },
      now,
      'unavailable'
    );
    expect(record).toMatchObject({
      type: 'submit',
      branchId: 'branch-a',
      command: { type: 'submit', id: 'cr-1', taskId: 'branch-a', expectedSource: 'h2' },
      range: null
    });
  });

  it('合并到主干（ADMIN-US-262 步骤四，AC#12）：D-29 起不拦命令，同分支的下一条云端命令发出之前按原幂等键核对它；不带版本，记下请求体以便按原请求重试', () => {
    const merging = request({
      type: 'merge_branch',
      command: { type: 'merge_branch', taskId: 'branch-a', title: '调价', description: '', expectedSource: 'h2' },
      range: null
    });
    expect(reconcilesBefore(merging, 'branch-a', now)).toBe(true);
    expect(reconcilesBefore(merging, 'branch-b', now)).toBe(false);
    expect(uncertainItem(merging, now)).toMatchObject({
      blocks: false,
      branchId: 'branch-a',
      terms: { v0: '合并到主干' }
    });
    expect(commandName('merge_branch')).toBe('合并到主干');
  });

  it('更新分支（ADMIN-US-256）：接替登记的待确认记录同样只作提示、不拦命令，说法是「更新分支」', () => {
    const succeeding = request({ type: 'succeed', range: { expectedHead: 'b1', head: 'h1' } });
    expect(reconcilesBefore(succeeding, 'branch-a', now)).toBe(true);
    expect(uncertainItem(succeeding, now)).toMatchObject({ blocks: false, terms: { v0: '更新分支' } });
    expect(commandName('succeed')).toBe('更新分支');
  });

  it('接替登记的待确认记录只存幂等键、新分支标识与版本范围：不存版本内容，版本范围从新起点到重放存成的版本；重放为空时没有版本范围', () => {
    const commits = [{ commitId: 'h1' }];
    const sent = {
      type: 'succeed',
      operationId: 'op-9',
      id: 'new',
      taskId: 'branch-a',
      expectedHead: 'h0',
      base: 'b1'
    };
    expect(pendingRecord({ ...sent, commits } as never, { id: 'branch-a', name: '调价' }, 7, 'network')).toEqual({
      operationId: 'op-9',
      type: 'succeed',
      branchId: 'branch-a',
      branchName: '调价',
      createdAt: 7,
      command: { type: 'succeed', id: 'new', taskId: 'branch-a', expectedHead: 'h0', base: 'b1' },
      range: { expectedHead: 'b1', head: 'h1' },
      code: 'network',
      missing: false
    });
    expect(
      pendingRecord({ ...sent, commits: [] } as never, { id: 'branch-a', name: '调价' }, 7, 'network').range
    ).toBeNull();
  });
});
