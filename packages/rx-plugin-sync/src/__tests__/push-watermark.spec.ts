import { type AiaoRxChange, type AiaoRxChangeRuleGroup, isEntityMatchWhere } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { beyondPushedRules, isBeyondPushed } from '../push-watermark.js';

const CHANGES = ['work', 'main'].flatMap(branchId => [1, 2, 3, 4].map(id => ({ branchId, id }) as AiaoRxChange));

describe('推送从哪条变更之后挑起', () => {
  it.each([
    ['只有一条分支', { work: 2 }, ['work 3', 'work 4']],
    ['从没推过：从头挑', { work: 0, main: 0 }, CHANGES.map(({ branchId, id }) => `${branchId} ${id}`)],
    ['推到同一个地方', { work: 3, main: 3 }, ['work 4', 'main 4']],
    ['自己没推过，祖先推过', { work: 0, main: 3 }, ['work 1', 'work 2', 'work 3', 'work 4', 'main 4']],
    ['自己推得比祖先远', { work: 3, main: 1 }, ['work 4', 'main 2', 'main 3', 'main 4']],
    ['自己推过，祖先没推过', { work: 3, main: 0 }, ['work 4', 'main 1', 'main 2', 'main 3', 'main 4']]
  ])('%s', (_, pushed, expected) => {
    const pushedUpTo = new Map(Object.entries(pushed));
    const mine = CHANGES.filter(({ branchId }) => pushedUpTo.has(branchId!));
    const where = { combinator: 'and', rules: beyondPushedRules(pushedUpTo) } as AiaoRxChangeRuleGroup;
    const picked = [
      mine.filter(change => isBeyondPushed(change, pushedUpTo)),
      mine.filter(change => isEntityMatchWhere(change as never, where as never))
    ].map(changes => changes.map(({ branchId, id }) => `${branchId} ${id}`));
    // 判断与查询是同一条规则
    expect(picked).toEqual([expected, expected]);
  });
});
