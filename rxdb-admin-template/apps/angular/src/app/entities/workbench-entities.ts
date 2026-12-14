import { validateWorkbenchDeclarations, validateWorkbenchPages } from '@rxdb-admin-template/collaboration/auth';
import { appConfig } from '../app-config';
import { SPACE_PAGES } from '../space-pages';
import { ASSET_ENTITIES } from './asset-entities';
import { CATALOG_ENTITIES } from './catalog-entities';
import { visibleEntityEntries } from './entity-registry';
import { PLANNING_ENTITIES } from './planning-entities';

/** 注册的实体（注册顺序：被引用的实体在前），校验通过之后才以 {@link ENTITIES} 导出。 */
const REGISTERED = [...ASSET_ENTITIES, ...PLANNING_ENTITIES, ...CATALOG_ENTITIES] as const;

/**
 * 工作台的数据模式编号（ADMIN-US-246）：打进三端产物，运行时与工作台登记的编号比较（应用较新时只能浏览，较旧时停拉取）。
 *
 * @remarks 三端这个文件逐字相同。改了注册清单里实体的结构（新增实体、收紧约束）就把它加一，再跑
 * `pnpm nx run rxdb-admin-template:schema-manifest` 重新生成 `schema/collaboration-schema.json` 并在指纹表追加一行；
 * 内容变了而编号没提高、删实体或字段、给已有实体加字段、改字段的取值类型时生成命令与 `schema-manifest.spec.ts` 都失败。
 */
export const WORKBENCH_SCHEMA_VERSION = 3;

validateWorkbenchPages(SPACE_PAGES);

/** 所需权限声明可以指向的东西：工作台实体（`<命名空间>/<实体名>`）与登记进工作台的自定义页面的菜单标识。 */
export const WORKBENCH_ACCESS_TARGETS = {
  entities: visibleEntityEntries(REGISTERED).map(entry => `${entry.namespace}/${entry.name}`),
  pages: SPACE_PAGES.map(page => page.menu.key)
};

/**
 * 工作台声明的启动期校验（ADMIN-US-242 AC#6、ADMIN-US-246 AC#2）：在注册清单的导出处、任何库建库之前执行——注册的实体含
 * 提交通道放不下的字段（JSON、数组、键值、大整数、二进制）、加密字段或指向未注册实体的单值关联时，以及 `app.config.json` 的
 * `spaceAccess` 指向不存在的实体或登记的页面、权限名不在六项之内时，应用启动即报错并指出是哪一项，不带着错误配置继续运行。
 */
export const SPACE_ACCESS = validateWorkbenchDeclarations(REGISTERED, appConfig.spaceAccess, WORKBENCH_ACCESS_TARGETS);

/**
 * 注册清单：工作台实体的唯一声明（ADMIN-US-246），注册即进工作台，没有「仅本机」。资产样例、planning 夹具（ADMIN-US-101）与商品（ADMIN-US-282，数据模式编号 3）。
 *
 * @remarks 工作台副本（`rxdb/team-database.ts`）注册的实体、数据模式清单 `schema/collaboration-schema.json`（三端
 * `schema-manifest.spec.ts` 核对）、工作台侧栏的实体菜单与概览的统计卡都从这份清单派生（本机工作台库已下线，ADMIN-US-267）。
 * 导航只给出 `app.config.json` 的 `visibleNamespaces` 里的命名空间，按命名空间与名称排序（见 `entity-registry.ts`）。
 * 接入一组新业务见产品 README「接入一组新业务」。
 */
export const ENTITIES = REGISTERED;
