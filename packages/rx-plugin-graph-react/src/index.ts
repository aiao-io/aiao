'use client';

/**
 * rx-plugin-graph-react - React 集成层
 *
 * 提供 `useGraphNeighbors` / `useCountNeighbors` / `useGraphPaths`
 * 三个 hook，把 `@aiao/rx-plugin-graph` 注册的图查询接到 React 状态。
 *
 * @remarks
 * 这三个 hook 依赖插件注册的 `GraphRepository`，应用必须先 `rx.use(aiaoRxPluginGraph)`。
 * 结果类型 `GraphQueryResult` / `NeighborResult` / `GraphPath` 从 `@aiao/rx-plugin-graph` 导入。
 *
 * @packageDocumentation
 */

export { useCountNeighbors, useGraphNeighbors, useGraphPaths } from './use-graph.js';
