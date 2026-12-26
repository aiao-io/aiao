import { describe, expect, it } from 'vitest';
import { pushStartOf } from '../push-watermark.js';

describe('推送从哪条变更之后挑起', () => {
  it.each([
    ['没有祖先，推过', 7, [], { own: 7, ancestors: 7 }],
    ['没有祖先，没推过', null, [], { own: null, ancestors: null }],
    ['几条分支都推过，取最小的', 9, [7, 8], { own: 7, ancestors: 7 }],
    ['自己最小', 3, [7, 8], { own: 3, ancestors: 3 }],
    ['自己没推过：自己的从头挑，祖先的从推到的地方挑起', null, [7, 8], { own: null, ancestors: 7 }],
    ['有祖先没推过，都从头挑', 9, [7, null], { own: null, ancestors: null }],
    ['推到 0 不等于没推过', 0, [7], { own: 0, ancestors: 0 }]
  ] as const)('%s', (_, own, ancestors, expected) => {
    expect(pushStartOf(own, ancestors)).toEqual(expected);
  });
});
