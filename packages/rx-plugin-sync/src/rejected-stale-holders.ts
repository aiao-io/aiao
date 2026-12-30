/**
 * @fileoverview 被拒的行退回去要用的唯一值，远端已经由别的行让出来，本机还没拉到：让出值的那几行，先照远端的来。
 *
 * @remarks
 * 本机把一行放进别的文件夹，同时别人把旧文件夹里的「乙」改了名、把这一行改成「乙」。挪动被拒，这一行要退回旧文件夹、叫「乙」，
 * 本机看着这个名字却还占着。只标记不退的话，这一行没有要推的了，还停在远端没有收下的位置上：之后拉到它挪去的文件夹已经删掉，
 * 本机就把它一起删了，远端却还有。
 *
 * 占着值的那一行，自己的改动远端都收下了，远端又把这个值给了被拒的行，那它在远端一定不是这个样子了，只是本机还没拉到。
 * 所以连它一起取远端现在的样子、一起写下去。这和拉取写的是同一样东西，不进变更日志，之后拉到再写一次也不变。
 * 它要用的值也可能是另一行刚让出来的，一行接一行地找。
 *
 * 还有改动没被远端收下的、在别的分支上写过的不动：它现在的样子是用户自己写的。
 */
import { type AiaoRxChange, MAIN_BRANCH_ID, type SwitchVersionActions, type SwitchVersionChange } from '@aiao/rx';
import { type Row, uniqueClaimsOf } from './push-unique-values.js';
import { rowsHolding } from './rejected-alignment-blocked.js';
import { type LocalRow, type RejectedLocalRows, rowKeyOf, type RowRef, rowRefOf } from './rejected-local-rows.js';

/** 本机还没拉到新样子的行 → 远端现在的样子；远端已经没有它时为 `undefined`。键见 `getAiaoRxChangeKey` */
export type StaleRows = ReadonlyMap<string, Row | undefined>;

/** 这几行里，自己的改动远端都收下了的：本机的样子就是远端给过的样子 */
async function settledAmong<T extends RowRef>(
  rows: RejectedLocalRows,
  refs: readonly T[],
  accepted: ReadonlySet<AiaoRxChange['id']>
): Promise<T[]> {
  const logs = await rows.logOf(refs);
  const isAccepted = ({ id, branchId, remoteId }: AiaoRxChange): boolean =>
    branchId === MAIN_BRANCH_ID && (remoteId != null || accepted.has(id));
  return refs.filter(ref => (logs.get(rowKeyOf(ref)) ?? []).every(isAccepted));
}

/**
 * 占着这些远端行的唯一值、自己却没有改动等着推的行
 *
 * @param rows - 本机的行
 * @param repository - 哪张表
 * @param remote - 远端现在的行
 * @param accepted - 远端刚收下、回执还没落库的变更
 */
export async function staleHoldersOf(
  rows: RejectedLocalRows,
  repository: string,
  remote: readonly Row[],
  accepted: ReadonlySet<AiaoRxChange['id']>
): Promise<RowRef[]> {
  const metadata = rows.metadataOf(repository);
  const claims = remote.flatMap(row => uniqueClaimsOf(metadata, row));
  if (claims.length === 0) return [];
  const slots = new Map(claims.map(({ name, value, row }) => [`${name}|${value}`, String(row['id'])]));
  const isHolding = ({ id, row }: LocalRow): boolean =>
    uniqueClaimsOf(metadata, row).some(({ name, value }) => {
      const claimant = slots.get(`${name}|${value}`);
      return claimant !== undefined && claimant !== String(id);
    });
  const holders = (await rowsHolding(rows, repository, claims)).filter(isHolding);
  const distinct = new Map(holders.map(holder => [rowKeyOf(holder), holder]));
  return settledAmong(rows, [...distinct.values()], accepted);
}

/**
 * 取回来的那几行里，现在仍然没有自己的改动的：远端往返期间用户可能刚改过
 *
 * @param rows - 写回执的事务里看到的本机的行，回执已经写下
 * @param stale - 事务之外取的
 */
export async function stillStale(rows: RejectedLocalRows, stale: StaleRows): Promise<StaleRows> {
  const refs = [...stale.keys()].map(key => ({ key, ...rowRefOf(key) }));
  const settled = await settledAmong(rows, refs, new Set());
  return new Map(settled.map(({ key }) => [key, stale.get(key)]));
}

/**
 * 把这几行加进一条分支的对齐动作：照远端的来，远端没有的删掉
 *
 * @param actions - 就地改
 * @param rows - 照这条分支的样子看；它上面没有的行不动
 * @param stale - 见 {@link StaleRows}
 */
export async function addStaleRows(
  actions: SwitchVersionActions,
  rows: RejectedLocalRows,
  stale: StaleRows
): Promise<void> {
  const present = await rows.presentAmong([...stale.keys()].map(rowRefOf));
  for (const [key, remote] of stale) {
    if (!present.has(rowKeyOf(rowRefOf(key)))) continue;
    if (remote) actions.updates.set(key, { patch: remote, inversePatch: null } as SwitchVersionChange);
    else actions.deletes.set(key, { patch: null, inversePatch: null });
  }
}
