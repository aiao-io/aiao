import { PlatformLocation } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  afterRenderEffect,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
  viewChild,
  viewChildren
} from '@angular/core';

import { DesktopData } from '../../data/desktop-data';
import { Preferences } from '../../data/preferences';
import { formatSize } from '../../disk/disk-kinds';
import { type DiskPath, HOME, finderPathOf, parentOf } from '../../disk/disk-path';
import { useRemoteFilesI18n } from '../../i18n/remote-files-catalog';
import { DesktopMenus } from '../../services/desktop-menus';
import { DesktopWindow } from '../../services/desktop-window';
import { type FilePanelTicket, FilePanels } from '../../services/file-panels';
import { FileSystem } from '../../services/file-system';
import { GatewayConnections } from '../../services/gateway-connections';
import { RemoteTargets } from '../../services/remote-targets';
import { WindowManager } from '../../services/window-manager';
import { Icon } from '../../shared/icon';
import { TrafficLights } from '../../shared/traffic-lights';
import { finderDisk, sha256Hex } from './remote-files-disk';
import { RemoteFilesOrganize, type RemoteOperationState, type RemoteSelection } from './remote-files-organize';
import { type RemotePreview, readPreview } from './remote-files-preview';
import { type RemoteConfirmation, type RemoteFileEntry, entryKey } from './remote-files-protocol';
import { RemoteFilesSession } from './remote-files-session';
import { type RemoteTransfer, remoteFilesDatabase } from './remote-files-store';
import { type RemoteTreeRow, directoriesOf, filterRows, operable, remoteTree, visibleRows } from './remote-files-tree';
import { RemoteTransfers } from './remote-transfers';

const DOWNLOADS: DiskPath = [...HOME, 'Downloads'];
const TARGET_KEY = 'remote-files:target';
const isText = (value: unknown): value is string => typeof value === 'string';
const parentPath = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

type PreviewState =
  | { readonly key: string; readonly loading: true }
  | { readonly key: string; readonly loading: false; readonly preview: RemotePreview };

/**
 * 「远程文件」内置应用（ADESK-US-219 阶段 A，D-35）：浏览网关授权目录的完整文件树、预览、复制到本地 Finder 与在远程复制。
 * 索引、任务与经手内容存在独立的本地 RxDB 库里（不进桌面备份），窗口重开先显示保存的索引与任务；
 * 越界、敏感名与链接由网关裁决，界面只显示结构化原因。
 */
@Component({
  selector: 'app-remote-files',
  imports: [Icon, RemoteFilesOrganize, TrafficLights],
  providers: [RemoteTargets],
  templateUrl: './remote-files.html',
  styleUrl: './remote-files.scss'
})
export class RemoteFilesApp {
  private readonly registry = inject(RemoteTargets);
  private readonly gateways = inject(GatewayConnections);
  private readonly fs = inject(FileSystem);
  private readonly panels = inject(FilePanels);
  private readonly wm = inject(WindowManager);
  private readonly win = inject(DesktopWindow);
  private readonly preferences = inject(Preferences);
  private readonly injector = inject(Injector);
  private readonly database = remoteFilesDatabase(
    inject(PlatformLocation).getBaseHrefFromDOM(),
    inject(DesktopData).locationGuard
  );
  private readonly filter = viewChild.required<ElementRef<HTMLInputElement>>('filter');
  private readonly treeItems = viewChildren<ElementRef<HTMLElement>>('treeItem');
  private readonly cards = viewChildren<ElementRef<HTMLFormElement>>('card');
  private previewRun?: AbortController;
  private panel: FilePanelTicket | null = null;
  private lastFolder: DiskPath = DOWNLOADS;
  private seenCards = 0;
  /* 以下派生值都是惰性的 computed，声明在 session 之前也只在读取时才求值。 */
  private readonly tree = computed(() => remoteTree(this.session.entries()));
  private readonly activeKey = signal<string | null>(null);
  private readonly byKey = computed(
    () => new Map(this.session.entries().map(entry => [entryKey(entry), entry] as const))
  );
  private readonly dateFormat = computed(
    () => new Intl.DateTimeFormat(this.i18n.locale(), { dateStyle: 'medium', timeStyle: 'short' })
  );

  protected readonly i18n = useRemoteFilesI18n();
  protected readonly session = new RemoteFilesSession(this.gateways, this.database.index);
  protected readonly transfers = new RemoteTransfers(
    this.session,
    this.database.transfers,
    this.database.blobs,
    finderDisk(this.fs),
    sha256Hex
  );
  protected readonly operable = operable;

