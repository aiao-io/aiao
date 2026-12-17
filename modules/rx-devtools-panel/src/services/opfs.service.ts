import type { DevToolsErrorPayload } from '@aiao/rx-devtools';
import { inject, Injectable, signal } from '@angular/core';
import { ToastService } from '../components/toast.component';
import type { PanelMessageKey } from '../i18n/messages';
import { DEVTOOLS_FILE_CHANNEL, type DevToolsFileEntry, type DevToolsFileResult } from '../transport';
import type { OpfsErrorKind, OPFSFile } from '../types/devtools.types';
import { PanelI18nService } from './panel-i18n.service';

/**
 * 会让面板提示「刷新被检查的页面」的错误码。
 *
 * @remarks
 * 这四个码的共同点不是「都是错误」，而是**页面侧此刻不在或不可用**，重试没用、刷新有用：
 * session 关了、协议谈不拢、请求超时、provider 存在但当前不可用。
 * 其余错误（路径非法、目标不存在、命名冲突、超限、无此能力）都是这一次操作本身的问题，
 * 刷新页面不会让它变好，提示刷新只会把用户支到错误的方向。
 */
const REFRESH_HINT_CODES: ReadonlySet<string> = new Set([
  'session_closed',
  'protocol_unsupported',
  'request_timeout',
  'provider_unavailable'
]);

/** 错误码 → 面板文案键；缺席的码只展示码本身，不编一句话。 */
const ERROR_MESSAGE_KEYS: Readonly<Record<string, PanelMessageKey>> = {
  invalid_path: 'opfs.error.invalidPath',
  resource_not_found: 'opfs.error.resourceNotFound',
  resource_conflict: 'opfs.error.resourceConflict',
  permission_denied: 'opfs.error.permissionDenied',
  storage_quota_exceeded: 'opfs.error.storageQuotaExceeded',
  transfer_size_exceeded: 'opfs.error.transferSizeExceeded',
  provider_unsupported: 'opfs.error.providerUnsupported',
  request_limit_exceeded: 'opfs.error.requestLimitExceeded'
};

function kindOf(error: DevToolsErrorPayload): OpfsErrorKind {
  return REFRESH_HINT_CODES.has(error.code) ? 'content-script-unavailable' : 'unknown';
}

/** 目录在前、文件在后，同类按名称排序。 */
function compareEntries(a: OPFSFile, b: OPFSFile): number {
  if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
  return a.name.localeCompare(b.name);
}

function toFile(entry: DevToolsFileEntry, parent: string): OPFSFile {
  return {
    name: entry.name,
    path: parent === '/' ? `/${entry.name}` : `${parent}/${entry.name}`,
    type: entry.kind,
    ...(entry.size === undefined ? {} : { size: entry.size }),
    ...(entry.lastModified === undefined ? {} : { lastModified: entry.lastModified })
  };
}

/**
 * OPFS 文件系统服务
 *
 * @remarks
 * 只认 {@link DEVTOOLS_FILE_CHANNEL} 这条平台中立信道，且信道的失败一律是**带码的值**，
 * 不是 `Error`：US-904 阶段 C2 之前这里靠匹配 Chrome 的英文错误文案来判断「要不要提示刷新」，
 * 三段字符串串在一起，任何一环改字都会静默改掉 UI 行为。现在分支只看错误码。
 */
@Injectable({ providedIn: 'root' })
export class OpfsService {
  private readonly toastService = inject(ToastService);
  private readonly fileChannel = inject(DEVTOOLS_FILE_CHANNEL);
  private readonly t = inject(PanelI18nService).t;

  /** 把带码错误转成面板文案；缺席的码只展示码本身。 */
  private describe(error: DevToolsErrorPayload): string {
    const key = ERROR_MESSAGE_KEYS[error.code];
    return key ? this.t(key) : error.code;
  }

  /** 当前路径 */
  readonly currentPath = signal('/');

  /** 文件列表 */
  readonly files = signal<OPFSFile[]>([]);

  /** 加载状态 */
  readonly loading = signal(false);

  /** 错误信息 */
  readonly error = signal<string | null>(null);

  /**
   * 当前错误的**结构化判别位**。
   *
   * @remarks
   * UI 只认这个枚举选分支，文案留给 {@link OpfsService.error}。
   */
  readonly errorKind = signal<OpfsErrorKind | null>(null);

  /** 视图模式 */
  readonly viewMode = signal<'list' | 'grid'>('list');

  /**
   * 最近一次发起的列目录请求的代际。
   *
   * @remarks
   * 传输层并发 32、允许乱序：快速点 `/a`→`/b`，`list('/a')` 可能晚于 `list('/b')` 回来。
   * 每次 {@link OpfsService.load} 领一个新代际，应答回来时代际已变就整段丢弃——否则
   * `files()` 持有 `/a` 的内容而 `currentPath()` 已是 `/b`，删除/下载会打在已离开的目录上。
   */
  private generation = 0;

