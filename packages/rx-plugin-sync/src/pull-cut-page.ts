/**
 * @packageDocumentation
 * 一页截在了几条挨着的变更中间：连后面的一起写。
 *
 * @remarks
 * 拉取按条数分页，每页各自落库。只看前一半，未必站得住：
 *
 * - 放进去的东西到了，它的父行重新建的那一条还在后面，见 `pending-parents.ts`；
 * - 从删掉的父行里挪走的行，重新建的那一条到了，挪走的那一条还在后面，见 `pending-fit.ts`；
 * - 别人放的东西到了，它的父行本机早已删掉、推了上去，连带删掉它的那一条还在后面。
 *
 * 写下去撞约束、整页回滚，水位不动，下一次又截在同一个地方，这台设备从此拉不下来。新设备从头拉起，每一处都要过一遍。
 *
 * 还有两种不报错：本机推上去的东西跟着父行没了，见 {@link leavesOwnBehind}；这一页刚写的行跟着父行没了，
 * 见 `pending-children.ts` 的 `takesWrittenAlong`。
 *
 * 连后面的放进同一个事务，中间的样子就不出现。
 */
import { AiaoRxError, repositoryKey, type AiaoRxChange, type IRepository, type RemoteChange } from '@aiao/rx';
import type { DependencyGraph } from './dependency-graph.js';
import { finalRows, rowKey } from './pull-cycle.js';
import type { EndangeredRow } from './pull-departures.js';

/** 最多几页并成一页。真有约束过不去的，拉多少都一样，不把远端的历史全搬进内存 */
export const MAX_JOINED_PAGES = 16;

/** 一页的一次落库 */
export interface PageAttempt {
  /** 几页并成了这一页 */
  readonly pages: number;
  /** 还能不能再并上后面的 */
  readonly canGrow: boolean;
  /** 开始写之前记下后面还有没有，提交之后清掉：为真时写不下去，可能只是截在了中间 */
  cut: boolean;
}

/** @param pages - 见 {@link PageAttempt.pages} */
export const pageAttempt = (pages: number): PageAttempt => ({ pages, canGrow: pages < MAX_JOINED_PAGES, cut: false });

/**
 * 等一页写完
 *
 * @param attempt - 写的这一次
 * @param written - 写的结果
 * @returns 写不下去、又可能只是截在了中间时为 `undefined`
 * @throws 别的写不下去，原样抛出
 */
export async function settlePage<T>(attempt: PageAttempt, written: Promise<T>): Promise<T | undefined> {
  try {
    return await written;
  } catch (error) {
    if (!attempt.cut || !attempt.canGrow) throw error;
    return undefined;
  }
}

/**
 * 事务开始之后才看出这一页截在了中间：整页回滚，连后面的一起重来
 *
 * @param attempt - 写的这一次；后面还有、还能再并上的才能这样
 * @throws 总是抛出，由 {@link settlePage} 接住
 */
export function rejoinPage(attempt: PageAttempt): never {
  attempt.cut = true;
  throw new AiaoRxError('Internal error: a page cut between a recreated row and its parent cannot be written alone');
}

/**
 * 写一页；截在了中间的，连后面的一起重来，每次加倍
 *
 * @param apply - 拉这么多页、写一次。`canGrow` 时可以交回 `undefined`：这一页不能单独写
 * @returns `apply` 写成的结果
 * @throws 后面没有了，或者并到 {@link MAX_JOINED_PAGES} 页还写不下去：`apply` 的错误
 */
export async function applyWholePage<T>(apply: (attempt: PageAttempt) => Promise<T | undefined>): Promise<T> {
  for (let pages = 1; ; pages *= 2) {
    const attempt = pageAttempt(pages);
    const result = await settlePage(attempt, apply(attempt));
    if (result !== undefined) return result;
  }
}

/** {@link leavesOwnBehind} 的入参 */
export interface CutPage {
  readonly graph: DependencyGraph;
  /** 这一页的变更 */
  readonly changes: readonly RemoteChange[];
  /** 这一页拉到哪个远端 id 为止 */
  readonly through: number;
  /** 当前分支及其全部祖先 */
  readonly branchIds: readonly string[];
  readonly clientId: string | undefined;
  readonly changeRepo: Pick<IRepository<typeof AiaoRxChange>, 'find'>;
  /** 会跟着这一页要删的行一起没的本地行 */
  readonly endangered: () => Promise<readonly Pick<EndangeredRow, 'key'>[]>;
}

/** 这些变更把东西放进了哪些行里，键同 {@link rowKey} */
function parentsIn(graph: DependencyGraph, changes: readonly AiaoRxChange[]): ReadonlySet<string> {
  const parents = new Set<string>();
  for (const change of changes) {
    for (const { to, referencedIdProperty } of graph.get(repositoryKey(change))?.foreignKeys ?? []) {
      const id: unknown = referencedIdProperty && Reflect.get(change.patch ?? {}, referencedIdProperty);
      if (id !== null && id !== undefined) parents.add(rowKey(to.namespace, to.entity, String(id)));
    }
  }
  return parents;
}

/**
 * 这一页要删的行里，有没有本机推上去的东西，而且排在这一页后面
 *
 * @param page - 见 {@link CutPage}
 *
 * @remarks
 * 远端收下了它们，说明父行那时已经重新建过，只是还没拉到。单独写这一页，它们在本地跟着父行没了，或者外键被置空；
 * 自己推的变更拉到了也不写，就再也回不来，远端和别的设备上却都在。
 */
export async function leavesOwnBehind(page: CutPage): Promise<boolean> {
  const { graph, changes, through, branchIds, changeRepo, endangered } = page;
  // 自己推的删除拉到了也不写，连累不到谁
  if (!changes.some(({ type, clientId }) => type === 'DELETE' && clientId !== page.clientId)) return false;
  const pushed = await changeRepo.find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'branchId', operator: 'in', value: [...branchIds] },
        { field: 'remoteId', operator: '>', value: through },
        { field: 'type', operator: 'in', value: ['INSERT', 'UPDATE'] }
      ]
    }
  });
  if (pushed.length === 0) return false;
  const parents = parentsIn(graph, pushed);
  const deleted = [...finalRows(changes)].filter(([, row]) => row.deleted);
  if (deleted.some(([key]) => parents.has(key))) return true;
  // 外键不指着编号的，变更里看不出父行是哪一行；它们自己跟着没了，看得出来
  const own = new Set(pushed.map(({ namespace, entity, entityId }) => rowKey(namespace, entity, String(entityId))));
  return (await endangered()).some(({ key }) => parents.has(key) || own.has(key));
}
