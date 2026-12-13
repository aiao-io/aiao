import { describe, expect, it, vi } from 'vitest';

import { answerTabs, askTabs, holdTabs, keepTabs, leaveTabs, pageId } from './account-channel.js';
import { accountHub as hub } from './team.testing.js';

describe('账号级的标签页询问（ADMIN-US-234 AC#2、AC#6）', () => {
  it('询问各标签页：回执带是否开着工作台、有没有未保存的输入与页面地址，不带内容；等待上限内没应答的不计', async () => {
    const channels = hub();
    answerTabs(channels.open(), 'tab-a', { state: () => ({ workbench: true, unsaved: true, path: '/workbench/x' }) });
    answerTabs(channels.open(), 'tab-b', { state: () => ({ workbench: false, unsaved: false, path: '/local/y' }) });
    const answers = await askTabs(channels.open(), 20);
    expect(answers.sort((a, b) => a.from.localeCompare(b.from))).toEqual([
      { from: 'tab-a', workbench: true, unsaved: true, path: '/workbench/x' },
      { from: 'tab-b', workbench: false, unsaved: false, path: '/local/y' }
    ]);
  });

  it('让开着工作台的标签页离开：每个标签页关库、停在说明页之后回执；返回没有确认离开的那些', async () => {
    const channels = hub();
    const leftA = vi.fn(async () => undefined);
    answerTabs(channels.open(), 'tab-a', {
      state: () => ({ workbench: true, unsaved: false, path: '/w' }),
      leave: leftA
    });
    // 挂起的标签页：收得到、回不了
    answerTabs(channels.open(), 'tab-b', {
      state: () => ({ workbench: true, unsaved: false, path: '/w' }),
      leave: () => new Promise(() => undefined)
    });
    const pending = await leaveTabs(channels.open(), ['tab-a', 'tab-b'], 30);
    expect(leftA).toHaveBeenCalledOnce();
    expect(pending).toEqual(['tab-b']);
  });

  it('重新载入本机副本（ADMIN-US-236 AC#8）：让标签页关库但不离开工作台（遮住、等修复完成后不刷新即恢复），回执同离开；只给离开回调的标签页不当作已关库', async () => {
    const channels = hub();
    const held = vi.fn(async () => undefined);
    const left = vi.fn(async () => undefined);
    answerTabs(channels.open(), 'tab-a', {
      state: () => ({ workbench: true, unsaved: false, path: '/w' }),
      hold: held,
      leave: left
    });
    answerTabs(channels.open(), 'tab-b', {
      state: () => ({ workbench: true, unsaved: false, path: '/w' }),
      leave: left
    });
    const pending = await holdTabs(channels.open(), ['tab-a', 'tab-b'], 30);
    expect(held).toHaveBeenCalledOnce();
    expect(left).not.toHaveBeenCalled();
    expect(pending).toEqual(['tab-b']);
  });

  it('移除没有完成：通知各标签页副本原样保留，离开过的回到工作台', async () => {
    const channels = hub();
    const kept = vi.fn();
    answerTabs(channels.open(), 'tab-a', { state: () => ({ workbench: false, unsaved: false, path: '/' }), kept });
    keepTabs(channels.open());
    await vi.waitFor(() => expect(kept).toHaveBeenCalledOnce());
  });

  it('本页有自己的标识；卸载应答方之后不再应答', async () => {
    expect(pageId).toMatch(/.+/);
    const channels = hub();
    const stop = answerTabs(channels.open(), 'tab-a', {
      state: () => ({ workbench: true, unsaved: false, path: '/' })
    });
    stop();
    await expect(askTabs(channels.open(), 20)).resolves.toEqual([]);
  });
});
