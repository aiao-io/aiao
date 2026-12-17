import { describe, expect, it } from 'vitest';
import type { Audit } from '../model.js';
import { AuditFeed, auditFeedFilterOf, auditFeedKey, auditQueryOf, AuditTimeline } from './audit-timeline.js';

const event = (id: number): Audit => ({
  id: `e${id}`,
  actorId: 'admin',
  action: 'task',
  operationId: `op${id}`,
  at: id,
  details: {}
});
/** 完整日志里 [from, to) 的事件，时间正序。 */
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => event(from + index));
const ids = (timeline: AuditTimeline) => timeline.events.map(item => item.id);

describe('audit timeline', () => {
  it('starts from the summary window and knows whether earlier events exist', () => {
    const timeline = new AuditTimeline();
    expect(timeline.events).toEqual([]);
    expect(timeline.hasEarlier).toBe(false);
    timeline.accept(range(70, 120), 120);
    expect(timeline.events).toEqual(range(70, 120));
    expect(timeline.hasEarlier).toBe(true);
    expect(timeline.cursor).toBe('e70');
    timeline.accept(range(0, 20), 20);
    expect(timeline.hasEarlier).toBe(false);
  });
  it('prepends a newest-first page in chronological order and keeps paging back to the start', () => {
    const timeline = new AuditTimeline();
    timeline.accept(range(70, 120), 120);
    expect(timeline.prepend('e70', range(20, 70).reverse())).toBe(true);
    expect(ids(timeline)).toEqual(range(20, 120).map(item => item.id));
    expect(timeline.cursor).toBe('e20');
    expect(timeline.hasEarlier).toBe(true);
    expect(timeline.prepend('e20', range(0, 20).reverse())).toBe(true);
    expect(timeline.events).toEqual(range(0, 120));
    expect(timeline.hasEarlier).toBe(false);
  });
  it('keeps loaded history and appends new events when the next summary window overlaps it', () => {
    const timeline = new AuditTimeline();
    timeline.accept(range(70, 120), 120);
    timeline.prepend('e70', range(20, 70).reverse());
    timeline.accept(range(80, 130), 130);
    expect(timeline.events).toEqual(range(20, 130));
    expect(timeline.hasEarlier).toBe(true);
    timeline.accept(range(80, 130), 130);
    expect(timeline.events).toEqual(range(20, 130));
  });
  it('restarts from the new window when more events than a window arrived, so it never shows a gap', () => {
    const timeline = new AuditTimeline();
    timeline.accept(range(70, 120), 120);
    timeline.prepend('e70', range(20, 70).reverse());
    timeline.accept(range(150, 200), 200);
    expect(timeline.events).toEqual(range(150, 200));
    expect(timeline.cursor).toBe('e150');
    expect(timeline.hasEarlier).toBe(true);
  });
  it('discards an earlier page whose cursor is no longer the oldest event', () => {
    const timeline = new AuditTimeline();
    timeline.accept(range(70, 120), 120);
    timeline.accept(range(150, 200), 200);
    expect(timeline.prepend('e70', range(20, 70).reverse())).toBe(false);
    expect(timeline.events).toEqual(range(150, 200));
    timeline.reset();
    expect(timeline.prepend('e150', range(100, 150).reverse())).toBe(false);
    expect(timeline.events).toEqual([]);
    expect(timeline.cursor).toBeUndefined();
  });
  it('keeps the same events array while the summary window and total are unchanged', () => {
    const timeline = new AuditTimeline();
    const window = range(70, 120);
    timeline.accept(window, 120);
    const first = timeline.events;
    timeline.accept(window, 120);
    expect(timeline.events).toBe(first);
    timeline.prepend('e70', range(20, 70).reverse());
    const extended = timeline.events;
    timeline.accept(window, 120);
    expect(timeline.events).toBe(extended);
    expect(timeline.events).toEqual(range(20, 120));
    timeline.accept(range(80, 130), 130);
    expect(timeline.events).toEqual(range(20, 130));
    timeline.reset();
    timeline.accept(window, 120);
    expect(timeline.events).toEqual(window);
  });
  it('accepts an empty earlier page without changing anything', () => {
    const timeline = new AuditTimeline();
    timeline.accept(range(0, 5), 5);
    expect(timeline.prepend('e0', [])).toBe(true);
    expect(timeline.events).toEqual(range(0, 5));
  });
});

/** 一页（从新到旧）：完整日志里 [from, to) 的事件倒过来，`nextBefore` 是还有更早时本页最旧事件的标识。 */
const page = (from: number, to: number, earlier = from > 0) => ({
  events: range(from, to).reverse(),
  nextBefore: earlier ? `e${from}` : null
});
const feedIds = (feed: AuditFeed) => feed.events.map(item => item.id);

