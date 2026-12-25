import { expect, test } from '@playwright/test';
import { setTimeout } from 'node:timers/promises';

const pass = () => expect(1).toBe(1);

test('一次通过', pass);

test('第二次通过 @bilingual', () => {
  expect(test.info().retry).toBe(1);
});

test('第三次通过', async () => {
  const { retry } = test.info();
  if (retry === 0) throw new Error('连不上 postgres://admin:s3cret@db:5432/app\n第二行不该出现');
  if (retry === 1) {
    test.setTimeout(200);
    await setTimeout(60_000);
  }
});

test('第一遍三次都失败', () => {
  if (process.env.SAMPLE_ROUND === '1') throw new Error('第一遍失败');
});

test('预期失败', () => {
  test.fail();
  throw new Error('写明了会失败');
});

test.skip('跳过', pass);

test.describe('串行组', () => {
  test.describe.configure({ mode: 'serial' });
  test('前一步', pass);
  test('后一步', () => {
    if (test.info().retry === 0) throw new Error('后一步第一次失败');
  });
});
