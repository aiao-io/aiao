/**
 * rx-plugin-search-vue - Vue 集成层
 *
 * 提供 `useSearch()` composable，将 `@aiao/rx-plugin-search` 的 `SearchHandle` 适配为 Vue
 * `ref` / reactive 消费接口。
 *
 * @packageDocumentation
 */

// `SearchExecutionError` 是 core 的**运行时 class**，必须作为值再导出：
// 混在 `export type` 里会让它在真实 ESM 中不存在，消费者拿到 `error` 后
// 无法 `instanceof`，只能额外从 core import（SRCHR-006，三端同款）。
export { SearchExecutionError } from '@aiao/rx-plugin-search';
export type { SearchHandle, SearchOptions, SearchResult, SearchState } from '@aiao/rx-plugin-search';
export { useSearch } from './use-search.js';
export type { SearchSourceLike, UseSearchReturn } from './use-search.js';
