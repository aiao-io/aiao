import type { RemoteChange } from '@aiao/rx';

/** {@link createRacingBranchLog} 的剧本 */
interface RacingBranchLogScript {
  /** 第一次拉取之前就已提交的日志，id 升序 */
  readonly committed?: readonly RemoteChange[];

  /** 快照先取到的那条分支：它第一次读完，{@link RacingBranchLogScript.late} 才提交 */
  readonly firstBranch: string;

  /** 夹在两条分支的读取之间、由别人先后提交的日志，id 升序 */
  readonly late: readonly RemoteChange[];
}

/**
 * 几条分支共用一份递增日志的远端替身，把「别人的提交」夹在两条分支的第一次读取之间
 *
 * @param script - 见 {@link RacingBranchLogScript}
 * @returns `read` 读一条分支在游标之后的日志；同一次调用只看得到取快照那一刻已提交的行
 *
 * @remarks
 * `firstBranch` 之外的分支等 `late` 提交之后才取快照。日志 id 的顺序就是提交顺序，与参考 SQL 的
 * `rx_change_serialize_append` 触发器同语义。
 */
export function createRacingBranchLog(script: RacingBranchLogScript) {
  const log = [...(script.committed ?? [])];
  const late = [...script.late];
  let announceCommitted!: () => void;
  const lateCommitted = new Promise<void>(resolve => (announceCommitted = resolve));
  const snapshot = (sinceId: number, limit: number, branchId: string | undefined): RemoteChange[] =>
    log.filter(change => change.branchId === branchId && change.id > sinceId).slice(0, limit);

  const read = async (sinceId: number, limit: number, branchId: string | undefined): Promise<RemoteChange[]> => {
    if (branchId !== script.firstBranch) {
      await lateCommitted;
      return snapshot(sinceId, limit, branchId);
    }
    const rows = snapshot(sinceId, limit, branchId);
    log.push(...late.splice(0));
    announceCommitted();
    return rows;
  };

  return { read };
}
