import type { Plugin } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';

/**
 * `build-no-search` 构建的插件清单：不装搜索插件（US-540 AC#12），其余与 `board-plugins.ts` 相同。
 */
export const BOARD_PLUGINS: readonly Plugin[] = [aiaoRxPluginHistory];
