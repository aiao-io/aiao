/**
 * 适配器「已经提交、没写进持久存储」时抛的错：PGlite 用 IndexedDB 存储、配额用满就是这一种。
 *
 * @returns 只带错误码的替身；核心按错误码认它，不认类
 */
export const durabilityLost = (): Error => Object.assign(new Error('not durable'), { code: 'DURABILITY_LOST' });
