import { appConfig as baseConfig, type AppConfig, type SpaceAccessConfig } from '../app/app-config';
import { E2E_FIXTURE_MODE, e2eStaleDays, type E2EFixtureMode } from './fixture-mode';
import fixtureAccess from './space-access.json' with { type: 'json' };

export type { AppConfig, AppLocaleConfig, SpaceAccessConfig } from '../app/app-config';

/**
 * 夹具的三种所需权限声明（与正式配置一样写在 JSON 里，`space-access.json`）：为实体菜单「里程碑」与登记的自定义页面各声明合并权；声明指向不存在的实体；声明里有六项之外的权限名
 * （后两种让启动期校验报错）。
 */
const declarations = fixtureAccess as unknown as Readonly<Record<E2EFixtureMode, SpaceAccessConfig>>;

/** 用例写进开关的长期未推送阈值（ADMIN-US-234 AC#8）：没写时为 null，沿用 `app.config.json`。 */
const staleDays = e2eStaleDays();

/**
 * 用例构建里替换 `app/app-config.ts` 的夹具：夹具开关打开时在 `app.config.json` 的 `spaceAccess` 上叠加夹具的声明（ADMIN-US-242 AC#6；订单页的声明保留），
 * 阈值开关写了天数时换掉 `staleUnpushedDays`（ADMIN-US-234 AC#8）；开关都没打开时就是 `app.config.json` 本身。
 */
export const appConfig: AppConfig = {
  ...baseConfig,
  ...(E2E_FIXTURE_MODE !== null && { spaceAccess: { ...baseConfig.spaceAccess, ...declarations[E2E_FIXTURE_MODE] } }),
  ...(staleDays !== null && { staleUnpushedDays: staleDays })
};
