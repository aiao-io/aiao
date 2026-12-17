/**
 * @packageDocumentation
 * AiaoRX 的 Angular 绑定。
 * 提供 Signals、依赖注入和变更检测集成。
 */
export type { GraphPath, GraphQueryResult, NeighborResult } from '@aiao/rx-plugin-graph';
export * from './hooks';
export * from './InfiniteScrollingList';
export { AiaoRxEntityChangeDirective } from './rx-change-detector.directive';
export { provideAiaoRx, useAiaoRx, useAiaoRxOptional, type AiaoRxSource } from './rx.provider';
export * from './use-action';
export * from './use-infinite-scroll';
export * from './use-persisted-state';
export * from './use-state';
export * from './use-sync-state';
