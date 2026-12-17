import { describe, expect, it, vi } from 'vitest';
import type { CommitSummary } from '../model.js';
import type { VersionOrigin } from '../reader.js';
import { VersionFacts, type VersionFactSource } from './version-facts.js';

const commit = (id: string, candidateId?: string): CommitSummary => ({
  id,
  parentIds: [],
  kind: 'normal',
  message: id,
  authorId: 'alice',
  createdAt: '',
  ...(candidateId === undefined ? {} : { candidateId })
});
const origin = (candidateId: string): VersionOrigin => ({
  candidateId,
  prId: `pr-${candidateId}`,
  title: '调价',
  taskId: `task-${candidateId}`,
  branch: '调价'
});

/** 读取函数的替身：每次调用交回一个由用例手动完成的 Promise。 */
function source() {
  const counts = vi.fn<VersionFactSource['counts']>();
  const origins = vi.fn<VersionFactSource['origins']>();
  return { counts, origins, value: { counts, origins } satisfies VersionFactSource };
}

describe('历史行的记录数与来源（ADMIN-US-258 AC#1）', () => {
  it('没读过的版本合成一批在后台读，读完通知；结果里没有的按 0 与 null 记，读到就不再读', async () => {
    const fake = source();
    fake.counts.mockResolvedValue(new Map([['v1', 3]]));
    fake.origins.mockResolvedValue(new Map([['c1', origin('c1')]]));
    const loaded = vi.fn();
    const facts = new VersionFacts(() => fake.value, loaded, vi.fn());
    const commits = [commit('v1', 'c1'), commit('v2'), commit('v3', 'c1')];
    expect(facts.peek(commits).get('v1')).toEqual({ records: undefined, origin: undefined });
    expect(facts.peek(commits).get('v2')).toEqual({ records: undefined, origin: null });
    await vi.waitFor(() => expect(loaded).toHaveBeenCalledTimes(2));
    expect(fake.counts).toHaveBeenCalledTimes(1);
    expect(fake.counts).toHaveBeenCalledWith(['v1', 'v2', 'v3']);
    expect(fake.origins).toHaveBeenCalledWith(['c1']);
    const read = facts.peek(commits);
    expect(read.get('v1')).toEqual({ records: 3, origin: origin('c1') });
    expect(read.get('v2')).toEqual({ records: 0, origin: null });
    expect(read.get('v3')).toEqual({ records: 0, origin: origin('c1') });
    expect(fake.counts).toHaveBeenCalledTimes(1);
  });

  it('不读时只交回已读到的；读取失败报告一次、不在重绘里重试；重置后丢弃内容并使进行中的读取失效', async () => {
    const fake = source();
    const failed = vi.fn();
    const loaded = vi.fn();
    const facts = new VersionFacts(() => fake.value, loaded, failed);
    expect(facts.peek([commit('v1', 'c1')], false).get('v1')).toEqual({ records: undefined, origin: undefined });
    expect(fake.counts).not.toHaveBeenCalled();
    fake.counts.mockRejectedValue(new Error('down'));
    fake.origins.mockResolvedValue(new Map());
    facts.peek([commit('v1')]);
    await vi.waitFor(() => expect(failed).toHaveBeenCalledTimes(1));
    facts.peek([commit('v1')]);
    expect(fake.counts).toHaveBeenCalledTimes(1);
    let finish: (value: Map<string, number>) => void = () => undefined;
    fake.counts.mockReturnValue(new Promise(resolve => (finish = resolve)));
    facts.reset();
    facts.peek([commit('v1')]);
    expect(fake.counts).toHaveBeenCalledTimes(2);
    facts.reset();
    finish(new Map([['v1', 9]]));
    await Promise.resolve();
    expect(loaded).not.toHaveBeenCalled();
    expect(facts.peek([commit('v1')], false).get('v1')?.records).toBeUndefined();
  });
});
