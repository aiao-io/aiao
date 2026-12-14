import { InjectionToken } from '@angular/core';

/** 宿主在一次下载结束时给出的结果；`name` 是落在「下载」文件夹里的文件名，引擎没给出时为 `null`。 */
export interface NativeDownloadNotice {
  readonly name: string | null;
  readonly saved: boolean;
}

/** 只有安装版注入：宿主把网页的下载存进系统「下载」文件夹，结束时通知桌面。 */
export interface NativeDownloadHost {
  listen(listener: (notice: NativeDownloadNotice) => void): Promise<() => void>;
}

export const NATIVE_DOWNLOAD_HOST = new InjectionToken<NativeDownloadHost>('NATIVE_DOWNLOAD_HOST');

export interface DownloadToast {
  readonly key:
    | 'shell.toast.downloadSaved'
    | 'shell.toast.downloadSavedUnnamed'
    | 'shell.toast.downloadFailed'
    | 'shell.toast.downloadFailedUnnamed';
  readonly params: { readonly name?: string };
}

/** 安装版的 WebView 不显示下载条，结果只能靠桌面提示告诉用户。 */
export function downloadToast({ name, saved }: NativeDownloadNotice): DownloadToast {
  if (name === null)
    return { key: saved ? 'shell.toast.downloadSavedUnnamed' : 'shell.toast.downloadFailedUnnamed', params: {} };
  return { key: saved ? 'shell.toast.downloadSaved' : 'shell.toast.downloadFailed', params: { name } };
}

/** 把宿主的下载通知转成桌面提示；返回撤销函数。监听建立失败交给 `report`。 */
export function connectNativeDownloads(
  host: NativeDownloadHost,
  show: (toast: DownloadToast) => void,
  report: (error: unknown) => void
): () => void {
  let detach: (() => void) | undefined;
  let stopped = false;
  void host
    .listen(notice => {
      if (!stopped) show(downloadToast(notice));
    })
    .then(unlisten => {
      if (stopped) unlisten();
      else detach = unlisten;
    })
    .catch((error: unknown) => {
      if (!stopped) report(error);
    });
  return () => {
    stopped = true;
    detach?.();
  };
}
