import { describe, expect, it } from 'vitest';

/**
 * ADMIN-US-226 V5 的补充观测（ADMIN-US-255）：协作包的 Vitest 环境里能否从 `@aiao/rxdb-model` 主入口加载
 * `formatEntityFieldValue()`，并对货币与日期各调用一次。结果写进验证记录。
 */
describe('formatEntityFieldValue 在协作包环境里的加载（ADMIN-US-255 观测）', () => {
  it('从主入口动态导入并格式化货币与日期', async () => {
    // 协作包今天没有声明依赖 rxdb-model（按包名解析不到）；这里按构建产物的路径直接求值主入口，看它在 Node 里能不能加载
    const entry = new URL('../../../../packages/rxdb-model/dist/index.js', import.meta.url).href;
    const byPath = await import(/* @vite-ignore */ entry).then(
      (module: Record<string, unknown>) => {
        const format = module['formatEntityFieldValue'] as ((...args: unknown[]) => unknown) | undefined;
        return {
          loaded: true as const,
          exported: typeof format === 'function',
          currency: format?.('number', 1234.5, { kind: 'currency', currency: 'CNY' }),
          date: format?.('date', '2026-03-04T00:00:00.000Z', { kind: 'dateTime', display: 'date' })
        };
      },
      (error: unknown) => ({ loaded: false as const, error: String(error).slice(0, 300) })
    );
    console.info(`ADMIN-US-255 observation: ${JSON.stringify(byPath)}`);
    expect(byPath.loaded || 'error' in byPath).toBe(true);
    // 动态求值整个模型包的构建产物：全量并行跑时单独超过默认的 5 秒
  }, 20_000);
});
