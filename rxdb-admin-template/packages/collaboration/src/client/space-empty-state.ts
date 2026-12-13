/**
 * 工作台实体页的空态（ADMIN-US-240 AC#2）：三端实体页只在只读成员（缺编辑权）时，在该实体一条记录都没有的情况下于列表上方渲染
 * 产品空态（标识 `space-empty-state`），编辑者空态由列表内置引导承担（平台 `EntityList` 自己的「暂无数据」与「+ 新增」说明）。
 * 判定在这里，三端只按结果渲染各自的原生元素、词条在各端的 `i18n/page-messages.ts`。
 *
 * @remarks
 * 记录数用该实体不带条件的计数（三端 rxdb 绑定的 `useCount`），所以因筛选而没有结果时不出现。有没有编辑权读功能权限表的「写数据」
 * 一行；授权未知时三端页面不挂载空态（平台另有「还没取到授权」的提示条），也不把它当成只读成员。「从本机数据导入…」随 D-28 移除。
 * React 不使用 `canAdd=true` 分支（编辑者渲染不到这里），helper 逻辑不改。
 */
import { spaceFeatureState } from '../space-features.js';
import { locationGrants, type ShellLocation } from './shell-location.js';

/** 空态的内容：能不能新增（文字指向列表的「+ 新增」）。 */
export interface SpaceEmptyState {
  /** 有编辑权：写明可以用列表的「+ 新增」录入；没有时写明有编辑权的成员可以添加 */
  readonly canAdd: boolean;
}

/**
 * 工作台实体页此刻要不要空态、是哪一种。
 *
 * @param here - 外壳的位置信号（不在工作台里时没有空态）
 * @param total - 该实体不带条件的记录数；还没数完时为 null
 * @returns 空态；不需要时为 null
 */
export function spaceEmptyState(here: ShellLocation, total: number | null): SpaceEmptyState | null {
  if (here.kind !== 'space' || total !== 0) return null;
  return { canAdd: spaceFeatureState('write', locationGrants(here)).state === 'available' };
}
