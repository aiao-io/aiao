import { describe, expect, it } from 'vitest';
import {
  changeRequestGroupOf,
  changeRequestPath,
  changeRequestsPath,
  changeRequestStateOf,
  changeRequestTabOf
} from './change-request-path.js';

describe('变更请求列表的地址（D-33：照 GitHub 的 /pulls；ADMIN-US-247 AC#3：概览的待我审核进入「待我审核」分组）', () => {
  it('列表在 /pulls：打开的、「全部」分组不带查询参数，其余写 `state=closed`、`group=<分组>`', () => {
    expect(changeRequestsPath()).toBe('/pulls');
    expect(changeRequestsPath('all')).toBe('/pulls');
    expect(changeRequestsPath('review')).toBe('/pulls?group=review');
    expect(changeRequestsPath('mine')).toBe('/pulls?group=mine');
    expect(changeRequestsPath('all', 'closed')).toBe('/pulls?state=closed');
    expect(changeRequestsPath('mine', 'closed')).toBe('/pulls?state=closed&group=mine');
  });

  it('从查询串读分组：只认三组之一，没有或不认识时为 null', () => {
    expect(changeRequestGroupOf('?group=review')).toBe('review');
    expect(changeRequestGroupOf('group=mine')).toBe('mine');
    expect(changeRequestGroupOf('?group=all')).toBe('all');
    expect(changeRequestGroupOf('')).toBeNull();
    expect(changeRequestGroupOf('?group=other')).toBeNull();
  });

  it('从查询串读状态：只认 closed，其余（没有、写错）都是打开的（GitHub 的缺省 is:open）', () => {
    expect(changeRequestStateOf('?state=closed')).toBe('closed');
    expect(changeRequestStateOf('state=closed&group=mine')).toBe('closed');
    expect(changeRequestStateOf('?state=open')).toBe('open');
    expect(changeRequestStateOf('')).toBe('open');
    expect(changeRequestStateOf('?state=merged')).toBe('open');
  });
});

describe('一条变更请求的地址（D-33：照 GitHub 的 /pull/:id）', () => {
  it('详情在 /pull/:id：对话页签不带查询，版本与改动写 `tab=commits`、`tab=files`；讨论的去向带 `thread`', () => {
    expect(changeRequestPath('pr-1')).toBe('/pull/pr-1');
    expect(changeRequestPath('pr-1', 'conversation')).toBe('/pull/pr-1');
    expect(changeRequestPath('pr-1', 'commits')).toBe('/pull/pr-1?tab=commits');
    expect(changeRequestPath('pr-1', 'files')).toBe('/pull/pr-1?tab=files');
    expect(changeRequestPath('pr-1', 'conversation', 'th-1')).toBe('/pull/pr-1?thread=th-1');
  });

  it('从查询串读页签：只认 commits 与 files，其余是对话；带讨论标识时总是对话（讨论在对话页签上）', () => {
    expect(changeRequestTabOf('?tab=commits')).toBe('commits');
    expect(changeRequestTabOf('tab=files')).toBe('files');
    expect(changeRequestTabOf('?tab=checks')).toBe('conversation');
    expect(changeRequestTabOf('')).toBe('conversation');
    expect(changeRequestTabOf('?tab=files&thread=th-1')).toBe('conversation');
  });
});
