import { chunkGaps } from './findings.js';

describe('chunkGaps', () => {
  it('抖音模拟器 v9 的关闭后文件：.155 是写撞配额留下的空块，.153 / .154 缺失', () => {
    const files = [
      { path: '/rx-quota.sqlite.151', size: 65536 },
      { path: '/rx-quota.sqlite.152', size: 20480 },
      { path: '/rx-quota.sqlite.155', size: 0 },
      { path: '/rx-quota.sqlite.rx-reserve', size: 131072 },
      ...Array.from({ length: 151 }, (_, index) => ({ path: `/rx-quota.sqlite.${index}`, size: 65536 }))
    ];
    expect(chunkGaps(files)).toEqual(['/rx-quota.sqlite.153', '/rx-quota.sqlite.154']);
  });

  it('块号连续、只有余量文件时没有空洞', () => {
    const files = [
      { path: '/a.sqlite.0', size: 4 },
      { path: '/a.sqlite.1', size: 2 },
      { path: '/a.sqlite-journal.0', size: 0 },
      { path: '/a.sqlite.rx-reserve', size: 8 }
    ];
    expect(chunkGaps(files)).toEqual([]);
  });
});
