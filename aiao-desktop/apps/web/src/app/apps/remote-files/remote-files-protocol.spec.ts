import { describe, expect, it } from 'vitest';

import { errorCodeOf, readConfirmation, readIndexPage, readStat, RemoteFilesError } from './remote-files-protocol';

const card = (fields: Record<string, unknown>) => ({
  kind: 'files_confirm',
  id: 'c1',
  requestId: 'q1',
  root: 'r0',
  ...fields
});

describe('远程文件协议', () => {
  it('确认卡按操作核对字段：新建与上传的目标可以是顶层，删除带文件大小或条目数', () => {
    expect(readConfirmation(card({ operation: 'copy', path: 'a.txt', destination: '', size: 3 }))).toMatchObject({
      operation: 'copy',
      destination: '',
      size: 3
    });
    expect(readConfirmation(card({ operation: 'mkdir', path: '', name: 'logs' }))).toMatchObject({
      path: '',
      name: 'logs'
    });
    expect(readConfirmation(card({ operation: 'rename', path: 'a.txt', name: 'b.txt' }))).toMatchObject({
      name: 'b.txt'
    });
    expect(readConfirmation(card({ operation: 'move', path: 'a.txt', destination: 'docs' }))).toMatchObject({
      destination: 'docs'
    });
    expect(readConfirmation(card({ operation: 'delete', path: 'docs', entry: 'directory', items: 4 }))).toMatchObject({
      entry: 'directory',
      items: 4
    });
    expect(readConfirmation(card({ operation: 'delete', path: 'a.txt', entry: 'file', size: 9 }))).toMatchObject({
      entry: 'file',
      size: 9
    });
    expect(
      readConfirmation(card({ operation: 'upload', path: '', name: 'a.txt', size: 1, replace: true }))
    ).toMatchObject({ replace: true });
  });

  it('缺字段、类型不对或不认识的操作一律不显示', () => {
    for (const fields of [
      { operation: 'chmod', path: 'a.txt' },
      { operation: 'copy', path: 'a.txt', destination: '' },
      { operation: 'rename', path: '', name: 'b.txt' },
      { operation: 'mkdir', path: '', name: '' },
      { operation: 'delete', path: 'docs', entry: 'directory' },
      { operation: 'delete', path: '', entry: 'file', size: 1 },
      { operation: 'upload', path: '', name: 'a.txt', size: 1 },
      { operation: 'move', path: 'a.txt' }
    ])
      expect(readConfirmation(card(fields)), JSON.stringify(fields)).toBeNull();
    expect(readConfirmation({ kind: 'files_confirm', id: 'c1', operation: 'copy' })).toBeNull();
  });

  it('索引页或详情有一处不合规就整份拒绝；未知原因按网关不可用处理', () => {
    expect(() =>
      readIndexPage({
        kind: 'files_index',
        cursor: 'a:1',
        reset: false,
        more: false,
        truncated: false,
        roots: [],
        upserts: [{ root: 'r0', path: 'a', kind: 'file' }],
        removals: []
      })
    ).toThrow(new RemoteFilesError('corrupt'));
    expect(() =>
      readStat({ kind: 'files_stat', entry: { root: 'r0', path: 'a', size: 1, mtime: 1, version: '1:1', hash: 'x' } })
    ).toThrow(new RemoteFilesError('corrupt'));
    expect(errorCodeOf('exists')).toBe('exists');
    expect(errorCodeOf('nope')).toBe('unavailable');
  });
});
