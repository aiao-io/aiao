import type { EntityMetadata } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { attachesLast, orderCommitUnits, undoneUnitOf, type OrderedUnit } from '../../working-tree/unit-order.js';

const reference = (mappedEntity: string, field: string, mapped = field) => ({
  properties: [field],
  mappedNamespace: 'public',
  mappedEntity,
  mappedProperties: [mapped]
});

/** 项目 → 任务 → 步骤三层；部门引用自己；桌与灯互相引用 */
const METADATA: Readonly<Record<string, unknown>> = {
  Project: { foreignKeys: [] },
  Task: { foreignKeys: [reference('Project', 'project', 'code')] },
  Step: { foreignKeys: [reference('Task', 'task', 'code')] },
  Dept: { foreignKeys: [reference('Dept', 'parent', 'code')] },
  Desk: { foreignKeys: [reference('Lamp', 'lamp', 'code')] },
  Lamp: { foreignKeys: [reference('Desk', 'desk', 'code')] }
};

const codec = { resolveTargetMetadata: (entity: string) => METADATA[entity] as EntityMetadata | undefined };

const unit = (entity: string, patch: OrderedUnit['patch'], inversePatch: OrderedUnit['patch'] = null): OrderedUnit => ({
  namespace: 'public',
  entity,
  patch,
  inversePatch
});

const left = unit('Project', { code: 'B' }, { code: 'A' });
const taken = unit('Project', { code: 'A' }, { code: 'Z' });
const attached = unit('Task', { project: 'A' });

describe('attachesLast：写着的外键是不是都排在让出那个号的上级后面', () => {
  it.each<[string, readonly OrderedUnit[], boolean]>([
    ['上级先让出，下级后挂上', [left, taken, attached], true],
    ['下级写在前面，说不准', [attached, left, taken], false],
    ['上级删掉，号也算让出', [attached, unit('Project', null, { code: 'A' })], false],
    ['上级没动那一列', [attached, unit('Project', { name: 'n' }, { name: 'm' })], true],
    ['上级写了同一个值', [attached, unit('Project', { code: 'A' }, { code: 'A' })], true],
    ['下级写的是空', [unit('Task', { project: null }), left], true],
    ['没注册的实体', [unit('Gone', { project: 'A' }), left], true],
    ['自己让出、自己又引用接手的', [unit('Dept', { code: 'B', parent: 'A' }, { code: 'A' })], true]
  ])('%s', (_title, units, expected) => {
    expect(attachesLast(codec, units)).toBe(expected);
  });

  it('大整数也比得了', () => {
    const parent = unit('Project', { code: 2n }, { code: 1n });
    expect(attachesLast(codec, [unit('Task', { project: 1n }), parent])).toBe(false);
    expect(attachesLast(codec, [unit('Task', { project: 1 }), parent])).toBe(true);
  });
});

describe('orderCommitUnits：给一个提交的单元排次序', () => {
  it('没有谁写着别人让出的号：原样交回', () => {
    const units = [unit('Task', { project: 'C' }), left, taken];
    expect(orderCommitUnits(codec, units, true)).toBe(units);
    expect(orderCommitUnits(codec, units, false)).toBe(units);
  });

  it('核对过的：上级排在前面，三层都是；同一层保持原来的先后', () => {
    const step = unit('Step', { task: 't1' });
    const task = unit('Task', { code: 't2', project: 'A' }, { code: 't1', project: 'Z' });
    const units = [step, task, left, taken];
    const ordered = orderCommitUnits(codec, units, true);
    expect(ordered).toEqual([left, taken, task, step]);
    expect(attachesLast(codec, ordered)).toBe(true);
    expect(attachesLast(codec, ordered.map(undoneUnitOf))).toBe(true);
    expect(orderCommitUnits(codec, ordered, true)).toBe(ordered);
  });

  it('没核对过的：下级排在前面，往前写与撤回去都说不准', () => {
    const moved = unit('Task', { project: 'A' }, { project: 'B' });
    const ordered = orderCommitUnits(codec, [left, taken, moved], false);
    expect(ordered[0]).toBe(moved);
    expect(attachesLast(codec, ordered)).toBe(false);
    expect(attachesLast(codec, ordered.map(undoneUnitOf))).toBe(false);
  });

  it('撤回去才写着别人让出的号：也排', () => {
    const removed = unit('Task', null, { project: 'B' });
    const ordered = orderCommitUnits(codec, [removed, left], true);
    expect(ordered).toEqual([left, removed]);
    expect(attachesLast(codec, ordered.map(undoneUnitOf))).toBe(true);
  });

  it('引用自己这张表的：挂上去的排在最后', () => {
    const child = unit('Dept', { parent: 'A' });
    const from = unit('Dept', { code: 'B' }, { code: 'A' });
    const to = unit('Dept', { code: 'A' }, { code: 'C' });
    expect(orderCommitUnits(codec, [child, from, to], true)).toEqual([from, to, child]);
    expect(orderCommitUnits(codec, [from, to, child], false)).toEqual([child, from, to]);
  });

  it('两张表互相引用：分得出上下的照排，不会停不下来', () => {
    const desk = unit('Desk', { lamp: 'l' });
    const lamp = unit('Lamp', { code: 'm' }, { code: 'l' });
    expect(orderCommitUnits(codec, [desk, lamp], true)).toEqual([lamp, desk]);
  });
});
