import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { describe, expect, it } from 'vitest';
import { summarizePull, updatesPath } from './pull-summary.js';
import { recordListOf } from './record-filter.js';

type Unit = CommitExchangeRecord['units'][number];

const unit = (entity: string, entityId: string, operation: Unit['operation']): Unit =>
  ({
    unitId: `${entity}-${entityId}-${operation}`,
    transactionId: null,
    namespace: 'assets',
    entity,
    entityId,
    operation,
    patch: operation === 'delete' ? null : { name: entityId },
    inversePatch: operation === 'insert' ? null : { name: 'old' },
    origin: 'local'
  }) as Unit;

const commit = (
  commitId: string,
  parentIds: string[],
  units: Unit[],
  overrides: Partial<CommitExchangeRecord> = {}
): CommitExchangeRecord => ({
  commitId,
  parentIds,
  kind: parentIds.length > 1 ? 'merge' : 'normal',
  message: parentIds.length > 1 ? `Merge 调价 ${commitId}` : `说明 ${commitId}`,
  authorId: `user-${commitId}`,
  createdAt: new Date(Date.UTC(2026, 11, 1, 10, Number(commitId.slice(1)))),
  contentFingerprint: '0'.repeat(64),
  units,
  ...overrides
});

describe('拉取结果摘要（ADMIN-US-230 AC#2、AC#11）', () => {
  it('只列第一父链上的主干版本（新的在前），分支上被合并进来的版本不单列；记录按实体与标识去重后分新增、修改、删除', () => {
    const commits = [
      commit('b1', ['m0'], [unit('AssetCategory', 'x', 'insert')]),
      commit('m1', ['m0', 'b1'], [unit('AssetCategory', 'x', 'insert'), unit('Asset', 'a', 'update')]),
      commit(
        'm2',
        ['m1', 'b2'],
        [unit('AssetCategory', 'x', 'update'), unit('AssetCategory', 'y', 'insert'), unit('Asset', 'gone', 'delete')]
      ),
      commit('b2', ['m1'], [unit('AssetCategory', 'y', 'insert')])
    ];
    const summary = summarizePull(commits, 'm2', 'm0');
    expect(summary.versions.map(version => version.id)).toEqual(['m2', 'm1']);
    expect(summary.versions[0]).toMatchObject({
      parentId: 'm1',
      kind: 'merge',
      message: 'Merge 调价 m2',
      authorId: 'user-m2'
    });
    expect(summary).toMatchObject({ added: 2, modified: 1, removed: 1 });
    expect(Object.fromEntries(summary.updated)).toEqual({
      'assets/AssetCategory': ['x', 'y'],
      'assets/Asset': ['a']
    });
  });

  it('压缩合并写下的单父 normal 版本与升级前的双父合并版本混在主干上：第一父链上的都列出，分支上的版本不再随合并下发（ADMIN-US-275）', () => {
    const squash = (commitId: string, parent: string, units: Unit[]) =>
      commit(commitId, [parent], units, { message: `Merge 调价 ${commitId}`, authorId: 'user-merger' });
    const commits = [
      commit('b1', ['m0'], [unit('AssetCategory', 'x', 'insert')]),
      commit('m1', ['m0', 'b1'], [unit('AssetCategory', 'x', 'insert')]),
      squash('s2', 'm1', [unit('AssetCategory', 'y', 'insert')]),
      squash('s3', 's2', [unit('AssetCategory', 'x', 'update'), unit('Asset', 'a', 'insert')])
    ];
    const summary = summarizePull(commits, 's3', 'm0');
    expect(summary.versions.map(version => [version.id, version.kind, version.parentId])).toEqual([
      ['s3', 'normal', 's2'],
      ['s2', 'normal', 'm1'],
      ['m1', 'merge', 'm0']
    ]);
    expect(summary.versions[0]).toMatchObject({ message: 'Merge 调价 s3', authorId: 'user-merger' });
    expect(summary).toMatchObject({ added: 3, modified: 0, removed: 0 });
    // 从压缩合并版本之后拉取：只有它们自己
    expect(summarizePull(commits.slice(2), 's3', 'm1').versions.map(version => version.id)).toEqual(['s3', 's2']);
  });

  it('下载的页带的压缩合并按版本标识对上：主干版本带着它依据的合并预览，页里没给出的不带', () => {
    const commits = [
      commit('m1', ['m0', 'b1'], [unit('AssetCategory', 'x', 'insert')]),
      commit('s2', ['m1'], [unit('AssetCategory', 'y', 'insert')], { message: 'Merge 调价', authorId: 'user-merger' })
    ];
    const squash = { commitId: 's2', pullId: 'pr', candidateId: 'c2', sourceRef: 'tasks/t', sourceHead: 'b2' };
    const { versions } = summarizePull(commits, 's2', 'm0', [squash]);
    expect(versions[0].candidateId).toBe('c2');
    expect(versions[1]).not.toHaveProperty('candidateId');
  });

  it('先新增后删除的记录不计入；本机主干头就是云端头时什么都没有', () => {
    const commits = [
      commit('m1', ['m0', 'b1'], [unit('Asset', 'tmp', 'insert')]),
      commit('m2', ['m1', 'b2'], [unit('Asset', 'tmp', 'delete')])
    ];
    expect(summarizePull(commits, 'm2', 'm0')).toMatchObject({ added: 0, modified: 0, removed: 0 });
    expect(summarizePull(commits, 'm2', 'm2').versions).toEqual([]);
  });
});

describe('「查看本次更新」去哪（ADMIN-US-230 AC#2）', () => {
  const updated = new Map([
    ['assets/AssetCategory', ['x', 'y']],
    ['assets/Asset', ['a']]
  ]);

  it('停在实体页时就是这一页，只看本次新增或修改的这类记录', () => {
    const page = '/entities/assets/Asset';
    const path = updatesPath(page, updated)!;
    expect(path.startsWith(`${page}?`)).toBe(true);
    const search = path.slice(page.length);
    const filter = new URLSearchParams(search).get('filter');
    expect(JSON.parse(filter!)).toEqual({
      combinator: 'and',
      rules: [{ field: 'id', operator: 'in', value: ['a'] }]
    });
    expect(recordListOf(search)).toEqual({ kind: 'none' });
  });

  it('不在实体页时去本次动过的第一个实体；不在工作台里（本机数据）时没有去处', () => {
    const path = updatesPath('/history', updated)!;
    expect(path.startsWith('/entities/assets/AssetCategory?filter=')).toBe(true);
    expect(updatesPath('/local/entities/assets/Asset', updated)).toBeNull();
    expect(updatesPath('/history', new Map())).toBeNull();
  });
});
