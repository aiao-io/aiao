/**
 * @fileoverview 没有生效的删除：远端拒绝了它，行也退回来了，变更日志里却没有退回的那一步。
 *
 * @remarks
 * 0.0.32 及更早的版本推送被拒之后只退业务表、不进日志，升级之后日志也不会补。之后又改过、或者又删过这一行，说明它一直都在，
 * 那次删除不算数：照做的话，删除之前改过的字段在切换之后丢掉，新建之前分出去的分支切回来连这一行都没有，合并还会把
 * 目标分支上的也删掉。那次退回是整行换成远端的样子，删除之前被拒的修改也就一起没了，同样不算数。
 *
 * 只认被拒的：远端收下的删除之后又有了，是别人重新建的，哪些值是新的日志里看不出来。之后没有改过的也认不出来，
 * 那一行可能真的没退。
 */
import { type AiaoRxChange, getAiaoRxChangeKey, LOCAL_ONLY_REMOTE_ID } from '@aiao/rx';

/** 日志里从这一条起，这一行的样子重新写过：之前被拒的不用再认 */
const isRewritten = ({ type, remoteId }: AiaoRxChange): boolean =>
  type === 'INSERT' || remoteId === LOCAL_ONLY_REMOTE_ID;

/**
 * 找出没有生效的删除，和跟着它一起退掉的修改
 *
 * @param changes - 一条线上的变更，次序不限；可以是几条分支接起来的，每一段只到下一段的分叉点为止
 * @returns 没有生效的那几条
 *
 * @internal
 */
export const undone_refusals = (changes: readonly AiaoRxChange[]): ReadonlySet<AiaoRxChange> => {
  const undone = new Set<AiaoRxChange>();
  /** 每一行上被拒的、日志里还没有退回的 */
  const refused = new Map<string, AiaoRxChange[]>();
  for (const change of [...changes].sort((a, b) => a.id - b.id)) {
    const key = getAiaoRxChangeKey(change);
    const standing = refused.get(key) ?? [];
    if (change.type !== 'INSERT' && standing.at(-1)?.type === 'DELETE') {
      for (const each of standing.splice(0)) undone.add(each);
    }
    if (isRewritten(change)) refused.delete(key);
    else if (change.rejectedAt != null) refused.set(key, [...standing, change]);
  }
  return undone;
};