  /** 全部登记目标；没授权 files 的列出来但不可选，并给出去登记的入口（AC#10，不伪装为可连接）。 */
  protected readonly registered = this.registry.entries;
  protected readonly targets = computed(() =>
    this.registry.entries().filter(item => item.capabilities.includes('files'))
  );
  protected readonly selectedTarget = signal('');
  protected readonly target = computed(() => this.targets().find(item => item.id === this.selectedTarget()));
  protected readonly existingPairing = computed(() => {
    const target = this.target();
    return !!target && this.gateways.isPaired(target.address);
  });
  protected readonly showPairing = computed(
    () => !['connecting', 'connected', 'disconnected'].includes(this.session.status())
  );
  protected readonly statusText = computed(() => {
    const status = this.session.status();
    if (status === 'idle' && !this.session.target()) return null;
    return this.i18n.t(`apps.remoteFiles.status.${status}`);
  });
  /** 能力不可用（没有授权目录或目标没授权 files）时不显示目录树，不把它伪装成空目录。 */
  protected readonly showTree = computed(
    () => !!this.session.target() && !['disabled', 'targetDenied'].includes(this.session.status())
  );

  protected readonly query = signal('');
  protected readonly filtering = computed(() => this.query().trim().length > 0);
  protected readonly expanded = signal<ReadonlySet<string>>(new Set());
  protected readonly listing = computed(() =>
    this.filtering() ?
      filterRows(this.session.entries(), this.query())
    : visibleRows(this.session.roots(), this.tree(), this.expanded())
  );
  protected readonly focusKey = computed(() => {
    const rows = this.listing().rows;
    const key = this.activeKey();
    return rows.some(row => row.key === key) ? key : (rows[0]?.key ?? null);
  });
  protected readonly selectedKey = signal<string | null>(null);
  protected readonly selected = computed(() => {
    const key = this.selectedKey();
    const entry = key ? this.byKey().get(key) : undefined;
    return entry?.kind === 'directory' ? null : (entry ?? null);
  });
  /** 选中的行：授权目录、目录（含索引截断时补出的上级目录）或文件；整理面板按它给出可做的操作。 */
  protected readonly selectedItem = computed<RemoteSelection | null>(() => {
    const key = this.selectedKey();
    if (!key) return null;
    const slash = key.indexOf('/');
    const root = key.slice(0, slash);
    const path = key.slice(slash + 1);
    if (!path) return { root, path, folder: true, entry: null };
    const entry = this.byKey().get(key) ?? null;
    if (entry) return { root, path, folder: entry.kind === 'directory', entry };
    return this.tree().has(key) ? { root, path, folder: true, entry: null } : null;
  });
  protected readonly organizable = computed(() => {
    const item = this.selectedItem();
    return !!item && (item.folder || operable(item.entry));
  });
  protected readonly folderDirectories = computed(() => {
    const item = this.selectedItem();
    return item ? directoriesOf(this.tree(), item.root) : [];
  });
  /** 最近一次整理操作；只在它挂着的那一行被选中时显示（改名、移动后跟到新位置，删除后在上级目录）。 */
  protected readonly operation = signal<RemoteOperationState | null>(null);
  protected readonly operationText = computed(() => {
    const state = this.operation();
    if (!state || state.key !== this.selectedKey()) return null;
    if (state.state === 'running') return this.i18n.t('apps.remoteFiles.op.running');
    if (state.state === 'failed') return this.i18n.t('apps.remoteFiles.op.failed', { reason: this.reason(state.code) });
    return this.i18n.t(`apps.remoteFiles.op.done.${state.operation}`, { path: state.path });
  });
  protected readonly preview = signal<PreviewState | null>(null);
  protected readonly remoteDestination = linkedSignal(() => parentPath(this.selected()?.path ?? ''));
  protected readonly directories = computed(() => {
    const entry = this.selected();
    return entry ? directoriesOf(this.tree(), entry.root) : [];
  });

  constructor() {
    const menus = inject(DesktopMenus);
    this.win.setMenus(computed(() => menus.standard('remote-files')));
    inject(DestroyRef).onDestroy(() => {
      this.previewRun?.abort();
      this.panel?.close();
      this.session.close();
      void this.database.close();
    });
    void this.restoreTarget();
    effect(() => {
      const entry = this.selected();
      const connected = this.session.connected();
      untracked(() => this.loadPreview(entry, connected));
    });
    /* 网关发来确认卡时把焦点交给最新的一张，读屏念出要确认的操作。 */
    afterRenderEffect(() => {
      const cards = this.cards();
      if (cards.length > this.seenCards) cards.at(-1)?.nativeElement.focus();
      this.seenCards = cards.length;
    });
  }

  protected choose(id: string): void {
    this.selectedTarget.set(id);
    const target = this.target();
    if (!target) return;
    void this.preferences.set(TARGET_KEY, id);
    void this.open(target, () => this.session.restore(target));
  }

