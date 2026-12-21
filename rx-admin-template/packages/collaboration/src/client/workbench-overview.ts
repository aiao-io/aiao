/**
 * 工作台的概览、搜索与命令面板共用的口径（ADMIN-US-247）：哪些实体出现（与侧栏同一口径）、实体页的地址与「待我审核」的条数。
 *
 * @remarks
 * 实体先过侧栏的命名空间（`app.config.json` 的 `visibleNamespaces`），再过功能权限表与所需权限的声明（ADMIN-US-242，C08）：实体菜单对
 * 当前角色不可见时，同一实体的搜索结果、命令面板里的记录与统计卡都不出现。这是界面层过滤，数据仍在本机，不是数据隔离。
 */
import { getEntityMetadata, type EntityType } from '@aiao/rx';
import type { SpaceAccessDeclarations, SpaceGrants } from '../space-features.js';
import type { ReviewInbox } from './controller.js';
import { spaceEntityMenuPrefix, spaceMenuVisible, workbenchPath } from './space-directory.js';

/** 工作台里出现的一个实体：命名空间、实体名、实体定义里的显示名与工作台副本里注册的实体类（克隆体）。 */
export interface WorkbenchEntity {
  readonly namespace: string;
  readonly name: string;
  readonly displayName: string;
  readonly type: EntityType;
}

/** 宿主应用交给协作界面的实体可见范围：侧栏列出的命名空间与所需权限的声明（三端的 `app.config.json`）。 */
export interface WorkbenchEntityVisibility {
  /** 侧栏列出的命名空间（`visibleNamespaces`） */
  readonly namespaces: readonly string[];
  /** 所需权限的声明（`spaceAccess`，ADMIN-US-242 AC#6） */
  readonly access: SpaceAccessDeclarations;
}

/**
 * 工作台副本里注册的实体中，侧栏会列出的那些：命名空间在可见范围里、实体菜单对当前授权可见；按命名空间与名称排序（与侧栏相同）。
 *
 * @param entities - 工作台副本注册的实体类（`rx.config.entities`）
 * @param visibility - 可见范围
 * @param grants - 我在工作台的授权
 * @returns 出现的实体
 */
export function visibleWorkbenchEntities(
  entities: readonly EntityType[],
  visibility: WorkbenchEntityVisibility,
  grants: SpaceGrants
): WorkbenchEntity[] {
  return entities
    .map(type => ({ type, meta: getEntityMetadata(type) }))
    .filter(({ meta }) => visibility.namespaces.includes(meta.namespace))
    .filter(({ meta }) =>
      spaceMenuVisible(`${spaceEntityMenuPrefix}${meta.namespace}/${meta.name}`, grants, visibility.access)
    )
    .map(({ type, meta }) => ({
      namespace: meta.namespace,
      name: meta.name,
      displayName: meta.displayName ?? meta.name,
      type
    }))
    .sort((a, b) => a.namespace.localeCompare(b.namespace) || a.name.localeCompare(b.name));
}

/**
 * 实体在工作台里的页面地址（站点根下）。
 *
 * @param entity - 实体
 * @returns 站点根下的地址，如 `/entities/<命名空间>/<实体名>`
 */
export function entityPagePath(entity: Pick<WorkbenchEntity, 'namespace' | 'name'>): string {
  return workbenchPath(`entities/${entity.namespace}/${entity.name}`);
}

/**
 * 待我审核的变更请求条数（ADMIN-US-265 起取变更请求收件箱）：平台命令入口的收件箱（口径是契约 C07，由 Admin 扩展的 `reviewInbox` 钩子裁决），
 * 与变更请求页的「待我审核」分组、铃铛的「待我审核」筛选同一份口径（有审批阶段时按审核资格、排除名单与最近一次结论；无需审核时是持有合并权的
 * 成员等着合并的）。还没读到时为 null；离线时是上次读到的值。
 *
 * @param inbox - 控制器上的待我审核（{@link ReviewInbox}）
 * @returns 条数；还没读到为 null
 */
export function pendingReviewCount(inbox: Pick<ReviewInbox, 'ids'> | null): number | null {
  return inbox === null ? null : inbox.ids.length;
}
