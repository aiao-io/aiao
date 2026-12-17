import { describe, expect, it } from 'vitest';
import { syncDisabledReason, syncReasonCodes, type SyncReasonState } from './sync-reasons.js';

/** 一切都可用的现场：在线、库已打开、授权已知且有编辑权、有 3 条可推送的修改。 */
const ready: SyncReasonState = {
  online: true,
  sessionExpired: false,
  databaseOpen: true,
  grants: 'known',
  canEdit: true,
  role: 'editor',
  schema: 'ok',
  running: null,
  diverged: false,
  branchClosed: null,
  pushable: 3,
  pushed: true
};

/** 八种情形（ADMIN-US-227，`pending-request` 随 D-29 取消）与 ADMIN-US-232 的分叉各自的现场（只改一处）。 */
const situations: Record<string, Partial<SyncReasonState>> = {
  'session-expired': { online: false, sessionExpired: true },
  offline: { online: false },
  'grants-unknown': { grants: 'unknown', canEdit: false },
  'no-edit': { canEdit: false, role: 'viewer' },
  'schema-mismatch': { schema: 'app-newer' },
  running: { running: 'pull' },
  diverged: { diverged: true },
  'branch-transferred': { transferredTo: 'yi@example.test' },
  'branch-deleted': { branchClosed: 'deleted' },
  'branch-closed': { branchClosed: 'merged' },
  'nothing-to-push': { pushable: 0 }
};

