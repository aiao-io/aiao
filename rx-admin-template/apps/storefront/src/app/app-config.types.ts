/** 某个界面语言下替换的品牌文案。 */
export interface StorefrontLocaleConfig {
  readonly brandTitle: string;
  readonly description: string;
  readonly title: string;
}

/**
 * 用户端的应用配置（`app.config.json`）：构建与运行时共用。
 *
 * @remarks
 * Supabase 地址与公开密钥不在这里：用户端在运行时从 {@link StorefrontConfig.configPath} 读公开配置，来源与管理端相同
 * （协作服务的 `/collaboration-api/config`，ADMIN-US-283 技术笔记「公开配置」），协作服务上别的都不用。公开目录的版本清单与共享快照
 * （{@link StorefrontConfig.catalogPath}，US-248）来自商城服务（`packages/shop-server`，ADMIN-US-293）。
 */
export interface StorefrontConfig {
  /** 顶栏的品牌名（中文）。 */
  readonly brandTitle: string;
  /** 商城服务上公开目录的版本清单与共享快照的地址前缀（站点根之下的绝对路径，US-248）：`<前缀>/manifest`、`<前缀>/snapshot?backend=&version=&limit=`。 */
  readonly catalogPath: string;
  /** 公开配置的地址（站点根之下的绝对路径）。 */
  readonly configPath: string;
  /** 页面描述（中文）。 */
  readonly description: string;
  /** 其他界面语言的品牌文案。 */
  readonly locales: { readonly en: StorefrontLocaleConfig };
  /** 本机存储（`localStorage`）键的前缀：与管理端的键互不重叠，同源部署时两边的登录与缓存互不顶替。 */
  readonly storagePrefix: string;
  /** 页面可见时定时自动同步的周期（秒）。 */
  readonly syncIntervalSeconds: number;
  /** 页面标题（中文）。 */
  readonly title: string;
  /** 用户库的基础名：库名另带账号身份的摘要，换一个账号就是另一个库。 */
  readonly userDbName: string;
  /** 访客库的库名：固定，不绑定账号。 */
  readonly visitorDbName: string;
}