describe('按筛选条件的审计时间线（ADMIN-US-259）', () => {
  it('第一页：事件按时间正序存放，是否还有更早看读取返回的游标，记下读到的时刻；还没读到时没有读取时刻', () => {
    const feed = new AuditFeed();
    expect(feed.events).toEqual([]);
    expect(feed.readAt).toBeNull();
    expect(feed.hasEarlier).toBe(false);
    feed.acceptFirst(page(70, 120), 1000);
    expect(feed.events).toEqual(range(70, 120));
    expect(feed.hasEarlier).toBe(true);
    expect(feed.cursor).toBe('e70');
    expect(feed.readAt).toBe(1000);
    // 筛选后没有任何事件：空列表、没有更早的
    const empty = new AuditFeed();
    empty.acceptFirst({ events: [], nextBefore: null }, 5);
    expect(empty.events).toEqual([]);
    expect(empty.hasEarlier).toBe(false);
    expect(empty.readAt).toBe(5);
  });
  it('同一页再次交来（每次重绘都会）什么也不变：事件数组是同一个引用，读取时刻不变', () => {
    const feed = new AuditFeed();
    const first = page(70, 120);
    feed.acceptFirst(first, 1000);
    const events = feed.events;
    feed.acceptFirst(first, 2000);
    expect(feed.events).toBe(events);
    expect(feed.readAt).toBe(1000);
  });
  it('按游标一页页往前读到开头：页接在最前面，最后一页没有游标时不再有更早的', () => {
    const feed = new AuditFeed();
    feed.acceptFirst(page(70, 120), 1);
    expect(feed.prepend('e70', page(20, 70))).toBe(true);
    expect(feed.cursor).toBe('e20');
    expect(feed.prepend('e20', page(0, 20))).toBe(true);
    expect(feed.events).toEqual(range(0, 120));
    expect(feed.hasEarlier).toBe(false);
    expect(feed.cursor).toBeNull();
  });
  it('修订号变化后重读的第一页与已加载的部分相接：新事件接在最后，不重复，更早的部分与游标保留', () => {
    const feed = new AuditFeed();
    feed.acceptFirst(page(70, 120), 1);
    feed.prepend('e70', page(20, 70));
    feed.acceptFirst(page(73, 123), 2);
    expect(feed.events).toEqual(range(20, 123));
    expect(new Set(feedIds(feed)).size).toBe(feed.events.length);
    expect(feed.cursor).toBe('e20');
    expect(feed.readAt).toBe(2);
    // 没有新事件的重读（同一批，另一个对象）：内容不变
    feed.acceptFirst(page(73, 123), 3);
    expect(feed.events).toEqual(range(20, 123));
  });
  it('第一页整页都比已加载的新（期间新增超过一页）：从这一页重新开始，中间不留缺口，游标换成这一页的', () => {
    const feed = new AuditFeed();
    feed.acceptFirst(page(70, 120), 1);
    feed.prepend('e70', page(20, 70));
    feed.acceptFirst(page(150, 200), 2);
    expect(feed.events).toEqual(range(150, 200));
    expect(feed.cursor).toBe('e150');
  });
  it('游标已不是最旧事件（期间重新开始过）：这页更早的事件不再相接，丢弃', () => {
    const feed = new AuditFeed();
    feed.acceptFirst(page(70, 120), 1);
    feed.acceptFirst(page(150, 200), 2);
    expect(feed.prepend('e70', page(20, 70))).toBe(false);
    expect(feed.events).toEqual(range(150, 200));
    expect(feed.cursor).toBe('e150');
  });
  it('筛选条件的键：动作与操作者都参与，不带筛选的是另一条时间线', () => {
    const keys = [
      auditFeedKey({ actions: null, actorId: null, prId: null }),
      auditFeedKey({ actions: ['invite', 'member'], actorId: null, prId: null }),
      auditFeedKey({ actions: ['invite', 'member'], actorId: 'u-yi', prId: null }),
      auditFeedKey({ actions: null, actorId: 'u-yi', prId: null }),
      auditFeedKey({ actions: ['task'], actorId: 'u-yi', prId: null })
    ];
    expect(new Set(keys).size).toBe(keys.length);
    expect(auditFeedKey({ actions: ['invite', 'member'], actorId: 'u-yi', prId: null })).toBe(keys[2]);
    expect(auditFeedFilterOf(keys[2])).toEqual({ actions: ['invite', 'member'], actorId: 'u-yi', prId: null });
    expect(auditFeedFilterOf(keys[0])).toEqual({ actions: null, actorId: null, prId: null });
  });
  it('筛选条件带变更请求时参与键：同动作与操作者、不同变更请求是两条时间线，还原时原样回来', () => {
    const keys = [
      auditFeedKey({ actions: null, actorId: null, prId: null }),
      auditFeedKey({ actions: null, actorId: null, prId: 'pr-a' }),
      auditFeedKey({ actions: null, actorId: null, prId: 'pr-b' }),
      auditFeedKey({ actions: ['review'], actorId: null, prId: 'pr-a' })
    ];
    expect(new Set(keys).size).toBe(keys.length);
    expect(auditFeedFilterOf(keys[1])).toEqual({ actions: null, actorId: null, prId: 'pr-a' });
    expect(auditFeedFilterOf(keys[0])).toEqual({ actions: null, actorId: null, prId: null });
  });
  it('一次读取：每页取缺省的 50 条，只带给出的筛选项，读更早一页时带上游标', () => {
    expect(auditQueryOf({ actions: null, actorId: null, prId: null })).toEqual({ limit: 50 });
    expect(auditQueryOf({ actions: ['task'], actorId: 'u-yi', prId: null }, 'e3')).toEqual({
      limit: 50,
      actions: ['task'],
      actorId: 'u-yi',
      before: 'e3'
    });
    expect(auditQueryOf({ actions: null, actorId: null, prId: 'pr-a' })).toEqual({ limit: 50, prId: 'pr-a' });
  });
});
