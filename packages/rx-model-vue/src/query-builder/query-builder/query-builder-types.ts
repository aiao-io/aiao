/**
 * AiaoRx 查询输出格式（对齐 Angular 侧 `AiaoRxQueryOutput`）。
 */
export interface AiaoRxQueryOutput<T> {
  combinator: 'and' | 'or';
  rules: Array<AiaoRxQueryOutput<T> | { field: keyof T & string; operator: string; value: unknown }>;
}
