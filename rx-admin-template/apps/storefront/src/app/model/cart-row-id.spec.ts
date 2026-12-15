import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { cartRowId } from './cart-row-id';

/** 服务端集成用例里的同一个算法（Node 的 createHash），用来逐字比对。 */
const serverSide = (key: string, productId: string) => {
  const hex = createHash('sha256').update(`${key}:${productId}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

describe('购物车行标识（ADMIN-US-285）', () => {
  const key = '3f1d2c4b-5a69-4788-9a0b-1c2d3e4f5a6b';
  const product = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

  it('与服务端集成用例的派生逐字相同', async () => {
    expect(await cartRowId(key, product)).toBe(serverSide(key, product));
  });

  it('是带版本位 8、变体位 a 的小写 UUID', async () => {
    expect(await cartRowId(key, product)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('同一把密钥与同一件商品总是同一个标识：两台设备各自加入时落到同一行', async () => {
    expect(await cartRowId(key, product)).toBe(await cartRowId(key, product));
  });

  it('换一把密钥（别的账号）就是另一个标识：只知道商品算不出别人的行', async () => {
    const other = 'a5b6c7d8-e9f0-4a1b-8c2d-3e4f5a6b7c8d';
    expect(await cartRowId(other, product)).not.toBe(await cartRowId(key, product));
  });

  it('不同商品得到不同标识', async () => {
    const second = '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e';
    expect(await cartRowId(key, second)).not.toBe(await cartRowId(key, product));
  });
});
