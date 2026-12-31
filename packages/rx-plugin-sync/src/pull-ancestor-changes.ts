import { type AiaoRxAdapterRemoteBase, type RemoteChange, type RuleGroup } from '@aiao/rx';
/**
 * 一个仓库跨祖先分支拉取变更所需的全部参数。
 */
export interface AncestorPullRequest {
  /** 仓库命名空间 */
  namespace: string;

  /** 实体名 */
  entity: string;

  /** 水位线：只拉 id 大于它的变更 */
  sinceId: number;

  /** 本轮最多消费多少条 */
  limit: number;

  /** 行级过滤条件，`SyncType.Filter` 用；批量路径不支持，故为可选 */
  filter?: RuleGroup;
}

/**
 * 读一条分支上 id 大于 `sinceId` 的变更：按 id 递增，至多一页。
 */
export type BranchChangeReader = (branchId: string, sinceId: number) => Promise<RemoteChange[]>;

/** 几段变更合成一段：按 id 递增，至多 `limit` 条 */
const mergeById = (segments: readonly RemoteChange[][], limit: number): RemoteChange[] =>
  segments
    .flat()
    .sort((left, right) => left.id - right.id)
    .slice(0, limit);

/**
 * 逐分支读出血缘上的下一页变更，合并成一条按 id 递增、长度不超过 `limit` 的序列。
 *
 * @param readBranch - 读一条分支的下一页，页长与 `limit` 相同
 * @param sinceId - 水位线：只要 id 大于它的变更
 * @param limit - 这一页最多多少条
 * @param branchIds - 当前分支及其全部祖先，见 `getAncestorBranchIds`
 * @returns 合并、排序、截断后的变更序列；水位线推到末元素不会跨过任何一条分支上没交回的变更
 *
 * @remarks
 * **为什么合并后必须全局排序再截断。** 每个分支各自取满 `limit` 条，直接拼接会让
 * 某个分支的高 id 把共享水位线推过另一个分支尚未消费的低 id；那些变更此后都不再满足
 * `id > 水位线`，被永久跳过。排序后只消费前 `limit` 条，其余留给下一轮 ——
 * 调用方据 `length >= limit` 置 `hasMore` 继续循环。
 *
 * **为什么要补读。** 每条分支一次请求，各有各的快照：main 读完之后别人先后提交了 main 的 101 与 feature 的 102，
 * feature 再读就看到 102，而 101 不在任何一次应答里。所以第一轮只用来定页尾，没有读到页尾的分支
 * 从自己读到的地方再读一次，只收页尾以内的。
 *
 * **为什么补读一次就不漏。** 远端日志的 id 顺序就是提交顺序（参考 SQL 的 `rx_change_serialize_append` 触发器）：
 *
 * - 一条分支的应答里最大的 id 之前，这条分支上的变更都已提交，都在这次应答里；
 * - 页尾那条变更在第一轮里被读到过，补读在第一轮全部返回之后才发出，此时页尾之前的变更都已提交、都看得见；
 * - 被 `limit` 截断的应答不会落在页尾之前（它自己就有 `limit` 条），所以要补读的分支第一轮都已读空，
 *   补读只会带回这期间新提交的那几条。
 *
 * 补读看到的、页尾之后的变更不收：别的分支没有读到那么远，它们留给下一次拉取。
 *
 * **前提：** 后发的读取看得到先前读取看到过的提交。补读落到滞后的只读副本上时不成立，仍会漏，所以同步的读请求要走主库。
 *
 * 请求数：每条分支一次，加上没有读到页尾的分支各一次，至多 `2 × 分支数 - 1`；只有一条分支、或没有新变更时不补读。
 */
export async function pullLineagePage(
  readBranch: BranchChangeReader,
  sinceId: number,
  limit: number,
  branchIds: readonly string[]
): Promise<RemoteChange[]> {
  const branches = await Promise.all(
    branchIds.map(async branchId => {
      const changes = await readBranch(branchId, sinceId);
      return { branchId, changes, readTo: changes.at(-1)?.id ?? sinceId };
    })
  );
  const page = mergeById(
    branches.map(branch => branch.changes),
    limit
  );
  const pageEnd = page.at(-1)?.id ?? sinceId;

  const behind = branches.filter(branch => branch.readTo < pageEnd);
  const late = await Promise.all(behind.map(branch => readBranch(branch.branchId, branch.readTo)));
  const missed = late.flat().filter(change => change.id <= pageEnd);
  return mergeById([page, missed], limit);
}

/**
 * 跨祖先分支拉取**单个仓库**的远端变更，合并成一条按 id 递增、长度不超过 `limit` 的序列。
 *
 * @param remoteAdapter - 远端适配器
 * @param request - 仓库标识、水位线、批量大小与可选行级过滤
 * @param branchIds - 当前分支及其全部祖先，见 `getAncestorBranchIds`
 * @returns 合并、排序、截断后的变更序列
 *
 * @remarks
 * **为什么必须逐祖先分支拉。** 分支是 patch 模型，不是快照模型：建分支时只写
 * `parentId` + `fromChangeId`，一条变更都不复制。所以 feature 分支上可见的数据 =
 * 父分支在分叉点之前的变更 + feature 自己的变更，而父分支那些记录**物理上仍然
 * 归属 `branchId='main'`**。`pullChanges` 的 `branchId` 是精确匹配（见其接口契约），
 * 只传当前分支就永远收不到别人推到 main 的更新 —— 且不会自愈：切回 main 时水位线
 * 换成了 `${ns}:${entity}:main` 这条**另一个**记录，那段区间从此跳过。
 *
 * 几条分支怎么共用一条水位线而不漏，见 {@link pullLineagePage}。
 * 单分支（在 main 上）时只发一次请求，与逐祖先的写法结果一致，不额外分支判断。
 */
export async function pullAncestorBranchChanges(
  remoteAdapter: AiaoRxAdapterRemoteBase,
  request: AncestorPullRequest,
  branchIds: readonly string[]
): Promise<RemoteChange[]> {
  const { namespace, entity, sinceId, limit, filter } = request;
  const repositoryFilter = [`${namespace}:${entity}`];
  return pullLineagePage(
    (branchId, afterId) => remoteAdapter.pullChanges(afterId, limit, repositoryFilter, filter, branchId),
    sinceId,
    limit,
    branchIds
  );
}

/**
 * 从 `sinceId` 之后逐页拉到 `throughId` 为止（含）。
 *
 * @param pullPage - 读下一页
 * @param range - 起止 id 与页长
 * @returns 这一段的全部变更，按 id 递增
 */
export async function pullThrough(
  pullPage: (afterId: number) => Promise<RemoteChange[]>,
  range: { readonly sinceId: number; readonly throughId: number; readonly limit: number }
): Promise<RemoteChange[]> {
  const collected: RemoteChange[] = [];
  let afterId = range.sinceId;
  for (;;) {
    const page = await pullPage(afterId);
    collected.push(...page.filter(change => change.id <= range.throughId));
    const last = page.at(-1)?.id;
    if (last === undefined || page.length < range.limit || last >= range.throughId) return collected;
    afterId = last;
  }
}
