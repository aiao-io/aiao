import { describe, expect, it, vi } from 'vitest';

import { PREVIEW_LIMIT, readPreview } from './remote-files-preview';
import { type RemoteFileEntry, RemoteFilesError } from './remote-files-protocol';
import { CHUNK } from './remote-transfers';

const entry = (size: number): RemoteFileEntry => ({
  root: 'r0',
  path: 'notes.md',
  kind: 'file',
  size,
  mtime: 1,
  version: `${size}:1`
});

function remote(bytes: Uint8Array) {
  return {
    read: vi.fn(async (_entry: RemoteFileEntry, _version: string, offset: number, length: number) => ({
      bytes: bytes.subarray(offset, offset + length),
      eof: offset + length >= bytes.length,
      size: bytes.length
    }))
  };
}

describe('远程文件预览', () => {
  it('UTF-8 文本按原文拼回，逐块读并带上索引里的版本', async () => {
    const text = '日志\n'.repeat(CHUNK / 4);
    const bytes = new TextEncoder().encode(text);
    const session = remote(bytes);
    await expect(readPreview(session, entry(bytes.length))).resolves.toEqual({ kind: 'text', text });
    expect(session.read).toHaveBeenCalledTimes(Math.ceil(bytes.length / CHUNK));
    expect(session.read.mock.calls[0]).toEqual([entry(bytes.length), `${bytes.length}:1`, 0, CHUNK]);
    await expect(readPreview(remote(new Uint8Array()), entry(0))).resolves.toEqual({ kind: 'text', text: '' });
  });

  it('含 NUL 或不是合法 UTF-8 的按二进制占位', async () => {
    await expect(readPreview(remote(Uint8Array.of(0x50, 0x4b, 0, 3)), entry(4))).resolves.toEqual({ kind: 'binary' });
    await expect(readPreview(remote(Uint8Array.of(0xff, 0xfe, 0x41)), entry(3))).resolves.toEqual({ kind: 'binary' });
  });

  it('超过 512 KiB 不读或停止读取，只给占位', async () => {
    const session = remote(new Uint8Array(1));
    await expect(readPreview(session, entry(PREVIEW_LIMIT + 1))).resolves.toEqual({ kind: 'tooLarge' });
    expect(session.read).not.toHaveBeenCalled();
    const grown = remote(new Uint8Array(PREVIEW_LIMIT + CHUNK).fill(0x41));
    await expect(readPreview(grown, entry(10))).resolves.toEqual({ kind: 'tooLarge' });
    expect(grown.read).toHaveBeenCalledTimes(1);
  });

  it('网关拒绝（版本变化、越界）时给出结构化原因；取消后不再读下一块', async () => {
    const session = { read: vi.fn(async () => Promise.reject(new RemoteFilesError('conflict'))) };
    await expect(readPreview(session, entry(3))).resolves.toEqual({ kind: 'error', code: 'conflict' });
    const aborted = AbortSignal.abort();
    const idle = remote(Uint8Array.of(0x41));
    await expect(readPreview(idle, entry(1), aborted)).resolves.toEqual({ kind: 'error', code: 'cancelled' });
    expect(idle.read).not.toHaveBeenCalled();
  });
});