describe('停用原因表（ADMIN-US-227 AC#4）', () => {
  it('表的次序就是优先级，八个原因码与分叉（ADMIN-US-232）齐全；结果待确认（pending-request）随 D-29 取消，不在表里', () => {
    expect(syncReasonCodes).toEqual([
      'session-expired',
      'offline',
      'grants-unknown',
      'no-edit',
      'schema-mismatch',
      // ADMIN-US-236：本机副本需要修复，在数据模式之后、进行中之前
      'local-copy',
      'running',
      'diverged',
      // ADMIN-US-254：分支已移交给他人，排在 branch-deleted 之前
      'branch-transferred',
      // ADMIN-US-253：分支已在另一台设备删除，排在 ADMIN-US-254 的移交之后、branch-closed 之前
      'branch-deleted',
      'branch-closed',
      'nothing-to-push',
      // ADMIN-US-262 登记的三条排在表末：前两条给步骤四的「合并到主干」，第三条给送审与请求合并
      'push-first',
      'nothing-to-merge',
      'nothing-to-submit'
    ]);
  });

  it('本机副本需要修复（ADMIN-US-236）：有条目时拉取与检查更新停用；损坏涉及当前分支时推送、送审与合并到主干也停用；文案写明去需要处理里修复', () => {
    const copy = (pull: boolean, push: boolean) => ({ ...ready, localCopy: { pull, push } });
    for (const command of ['pull', 'check'] as const)
      expect(syncDisabledReason(command, copy(true, false)), command).toEqual({
        code: 'local-copy',
        reason: '本机副本需要修复',
        next: '在「我的修改」页的需要处理里修复本机副本'
      });
    // 误写与前两种重新载入：当前分支的推送照常（AC#3）
    expect(syncDisabledReason('push', copy(true, false))).toBeNull();
    for (const command of ['push', 'submit', 'merge-to-main'] as const)
      expect(syncDisabledReason(command, { ...copy(true, true), pushable: 0, pushed: true })?.code, command).toBe(
        'local-copy'
      );
    // 没有条目（内核还没填这一项时同样）不停用
    expect(syncDisabledReason('pull', copy(false, false))).toBeNull();
    expect(syncDisabledReason('pull', ready)).toBeNull();
    // 次序：离线、会话与数据模式优先；本机副本先于进行中
    expect(syncDisabledReason('pull', { ...copy(true, true), online: false })?.code).toBe('offline');
    expect(syncDisabledReason('pull', { ...copy(true, true), schema: 'app-older' })?.code).toBe('schema-mismatch');
    expect(syncDisabledReason('pull', { ...copy(true, true), running: 'push' })?.code).toBe('local-copy');
  });

  it('一切可用时推送与拉取都不停用', () => {
    expect(syncDisabledReason('push', ready)).toBeNull();
    expect(syncDisabledReason('pull', ready)).toBeNull();
  });

  it('十一种情形（含 ADMIN-US-253 的分支已删除、ADMIN-US-254 的分支已移交）各自让推送停用，原因码对应，文案写明原因与下一步、互不相同', () => {
    const texts = new Set<string>();
    for (const [code, change] of Object.entries(situations)) {
      const reason = syncDisabledReason('push', { ...ready, ...change });
      expect(reason?.code, code).toBe(code);
      expect(reason?.reason, code).not.toBe('');
      expect(reason?.next, code).not.toBe('');
      texts.add(`${reason?.reason}${reason?.next}`);
    }
    expect(texts.size).toBe(11);
  });

  it('拉取只因会话过期、离线、应用较旧与进行中停用；没有可拉取的版本时照样可点', () => {
    const pullable = (change: Partial<SyncReasonState>) => syncDisabledReason('pull', { ...ready, ...change })?.code;
    expect(pullable({ online: false, sessionExpired: true })).toBe('session-expired');
    expect(pullable({ online: false })).toBe('offline');
    expect(pullable({ running: 'push' })).toBe('running');
    expect(pullable({ schema: 'app-older' })).toBe('schema-mismatch');
    for (const change of [
      { schema: 'app-newer' as const },
      { grants: 'unknown' as const, canEdit: false },
      { canEdit: false },
      { diverged: true },
      { branchClosed: 'merged' as const },
      { pushable: 0 }
    ]) {
      expect(pullable(change), JSON.stringify(change)).toBeUndefined();
    }
  });

  it('同时满足多种情形时取优先级最高的一条', () => {
    const all = Object.values(situations).reduce<Partial<SyncReasonState>>(
      (sum, change) => ({ ...sum, ...change }),
      {}
    );
    expect(syncDisabledReason('push', { ...ready, ...all })?.code).toBe('session-expired');
    expect(syncDisabledReason('push', { ...ready, canEdit: false, pushable: 0 })?.code).toBe('no-edit');
    expect(syncDisabledReason('push', { ...ready, running: 'push', pushable: 0 })?.code).toBe('running');
  });

  it('授权只在空间库已打开时判定：库没打开时推送按「没有可推送的修改」停用', () => {
    const closed = { ...ready, databaseOpen: false, grants: 'unknown' as const, canEdit: false, pushable: 0 };
    expect(syncDisabledReason('push', closed)?.code).toBe('nothing-to-push');
  });

  it('文案按情形选词：没有编辑权写明角色，进行中写明动作，已合并与已归档各有下一步', () => {
    expect(syncDisabledReason('push', { ...ready, canEdit: false, role: 'reviewer' })?.reason).toContain('审核者');
    expect(syncDisabledReason('push', { ...ready, running: 'push' })?.reason).toContain('推送');
    expect(syncDisabledReason('pull', { ...ready, running: 'pull' })?.reason).toContain('拉取');
    const merged = syncDisabledReason('push', { ...ready, branchClosed: 'merged' });
    const archived = syncDisabledReason('push', { ...ready, branchClosed: 'archived' });
    expect(merged?.next).not.toBe(archived?.next);
    // 已合并：没有未推送的修改时拉取即回到主干，有时它们留在这条分支上（ADMIN-US-235 AC#8）
    expect(syncDisabledReason('push', { ...ready, pushable: 0, branchClosed: 'merged' })?.next).toBe('拉取后回到主干');
    expect(merged?.next).toContain('拉取后这些修改搬到一条新分支');
    const newer = syncDisabledReason('push', { ...ready, schema: 'app-newer' });
    const older = syncDisabledReason('pull', { ...ready, schema: 'app-older' });
    expect(newer?.next).not.toBe(older?.next);
  });

  it('文案里不出现「同步」（只允许出现在「同步中心」「同步中」「未同步」里）', () => {
    for (const [code, change] of Object.entries(situations)) {
      const reason = syncDisabledReason('push', { ...ready, ...change });
      const text = `${reason?.reason}${reason?.next}`.replace(/同步中心|同步中|未同步/g, '');
      expect(text, code).not.toContain('同步');
    }
  });

  it('空间库还没打开（进入空间、确定位置还在进行）时拉取按进行中停用，写明正在进入空间（ADMIN-US-230）', () => {
    const reason = syncDisabledReason('pull', { ...ready, databaseOpen: false });
    expect(reason).toMatchObject({ code: 'running', reason: '正在进入工作台', next: '结束后可用' });
  });

  it('分叉（ADMIN-US-232）：只停推送，排在结果不确定的请求之后、分支已合并之前；原因与下一步都指向「我的修改」页的需要处理', () => {
    const reason = syncDisabledReason('push', { ...ready, diverged: true });
    expect(reason).toEqual({
      code: 'diverged',
      reason: '此分支已分叉',
      next: '在「我的修改」页的需要处理里另存为新分支，或放弃本机修改并跟上'
    });
    expect(syncDisabledReason('push', { ...ready, diverged: true, branchClosed: 'merged' })?.code).toBe('diverged');
  });

  it('送审与请求合并（ADMIN-US-262）：会话过期、离线、授权未知与进行中同样让它停用（结果待确认的请求随 D-29 不停用）；分叉、分支已合并与没有可推送的修改不停送审', () => {
    const submit = (change: Partial<SyncReasonState>) => syncDisabledReason('submit', { ...ready, ...change })?.code;
    expect(submit({ pushable: 0 })).toBeUndefined();
    expect(submit({ online: false, sessionExpired: true })).toBe('session-expired');
    expect(submit({ online: false })).toBe('offline');
    expect(submit({ grants: 'unknown', canEdit: false })).toBe('grants-unknown');
    expect(submit({ running: 'push' })).toBe('running');
    for (const change of [{ diverged: true }, { branchClosed: 'merged' as const }, { schema: 'app-newer' as const }])
      expect(submit({ ...change, pushable: 0 }), JSON.stringify(change)).toBeUndefined();
    // 离线：不排队，联网后不自动发送（AC#7）
    expect(syncDisabledReason('submit', { ...ready, online: false })).toEqual({
      code: 'offline',
      reason: '当前离线',
      next: '联网后可用；不会排队，联网后需要再点一次'
    });
  });

  it('没有可送审的修改（ADMIN-US-262 AC#7）：没有已推送的版本、也没有未推送的修改时才出现，排在其余原因之后', () => {
    const empty = { ...ready, pushed: false, pushable: 0 };
    expect(syncDisabledReason('submit', empty)).toEqual({
      code: 'nothing-to-submit',
      reason: '没有可送审的修改',
      next: '保存修改后可送审'
    });
    expect(syncDisabledReason('submit', { ...empty, online: false })?.code).toBe('offline');
    expect(syncDisabledReason('submit', { ...ready, pushed: true, pushable: 0 })).toBeNull();
    // 推送、拉取与检查更新不看它
    expect(syncDisabledReason('pull', empty)).toBeNull();
    expect(syncDisabledReason('push', empty)?.code).toBe('nothing-to-push');
  });

  it('合并到主干（ADMIN-US-262 步骤四的一键合并）：还有未推送修改时先推送，没有已推送的版本时没有可合并的修改；推送与送审不看这两条', () => {
    expect(syncDisabledReason('merge-to-main', { ...ready, pushable: 2 })).toEqual({
      code: 'push-first',
      reason: '还有未推送的修改',
      next: '先推送，再合并到主干'
    });
    expect(syncDisabledReason('merge-to-main', { ...ready, pushable: 0, pushed: false })).toEqual({
      code: 'nothing-to-merge',
      reason: '这条分支还没有可合并的修改',
      next: '保存并推送修改后可合并到主干'
    });
    expect(syncDisabledReason('merge-to-main', { ...ready, pushable: 0 })).toBeNull();
    expect(syncDisabledReason('submit', { ...ready, pushable: 2 })).toBeNull();
  });
});

