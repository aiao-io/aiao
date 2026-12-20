/**
 * ADMIN-US-290 阶段 C 的平台后续 P5（US-336 的后续）：合并提交的单元按任务分支上写下的先后排，不按记录键排。设备导入与撤回合并提交时逐个
 * 单元落库，业务表之间有外键时，先写被引用的记录、撤回时倒着撤，顺序才不会撞上外键；分支上的提交本来就是按写下的先后记的，合并提交照样
 * 保留它。候选的摘要指纹照旧按记录键规范化（与单元的先后无关），同一份结果的指纹不变。
 */
import type { TeamChangeUnit } from '../commit-protocol.js';
import type { TeamMergePolicy } from '../pull-protocol.js';
import { teamDigestOf, teamUnitsOf } from '../pull-records.js';
import { submitTeamPull } from '../server/pull-engine.js';
import { parseTeamSubmitCommand } from '../server/pull-parse.js';
import { author, merger, PriceDesk, prices, priceUnit, reviewer } from './pull-fixtures.js';

const oneStage: TeamMergePolicy = { stages: [{ name: 'business', minimum: 1, reviewers: [] }], keepApprovals: false };

let operations = 0;
const operation = () => `merge-unit-order-${++operations}`;

/** 一个分类的变更单元。 */
const categoryUnit = (entityId: string, name: string): TeamChangeUnit => ({
  ...priceUnit('insert', entityId, { name }),
  entity: 'Category'
});

/** 推一条任务分支、一步送审、批准并合并，交回合并提交的单元。 */
async function mergedUnits(desk: PriceDesk, name: string, ...commits: TeamChangeUnit[][]) {
  const head = await desk.task(author, name, ...commits);
  const body = { operationId: operation(), sourceRef: `tasks/${name}`, title: name, expectedSourceHead: head };
  const { pull } = await submitTeamPull(desk.as(author), parseTeamSubmitCommand(body));
  await desk.approve(reviewer, pull.pullId);
  const merged = await desk.merge(merger, pull.pullId);
  const units = desk.database.commit(prices, merged.mergeCommitId)?.record.units;
  if (units === undefined) throw new Error('the merge commit is missing');
  return units;
}

describe('P5：合并提交的单元按任务分支上写下的先后', () => {
  it('同一个提交里先写的在前：键序在后的价格先写，合并提交里也在前', async () => {
    for (const mergeMethod of ['merge', 'squash'] as const) {
      const desk = await new PriceDesk().open({ ...oneStage, mergeMethod });
      const units = await mergedUnits(desk, `one-${mergeMethod}`, [
        priceUnit('insert', 'p-z', { sku: 'z', amount: 1 }),
        priceUnit('insert', 'p-a', { sku: 'a', amount: 2 })
      ]);
      expect(units.map(unit => unit.entityId)).toEqual(['p-z', 'p-a']);
    }
  });

  it('跨提交按提交的先后；被引用的分类先写、引用它的价格后写，合并提交里分类在前', async () => {
    const desk = await new PriceDesk().open(oneStage);
    const units = await mergedUnits(
      desk,
      'chain',
      [priceUnit('insert', 'p-m', { sku: 'm', amount: 1 })],
      [categoryUnit('z-cat', '电脑'), priceUnit('insert', 'p-b', { sku: 'b', amount: 2, categoryId: 'z-cat' })]
    );
    expect(units.map(unit => [unit.entity, unit.entityId])).toEqual([
      ['Price', 'p-m'],
      ['Category', 'z-cat'],
      ['Price', 'p-b']
    ]);
  });

  it('同一条记录在分支上写了几次只出一个单元，排在第一次写下的位置；摘要指纹与单元的先后无关', async () => {
    const desk = await new PriceDesk().open(oneStage);
    const units = await mergedUnits(
      desk,
      'twice',
      [priceUnit('insert', 'p-y', { sku: 'y', amount: 1 }), priceUnit('insert', 'p-c', { sku: 'c', amount: 1 })],
      [priceUnit('update', 'p-y', { amount: 5 }, { amount: 1 })]
    );
    expect(units.map(unit => unit.entityId)).toEqual(['p-y', 'p-c']);
    const delta = {
      inserts: [
        { namespace: 'public', entity: 'Price', entityId: 'p-y', fields: { sku: 'y', amount: 5 } },
        { namespace: 'public', entity: 'Price', entityId: 'p-c', fields: { sku: 'c', amount: 1 } }
      ],
      updates: [],
      deletes: []
    };
    const keys = ['p-y', 'p-c'].map(id => JSON.stringify(['public', 'Price', id]));
    let id = 0;
    const ordered = teamUnitsOf(delta, () => `id-${++id}`, keys);
    expect(ordered.map(unit => unit.entityId)).toEqual(['p-y', 'p-c']);
    expect(teamUnitsOf(delta, () => `id-${++id}`).map(unit => unit.entityId)).toEqual(['p-c', 'p-y']);
    expect(await teamDigestOf(delta)).toBe(await teamDigestOf({ ...delta, inserts: [...delta.inserts].reverse() }));
  });
});
