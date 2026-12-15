/**
 * @fileoverview 树查询的 UPDATE 事件合并
 *
 * 四个任务类型全部走真增量：`parentId` 变更导致的树重组、where 命中翻转、字段值变化，
 * 都由 {@link handleFindDescendantsUpdate} 等四个处理器在本地算清。
 * 增量所需的判定原语（分类、外部更新落盘、过期事件）取自核心公开面，不复刻。
 */
import {
  AiaoRxEntityLocalUpdatedEventData,
  EntityType,
  prepareIncrementalUpdate,
  queryNeedRefreshUpdate,
  QueryTask,
  RefreshMatchRules
} from '@aiao/rx';
import { TREE_QUERY_TYPES } from '../constants.js';
import { FindTreeOptions } from '../repository/tree-repository.interface.js';
import {
  handleCountAncestorsUpdate,
  handleCountDescendantsUpdate,
  handleFindAncestorsUpdate,
  handleFindDescendantsUpdate
} from './merge-update-tree.js';
import { get_tree_parent_id, hasTreeParentChanged } from './query-tree.utils.js';

/**
 * 树查询在 where / orderBy 之外还读的列：父列决定节点挂在哪、在不在子树里。
 *
 * @remarks
 * 交给核心门控一起查完整性。冷缓存的稀疏补丁不带它时，`get_tree_parent_id` 把缺失读成
 * `null`，节点被当成根、判成「不是后代」，新匹配的子节点永远进不了结果。
 */
const TREE_READ_FIELDS = ['parentId'];

/**
 * 重新计算查询结果（JS 增量更新）
 *
 * @param task 查询任务
 * @param data 本任务实体类型的更新事件，不含同批的关系实体事件
 */
const _recalculate = <T extends EntityType>(task: QueryTask<T>, data: AiaoRxEntityLocalUpdatedEventData<T>[]) => {
  const { cache, classification } = prepareIncrementalUpdate(task, data);

  switch (task.type) {
    case 'findDescendants':
      handleFindDescendantsUpdate(task, data, classification, cache);
      break;

    case 'findAncestors':
      handleFindAncestorsUpdate(task, data, classification, cache);
      break;

    case 'countDescendants':
      handleCountDescendantsUpdate(task, data, classification, cache);
      break;

    case 'countAncestors':
      handleCountAncestorsUpdate(task, data, classification, cache);
      break;
  }
};

/**
 * 查全树、且带 where 或 level 时，本批有节点跨进或跨出根层
 *
 * @param task 查询任务
 * @param entities 本批更新事件
 * @returns `true` 时整体回 SQL
 *
 * @remarks
 * 查全树的基准成员是全部根（见 `query-tree.utils.ts` 的 `isTreeBaseMember`），不过 where 也不过 level。
 * 节点改父挂到根上，它连同名下匹配 where 的子树一起进结果、子树深度整体上移；从根上挂到别处，
 * 不匹配 where 就连同整棵子树出结果，匹配则子树深度整体下移。下面的规则与处理器只按 where 判，
 * 看不见基准成员这一维，进出的子树也不在本批事件里，本地补不全。
 *
 * 不带 where 也不带 level 时全树每个节点都在结果里、深度不设限，跨根层只是挪了位置，处理器算得清，
 * 不必回 SQL。指定了 `entityId` 时基准成员恒为目标自己，改父改不了它的身份。
 */
const crossesFilteredTreeRoots = <T extends EntityType>(
  task: QueryTask<T>,
  entities: AiaoRxEntityLocalUpdatedEventData<T>[]
): boolean => {
  const { entityId, where, level } = task.options as FindTreeOptions<T>;
  if (entityId !== null && entityId !== undefined) return false;
  if (!where && level === undefined) return false;
  return entities.some(
    event =>
      hasTreeParentChanged(event) &&
      (get_tree_parent_id(event.patch) === null || get_tree_parent_id(event.inversePatch) === null)
  );
};

/**
 * 处理树查询 UPDATE 事件的缓存合并
 *
 * @param task 查询任务
 * @param entities 更新的实体事件数据
 */
export const merge_update = <T extends EntityType>(
  task: QueryTask<T>,
  entities: AiaoRxEntityLocalUpdatedEventData<T>[]
) => {
  if (!TREE_QUERY_TYPES.has(task.type)) return;

  // 与 merge_create 的同款守卫：首个权威结果尚未落地时不做增量——此刻 resultEntitySet
  // 还是空的，增量合并会把事件负载当成完整结果发射。交给 `refresh()` 而不是直接 `return`：
  // runner 的快照可能取自更新提交之前，直接丢弃会让这次更新在活查询里永远缺席。
  if (task.result === undefined) {
    task.refresh();
    return;
  }

  // `findAncestors` 的结果就是一条祖先链。链上任一节点改父，整条链都要重算，
  // 而新链上方那些节点从未进过结果集、也不在本批事件里，本地只能摘不能补。
  //
  // 这一层必须放在 `queryNeedRefreshUpdate` 之前：链上某个**不匹配 where**、
  // 因而不在结果集里的中间节点改父，同样会让它上方匹配 where 的祖先整体进出结果，
  // 但它既不满足 `result_contains` 也不满足 `match_where`，连 recalculate 的门都进不来。
  // {@link handleFindAncestorsUpdate} 开头按同一条规则（同一个 `hasTreeParentChanged`）
  // 再判一次，是为了让处理器脱离本调用方也成立，不是兜底：两处判的是同一条规则。
  if (task.type === 'findAncestors' && entities.some(hasTreeParentChanged)) {
    task.refresh();
    return;
  }

  if (crossesFilteredTreeRoots(task, entities)) {
    task.refresh();
    return;
  }

  const refresh_rules: RefreshMatchRules = [];
  const recalculate_rules: RefreshMatchRules = [];

  switch (task.type) {
    case 'findDescendants':
      // 处理 parentId 变化导致的树形结构重组
      // result_contains: 更新的实体在当前结果中
      // match_where: 更新后匹配条件的实体
      // match_where_before: 更新前匹配条件的实体
      // not_match_relation_where: 关系实体没有变更时才能使用 JS 更新
      recalculate_rules.push(
        ['result_contains', 'not_match_relation_where'],
        ['match_where', 'not_match_relation_where'],
        ['match_where_before', 'not_match_relation_where']
      );
      refresh_rules.push(['match_relation_where']);
      break;

    case 'findAncestors':
      // result_contains: 更新的实体在当前结果中
      // match_where: 更新后匹配条件的实体
      // not_match_relation_where: 关系实体没有变更时才能使用 JS 更新
      recalculate_rules.push(
        ['result_contains', 'not_match_relation_where'],
        ['match_where', 'not_match_relation_where']
      );
      refresh_rules.push(['match_relation_where']);
      break;

    case 'countDescendants':
    case 'countAncestors':
      // match_where: 更新后匹配条件的实体
      // match_where_before: 更新前匹配条件的实体
      // not_match_relation_where: 关系实体没有变更时才能使用 JS 更新
      recalculate_rules.push(
        ['match_where', 'not_match_relation_where'],
        ['match_where_before', 'not_match_relation_where']
      );
      refresh_rules.push(['match_relation_where']);
      break;
  }

  const result = queryNeedRefreshUpdate(task, entities, refresh_rules, recalculate_rules, TREE_READ_FIELDS);

  if (result.refresh) {
    task.refresh();
  } else if (result.recalculate) {
    _recalculate(task, result.current_entities);
  }
};