  /**
   * 导航到目录
   */
  navigateTo(path: string): void {
    this.currentPath.set(path);
    void this.refresh();
  }

  /**
   * 刷新文件列表
   */
  async refresh(): Promise<void> {
    await this.load(this.currentPath());
  }

  /**
   * 列出 `path` 并把结果写进视图；应答回来时已有更新的请求在途则只返回、不写视图。
   *
   * @returns 信道原样的应答，供调用方在视图之外做判断（如上传确认）
   */
  private async load(path: string): Promise<DevToolsFileResult<readonly DevToolsFileEntry[]>> {
    const ticket = ++this.generation;
    this.loading.set(true);
    this.error.set(null);
    this.errorKind.set(null);

    const result = await this.fileChannel.list(path);
    if (ticket !== this.generation) return result;

    if (result.outcome === 'failed') {
      this.files.set([]);
      this.fail(result.error, kind =>
        kind === 'content-script-unavailable' ?
          this.t('opfs.refreshHint')
        : this.t('opfs.loadError', { message: this.describe(result.error) })
      );
    } else {
      this.files.set(result.value.map(entry => toFile(entry, path)).sort(compareEntries));
    }
    this.loading.set(false);
    return result;
  }

  /**
   * 切换视图模式
   */
  toggleViewMode(): void {
    this.viewMode.update(mode => (mode === 'list' ? 'grid' : 'list'));
  }

  /**
   * 下载文件
   */
  async download(file: OPFSFile): Promise<void> {
    const result = await this.fileChannel.download(file.path);
    if (result.outcome === 'failed') {
      this.toastService.error(this.t('opfs.downloadFailed', { message: this.describe(result.error) }));
      return;
    }
    this.toastService.success(this.t('opfs.downloadSuccess'));
  }

  /**
   * 删除文件或目录
   */
  async delete(file: OPFSFile): Promise<void> {
    const result = await this.fileChannel.remove(file.path);
    if (result.outcome === 'failed') {
      this.toastService.error(this.t('opfs.deleteFailed', { message: this.describe(result.error) }));
      return;
    }
    this.toastService.success(this.t('opfs.deleteSuccess'));
    await this.refresh();
  }

  /**
   * 上传文件
   *
   * @remarks
   * 信道只能保证「字节已发出」——冻结的 v2 wire 没有提交回执（见 `DevToolsFileUploadAck`）。
   * 所以这里不把 `'sent'` 直接说成「上传成功」，而是刷新一次目录，**看文件在不在**：
   * 成功是可观测的，猜出来的成功不是。
   */
  async upload(file: File): Promise<boolean> {
    const target = this.currentPath();
    const sent = await this.fileChannel.upload(target, file);
    if (sent.outcome === 'failed') {
      this.toastService.error(this.t('opfs.uploadFailed', { message: this.describe(sent.error) }));
      return false;
    }

    // 确认看的是**上传目标**目录，不是此刻的 currentPath()：传输期间用户可能已经走开，
    // 拿别的目录的清单找这个文件名，要么误报「未确认」，要么撞上同名文件误报成功。
    // 视图仍停在目标目录时顺手刷新它；已经走开就只观察、不碰视图。
    const listed = this.currentPath() === target ? await this.load(target) : await this.fileChannel.list(target);
    const confirmed =
      listed.outcome === 'ok' && listed.value.some(entry => entry.kind === 'file' && entry.name === file.name);
    if (!confirmed) {
      this.toastService.error(this.t('opfs.uploadUnconfirmed', { name: file.name }));
      return false;
    }
    this.toastService.success(this.t('opfs.uploadSuccess', { name: file.name }));
    return true;
  }

  /**
   * 创建目录
   */
  async createDirectory(name: string): Promise<boolean> {
    const parent = this.currentPath();
    const result = await this.fileChannel.createDirectory(parent === '/' ? `/${name}` : `${parent}/${name}`);
    if (result.outcome === 'failed') {
      this.toastService.error(this.t('opfs.createFailed', { message: this.describe(result.error) }));
      return false;
    }
    this.toastService.success(this.t('opfs.createSuccess', { name }));
    await this.refresh();
    return true;
  }

  /** 记下结构化 kind 与对应文案，并弹一次 toast。 */
  private fail(error: DevToolsErrorPayload, message: (kind: OpfsErrorKind) => string): void {
    const kind = kindOf(error);
    this.errorKind.set(kind);
    this.error.set(message(kind));
    this.toastService.error(this.error() ?? this.describe(error));
  }
}
