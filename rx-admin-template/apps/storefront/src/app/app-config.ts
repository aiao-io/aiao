import config from '../../app.config.json' with { type: 'json' };
import type { StorefrontConfig } from './app-config.types';

export type { StorefrontConfig, StorefrontLocaleConfig } from './app-config.types';

/** 用户端的应用配置：构建与浏览器运行时共用。 */
export const appConfig: StorefrontConfig = config;

/** 仅在全栈用例构建中记录同步时机。 */
export const traceSync = undefined;
