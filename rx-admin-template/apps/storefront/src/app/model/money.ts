/**
 * 金额按分计算：售价是 `numeric(12, 2)`，浮点直接相乘相加会出现 0.30000000000000004 这样的合计。
 *
 * @param amount - 元
 * @returns 分（整数）
 */
export const toCents = (amount: number): number => Math.round(amount * 100);

/**
 * 单价乘数量的小计，按分计算之后换回元。
 *
 * @param unitPrice - 单价（元）
 * @param quantity - 数量
 */
export const subtotal = (unitPrice: number, quantity: number): number => (toCents(unitPrice) * quantity) / 100;

/**
 * 一组小计的合计，按分计算之后换回元。
 *
 * @param amounts - 各项金额（元）
 */
export const sum = (amounts: readonly number[]): number =>
  amounts.reduce((cents, amount) => cents + toCents(amount), 0) / 100;
