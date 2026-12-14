import { Component, computed, DestroyRef, inject, input, output } from '@angular/core';

import { type DiskPath, HOME } from '../../disk/disk-path';
import { useRemoteFilesI18n } from '../../i18n/remote-files-catalog';
import { DesktopWindow } from '../../services/desktop-window';
import { FilePanels, type FilePanelTicket } from '../../services/file-panels';
import { type RemoteFileEntry, RemoteFilesError } from './remote-files-protocol';
import type { RemoteFilesSession, RemoteItem } from './remote-files-session';
import { DOWNLOAD_LIMIT, type RemoteTransfers } from './remote-transfers';

/** 选中的一行：授权目录（`path` 为空串）、目录或文件；文件带索引里的条目与版本。 */
export interface RemoteSelection {
  readonly root: string;
  readonly path: string;
  readonly folder: boolean;
  readonly entry: RemoteFileEntry | null;
}

export type RemoteOperationKind = 'mkdir' | 'rename' | 'move' | 'delete';
/** 操作状态挂在一行上（`key`）：改名、移动后跟到新位置，删除后挂到上级目录，用户另选别的行时不再显示。 */
export type RemoteOperationState = { readonly operation: RemoteOperationKind; readonly key: string } & (
  | { readonly state: 'running' }
  | { readonly state: 'done'; readonly path: string }
  | { readonly state: 'failed'; readonly code: string }
);

const parentOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/**
 * 远程整理（ADESK-US-219 阶段 B）：新建文件夹、重命名、移动、删除与上传本机文件。每个操作都由网关先发确认卡，
 * 用户在窗口里回答后才执行；删除不可撤销（D-35 不建回收站），覆盖上传带读到的版本。
 */
@Component({
  selector: 'app-remote-files-organize',
  templateUrl: './remote-files-organize.html',
  styleUrl: './remote-files-organize.scss'
})
export class RemoteFilesOrganize {
  private readonly panels = inject(FilePanels);
  private readonly win = inject(DesktopWindow);
  private panel: FilePanelTicket | null = null;
  private lastFolder: DiskPath = [...HOME, 'Desktop'];
  private readonly key = computed(() => `${this.item().root}/${this.item().path}`);

  protected readonly i18n = useRemoteFilesI18n();
  protected readonly isRoot = computed(() => this.item().path === '');
  protected readonly name = computed(() => nameOf(this.item().path));
  /** 移动的候选：同一授权目录里别的目录；文件夹不能移进自己或自己的子目录，原地不算移动。 */
  protected readonly destinations = computed(() => {
    const { path } = this.item();
    return this.directories().filter(
      candidate => candidate !== parentOf(path) && candidate !== path && !candidate.startsWith(`${path}/`)
    );
  });

  readonly item = input.required<RemoteSelection>();
  readonly session = input.required<Pick<RemoteFilesSession, 'mkdir' | 'rename' | 'move' | 'remove'>>();
  readonly transfers = input.required<Pick<RemoteTransfers, 'upload'>>();
  readonly directories = input.required<readonly string[]>();
  readonly connected = input.required<boolean>();
  /** 授权目录的显示名；移动目标里的顶层显示为「名称（顶层）」。 */
  readonly rootName = input.required<string>();
  /**
   * 操作完成后窗口应选中的行键（`root/path`）：改名、移动后的新位置，删除后的上级目录。
   * 不叫 `select`：那是原生 DOM 事件名，输入框里的文字被选中时会冒泡到宿主元素上。
   */
  readonly followRow = output<string>();
  /** 操作的进行、完成与失败；窗口把它显示在对应的行上（新位置的行可能要等索引推送才出现）。 */
  readonly changed = output<RemoteOperationState>();

  constructor() {
    inject(DestroyRef).onDestroy(() => this.panel?.close());
  }

  protected destinationLabel(path: string): string {
    return path || this.i18n.t('apps.remoteFiles.topLevel', { root: this.rootName() });
  }

  protected createFolder(input: HTMLInputElement): void {
    const name = input.value.trim();
    if (!name) return;
    const { root, path } = this.item();
    void this.run('mkdir', this.session().mkdir(root, path, name).done, () => {
      input.value = '';
      return this.key();
    });
  }

  protected rename(input: HTMLInputElement): void {
    const name = input.value.trim();
    if (!name || name === this.name()) return;
    void this.run('rename', this.session().rename(this.target(), name).done, path => this.keyOf(path));
  }

  protected move(destination: string): void {
    void this.run('move', this.session().move(this.target(), destination).done, path => this.keyOf(path));
  }

  protected remove(): void {
    void this.run('delete', this.session().remove(this.target()).done, path => this.keyOf(parentOf(path)));
  }

  /** 「上传本机文件…」：桌面打开面板选一个 Finder 文件，上传到选中的目录（重名按 Finder 规则保留两份）。 */
  protected async upload(trigger: HTMLElement): Promise<void> {
    const local = await this.pick(trigger);
    if (!local) return;
    const { root, path } = this.item();
    void this.transfers().upload(local, { root, destination: path, name: local.at(-1) ?? '' });
  }

  /** 「用本机文件替换…」：覆盖选中的远程文件，带上索引里读到的版本，远程已变化时网关回 conflict。 */
  protected async replace(trigger: HTMLElement): Promise<void> {
    const entry = this.item().entry;
    if (!entry?.version) return;
    const local = await this.pick(trigger);
    if (!local) return;
    const target = { root: entry.root, destination: parentOf(entry.path), name: nameOf(entry.path) };
    void this.transfers().upload(local, { ...target, replace: entry.version });
  }

  private target(): RemoteItem {
    const { root, path, entry } = this.item();
    return entry?.kind === 'file' ? { root, path, version: entry.version } : { root, path };
  }

  private keyOf(path: string): string {
    return `${this.item().root}/${path}`;
  }

  private async pick(trigger: HTMLElement): Promise<DiskPath | null> {
    this.panel?.close();
    const ticket = (this.panel = this.panels.show({
      mode: 'open',
      app: this.win.app,
      accept: [],
      maxBytes: DOWNLOAD_LIMIT,
      suggestedName: '',
      nameLength: 255,
      initialDir: this.lastFolder,
      restoreFocus: () => trigger.focus()
    }));
    const result = await ticket.result;
    if (this.panel === ticket) this.panel = null;
    if (result?.kind !== 'open') return null;
    this.lastFolder = result.path.slice(0, -1);
    return result.path;
  }

  /** 等网关的结果（确认卡在窗口顶部回答）；成功后把状态挂到 `next` 给出的行上并让窗口选中它。 */
  private async run(
    operation: RemoteOperationKind,
    done: Promise<string>,
    next: (path: string) => string
  ): Promise<void> {
    const key = this.key();
    this.changed.emit({ operation, key, state: 'running' });
    try {
      const path = await done;
      const selected = next(path);
      if (selected !== key) this.followRow.emit(selected);
      this.changed.emit({ operation, key: selected, state: 'done', path });
    } catch (error) {
      const code = error instanceof RemoteFilesError ? error.code : 'unavailable';
      this.changed.emit({ operation, key, state: 'failed', code });
    }
  }
}
