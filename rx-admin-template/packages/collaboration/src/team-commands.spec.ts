import { TeamCommitError, type TeamCommitErrorCode } from '@aiao/rx-plugin-team';
import { describe, expect, it, vi } from 'vitest';
import { taskCommit } from './commit.testing.js';
import { collaborationEnglish } from './messages.js';
import { CollaborationError, type Command, type Resolution } from './model.js';
import { diffAssets } from './schema.testing.js';
import { liftedCommandTypes } from './server/team-errors.js';
import {
  channelOf,
  decodePlatformError,
  isPlatformCommand,
  isPlatformType,
  platformCommandTypes,
  platformReceipt,
  platformRefusals,
  platformResolutionOf,
  runPlatformCommand,
  type PlatformClients,
  type PlatformFacts
} from './team-commands.js';

const partition = { teamId: 'team', appId: 'assets' };
const operationId = 'op-1';
const fact = { revision: 7, status: 'draft' as const };

/** 平台客户端的替身：每个方法返回带 `extension` 的响应，`extension` 就是 Admin 的结果。 */
function fakeClients() {
  const extension = { admin: 'result' };
  const reply = () => vi.fn().mockResolvedValue({ extension });
  const commits = {
    upload: vi.fn().mockResolvedValue({ ok: true, receipt: { extension } }),
    receipt: vi.fn().mockResolvedValue({ extension })
  };
  const pulls = {
    create: reply(),
    submit: reply(),
    ready: reply(),
    mergeBranch: reply(),
    close: reply(),
    setDraft: reply(),
    generateCandidate: reply(),
    review: reply(),
    merge: reply(),
    approveAndMerge: reply(),
    autoMerge: reply(),
    setPolicy: reply(),
    receipt: vi.fn().mockResolvedValue({ extension })
  };
  return { clients: { commits, pulls } as unknown as PlatformClients, commits, pulls, extension };
}
const facts = (extra: Partial<PlatformFacts> = {}): PlatformFacts => ({
  locate: recordId => (recordId === 'asset-1' ? { namespace: 'public', entity: 'Asset' } : undefined),
  pull: () => undefined,
  keepApprovals: undefined,
  ...extra
});
const run = (clients: PlatformClients, command: Command, given: PlatformFacts = facts()) => {
  if (!isPlatformCommand(command)) throw new Error('not a platform command');
  return runPlatformCommand(clients, partition, command, given);
};

describe('渠道', () => {
  it('上移命令类型与服务端的上移表一致（数据模式只由部署登记，成员会话从不发它）', () => {
    expect([...platformCommandTypes, 'schema']).toEqual([...liftedCommandTypes]);
    expect(isPlatformType('schema')).toBe(false);
  });
  it('上传走提交交换，其余上移命令走数据 PR，Admin 自己的命令走 Admin 的命令入口', () => {
    expect(channelOf('upload')).toBe('commits');
    for (const type of platformCommandTypes.filter(type => type !== 'upload'))
      expect(channelOf(type), type).toBe('pulls');
    for (const type of ['task', 'fork', 'succeed', 'thread', 'reply', 'rename_task', 'read_notice', 'schema'])
      expect(channelOf(type), type).toBe('admin');
  });
});

