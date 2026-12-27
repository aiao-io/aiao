/**
 * @packageDocumentation
 * 离开分区的行：真删了，还是挪去了别的分区。
 *
 * @remarks
 * 一个分区的日志里，DELETE 只说明这一行离开了这个分区。本机没有相关的改动时不用分：本地行删不删，
 * 由它在全部分区里的映射决定，见 `planRowCleanup`。本机有没推的改动，或者有没推的东西放在里面，就要分：
 *
 * - 真删了：与不分区的表一样，后改的赢；本机赢就重新建到远端，里面放了新东西的父行也一样。
 * - 挪走了：本机的照推，谁先谁后由它在新分区里的那条变更去比。
 *
 * 日志里分不出来，只能问远端还有没有这一行。挪到了本机看不到的分区也算没有：本机的推上去一样会被退回。
 */
import {
  getAiaoRxChangeKey,
  repositoryKey,
  type AiaoRxAdapterRemoteBase,
  type AiaoRxChange,
  type RemoteChange,
  type RepositoryIdentifier
} from '@aiao/rx';
import { firstValueFrom } from 'rxjs';
import type { Row } from './pending-merge.js';
import { hasOccupiedParents } from './pending-parents.js';
import type { PendingScope } from './pending-scope.js';
import { createEmptyActions } from './pull-conflict-utils.js';

/** 这一页放完之后不在这个分区里的行，每行给出最后那条变更 */
export function departuresOf(changes: readonly RemoteChange[]): RemoteChange[] {
  const latest = new Map(changes.map(change => [getAiaoRxChangeKey(change), change]));
  return [...latest.values()].filter(({ type }) => type === 'DELETE');
}

/** 离开了分区的行里，远端别处还有的 */
export async function remainingRows(
  remoteAdapter: AiaoRxAdapterRemoteBase,
  repository: RepositoryIdentifier,
  departed: readonly RemoteChange[]
): Promise<ReadonlySet<string>> {
  const ids = departed.map(({ entityId }) => String(entityId));
  const rows = await firstValueFrom(remoteAdapter.findByIds<Row>(repositoryKey(repository), ids));
  return new Set(rows.map(({ id }) => String(id)));
}

/** {@link settleDepartures} 的入参 */
export interface DepartureRequest {
  /** 见 {@link departuresOf} */
  readonly departed: readonly RemoteChange[];
  /** 这些行没推的改动，按变更键 */
  readonly pending: ReadonlyMap<string, readonly AiaoRxChange[]>;
  /** 这一页里本机自己推的 */
  readonly own: readonly RemoteChange[];
  /** 见 {@link remainingRows}；还没问过不给 */
  readonly remaining: ReadonlySet<string> | undefined;
}

/** 离开了分区的行怎么处理；两样都不在的原样不动，本机的照推 */
export interface Departures {
  /** 当作别人删掉的 */
  readonly deleted: readonly RemoteChange[];
  /** 从这个分区里去掉的；本地行删不删另定 */
  readonly leaving: readonly RemoteChange[];
}

/**
 * 定下离开了分区的行怎么处理，见模块说明
 *
 * @param scope - 见 {@link PendingScope}
 * @param request - 见 {@link DepartureRequest}
 * @returns 要先问远端还有哪些时为 `undefined`；问过一次之后不会再要
 */
export async function settleDepartures(
  scope: PendingScope,
  { departed, pending, own, remaining }: DepartureRequest
): Promise<Departures | undefined> {
  const remains = ({ entityId }: RemoteChange): boolean => remaining?.has(String(entityId)) ?? false;
  const isTouched = (change: RemoteChange): boolean => pending.has(getAiaoRxChangeKey(change));
  // 是本机自己推的那条让它离开的：没推的都在它之后，没有要裁决的
  const leaving = departed.filter(change => !isTouched(change) || !(own.includes(change) || remains(change)));
  const deleted = leaving.filter(change => !remains(change));
  if (remaining) return { deleted, leaving };
  const planned = createEmptyActions();
  for (const change of deleted) planned.deletes.set(getAiaoRxChangeKey(change), { patch: null, inversePatch: null });
  return deleted.some(isTouched) || (await hasOccupiedParents(scope, planned)) ? undefined : { deleted, leaving };
}
