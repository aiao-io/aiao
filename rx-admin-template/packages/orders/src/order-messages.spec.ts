import { registerMessages } from '@aiao/rx-collaboration/auth';
import { useTranslation } from '@aiao/rx-collaboration/page';
import { migrationsDirectory } from '@aiao/rx-collaboration/server';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { orderEnglish, orderEnMessages } from './messages.js';
import { orderMessage } from './order-messages.js';

/**
 * 订单命令的被拒说明（ADMIN-US-284 AC#16、AC#23）：服务端以 HINT 给出中文说明，有的带着值（第几条订单项、品名、上限）。英文界面里
 * 固定的说明按词条表翻译，带值的按模式认出来、把值填进英文模板；中文界面原样显示；认不出的说明原样显示。
 */

/** 英文界面的翻译函数：按 `collaboration.<中文原文>` 查英文目录，再填占位符。 */
const english = (key: string, values: Record<string, string>) =>
  orderEnMessages[key].replace(/\{(v\d+)\}/g, (_match, name: string) => values[name]);

registerMessages(orderEnglish);
afterEach(() => useTranslation(undefined));

describe('订单命令的被拒说明', () => {
  it('英文界面：带值的说明按模式翻译，值原样填进去（品名里有括号也认得出）', () => {
    useTranslation(english);
    expect(orderMessage('第 2 条订单项（乙）的数量要在 1～5 之间')).toBe('Item 2 (乙) needs a quantity from 1 to 5');
    expect(orderMessage('第 3 条订单项（大号（红））的数量要在 1～999 之间')).toBe(
      'Item 3 (大号（红）) needs a quantity from 1 to 999'
    );
    expect(orderMessage('一张订单至多 50 条订单项')).toBe('An order can have at most 50 items');
    expect(orderMessage('第 1 条订单项的标识不对')).toBe('Item 1 has an invalid ID');
    expect(orderMessage('第 4 条订单项缺少品名')).toBe('Item 4 has no name');
    expect(orderMessage('第 2 条订单项（乙）的单价不对')).toBe('Item 2 (乙) has an invalid unit price');
    expect(orderMessage('第 2 条订单项（）的单价不对')).toBe('Item 2 () has an invalid unit price');
  });

  it('英文界面：固定的说明按词条表翻译；认不出的说明原样显示', () => {
    useTranslation(english);
    expect(orderMessage('这张订单已被他人修改')).toBe('This order was changed by someone else');
    expect(orderMessage('numeric field overflow')).toBe('numeric field overflow');
  });

  it('中文界面（没有装翻译）：原样显示', () => {
    expect(orderMessage('第 2 条订单项（乙）的数量要在 1～5 之间')).toBe('第 2 条订单项（乙）的数量要在 1～5 之间');
    expect(orderMessage('一张订单至多 50 条订单项')).toBe('一张订单至多 50 条订单项');
  });

  it('迁移里 order_reject() 带值的说明都有模式与英文模板：服务端的格式串换成 {v0}… 之后就是词条表的键', async () => {
    const migration = await readFile(join(await migrationsDirectory(), '202612130284_orders.sql'), 'utf8');
    const formats = [...migration.matchAll(/order_reject\(\s*'invalid',\s*pg_catalog\.format\('([^']+)'/g)].map(
      match => match[1]
    );
    expect(formats.length).toBeGreaterThan(0);
    for (const format of new Set(formats)) {
      let index = 0;
      const template = format.replace(/%s/g, () => `{v${index++}}`);
      expect(Object.hasOwn(orderEnglish, template), template).toBe(true);
    }
  });
});