describe('Admin 命令到平台调用的映射', () => {
  it('upload：首次推送（带登记）预期头为 null、登记经 meta；之后的推送带预期头、不带 meta；幂等键就是操作 ID', async () => {
    const { clients, commits, extension } = fakeClients();
    const commit = taskCommit({
      id: 'c1',
      parent: 'root',
      authorId: 'alice',
      message: 'm',
      changes: diffAssets({}, { 'asset-1': { entity: 'Asset', fields: { name: 'a' } } })
    });
    const register = { name: '调价', base: 'root', originBase: 'b0' };
    const first: Extract<Command, { type: 'upload' }> = {
      type: 'upload',
      operationId,
      taskId: 't1',
      expectedHead: 'root',
      commits: [commit],
      register
    };
    await expect(run(clients, first)).resolves.toBe(extension);
    expect(commits.upload).toHaveBeenLastCalledWith(partition, {
      operationId,
      ref: 'tasks/t1',
      expectedHead: null,
      commits: [expect.objectContaining({ commitId: 'c1', createdAt: new Date(commit.createdAt) })],
      meta: { register }
    });
    await run(clients, { ...first, register: null, expectedHead: 'c1' });
    const later = commits.upload.mock.calls.at(-1)![1];
    expect(later).toMatchObject({ operationId, ref: 'tasks/t1', expectedHead: 'c1' });
    expect('meta' in later).toBe(false);
  });
  it('upload：登记在 meta 里写规范形状，originBase 没声明（升级前写下的待确认上传）与 null 发出的完全一样，指纹因此一致', async () => {
    const { clients, commits } = fakeClients();
    const base = { type: 'upload' as const, operationId, taskId: 't1', expectedHead: 'root', commits: [] };
    await run(clients, { ...base, register: { name: '调价', base: 'root' } });
    await run(clients, { ...base, register: { name: '调价', base: 'root', originBase: null } });
    const [older, canonical] = commits.upload.mock.calls.map(call => JSON.stringify(call[1].meta));
    expect(older).toBe(canonical);
    expect(JSON.parse(canonical)).toEqual({ register: { name: '调价', base: 'root', originBase: null } });
  });
  it('upload：版本记录的 JSON 形状不对按 invalid 拒绝，不发请求', async () => {
    const { clients, commits } = fakeClients();
    const broken = { commitId: 'c1' } as never;
    await expect(
      run(clients, {
        type: 'upload',
        operationId,
        taskId: 't1',
        expectedHead: 'root',
        commits: [broken],
        register: null
      })
    ).rejects.toMatchObject({ code: 'invalid', details: { problem: 'missing_field' } });
    expect(commits.upload).not.toHaveBeenCalled();
  });
  it('upload：平台的分叉回答换成 Admin 的 diverged，带云端头', async () => {
    const { clients, commits } = fakeClients();
    commits.upload.mockResolvedValue({ ok: false, reason: 'diverged', head: 'remote' });
    await expect(
      run(clients, { type: 'upload', operationId, taskId: 't1', expectedHead: 'root', commits: [], register: null })
    ).rejects.toMatchObject({ code: 'diverged', details: { remoteHead: 'remote' } });
  });
  it('pr：以 Admin 选定的标识建草稿', async () => {
    const { clients, pulls } = fakeClients();
    await run(clients, {
      type: 'pr',
      operationId,
      id: 'pr1',
      taskId: 't1',
      title: '标题',
      description: '说明',
      target: 'shared'
    });
    expect(pulls.create).toHaveBeenCalledWith(partition, {
      operationId,
      pullId: 'pr1',
      sourceRef: 'tasks/t1',
      title: '标题',
      description: '说明',
      draft: true
    });
  });
  it('submit：新的变更请求是平台的一步送审，预期的来源头是对话框写明的分支头', async () => {
    const { clients, pulls, extension } = fakeClients();
    await expect(
      run(clients, {
        type: 'submit',
        operationId,
        id: 'pr1',
        taskId: 't1',
        title: '标题',
        description: '说明',
        expectedSource: 'h2'
      })
    ).resolves.toBe(extension);
    expect(pulls.submit).toHaveBeenCalledWith(partition, {
      operationId,
      pullId: 'pr1',
      sourceRef: 'tasks/t1',
      title: '标题',
      description: '说明',
      expectedSourceHead: 'h2'
    });
    expect(pulls.ready).not.toHaveBeenCalled();
  });
  it('submit：分支上已有这个标识的变更请求（升级前的草稿）原地送审，用平台的组合送审与它此刻的修订号', async () => {
    const { clients, pulls } = fakeClients();
    await run(
      clients,
      {
        type: 'submit',
        operationId,
        id: 'pr1',
        taskId: 't1',
        title: '标题',
        description: '说明',
        expectedSource: 'h2'
      },
      facts({ pull: prId => (prId === 'pr1' ? fact : undefined) })
    );
    expect(pulls.ready).toHaveBeenCalledWith(partition, 'pr1', {
      operationId,
      expectedRevision: 7,
      title: '标题',
      description: '说明',
      expectedSourceHead: 'h2'
    });
    expect(pulls.submit).not.toHaveBeenCalled();
  });
  it('submit 的重试：上一次已经建出待审核的变更请求，仍按原请求发一步送审（平台按回执重放），不走原地送审', async () => {
    const { clients, pulls } = fakeClients();
    await run(
      clients,
      { type: 'submit', operationId, id: 'pr1', taskId: 't1', title: '标题', description: '', expectedSource: 'h2' },
      facts({ pull: prId => (prId === 'pr1' ? { revision: 2, status: 'review' } : undefined) })
    );
    expect(pulls.submit).toHaveBeenCalledTimes(1);
    expect(pulls.ready).not.toHaveBeenCalled();
  });
  it('merge_branch：一键合并', async () => {
    const { clients, pulls } = fakeClients();
    await run(clients, {
      type: 'merge_branch',
      operationId,
      taskId: 't1',
      title: '标题',
      description: '',
      expectedSource: 'h2'
    });
    expect(pulls.mergeBranch).toHaveBeenCalledWith(partition, {
      operationId,
      sourceRef: 'tasks/t1',
      title: '标题',
      description: '',
      expectedSourceHead: 'h2'
    });
  });
  it('pr_state：关闭、转为草稿、转为待审核各是平台的一次调用，预期修订号是变更请求的平台修订号', async () => {
    const { clients, pulls } = fakeClients();
    const base = { type: 'pr_state', operationId, prId: 'pr1', expectedRevision: 4 } as const;
    await run(clients, { ...base, status: 'closed' });
    expect(pulls.close).toHaveBeenCalledWith(partition, 'pr1', { operationId, expectedRevision: 4 });
    await run(clients, { ...base, status: 'draft' });
    expect(pulls.setDraft).toHaveBeenCalledWith(partition, 'pr1', { operationId, draft: true, expectedRevision: 4 });
    await run(clients, { ...base, status: 'review' });
    expect(pulls.ready).toHaveBeenCalledWith(partition, 'pr1', { operationId, expectedRevision: 4 });
  });
  it('candidate：不带冲突选择时选择为空；带的时候按记录补上命名空间与实体，整条记录的取值换成字段对象', async () => {
    const { clients, pulls } = fakeClients();
    const base = { type: 'candidate', operationId, prId: 'pr1', expectedRevision: 4 } as const;
    await run(clients, { ...base, resolutions: [] });
    expect(pulls.generateCandidate).toHaveBeenLastCalledWith(partition, 'pr1', {
      operationId,
      expectedRevision: 4,
      resolutions: []
    });
    const resolutions: Resolution[] = [
      { key: 'asset-1/name', choice: 'custom', value: '新名字' },
      { key: 'asset-1/$record', choice: 'custom', value: { entity: 'Asset', fields: { name: '整条' } } },
      { key: 'asset-1/$record', choice: 'custom', value: null as never },
      { key: 'asset-1/status', choice: 'source' }
    ];
    await run(clients, { ...base, resolutions });
    const where = { namespace: 'public', entity: 'Asset', entityId: 'asset-1' };
    expect(pulls.generateCandidate).toHaveBeenLastCalledWith(partition, 'pr1', {
      operationId,
      expectedRevision: 4,
      resolutions: [
        { ...where, field: 'name', choice: 'custom', value: '新名字' },
        { ...where, field: null, choice: 'custom', value: { name: '整条' } },
        { ...where, field: null, choice: 'custom', value: null },
        { ...where, field: 'status', choice: 'source' }
      ]
    });
  });
  it('candidate：记录不在改动里或字段不是标识符按 stale（冲突位置已变化），整条记录的取值实体对不上按 invalid，都不发请求', async () => {
    const { clients, pulls } = fakeClients();
    const base = { type: 'candidate', operationId, prId: 'pr1', expectedRevision: 4 } as const;
    for (const key of ['ghost/name', 'asset-1/1bad'])
      await expect(run(clients, { ...base, resolutions: [{ key, choice: 'source' }] })).rejects.toMatchObject({
        code: 'stale',
        message: '冲突位置已变化，请刷新预览'
      });
    await expect(
      run(clients, {
        ...base,
        resolutions: [{ key: 'asset-1/$record', choice: 'custom', value: { entity: 'Other', fields: {} } }]
      })
    ).rejects.toMatchObject({ code: 'invalid', message: '记录格式错误' });
    expect(pulls.generateCandidate).not.toHaveBeenCalled();
    expect(platformResolutionOf({ key: 'asset-1/name', choice: 'target' }, facts().locate)).toMatchObject({
      entityId: 'asset-1'
    });
  });
  it('review：批准与要求修改带决定、候选、原因与看到的分支头（没有候选时不带候选）；撤销别人的阻塞意见是 dismiss', async () => {
    const { clients, pulls } = fakeClients();
    const review = {
      type: 'review',
      operationId,
      prId: 'pr1',
      candidateId: 'cand',
      expectedSource: 'h2',
      decision: 'request_changes',
      reason: '再改改',
      expectedRevision: 3
    } as const;
    await run(clients, review);
    expect(pulls.review).toHaveBeenLastCalledWith(partition, 'pr1', {
      operationId,
      verdict: 'request_changes',
      candidateId: 'cand',
      reason: '再改改',
      expectedRevision: 3,
      expectedSourceHead: 'h2'
    });
    await run(clients, { ...review, candidateId: null, decision: 'approve' });
    const sent = pulls.review.mock.calls.at(-1)![2];
    expect(sent).toEqual({
      operationId,
      verdict: 'approve',
      reason: '再改改',
      expectedRevision: 3,
      expectedSourceHead: 'h2'
    });
    expect('candidateId' in sent).toBe(false);
    await run(clients, {
      type: 'dismiss',
      operationId,
      prId: 'pr1',
      reviewerId: 'bob',
      reason: '已处理',
      expectedRevision: 5
    });
    expect(pulls.review).toHaveBeenLastCalledWith(partition, 'pr1', {
      operationId,
      verdict: 'dismiss',
      reviewerId: 'bob',
      reason: '已处理',
      expectedRevision: 5
    });
  });
  it('merge、approve_merge 与 auto_merge', async () => {
    const { clients, pulls } = fakeClients();
    await run(clients, {
      type: 'merge',
      operationId,
      prId: 'pr1',
      candidateId: 'cand',
      expectedSource: 's',
      expectedTarget: 't'
    });
    expect(pulls.merge).toHaveBeenCalledWith(partition, 'pr1', {
      operationId,
      candidateId: 'cand',
      expectedSourceHead: 's',
      expectedTargetHead: 't'
    });
    await run(clients, {
      type: 'approve_merge',
      operationId,
      prId: 'pr1',
      candidateId: 'cand',
      expectedSource: 's',
      expectedTarget: 't',
      reason: '好',
      expectedRevision: 2
    });
    expect(pulls.approveAndMerge).toHaveBeenCalledWith(partition, 'pr1', {
      operationId,
      candidateId: 'cand',
      expectedRevision: 2,
      expectedSourceHead: 's',
      expectedTargetHead: 't',
      reason: '好'
    });
    await run(clients, { type: 'auto_merge', operationId, prId: 'pr1', enabled: true, expectedRevision: 9 });
    expect(pulls.autoMerge).toHaveBeenCalledWith(partition, 'pr1', { operationId, enabled: true, expectedRevision: 9 });
  });
  it('policy：阶段带标识与前置，压缩合并；保留批准只在有阶段时才开，命令没带时沿用现行的', async () => {
    const { clients, pulls } = fakeClients();
    const stage = { id: 's1', name: '审核', minimum: 1, reviewers: ['bob'], after: [] };
    const base: Extract<Command, { type: 'policy' }> = {
      type: 'policy',
      operationId,
      stages: [stage],
      expectedVersion: 6
    };
    await run(clients, base, facts({ keepApprovals: true }));
    expect(pulls.setPolicy).toHaveBeenLastCalledWith(partition, {
      operationId,
      expectedRevision: 6,
      policy: { stages: [stage], keepApprovals: true, mergeMethod: 'squash' }
    });
    await run(clients, { ...base, keepApprovals: false }, facts({ keepApprovals: true }));
    expect(pulls.setPolicy.mock.calls.at(-1)![1].policy.keepApprovals).toBe(false);
    await run(clients, base, facts({ keepApprovals: undefined }));
    expect(pulls.setPolicy.mock.calls.at(-1)![1].policy.keepApprovals).toBe(false);
    // 不要审核却明说要保留批准：照发，由服务端拒绝（平台的解析先拒，客户端换成 Admin 的说法）
    await run(clients, { ...base, stages: [], keepApprovals: true }, facts({ keepApprovals: true }));
    expect(pulls.setPolicy.mock.calls.at(-1)![1].policy).toEqual({
      stages: [],
      keepApprovals: true,
      mergeMethod: 'squash'
    });
    await run(clients, { ...base, stages: [] }, facts({ keepApprovals: true }));
    expect(pulls.setPolicy.mock.calls.at(-1)![1].policy.keepApprovals).toBe(false);
  });
  it('响应里没有 extension 说明两端协议不一致，结果读不出，按结果不确定处理', async () => {
    const { clients, pulls } = fakeClients();
    pulls.close.mockResolvedValue({});
    await expect(
      run(clients, { type: 'pr_state', operationId, prId: 'pr1', status: 'closed', expectedRevision: 1 })
    ).rejects.toMatchObject({ code: 'uncertain' });
  });
});

