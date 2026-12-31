import { beforeEach, describe, expect, it, vi } from 'vitest';
import { entityName, t } from '../e2e/support/i18n.js';

/** 当前 Playwright 项目的界面语言；用例支撑代码在真正的用例之外拿不到 `test.info()`。 */
const project = vi.hoisted(() => ({ locale: 'en-US' }));
vi.mock('@playwright/test', () => ({ test: { info: () => ({ project: { use: project } }) } }));
// 夹具入口加载时就要连夹具服务，这里只用它的英文目录
vi.mock('@aiao/rx-collaboration/testing/e2e', async () => ({
  collaborationEnglish: (await import('@aiao/rx-collaboration/messages')).collaborationEnglish
}));

describe('用例按界面文案定位时取的英文（ADMIN-US-225 起的双语运行）', () => {
  beforeEach(() => void (project.locale = 'en-US'));

  it('列表与表单的固定文案取自 rx-model，外壳、页面与实体名取自应用的目录', () => {
    expect(t('还没有任何查询条件')).toBe('No query conditions yet');
    expect(t('资产管理')).toBe('Asset management');
    expect(entityName('资产')).toBe('Assets');
  });

  it('中文项目原样返回；没有英文词条时报错，不拿中文原文去找', () => {
    expect(() => t('没有这条文案')).toThrow('没有英文词条：没有这条文案');
    project.locale = 'zh-CN';
    expect(t('还没有任何查询条件')).toBe('还没有任何查询条件');
    expect(entityName('资产')).toBe('资产');
  });
});
