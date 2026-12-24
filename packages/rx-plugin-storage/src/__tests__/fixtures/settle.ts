/**
 * 等订阅收到新值的上限：与用例上限同口径，CI（含发布前置的全量并行）放宽。
 *
 * @remarks
 * `vi.waitFor` 默认只等 1 秒，全量并行、负载高时会假红。
 */
export const SETTLE_MS = process.env['CI'] ? 60_000 : 20_000;
