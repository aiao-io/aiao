import config from '../../app.config.json' with { type: 'json' };
import type { AppConfig } from './app-config.types';

export type { AppConfig, AppLocaleConfig, SpaceAccessConfig } from './app-config.types';

/** 构建阶段与浏览器运行时共用的应用配置。 */
export const appConfig: AppConfig = config;
