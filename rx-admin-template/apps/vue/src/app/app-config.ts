import config from '../../app.config.json' with { type: 'json' };

/** 某种语言下的应用标识文案。 */
export interface AppLocaleConfig {
  readonly title: string;
  readonly description: string;
  readonly brandTitle: string;
}

/**
 * 工作台菜单与路由的所需权限声明（ADMIN-US-242 AC#6）：键是「`<命名空间>/<实体名>`」（实体菜单与工作台实体页）或登记进工作台的
 * 自定义页面的菜单标识，值是对象，本故事只定义 `requires`（所需权限数组）。声明只作用于工作台的菜单与路由，既不隔离读取也不阻止写入，
 * 不是数据隔离（见 README）。
 */
export type SpaceAccessConfig = Readonly<Record<string, { readonly requires: readonly string[] }>>;

/** 应用模板的品牌、持久化隔离与实体可见性配置。 */
export interface AppConfig {
  readonly title: string;
  readonly description: string;
  readonly brandTitle: string;
  readonly dbName: string;
  readonly storagePrefix: string;
  readonly visibleNamespaces: readonly string[];
  /** 应用标识的翻译；未配置时沿用原标识。 */
  readonly locales?: Readonly<Record<string, AppLocaleConfig>>;
  /**
   * 所需权限的声明（可选，默认模板不声明）：在 `entities/workbench-entities.ts` 派生工作台实体清单处、任何库建库之前校验，
   * 有误时应用启动即报错并指出是哪一项。三端的声明必须逐项相同（协作包的契约测试核对）。
   */
  readonly spaceAccess?: SpaceAccessConfig;
  /**
   * 长期未推送提醒的阈值天数（ADMIN-US-234 AC#8，可选，缺省 7）：工作台有修改保存后超过这个天数还没推送时，打开应用提示一次、
   * 「我的修改」页常驻提醒。由二次开发者在这里调整，终端用户不能改。
   */
  readonly staleUnpushedDays?: number;
}

/** 构建阶段与浏览器运行时共用的应用配置。 */
export const appConfig: AppConfig = config;
