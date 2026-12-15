import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dateTime,
  personName,
  relativeTime,
  shortId,
  timeElement,
  trunkVersionLabel,
  versionLabel,
  versionTitle
} from './format.js';
import { useTranslation } from './translate.js';

beforeEach(() => {
  const window = new Window();
  window.document.documentElement.lang = 'zh-CN';
  vi.stubGlobal('document', window.document);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('界面上的短标识', () => {
  it('UUID 取末 8 位（UUIDv7 的前段是时间戳，同一分钟内的提交前缀相同）；其他长标识截断，短的原样', () => {
    expect(shortId('01970a3b-1c2d-7e3f-8a9b-0123456789ab')).toBe('456789ab');
    expect(shortId('commit-permission-long')).toBe('commit-permi…');
    expect(shortId('root')).toBe('root');
  });
});

describe('成员的名字', () => {
  const members = [{ id: 'alice', email: 'alice@example.test' }];
  it('成员列表里有就用邮箱；不在列表里时回落到给定的身份，再不然显示短标识；没有标识时为空', () => {
    expect(personName(members, 'alice')).toBe('alice@example.test');
    expect(personName([], 'bob', { id: 'bob', email: 'bob@example.test' })).toBe('bob@example.test');
    expect(personName([], '01970a3b-1c2d-7e3f-8a9b-0123456789ab')).toBe('456789ab');
    expect(personName(members, null)).toBe('');
  });
});

describe('时间', () => {
  const now = Date.parse('2026-11-18T12:00:00.000Z');
  it('一周以内用相对时间，更早的用完整写法；按界面语言（<html lang>）格式化', () => {
    expect(relativeTime(now - 3 * 60_000, now)).toBe('3分钟前');
    expect(relativeTime(now - 2 * 3_600_000, now)).toBe('2小时前');
    expect(relativeTime(now - 8 * 86_400_000, now)).toBe(dateTime(now - 8 * 86_400_000));
  });
  it('时间元素显示相对时间，datetime 与悬停提示给出完整时刻', () => {
    const at = Date.now() - 60_000;
    const node = timeElement(at);
    expect(node.dateTime).toBe(new Date(at).toISOString());
    expect(node.title).toBe(dateTime(at));
    expect(node.textContent).toBe(relativeTime(at));
  });
});

describe('版本说明（ADMIN-US-230）', () => {
  const members = [{ id: 'u-merger', email: 'merger@example.com' }];
  afterEach(() => useTranslation(undefined));

  it('合并版本去掉服务端的英文前缀，写作「合并：〈变更请求标题〉」，人物标合并人；标题是用户内容，原样且带 data-user-content', () => {
    const label = versionLabel({ kind: 'merge', message: 'Merge 调价 Merge 第二轮', authorId: 'u-merger' }, members);
    expect(label).toEqual({
      merged: true,
      title: '调价 Merge 第二轮',
      text: '合并：调价 Merge 第二轮',
      role: '合并人',
      person: 'merger@example.com'
    });
    const node = versionTitle(label);
    expect(node.textContent).toBe('合并：调价 Merge 第二轮');
    expect(node.querySelector('[data-user-content]')?.textContent).toBe('调价 Merge 第二轮');
  });

  it('其余版本原样显示说明，人物标作者；英文界面经词条翻译前缀与称呼，标题不翻译', () => {
    expect(versionLabel({ kind: 'normal', message: '补录', authorId: 'u-x' }, members)).toEqual({
      merged: false,
      title: '补录',
      text: '补录',
      role: '作者',
      person: shortId('u-x')
    });
    useTranslation((key, values) => (key === 'collaboration.合并：{v0}' ? `Merged: ${values['v0']}` : key));
    const label = versionLabel({ kind: 'merge', message: 'Merge 调价', authorId: 'u-merger' }, members);
    expect(versionTitle(label).textContent).toBe('Merged: 调价');
  });

  it('压缩合并版本（单父 normal、带合并预览标识）与升级前的双父合并版本呈现相同；不带合并预览标识的 normal 是分支上的版本（ADMIN-US-275）', () => {
    const merged = { merged: true, title: '调价', text: '合并：调价', role: '合并人', person: 'merger@example.com' };
    expect(
      versionLabel({ kind: 'normal', message: 'Merge 调价', authorId: 'u-merger', candidateId: 'k1' }, members)
    ).toEqual(merged);
    expect(
      versionLabel({ kind: 'merge', message: 'Merge 调价', authorId: 'u-merger', candidateId: 'k0' }, members)
    ).toEqual(merged);
    expect(versionLabel({ kind: 'normal', message: 'Merge 调价', authorId: 'u-merger' }, members)).toMatchObject({
      merged: false,
      text: 'Merge 调价',
      role: '作者'
    });
  });

  it('已知在主干上的版本（拉取摘要按位置认）一律写「合并：〈标题〉」与合并人，交换记录不带合并预览标识也一样（ADMIN-US-275）', () => {
    expect(trunkVersionLabel({ message: 'Merge 调价', authorId: 'u-merger' }, members)).toEqual({
      merged: true,
      title: '调价',
      text: '合并：调价',
      role: '合并人',
      person: 'merger@example.com'
    });
  });
});