describe('回执', () => {
  it('上传查提交交换的回执，其余上移命令查数据 PR 的回执；回执的 extension 就是命令的结果，没有为 unknown', async () => {
    const { clients, commits, pulls, extension } = fakeClients();
    await expect(platformReceipt(clients, partition, 'upload', 'op-u')).resolves.toEqual({
      status: 'accepted',
      value: extension
    });
    expect(commits.receipt).toHaveBeenCalledWith(partition, 'op-u');
    expect(pulls.receipt).not.toHaveBeenCalled();
    for (const type of platformCommandTypes.filter(type => type !== 'upload')) {
      pulls.receipt.mockClear();
      await expect(platformReceipt(clients, partition, type, 'op-p')).resolves.toMatchObject({ status: 'accepted' });
      expect(pulls.receipt, type).toHaveBeenCalledWith(partition, 'op-p');
    }
    pulls.receipt.mockResolvedValue(null);
    await expect(platformReceipt(clients, partition, 'merge', 'op-p')).resolves.toEqual({ status: 'unknown' });
  });
  it('回执里没有 extension 按结果不确定；查询失败时平台的错误换成 Admin 的', async () => {
    const { clients, pulls } = fakeClients();
    pulls.receipt.mockResolvedValue({});
    await expect(platformReceipt(clients, partition, 'merge', 'op')).rejects.toMatchObject({ code: 'uncertain' });
    pulls.receipt.mockRejectedValue(new TeamCommitError('forbidden', '不是可读成员'));
    await expect(platformReceipt(clients, partition, 'merge', 'op')).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('错误换回 Admin 的', () => {
  const platform = (code: TeamCommitErrorCode, details: Record<string, unknown> = {}, message = '平台的说明') =>
    new TeamCommitError(code, message, details);

  it('ext: 加 Admin 错误码是 Admin 的规则在平台的锁之下拒绝的：错误码、说明与详情（去掉 problem）原样换回', () => {
    const error = decodePlatformError(
      platform('conflict', { problem: 'ext:diverged', remoteHead: 'h' }, '此分支已分叉，请另存为新分支')
    );
    expect(error).toBeInstanceOf(CollaborationError);
    expect(error).toMatchObject({
      code: 'diverged',
      message: '此分支已分叉，请另存为新分支',
      details: { remoteHead: 'h' }
    });
    expect(decodePlatformError(platform('blocked', { problem: 'ext:review', reasons: ['x'] }))).toMatchObject({
      code: 'review',
      details: { reasons: ['x'] }
    });
  });
  it('没有 ext: 的平台拒绝：错误码、说明与详情原样带过来', () => {
    expect(decodePlatformError(platform('unauthenticated'))).toMatchObject({ code: 'unauthenticated' });
    expect(decodePlatformError(platform('idempotency', { problem: 'operation_conflict' }))).toMatchObject({
      code: 'idempotency',
      details: { problem: 'operation_conflict' }
    });
    expect(decodePlatformError(platform('internal'))).toMatchObject({ code: 'internal', message: '平台的说明' });
    expect(decodePlatformError(platform('unavailable', { sqlstate: '57P01' }))).toMatchObject({
      code: 'unavailable',
      details: { sqlstate: '57P01' }
    });
  });
  it('封闭表：平台先于 Admin 的钩子拒绝的几类换成 Admin 的说法，详情为空', () => {
    expect(
      decodePlatformError(platform('invalid', { field: 'policy.stages[0].minimum' }, 'minimum 必须是 1～100 的整数'))
    ).toMatchObject({ code: 'invalid', message: '审批阶段或人数无效', details: {} });
    expect(decodePlatformError(platform('invalid', { field: 'policy.keepApprovals' }))).toMatchObject({
      message: '审批阶段或人数无效'
    });
    expect(
      decodePlatformError(platform('forbidden', { problem: 'schema_deploy_only' }, 'schema 只由部署登记'))
    ).toMatchObject({ code: 'forbidden', message: '数据模式只由部署登记', details: {} });
    // 表里没有的（别的字段的 invalid、别的 forbidden）原样带过来
    expect(decodePlatformError(platform('invalid', { field: 'title' }, '标题不合法'))).toMatchObject({
      code: 'invalid',
      message: '标题不合法',
      details: { field: 'title' }
    });
    expect(decodePlatformError(platform('forbidden', {}, '没有权限'))).toMatchObject({ message: '没有权限' });
    // 扩展自己的拒绝优先于表
    expect(
      decodePlatformError(platform('invalid', { problem: 'ext:invalid', field: 'policy.stages' }, 'Admin 的说明'))
    ).toMatchObject({ code: 'invalid', message: 'Admin 的说明', details: { field: 'policy.stages' } });
    for (const rule of platformRefusals) expect(collaborationEnglish, rule.message).toHaveProperty(rule.message);
  });
  it('不是平台的错误（含已经是 Admin 错误的）原样返回', () => {
    const own = new CollaborationError('cancelled', '上下文已切换');
    const network = new TypeError('network');
    expect(decodePlatformError(own)).toBe(own);
    expect(decodePlatformError(network)).toBe(network);
  });
  it('命令里平台的拒绝换成 Admin 错误后抛出', async () => {
    const { clients, pulls } = fakeClients();
    pulls.merge.mockRejectedValue(platform('stale', { problem: 'ext:stale', current: 4 }, '版本已变化，请刷新后重试'));
    await expect(
      run(clients, {
        type: 'merge',
        operationId,
        prId: 'pr1',
        candidateId: 'c',
        expectedSource: 's',
        expectedTarget: 't'
      })
    ).rejects.toMatchObject({ code: 'stale', message: '版本已变化，请刷新后重试', details: { current: 4 } });
  });
  it('本文件写出的说明都在英文目录里', () => {
    for (const text of [
      '冲突位置已变化，请刷新预览',
      '记录格式错误',
      '请求结果不确定，请确认或重试原请求',
      '此分支已分叉，请另存为新分支',
      '请求字段不合法'
    ])
      expect(collaborationEnglish, text).toHaveProperty(text);
  });
});
