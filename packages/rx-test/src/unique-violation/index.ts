/**
 * 唯一冲突归一的跨适配器契约套件及共享夹具（US-105 AC#3 / #4 / #6 / #16）。
 *
 * 唯一约束由数据库判定，两个后端报错的写法不同；归一之后，应用拿到的错误类、实体与字段必须相同。
 *
 * ```ts
 * // packages/rx-adapter-<x>/src/__tests__/unique-violation-contract.spec.ts
 * import { runUniqueViolationSuite } from '@aiao/rx-test/unique-violation';
 *
 * runUniqueViolationSuite({ factory });
 * ```
 *
 * @module @aiao/rx-test/unique-violation
 */
export * from './fixtures.js';
export * from './types.js';
export { runUniqueViolationSuite } from './unique-violation.suite.js';