  protected connect(code: HTMLInputElement): void {
    const value = code.value;
    code.value = '';
    const target = this.target();
    void this.open(target, () => this.session.connect(target, value));
  }

  /** 断开这次连接，回到选择目标与输入配对码；本地索引与任务仍然显示。 */
  protected disconnect(): void {
    this.session.resetPairing();
  }

  protected statusOf(transfer: RemoteTransfer): string {
    return this.i18n.t(`apps.remoteFiles.transfer.status.${transfer.status}`, {
      reason: transfer.error ? this.reason(transfer.error) : ''
    });
  }

  protected reason(code: string): string {
    return this.i18n.t(`apps.remoteFiles.error.${code}`);
  }

  /** 不可操作条目的说明：符号链接、特殊文件，或有多个硬链接的文件。 */
  protected noteOf(entry: RemoteFileEntry | null): string | null {
    if (!entry || entry.kind === 'directory' || operable(entry)) return null;
    const kind = entry.kind === 'file' ? 'linked' : entry.kind;
    return this.i18n.t(`apps.remoteFiles.kind.${kind}`);
  }

  protected sizeOf(bytes: number | undefined): string {
    return formatSize(bytes ?? 0);
  }

  protected dateOf(mtime: number | undefined): string {
    return mtime === undefined ? '--' : this.dateFormat().format(mtime);
  }

  protected rootName(id: string): string {
    return this.session.roots().find(root => root.id === id)?.name ?? id;
  }

  protected destinationLabel(root: string, path: string): string {
    return path ? path : this.i18n.t('apps.remoteFiles.topLevel', { root: this.rootName(root) });
  }

  /** 确认卡的正文按操作写清楚要做什么；删除与覆盖另加一行强调不可撤销。 */
  protected confirmationText(card: RemoteConfirmation): string {
    const size = formatSize(card.size ?? 0);
    const destination = this.destinationLabel(card.root, card.destination ?? card.path);
    switch (card.operation) {
      case 'copy':
        return this.i18n.t('apps.remoteFiles.confirm.copy', { path: card.path, size, destination });
      case 'mkdir':
        return this.i18n.t('apps.remoteFiles.confirm.mkdir', { name: card.name, destination });
      case 'rename':
        return this.i18n.t('apps.remoteFiles.confirm.rename', { path: card.path, name: card.name });
      case 'move':
        return this.i18n.t('apps.remoteFiles.confirm.move', { path: card.path, destination });
      case 'upload':
        return card.replace ?
            this.i18n.t('apps.remoteFiles.confirm.replace', {
              path: card.path ? `${card.path}/${card.name}` : card.name,
              size
            })
          : this.i18n.t('apps.remoteFiles.confirm.upload', { name: card.name, size, destination });
      default:
        return card.entry === 'directory' ?
            this.i18n.t('apps.remoteFiles.confirm.deleteFolder', { path: card.path, count: card.items })
          : this.i18n.t('apps.remoteFiles.confirm.deleteFile', { path: card.path, size });
    }
  }

  protected irreversible(card: RemoteConfirmation): boolean {
    return card.operation === 'delete' || (card.operation === 'upload' && card.replace === true);
  }

  protected openSettings(): void {
    this.wm.open('settings', { section: 'remote-targets' });
  }

  /** 整理操作完成后跟着选中新位置（改名、移动）或上级目录（删除），并展开到那里。 */
  protected follow(key: string): void {
    this.selectedKey.set(key);
    this.activeKey.set(key);
    const slash = key.indexOf('/');
    const root = key.slice(0, slash);
    const parts = key
      .slice(slash + 1)
      .split('/')
      .slice(0, -1);
    this.expanded.update(previous => {
      const next = new Set(previous).add(`${root}/`);
      parts.forEach((_, index) => next.add(`${root}/${parts.slice(0, index + 1).join('/')}`));
      return next;
    });
  }

  protected transferName(transfer: RemoteTransfer): string {
    return transfer.name ?? nameOf(transfer.source.path);
  }

  protected activate(row: RemoteTreeRow, index: number): void {
    this.activeKey.set(row.key);
    if (row.folder && !this.filtering()) this.toggle(row.key);
    this.selectedKey.set(row.key);
    this.treeItems()[index]?.nativeElement.focus();
  }

