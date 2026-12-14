import { describe, expect, it, vi } from 'vitest';

import { connectNativeDownloads, downloadToast, type NativeDownloadNotice } from './native-downloads';

function setup() {
  let receive: (notice: NativeDownloadNotice) => void = () => undefined;
  const detach = vi.fn();
  const host = {
    listen: vi.fn(async (listener: (notice: NativeDownloadNotice) => void) => {
      receive = listener;
      return detach;
    })
  };
  return { host, detach, notify: (notice: NativeDownloadNotice) => receive(notice) };
}

describe('安装版下载结果', () => {
  it('存进「下载」文件夹后提示文件名，失败时也如实提示', () => {
    expect(downloadToast({ name: 'Report (1).pdf', saved: true })).toEqual({
      key: 'shell.toast.downloadSaved',
      params: { name: 'Report (1).pdf' }
    });
    expect(downloadToast({ name: 'archive.zip', saved: false })).toEqual({
      key: 'shell.toast.downloadFailed',
      params: { name: 'archive.zip' }
    });
    expect(downloadToast({ name: null, saved: true })).toEqual({ key: 'shell.toast.downloadSavedUnnamed', params: {} });
    expect(downloadToast({ name: null, saved: false })).toEqual({
      key: 'shell.toast.downloadFailedUnnamed',
      params: {}
    });
  });

  it('宿主的每条通知都转成一次提示，断开后不再提示', async () => {
    const { host, detach, notify } = setup();
    const show = vi.fn();
    const report = vi.fn();
    const disconnect = connectNativeDownloads(host, show, report);
    await vi.waitFor(() => expect(host.listen).toHaveBeenCalledOnce());
    await Promise.resolve();

    notify({ name: 'Notes.txt', saved: true });
    expect(show).toHaveBeenCalledWith({ key: 'shell.toast.downloadSaved', params: { name: 'Notes.txt' } });

    disconnect();
    expect(detach).toHaveBeenCalledOnce();
    notify({ name: 'Late.txt', saved: true });
    expect(show).toHaveBeenCalledOnce();
    expect(report).not.toHaveBeenCalled();
  });

  it('在监听建立前就断开时，建立后立刻撤销监听', async () => {
    const { host, detach } = setup();
    const disconnect = connectNativeDownloads(host, vi.fn(), vi.fn());
    disconnect();
    await vi.waitFor(() => expect(detach).toHaveBeenCalledOnce());
  });

  it('监听失败交给调用方报告，不吞掉', async () => {
    const error = new Error('event plugin missing');
    const host = { listen: vi.fn(async () => Promise.reject(error)) };
    const report = vi.fn();
    connectNativeDownloads(host, vi.fn(), report);
    await vi.waitFor(() => expect(report).toHaveBeenCalledWith(error));
  });
});
