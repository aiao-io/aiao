import { describe, expect, it } from 'vitest';
import {
  branchStateWords,
  glossary,
  orderWords,
  protectionLevelWords,
  retiredTermsEn,
  retiredTermsZh,
  unpushedLabelZh,
  wordingHits
} from './glossary.js';
import { collaborationEnglish } from './messages.js';

describe('术语表与停用说法判定（ADMIN-US-228，D-25 改写）', () => {
  it('每个概念只有一个中文词和一个英文词；指称这份数据的只有「工作台」（Workbench）', () => {
    const zh = glossary.map(term => term.zh);
    const en = glossary.map(term => term.en.toLowerCase());
    expect(new Set(zh).size).toBe(zh.length);
    expect(new Set(en).size).toBe(en.length);
    expect(glossary[0]).toMatchObject({ zh: '工作台', en: 'Workbench' });
    expect(zh).not.toContain('空间');
  });

  it('主干保护的档名只有无需审核、需要审核、多级审批三个，英文对应三个', () => {
    expect(Object.values(protectionLevelWords).map(level => level.zh)).toEqual(['无需审核', '需要审核', '多级审批']);
    expect(Object.values(protectionLevelWords).map(level => level.en)).toEqual([
      'No review required',
      'Review required',
      'Multi-stage approval'
    ]);
    for (const level of Object.values(protectionLevelWords)) {
      expect(retiredTermsZh(level.zh)).toEqual([]);
      expect(retiredTermsEn(level.en)).toEqual([]);
    }
  });

  it('分支状态的六个固定词（C09）：被接替的分支叫「已被接替」（ADMIN-US-228 AC#2），英文是 Superseded（ADMIN-US-256）', () => {
    expect(branchStateWords).toEqual(['仅在此设备', '已推送', '审核中', '已合并', '已被接替', '已归档']);
    expect(collaborationEnglish['已被接替']).toBe('Superseded');
    expect(retiredTermsZh('已被接替')).toEqual([]);
    expect(retiredTermsEn('Superseded')).toEqual([]);
  });

  it('订单入口的用词（ADMIN-US-284 技术笔记）：推送订单与拉取订单、入口旁的「直接生效，不经变更请求」，英文与词条表一致，没有停用说法', () => {
    expect(orderWords).toEqual({
      push: { zh: '推送订单', en: 'Push orders' },
      pull: { zh: '拉取订单', en: 'Pull orders' },
      direct: { zh: '直接生效，不经变更请求', en: 'Applies directly, no change request' }
    });
    for (const word of Object.values(orderWords)) {
      expect(collaborationEnglish[word.zh]).toBe(word.en);
      expect(retiredTermsZh(word.zh)).toEqual([]);
      expect(retiredTermsEn(word.en)).toEqual([]);
    }
  });

  it('中文：停用说法报出位置；落在允许搭配里的不算', () => {
    expect(retiredTermsZh('新建任务').map(hit => hit.retired)).toEqual(['任务']);
    expect(retiredTermsZh('团队分支与实体的命名空间')).toEqual([]);
    expect(retiredTermsZh('同步中，未同步')).toEqual([]);
    expect(
      retiredTermsZh('同步与团队')
        .map(hit => hit.retired)
        .sort()
    ).toEqual(['同步', '团队']);
    expect(
      retiredTermsZh('批准当前候选，合并到共享数据')
        .map(hit => hit.retired)
        .sort()
    ).toEqual(['候选', '共享数据', '合并到共享数据']);
  });

  it('D-25 停用的说法：空间、团队空间、工作区、直接推送、同步中心都报出', () => {
    expect(retiredTermsZh('进入空间').map(hit => hit.retired)).toEqual(['空间']);
    expect(
      retiredTermsZh('团队空间')
        .map(hit => hit.retired)
        .sort()
    ).toEqual(['团队', '空间']);
    expect(retiredTermsZh('切换工作区').map(hit => hit.retired)).toEqual(['工作区']);
    expect(retiredTermsZh('直接推送到主干').map(hit => hit.retired)).toContain('直接推送');
    expect(retiredTermsZh('打开同步中心').map(hit => hit.retired)).toContain('同步中心');
  });

  it('英文：按词边界、不区分大小写；复数也算；允许搭配不算', () => {
    expect(retiredTermsEn('Create a task').map(hit => hit.retired)).toEqual(['task']);
    expect(
      retiredTermsEn('Tasks and PRs')
        .map(hit => hit.retired)
        .sort()
    ).toEqual(['PR', 'task']);
    expect(retiredTermsEn('Open my changes while syncing')).toEqual([]);
    expect(retiredTermsEn('Multitasking')).toEqual([]);
    expect(retiredTermsEn('A team branch in the namespace')).toEqual([]);
    expect(
      retiredTermsEn('Team spaces')
        .map(hit => hit.retired)
        .sort()
    ).toEqual(['space', 'team']);
    expect(retiredTermsEn('Open the sync center').map(hit => hit.retired)).toContain('sync center');
    expect(retiredTermsEn('Direct push to main').map(hit => hit.retired)).toContain('direct push');
  });

  it('「仅在此设备」只作分支状态，修改的标识只有「未推送 n 项，只存在于此设备」一种写法：词条目录通过；加回一条别的写法即报出那条词条与违反的规则（AC#2）', () => {
    expect(wordingHits(Object.keys(collaborationEnglish)), 'messages.ts 里这些词条的用词不合约定').toEqual([]);
    expect(wordingHits(['这些修改仅在此设备'])).toEqual([
      { key: '这些修改仅在此设备', rule: 'device-only-not-branch' }
    ]);
    expect(wordingHits(['未推送 {v0} 项修改只在此设备上'])).toEqual([
      { key: '未推送 {v0} 项修改只在此设备上', rule: 'unpushed-label' }
    ]);
    expect(
      wordingHits(['仅在此设备', '这条分支仅在此设备：推送后才有云端版本', `${unpushedLabelZh}，其他设备与成员看不到`])
    ).toEqual([]);
  });
});