  /** 树的键盘操作（WAI-ARIA tree）：上下与 Home/End 移动，右键展开或进入，左键收起或回到上级，Enter/空格打开。 */
  protected treeKey(event: KeyboardEvent, row: RemoteTreeRow, index: number): void {
    if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    const rows = this.listing().rows;
    const tree = !this.filtering();
    const open = tree && row.folder && this.expanded().has(row.key);
    let target: number | undefined;
    switch (event.key) {
      case 'ArrowDown':
        target = index + 1;
        break;
      case 'ArrowUp':
        if (index === 0) return this.focusFilter(event);
        target = index - 1;
        break;
      case 'Home':
        target = 0;
        break;
      case 'End':
        target = rows.length - 1;
        break;
      case 'ArrowRight':
        if (!tree || !row.folder) return;
        if (!open) return this.expand(event, row.key, index);
        target = index + 1;
        break;
      case 'ArrowLeft':
        if (open) return this.expand(event, row.key, index);
        target = tree ? rows.findLastIndex((other, at) => at < index && other.depth === row.depth - 1) : undefined;
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        return this.activate(row, index);
      default:
        return;
    }
    if (target === undefined || target < 0 || !rows[target]) return;
    event.preventDefault();
    this.activeKey.set(rows[target].key);
    this.treeItems()[target]?.nativeElement.focus();
  }

  protected filterKey(event: KeyboardEvent): void {
    if (event.key !== 'ArrowDown' || event.isComposing) return;
    const first = this.treeItems()[0];
    if (!first) return;
    event.preventDefault();
    this.activeKey.set(this.listing().rows[0]?.key ?? null);
    first.nativeElement.focus();
  }

  protected copyToDownloads(entry: RemoteFileEntry): void {
    void this.transfers.download(entry, { folder: DOWNLOADS });
  }

  /** 「复制到…」：桌面保存面板选 Finder 目录与文件名；面板里确认覆盖的才覆盖，否则按 Finder 规则改名。 */
  protected async copyTo(entry: RemoteFileEntry, trigger: HTMLElement): Promise<void> {
    this.panel?.close();
    const ticket = (this.panel = this.panels.show({
      mode: 'save',
      app: this.win.app,
      accept: [],
      maxBytes: Number.MAX_SAFE_INTEGER,
      suggestedName: nameOf(entry.path),
      nameLength: 255,
      initialDir: this.lastFolder,
      restoreFocus: () => trigger.focus()
    }));
    const result = await ticket.result;
    if (this.panel === ticket) this.panel = null;
    if (result?.kind !== 'save') return;
    this.lastFolder = result.dir;
    void this.transfers.download(entry, { folder: result.dir, name: result.name, replace: result.replace });
  }

  protected copyOnRemote(entry: RemoteFileEntry): void {
    void this.transfers.copy(entry, this.remoteDestination());
  }

  protected decide(card: RemoteConfirmation, allow: boolean): void {
    this.session.decide(card.id, allow);
  }

  protected reveal(transfer: RemoteTransfer): void {
    const path = transfer.result?.split('/');
    if (!path?.length) return;
    this.wm.open('finder', { path: finderPathOf(parentOf(path)), select: path.at(-1), force: true });
  }

  private async restoreTarget(): Promise<void> {
    const id = this.preferences.get(TARGET_KEY, isText);
    const target = this.targets().find(item => item.id === id);
    if (!target || this.selectedTarget()) return;
    this.selectedTarget.set(target.id);
    await this.open(target, () => this.session.restore(target));
  }

  /** 切换目标：收起旧目标的树与选择，载入这个目标保存的任务（上次没跑完的标为中断）。 */
  private async open(target: { id: string } | undefined, start: () => Promise<void>): Promise<void> {
    if (target && target.id !== this.session.target()?.id) {
      this.expanded.set(new Set());
      this.selectedKey.set(null);
      this.activeKey.set(null);
    }
    try {
      await Promise.all([start(), target ? this.transfers.load(target.id) : Promise.resolve()]);
    } catch {
      this.session.syncError.set('unavailable');
    }
  }

  private toggle(key: string): void {
    this.expanded.update(previous => {
      const next = new Set(previous);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  private expand(event: KeyboardEvent, key: string, index: number): void {
    event.preventDefault();
    this.toggle(key);
    this.activeKey.set(key);
    afterNextRender({ write: () => this.treeItems()[index]?.nativeElement.focus() }, { injector: this.injector });
  }

  private focusFilter(event: KeyboardEvent): void {
    event.preventDefault();
    this.filter().nativeElement.focus();
  }

  private loadPreview(entry: RemoteFileEntry | null, connected: boolean): void {
    this.previewRun?.abort();
    this.previewRun = undefined;
    if (!entry || !operable(entry) || !connected) return this.preview.set(null);
    const run = (this.previewRun = new AbortController());
    const key = `${entryKey(entry)}@${entry.version}`;
    this.preview.set({ key, loading: true });
    void readPreview(this.session, entry, run.signal).then(preview => {
      if (!run.signal.aborted) this.preview.set({ key, loading: false, preview });
    });
  }
}
