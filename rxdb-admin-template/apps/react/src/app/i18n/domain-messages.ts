/**
 * 应用的业务词条目录：「资产管理」「项目管理」两组业务在工作台里的导航分组名与实体显示名，中英文各一份。
 *
 * 中文目录是键的来源，英文目录用 `Record<keyof typeof 中文目录, string>` 与它逐键对齐，单边加键或漏键在编译期就报错。
 * 两类目录注册进不同的命名空间（见 `workbench-i18n.ts`）：`nav.*` 进应用自己的 `workbench` 命名空间，`entity.*` 进 `rxdb-model`
 * 命名空间。接入新的一组业务时两类都要补（产品 README「接入一组新业务」）；三端各有一份同名文件，内容保持一致。
 */

/**
 * 导航分组名的中文目录（`workbench` 命名空间）。
 *
 * 键约定：`nav.<namespace>`，`<namespace>` 是业务实体的命名空间（`assets`、`planning`、`catalog`），值是工作台侧栏里该命名空间那一组的名称，
 * 由 `shell/workbench-menu` 的实体分组按 `labelKey` 读取。
 */
export const domainZhMessages = {
  'nav.assets': '资产管理',
  'nav.planning': '项目管理',
  'nav.catalog': '商品管理'
};

/** 与 {@link domainZhMessages} 逐键对齐的英文导航分组名目录。 */
export const domainEnMessages: Record<keyof typeof domainZhMessages, string> = {
  'nav.assets': 'Asset management',
  'nav.planning': 'Project management',
  'nav.catalog': 'Catalog'
};

/**
 * 实体显示名的中文目录（`rxdb-model` 命名空间）：实体、属性与关系的显示标签都在这里。
 *
 * 键约定（与 `entities/entity-labels.spec.ts` 的完整性门禁一致，该门禁逐键核对每个可见实体）：
 * - 实体：`entity.<namespace>.<name>.displayName`
 * - 属性与计算属性：`entity.<namespace>.<name>.property.<field>`；`id`、`createdAt`、`updatedAt`、`createdBy`、`updatedBy` 这些系统字段
 *   不在此列，标签由 `rxdb-model` 内置的通用词条提供
 * - 关系：`entity.<namespace>.<name>.relation.<relation>`；外键列 `xxxId` 的标签取对应关系的键，不单独占键
 *
 * 这些键只控制显示，实体与字段的标识和记录值不变。目录缺键时 `entities/entity-labels.ts` 回退到元数据声明的名称，漏键不会报错，
 * 由上面那条门禁拦下。
 */
export const domainModelZhMessages = {
  'entity.assets.AssetCategory.displayName': '资产分类',
  'entity.assets.AssetCategory.property.name': '分类名',
  'entity.assets.AssetCategory.property.description': '说明',
  'entity.assets.AssetCategory.relation.assets': '资产',
  'entity.assets.Asset.displayName': '资产',
  'entity.assets.Asset.property.name': '名称',
  'entity.assets.Asset.property.status': '状态',
  'entity.assets.Asset.property.purchasePrice': '购入价',
  'entity.assets.Asset.property.purchaseDate': '购入日期',
  'entity.assets.Asset.relation.category': '分类',
  'entity.assets.Asset.relation.events': '维护记录',
  'entity.assets.AssetEvent.displayName': '维护记录',
  'entity.assets.AssetEvent.property.summary': '事项',
  'entity.assets.AssetEvent.property.cost': '费用',
  'entity.assets.AssetEvent.property.happenedAt': '日期',
  'entity.assets.AssetEvent.relation.asset': '所属资产',
  'entity.planning.Project.displayName': '项目',
  'entity.planning.Project.property.name': '项目名',
  'entity.planning.Project.property.active': '进行中',
  'entity.planning.Project.relation.milestones': '里程碑',
  'entity.planning.Milestone.displayName': '里程碑',
  'entity.planning.Milestone.property.name': '名称',
  'entity.planning.Milestone.property.points': '点数',
  'entity.planning.Milestone.property.due': '截止',
  'entity.planning.Milestone.relation.project': '项目',
  'entity.catalog.CatalogItem.displayName': '商品',
  'entity.catalog.CatalogItem.property.name': '名称',
  'entity.catalog.CatalogItem.property.category': '分类',
  'entity.catalog.CatalogItem.property.price': '售价',
  'entity.catalog.CatalogItem.property.cost': '成本价',
  'entity.catalog.CatalogItem.property.visibility': '可见范围'
};

/** 与 {@link domainModelZhMessages} 逐键对齐的英文实体显示名目录。 */
export const domainModelEnMessages: Record<keyof typeof domainModelZhMessages, string> = {
  'entity.assets.AssetCategory.displayName': 'Asset categories',
  'entity.assets.AssetCategory.property.name': 'Category name',
  'entity.assets.AssetCategory.property.description': 'Description',
  'entity.assets.AssetCategory.relation.assets': 'Assets',
  'entity.assets.Asset.displayName': 'Assets',
  'entity.assets.Asset.property.name': 'Name',
  'entity.assets.Asset.property.status': 'Status',
  'entity.assets.Asset.property.purchasePrice': 'Purchase price',
  'entity.assets.Asset.property.purchaseDate': 'Purchase date',
  'entity.assets.Asset.relation.category': 'Category',
  'entity.assets.Asset.relation.events': 'Maintenance records',
  'entity.assets.AssetEvent.displayName': 'Maintenance records',
  'entity.assets.AssetEvent.property.summary': 'Summary',
  'entity.assets.AssetEvent.property.cost': 'Cost',
  'entity.assets.AssetEvent.property.happenedAt': 'Date',
  'entity.assets.AssetEvent.relation.asset': 'Asset',
  'entity.planning.Project.displayName': 'Projects',
  'entity.planning.Project.property.name': 'Project name',
  'entity.planning.Project.property.active': 'Active',
  'entity.planning.Project.relation.milestones': 'Milestones',
  'entity.planning.Milestone.displayName': 'Milestones',
  'entity.planning.Milestone.property.name': 'Name',
  'entity.planning.Milestone.property.points': 'Points',
  'entity.planning.Milestone.property.due': 'Due date',
  'entity.planning.Milestone.relation.project': 'Project',
  'entity.catalog.CatalogItem.displayName': 'Products',
  'entity.catalog.CatalogItem.property.name': 'Name',
  'entity.catalog.CatalogItem.property.category': 'Category',
  'entity.catalog.CatalogItem.property.price': 'Price',
  'entity.catalog.CatalogItem.property.cost': 'Cost',
  'entity.catalog.CatalogItem.property.visibility': 'Visibility'
};
