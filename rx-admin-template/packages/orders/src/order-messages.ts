/**
 * 订单命令的被拒说明（ADMIN-US-284 AC#16、AC#23）：服务端按规则拒绝时以 HINT 给出中文说明（迁移 `202612130284_orders.sql` 的
 * `order_reject()`），回执原样带回、进被拒清单。固定的说明是词条表的键，直接经 {@link tx} 翻译；带值的（第几条订单项、品名、上限）
 * 按模式认出来，取出值，交给词条表里对应的模板翻译。服务端的原文不改；认不出的说明原样显示。
 */
import { tx } from '@aiao/rx-collaboration/page';

/** 带值的说明：服务端说明的模式与它在词条表里的模板（捕获的值按出现的顺序是 v0、v1…）。品名是用户内容，可能带括号。 */
const templates: readonly { readonly pattern: RegExp; readonly template: string }[] = [
  { pattern: /^第 (\d+) 条订单项的标识不对$/u, template: '第 {v0} 条订单项的标识不对' },
  { pattern: /^第 (\d+) 条订单项缺少品名$/u, template: '第 {v0} 条订单项缺少品名' },
  { pattern: /^第 (\d+) 条订单项（(.*)）的单价不对$/u, template: '第 {v0} 条订单项（{v1}）的单价不对' },
  {
    pattern: /^第 (\d+) 条订单项（(.*)）的数量要在 1～(\d+) 之间$/u,
    template: '第 {v0} 条订单项（{v1}）的数量要在 1～{v2} 之间'
  },
  { pattern: /^一张订单至多 (\d+) 条订单项$/u, template: '一张订单至多 {v0} 条订单项' }
];

/**
 * 被拒说明在当前界面语言里的写法。
 *
 * @param message - 服务端给的说明（中文原文）
 * @returns 译文；认不出的说明原样返回
 */
export function orderMessage(message: string): string {
  for (const { pattern, template } of templates) {
    const match = pattern.exec(message);
    if (match) return tx(template, Object.fromEntries(match.slice(1).map((value, index) => [`v${index}`, value])));
  }
  return tx(message);
}
