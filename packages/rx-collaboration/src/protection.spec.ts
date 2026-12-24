import { describe, expect, it } from 'vitest';
import { CollaborationError, type Stage } from './model.js';
import { assertStage, protectionOf, stagesFor } from './protection.js';

const stage = (overrides: Partial<Stage> = {}): Stage => ({
  id: 'review',
  name: '审核',
  minimum: 1,
  reviewers: [],
  after: [],
  ...overrides
});

describe('主干保护的三档由阶段配置推导（契约 C12）', () => {
  it('零个阶段是无需审核，一个规范阶段是需要审核', () => {
    expect(protectionOf([])).toBe('none');
    expect(protectionOf([stage()])).toBe('review');
  });

  it('只有一个阶段但不是规范阶段的都归多级审批：要 2 人批准、指定了审核人、有前置、阶段名或标识不同', () => {
    for (const change of [
      { minimum: 2 },
      { reviewers: ['reviewer'] },
      { after: ['other'] },
      { name: '法务' },
      { id: 'legal' }
    ])
      expect(protectionOf([stage(change)]), JSON.stringify(change)).toBe('staged');
  });

  it('两个及以上的阶段是多级审批', () => {
    expect(protectionOf([stage(), stage({ id: 'second', name: '复核' })])).toBe('staged');
  });

  it('反向的 stagesFor：无需审核给空数组，需要审核给规范阶段，与它推导回同一档；每次给新的拷贝', () => {
    expect(stagesFor('none')).toEqual([]);
    expect(stagesFor('review')).toEqual([stage()]);
    expect(protectionOf(stagesFor('none'))).toBe('none');
    expect(protectionOf(stagesFor('review'))).toBe('review');
    const first = stagesFor('review');
    first[0].reviewers.push('someone');
    expect(stagesFor('review')[0].reviewers).toEqual([]);
  });
});

describe('一个审批阶段自身的规则（服务端与发送之前的翻译共用）', () => {
  it('标识不与前面的重复、人数是 1～100 的整数、前置都排在它前面：合格就放行', () => {
    expect(() => assertStage(stage({ minimum: 100, after: ['first'] }), new Set(['first']))).not.toThrow();
  });

  it.each<[string, Partial<Stage>, string]>([
    ['标识重复', { id: 'first' }, '审批阶段或人数无效'],
    ['人数为 0', { minimum: 0 }, '审批阶段或人数无效'],
    ['人数超过 100', { minimum: 101 }, '审批阶段或人数无效'],
    ['人数不是整数', { minimum: 1.5 }, '审批阶段或人数无效'],
    ['前置不在前面', { after: ['first', 'later'] }, '审批前置阶段必须位于当前阶段之前'],
    ['人数与前置都不合格：先报人数', { minimum: 0, after: ['later'] }, '审批阶段或人数无效']
  ])('%s', (_name, change, message) => {
    const refusal = new CollaborationError('invalid', message);
    expect(() => assertStage(stage(change), new Set(['first']))).toThrow(refusal);
  });
});