describe('更新分支的停用原因（ADMIN-US-256 步骤二）', () => {
  const pushed = { registered: true, unfinishedUpload: false };
  const local = { registered: false, unfinishedUpload: false };
  const update = (facts: typeof pushed, change: Partial<SyncReasonState> = {}) =>
    syncDisabledReason('update', { ...ready, update: facts, ...change });

  it('更新分支的停用原因按表中次序：已推送分支离线与会话过期才停，仅在此设备离线不停；进行中的变更请求不再停用（ADMIN-US-257 删去 change-request-open）', () => {
    expect(update(pushed)).toBeNull();
    expect(update(local)).toBeNull();
    expect(update(pushed, { online: false })?.code).toBe('offline');
    expect(update(pushed, { online: false, sessionExpired: true })?.code).toBe('session-expired');
    // 仅在此设备的分支离线也能更新：只并入此设备已有的主干版本
    expect(update(local, { online: false })).toBeNull();
    expect(update(local, { online: false, sessionExpired: true })).toBeNull();
    expect(update(pushed, { grants: 'unknown', canEdit: false })?.code).toBe('grants-unknown');
    expect(update(pushed, { schema: 'app-newer' })?.code).toBe('schema-mismatch');
    expect(update(pushed, { schema: 'app-older' })?.code).toBe('schema-mismatch');
    expect(update(pushed, { running: 'pull' })?.code).toBe('running');
    expect(update(pushed, { diverged: true })?.code).toBe('diverged');
    // 没有编辑权不是停用原因（入口不出现），推送才用的几条也不停它
    expect(update(pushed, { canEdit: false, role: 'viewer' })).toBeNull();
    expect(update(pushed, { pushable: 0, pushed: false })).toBeNull();
    // 离线时写明联网后再试
    expect(update(pushed, { online: false })?.next).toBe('联网后再试：更新已推送的分支要一并推送');
  });

  it('本机副本需要修复时更新分支同拉取一样停用：有任一条目即停（更新要读主干镜像，在线时还要先导入主干），不只在损坏的是当前分支时停（ADMIN-US-236）', () => {
    const reason = { code: 'local-copy', reason: '本机副本需要修复', next: '在「我的修改」页的需要处理里修复本机副本' };
    expect(update(pushed, { localCopy: { pull: true, push: false } })).toEqual(reason);
    expect(update(local, { localCopy: { pull: true, push: false }, online: false })).toEqual(reason);
    expect(update(pushed, { localCopy: { pull: true, push: true } })).toEqual(reason);
    expect(update(pushed, { localCopy: { pull: false, push: false } })).toBeNull();
  });

  it('这条分支有一批版本记下了待上传还没推送完：更新以 push-first 停用，写明先推送', () => {
    const unfinished = { ...pushed, unfinishedUpload: true };
    expect(update(unfinished)).toEqual({
      code: 'push-first',
      reason: '这条分支有一批版本还没推送完',
      next: '先推送，再更新分支'
    });
    expect(update({ ...local, unfinishedUpload: true })?.code).toBe('push-first');
    // 一键合并到主干的那一行照旧：只看 ↑N
    expect(syncDisabledReason('merge-to-main', { ...ready, pushable: 1 })?.next).toBe('先推送，再合并到主干');
  });

  it('判定更新分支时没有交进分支是否登记与有无进行中的变更请求：按内部错误拒绝，不猜', () => {
    expect(() => syncDisabledReason('update', ready)).toThrow();
  });

  it('推送对已归档与已删除的分支停用（ADMIN-US-253 AC#15、AC#16）：归档沿用 branch-closed 的「已归档」一条，删除是新原因码 branch-deleted，出路是在需要处理里另存为新分支或放弃修改', () => {
    expect(syncDisabledReason('push', { ...ready, branchClosed: 'archived' })).toEqual({
      code: 'branch-closed',
      reason: '此分支已归档',
      next: '恢复分支后继续'
    });
    expect(syncDisabledReason('push', { ...ready, branchClosed: 'deleted' })).toEqual({
      code: 'branch-deleted',
      reason: '此分支已在另一台设备删除',
      next: '在「我的修改」页的需要处理里另存为新分支或放弃修改'
    });
    // 只停推送：拉取照常
    expect(syncDisabledReason('pull', { ...ready, branchClosed: 'deleted' })).toBeNull();
  });

  it('推送对已移交给他人的分支停用（ADMIN-US-254 AC#9）：写明新所有者与此后的修改不能推送到它，出路是在需要处理里另存为新分支或放弃修改；拉取照常', () => {
    expect(syncDisabledReason('push', { ...ready, transferredTo: 'yi@example.test' })).toEqual({
      code: 'branch-transferred',
      reason: '分支已移交给 yi@example.test，此后的修改不能推送到它',
      next: '在「我的修改」页的需要处理里另存为新分支或放弃修改'
    });
    expect(syncDisabledReason('pull', { ...ready, transferredTo: 'yi@example.test' })).toBeNull();
  });

  it('推送对已被接替的分支停用：沿用 branch-closed，写明已在另一台设备更新与两条出路（AC#4）', () => {
    expect(syncDisabledReason('push', { ...ready, branchClosed: 'succeeded' })).toEqual({
      code: 'branch-closed',
      reason: '此分支已在另一台设备更新',
      next: '在「我的修改」页的需要处理里把修改搬到更新后的分支，或另存为新分支'
    });
    // 此设备上没有修改（ADMIN-US-256 步骤三）：拉取之后跟到更新后的分支
    expect(syncDisabledReason('push', { ...ready, branchClosed: 'succeeded', pushable: 0 })).toEqual({
      code: 'branch-closed',
      reason: '此分支已在另一台设备更新',
      next: '拉取后跟到更新后的分支'
    });
  });

  it('推送对已被接替、更新后的分支也已合并的分支停用：没有修改时写拉取后回到主干，有修改时只写另存为新分支（AC#4，按 ADMIN-US-235 的已合并规则）', () => {
    const merged = { ...ready, branchClosed: 'succeeded' as const, successorMerged: true };
    expect(syncDisabledReason('push', merged)).toEqual({
      code: 'branch-closed',
      reason: '此分支已在另一台设备更新',
      next: '在「我的修改」页的需要处理里把修改另存为新分支'
    });
    expect(syncDisabledReason('push', { ...merged, pushable: 0 })).toEqual({
      code: 'branch-closed',
      reason: '此分支已在另一台设备更新',
      next: '拉取后回到主干'
    });
  });
});
