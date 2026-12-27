import { describe, expect, it, vi } from 'vitest';
import { bindEmptyBlobs } from '../empty-blob.js';
import type { SQLiteAPI } from '../wa-sqlite.interface.js';

const STATEMENT = 7;

/** 换掉绑定后的 API，连同底下两个被替身记录的绑定入口。 */
function patched(zeroblobResult: number) {
  const bindBlob = vi.fn(() => 0);
  const bindZeroblob = vi.fn(() => zeroblobResult);
  const sqlite3 = { bind_blob: bindBlob } as unknown as SQLiteAPI;
  bindEmptyBlobs(sqlite3, { _sqlite3_bind_zeroblob: bindZeroblob });
  return { sqlite3, bindBlob, bindZeroblob };
}

describe('bindEmptyBlobs', () => {
  it('零长度走 bind_zeroblob，有内容的仍走驱动的 bind_blob', () => {
    const { sqlite3, bindBlob, bindZeroblob } = patched(0);
    const bytes = new Uint8Array([1]);

    sqlite3.bind_blob(STATEMENT, 1, new Uint8Array(0));
    sqlite3.bind_blob(STATEMENT, 2, bytes);

    expect(bindZeroblob.mock.calls).toEqual([[STATEMENT, 1, 0]]);
    expect(bindBlob.mock.calls).toEqual([[STATEMENT, 2, bytes]]);
  });

  it('SQLite 拒绝绑定时报错，带上参数序号和结果码', () => {
    const { sqlite3 } = patched(25);

    expect(() => sqlite3.bind_blob(STATEMENT, 3, new Uint8Array(0))).toThrow(
      'wa-sqlite cannot bind an empty blob (parameter 3): SQLite result 25'
    );
  });
});
