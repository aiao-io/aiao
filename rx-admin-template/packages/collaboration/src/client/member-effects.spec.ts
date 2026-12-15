import { describe, expect, it } from 'vitest';
import type { Member, Permission, Policy, Stage } from '../model.js';
import { rolePresets } from '../roles.js';
import { memberEffects, type MemberOutcome } from './member-effects.js';

const member = (id: string, permissions: readonly Permission[]): Member => ({
  id,
  email: `${id}@example.test`,
  permissions: [...permissions],
  generation: 1,
  active: true
});
const stage = (id: string, name: string, reviewers: string[], minimum = 1): Stage => ({
  id,
  name,
  minimum,
  reviewers,
  after: []
});
const policy = (...stages: Stage[]): Policy => ({ version: 1, stages });
const removal: MemberOutcome = { active: false, permissions: [] };
const as = (permissions: readonly Permission[]): MemberOutcome => ({ active: true, permissions });

describe('成员变动的后果（ADMIN-US-241 的确认框）', () => {
  const admin = member('admin', rolePresets.admin);
  const bing = member('bing', rolePresets.merger);
  const wu = member('wu', rolePresets.merger);
  const editor = member('editor', rolePresets.editor);
  const data = (stages: Stage[], members: Member[] = [admin, bing, wu, editor]) => ({
    members,
    policy: policy(...stages)
  });

  it('失去编辑权才写「不能编辑与推送」：编辑者改为只读成员有，审核者改为只读成员没有', () => {
    expect(memberEffects(data([]), 'admin', editor, as(rolePresets.viewer)).noEdit).toBe(true);
    expect(memberEffects(data([]), 'admin', editor, as(rolePresets.editor)).noEdit).toBe(false);
    expect(memberEffects(data([]), 'admin', member('r', rolePresets.reviewer), as(rolePresets.viewer)).noEdit).toBe(
      false
    );
    expect(memberEffects(data([]), 'admin', bing, removal).noEdit).toBe(true);
  });

  it('当前持有审核权就写批准会失效，不区分新角色是否仍有审核权；没有审核权的成员没有这一条', () => {
    expect(memberEffects(data([]), 'admin', bing, as(rolePresets.editor)).approvals).toBe(true);
    expect(memberEffects(data([]), 'admin', bing, as(rolePresets.merger)).approvals).toBe(true);
    expect(memberEffects(data([]), 'admin', bing, removal).approvals).toBe(true);
    expect(memberEffects(data([]), 'admin', editor, as(rolePresets.viewer)).approvals).toBe(false);
  });

  it('指定审核人改后不再有审核权：列出阶段名、他是指定审核人与改后还剩的合格审核者人数', () => {
    const stages = [stage('s1', '复核', ['bing', 'wu'])];
    expect(memberEffects(data(stages), 'admin', bing, as(rolePresets.editor)).stages).toEqual([
      { stageId: 's1', stageName: '复核', designated: true, remaining: 1, minimum: 1, short: false }
    ]);
    expect(memberEffects(data(stages), 'admin', bing, removal).stages).toEqual([
      { stageId: 's1', stageName: '复核', designated: true, remaining: 1, minimum: 1, short: false }
    ]);
  });

  it('改后人数少于阶段所需人数时标为不足；人数按有效、持有审核权、在名单内的成员数', () => {
    const stages = [stage('s1', '复核', ['bing', 'editor'], 1), stage('s2', '终审', ['bing', 'wu'], 2)];
    const [first, second] = memberEffects(data(stages), 'admin', bing, as(rolePresets.viewer)).stages;
    // 名单里的编辑者没有审核权，不算
    expect(first).toMatchObject({ stageId: 's1', remaining: 0, minimum: 1, short: true });
    expect(second).toMatchObject({ stageId: 's2', remaining: 1, minimum: 2, short: true });
  });

  it('名单为空的阶段不限审核人：他计入、改后按所有持有审核权的成员数算，他不是指定审核人', () => {
    const stages = [stage('s1', '审核', [], 2)];
    expect(memberEffects(data(stages), 'admin', bing, as(rolePresets.editor)).stages).toEqual([
      { stageId: 's1', stageName: '审核', designated: false, remaining: 2, minimum: 2, short: false }
    ]);
    // 管理员也持有审核权：admin、wu 与 bing 都算，bing 走后剩两个
    expect(memberEffects(data(stages), 'admin', bing, removal).stages[0]?.remaining).toBe(2);
  });

  it('他今天就不计入的阶段（名单不为空且没有他）不列出；改后仍有审核权时也不列阶段', () => {
    const stages = [stage('s1', '复核', ['wu']), stage('s2', '终审', ['bing'])];
    expect(memberEffects(data(stages), 'admin', bing, as(rolePresets.editor)).stages.map(item => item.stageId)).toEqual(
      ['s2']
    );
    expect(memberEffects(data(stages), 'admin', bing, as(rolePresets.reviewer)).stages).toEqual([]);
    expect(memberEffects(data(stages), 'admin', editor, as(rolePresets.viewer)).stages).toEqual([]);
  });

  it('只在改的是自己且改后没有成员管理权时写保存后不能再管理', () => {
    expect(memberEffects(data([]), 'admin', admin, as(rolePresets.editor)).selfManage).toBe(true);
    expect(memberEffects(data([]), 'admin', admin, as(rolePresets.admin)).selfManage).toBe(false);
    expect(memberEffects(data([]), 'admin', bing, as(rolePresets.viewer)).selfManage).toBe(false);
    expect(memberEffects(data([]), 'bing', bing, as(rolePresets.viewer)).selfManage).toBe(false);
    expect(memberEffects(data([]), undefined, admin, as(rolePresets.editor)).selfManage).toBe(false);
  });

  it('不改动传入的成员与策略', () => {
    const input = data([stage('s1', '复核', ['bing', 'wu'])]);
    const before = structuredClone(input);
    memberEffects(input, 'admin', bing, removal);
    expect(input).toEqual(before);
  });
});
