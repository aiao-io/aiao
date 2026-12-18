import type { Plugin } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSearch } from '@aiao/rx-plugin-search';

/**
 * 看板实例按顺序 `db.use` 的插件。
 *
 * @remarks
 * 搜索插件自阶段 A 起安装并维护索引（schema 一次到位）。`build-no-search` 构建用
 * `board-plugins.no-search.ts` 换掉本文件，验收未装搜索插件时搜索入口禁用并说明原因（US-540 AC#12）。
 */
export const BOARD_PLUGINS: readonly Plugin[] = [aiaoRxPluginHistory, aiaoRxPluginSearch];
