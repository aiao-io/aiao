import { describe, expect, it } from 'vitest';
import { pushStartOf } from '../push-watermark.js';

describe('推送从哪条变更之后挑起', () => {
  it.each([
    ['没有祖先，推过', 7, [], 7],
    ['没有祖先，没推过', null, [], null],
    ['几条分支都推过，取最小的', 9, [7, 8], 7],
    ['自己最小', 3, [7, 8], 3],
    ['自己没推过，从祖先推到的地方挑起', null, [7, 8], 7],
    ['有祖先没推过，从头挑', 9, [7, null], null],
    ['推到 0 不等于没推过', 0, [7], 0]
  ] as const)('%s', (_, own, ancestors, expected) => {
    expect(pushStartOf(own, ancestors)).toBe(expected);
  });
});
